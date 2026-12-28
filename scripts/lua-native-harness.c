/*
 * Native Lua/host ABI smoke harness.
 *
 * This links the official Lua C VM directly to a tiny stand-in Aurora host
 * surface. It deliberately has no JavaScript or QuickJS dependency. The
 * stand-in models an opaque DOM handle, a property bridge, and an event
 * callback whose lifetime is owned by the Lua registry.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "lua.h"
#include "lauxlib.h"
#include "lualib.h"

#include "aurora_lua_budget.h"

#define MEMORY_LIMIT (12u * 1024u * 1024u)
#define INSTRUCTION_LIMIT 200000u
#define HOOK_GRANULARITY 1000
#define ELEMENT_COUNT 2
#define ELEMENT_TEXT_CAPACITY 128
#define ELEMENT_METATABLE "AuroraNativeElement"

typedef struct NativeElement {
  const char *id;
  char text[ELEMENT_TEXT_CAPACITY];
  lua_Integer clicks;
} NativeElement;

typedef struct NativeContext {
  AuroraLuaBudget budget;
  size_t bytes_used;
  size_t bytes_limit;
  int listener_ref;
  int callback_count;
  unsigned generation;
  int alive;
  NativeElement elements[ELEMENT_COUNT];
} NativeContext;

typedef struct NativeElementHandle {
  NativeContext *context;
  unsigned generation;
  unsigned index;
} NativeElementHandle;

static int run_source(lua_State *L, const char *source, size_t length,
                      const char *chunk_name);

static NativeContext *context_for(lua_State *L) {
  return (NativeContext *)aurora_lua_budget(L);
}

static void *quota_allocator(void *userdata, void *pointer,
                             size_t old_size, size_t new_size) {
  NativeContext *context = (NativeContext *)userdata;
  size_t accounted_old = pointer == NULL ? 0 : old_size;

  if (new_size == 0) {
    if (pointer != NULL) {
      free(pointer);
      context->bytes_used -= accounted_old;
    }
    return NULL;
  }

  if (new_size > accounted_old) {
    size_t increase = new_size - accounted_old;
    if (context->bytes_used > context->bytes_limit ||
        increase > context->bytes_limit - context->bytes_used) {
      return NULL;
    }
  }

  void *resized = realloc(pointer, new_size);
  if (resized != NULL) {
    context->bytes_used = context->bytes_used - accounted_old + new_size;
  }
  return resized;
}

static void instruction_hook(lua_State *L, lua_Debug *debug) {
  (void)debug;
  NativeContext *context = context_for(L);
  if (context == NULL || context->budget.instructions_remaining <= HOOK_GRANULARITY) {
    if (context != NULL) {
      context->budget.instruction_limit_hit = 1;
      context->budget.instructions_remaining = 0;
    }
    luaL_error(L, "native Lua instruction budget exceeded");
    return;
  }
  context->budget.instructions_remaining -= HOOK_GRANULARITY;
}

static void reset_instruction_budget(NativeContext *context, size_t budget) {
  context->budget.instructions_remaining = budget;
  context->budget.instruction_limit_hit = 0;
}

static int native_budget_hit(lua_State *L) {
  NativeContext *context = context_for(L);
  lua_pushboolean(L, context != NULL && context->budget.instruction_limit_hit);
  return 1;
}

static int install_budget_guard(lua_State *L) {
  static const char source[] =
      "local budget_hit = __native_budget_hit\n"
      "__native_budget_hit = nil\n"
      "local raw_pcall = pcall\n"
      "local pack, unpack = table.pack, table.unpack\n"
      "pcall = function(...)\n"
      "  local result = pack(raw_pcall(...))\n"
      "  if budget_hit() then error('Lua instruction budget exceeded', 0) end\n"
      "  return unpack(result, 1, result.n)\n"
      "end\n";
  lua_pushcfunction(L, native_budget_hit);
  lua_setglobal(L, "__native_budget_hit");
  return run_source(L, source, sizeof(source) - 1, "native-budget-guard.lua");
}

static void open_library(lua_State *L, const char *name,
                         lua_CFunction open_function) {
  luaL_requiref(L, name, open_function, 1);
  lua_pop(L, 1);
}

static void remove_global(lua_State *L, const char *name) {
  lua_pushnil(L);
  lua_setglobal(L, name);
}

static NativeElementHandle *check_element(lua_State *L, int index) {
  NativeElementHandle *handle =
      (NativeElementHandle *)luaL_checkudata(L, index, ELEMENT_METATABLE);
  NativeContext *context = handle->context;
  if (context == NULL || !context->alive ||
      handle->generation != context->generation ||
      handle->index >= ELEMENT_COUNT) {
    luaL_error(L, "stale Aurora native handle");
  }
  return handle;
}

static NativeElement *element_for(NativeElementHandle *handle) {
  return &handle->context->elements[handle->index];
}

static int element_add_event_listener(lua_State *L);
static int element_remove_event_listener(lua_State *L);

static int push_element(lua_State *L, NativeContext *context, unsigned index) {
  NativeElementHandle *handle =
      (NativeElementHandle *)lua_newuserdatauv(L, sizeof(*handle), 0);
  handle->context = context;
  handle->generation = context->generation;
  handle->index = index;
  luaL_getmetatable(L, ELEMENT_METATABLE);
  lua_setmetatable(L, -2);
  return 1;
}

static int element_equal(lua_State *L) {
  NativeElementHandle *left = check_element(L, 1);
  NativeElementHandle *right = check_element(L, 2);
  lua_pushboolean(L, left->context == right->context &&
                         left->generation == right->generation &&
                         left->index == right->index);
  return 1;
}

static int element_index(lua_State *L) {
  NativeElementHandle *handle = check_element(L, 1);
  const char *key = luaL_checkstring(L, 2);
  NativeElement *element = element_for(handle);
  if (strcmp(key, "textContent") == 0) {
    lua_pushstring(L, element->text);
    return 1;
  }
  if (strcmp(key, "clicks") == 0) {
    lua_pushinteger(L, element->clicks);
    return 1;
  }
  if (strcmp(key, "addEventListener") == 0) {
    lua_pushcfunction(L, element_add_event_listener);
    return 1;
  }
  if (strcmp(key, "removeEventListener") == 0) {
    lua_pushcfunction(L, element_remove_event_listener);
    return 1;
  }
  lua_pushnil(L);
  return 1;
}

static int element_newindex(lua_State *L) {
  NativeElementHandle *handle = check_element(L, 1);
  const char *key = luaL_checkstring(L, 2);
  NativeElement *element = element_for(handle);
  if (strcmp(key, "textContent") == 0) {
    size_t length;
    const char *value = luaL_checklstring(L, 3, &length);
    if (length >= sizeof(element->text)) {
      return luaL_error(L, "textContent exceeds native host buffer");
    }
    memcpy(element->text, value, length);
    element->text[length] = '\0';
    return 0;
  }
  if (strcmp(key, "clicks") == 0) {
    element->clicks = luaL_checkinteger(L, 3);
    return 0;
  }
  return luaL_error(L, "native host property is read-only or unknown: %s", key);
}

static int element_add_event_listener(lua_State *L) {
  NativeElementHandle *handle = check_element(L, 1);
  const char *type = luaL_checkstring(L, 2);
  luaL_checktype(L, 3, LUA_TFUNCTION);
  if (handle->index != 0 || strcmp(type, "click") != 0) {
    return luaL_error(L, "native harness only supports click on #increment");
  }
  NativeContext *context = handle->context;
  if (context->listener_ref != LUA_NOREF) {
    return luaL_error(L, "native harness permits one click listener");
  }
  lua_pushvalue(L, 3);
  context->listener_ref = luaL_ref(L, LUA_REGISTRYINDEX);
  return 0;
}

static int element_remove_event_listener(lua_State *L) {
  NativeElementHandle *handle = check_element(L, 1);
  const char *type = luaL_checkstring(L, 2);
  luaL_checktype(L, 3, LUA_TFUNCTION);
  if (handle->index != 0 || strcmp(type, "click") != 0) {
    return luaL_error(L, "native harness only supports click on #increment");
  }
  NativeContext *context = handle->context;
  if (context->listener_ref != LUA_NOREF) {
    lua_rawgeti(L, LUA_REGISTRYINDEX, context->listener_ref);
    int same_function = lua_rawequal(L, -1, 3);
    lua_pop(L, 1);
    if (same_function) {
      luaL_unref(L, LUA_REGISTRYINDEX, context->listener_ref);
      context->listener_ref = LUA_NOREF;
    }
  }
  return 0;
}

static int document_get_element_by_id(lua_State *L) {
  NativeContext *context = context_for(L);
  const char *id = luaL_checkstring(L, 2);
  for (unsigned index = 0; index < ELEMENT_COUNT; ++index) {
    if (strcmp(id, context->elements[index].id) == 0) {
      return push_element(L, context, index);
    }
  }
  lua_pushnil(L);
  return 1;
}

static int install_platform_bindings(lua_State *L) {
  luaL_newmetatable(L, ELEMENT_METATABLE);
  lua_pushcfunction(L, element_index);
  lua_setfield(L, -2, "__index");
  lua_pushcfunction(L, element_newindex);
  lua_setfield(L, -2, "__newindex");
  lua_pushcfunction(L, element_equal);
  lua_setfield(L, -2, "__eq");
  lua_pop(L, 1);

  lua_newtable(L);
  lua_pushcfunction(L, document_get_element_by_id);
  lua_setfield(L, -2, "getElementById");
  lua_setglobal(L, "document");
  return 0;
}

static int run_source(lua_State *L, const char *source, size_t length,
                      const char *chunk_name) {
  int status = luaL_loadbufferx(L, source, length, chunk_name, "t");
  if (status == LUA_OK) {
    status = lua_pcall(L, 0, 0, 0);
  }
  if (status != LUA_OK) {
    const char *message = lua_tostring(L, -1);
    fprintf(stderr, "%s: %s\n", chunk_name,
            message == NULL ? "(non-string Lua error)" : message);
    lua_pop(L, 1);
    return 1;
  }
  return 0;
}

static int dispatch_click(lua_State *L, NativeContext *context) {
  if (context->listener_ref == LUA_NOREF) {
    return 0;
  }
  lua_rawgeti(L, LUA_REGISTRYINDEX, context->listener_ref);
  lua_createtable(L, 0, 2);
  lua_pushliteral(L, "click");
  lua_setfield(L, -2, "type");
  push_element(L, context, 0);
  lua_setfield(L, -2, "target");
  int status = lua_pcall(L, 1, 0, 0);
  if (status != LUA_OK) {
    const char *message = lua_tostring(L, -1);
    fprintf(stderr, "native click callback: %s\n",
            message == NULL ? "(non-string Lua error)" : message);
    lua_pop(L, 1);
    return 1;
  }
  context->callback_count += 1;
  return 0;
}

static int run_instruction_quota_check(lua_State *L,
                                       NativeContext *context) {
  static const char source[] =
      "local co = coroutine.create(function() while true do end end)\n"
      "local ok = coroutine.resume(co)\n"
      "assert(not ok)\n";
  reset_instruction_budget(context, 12000);
  if (run_source(L, source, sizeof(source) - 1, "native-quota.lua") != 0 ||
      !context->budget.instruction_limit_hit) {
    fprintf(stderr, "native Lua instruction quota was not enforced\n");
    return 1;
  }
  reset_instruction_budget(context, INSTRUCTION_LIMIT);
  puts("Native Lua coroutine instruction quota: OK");
  return 0;
}

static int run_string_work_budget_checks(lua_State *L,
                                         NativeContext *context) {
  static const struct {
    const char *name;
    const char *expression;
  } cases[] = {
      {"find backtracking",
       "string.find(string.rep('a', 32), '^' .. string.rep('a*', 10) .. 'b')"},
      {"match backtracking",
       "string.match(string.rep('a', 32), '^' .. string.rep('a*', 10) .. 'b')"},
      {"gsub backtracking",
       "string.gsub(string.rep('a', 32), '^' .. string.rep('a*', 10) .. 'b', 'x')"},
      {"literal prefix search",
       "string.find(string.rep('a', 200000) .. 'c', string.rep('a', 10000) .. 'b', 1, true)"},
  };
  char source[1024];
  static const char continuation_check[] =
      "assert(_G.__native_budget_continued == false)";
  for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
    (void)snprintf(source, sizeof(source),
                   "_G.__native_budget_continued = false\n"
                   "pcall(function() %s end)\n"
                   "_G.__native_budget_continued = true\n",
                   cases[i].expression);
    reset_instruction_budget(context, INSTRUCTION_LIMIT);
    int status = luaL_loadbufferx(L, source, strlen(source), cases[i].name, "t");
    if (status == LUA_OK) status = lua_pcall(L, 0, 0, 0);
    if (status == LUA_OK || !context->budget.instruction_limit_hit) {
      if (status != LUA_OK) lua_pop(L, 1);
      fprintf(stderr, "native Lua %s did not exhaust the work budget\n", cases[i].name);
      return 1;
    }
    lua_pop(L, 1);
    reset_instruction_budget(context, INSTRUCTION_LIMIT);
    if (run_source(L, continuation_check, sizeof(continuation_check) - 1,
                   "native-budget-continuation-guard.lua") != 0) {
      fprintf(stderr, "native Lua %s continued after protected exhaustion\n", cases[i].name);
      return 1;
    }
    printf("Native Lua %s work quota: OK\n", cases[i].name);
  }
  return 0;
}

int main(void) {
  NativeContext context = {
      .bytes_used = 0,
      .bytes_limit = MEMORY_LIMIT,
      .budget = {
          .instructions_remaining = INSTRUCTION_LIMIT,
          .instruction_limit_hit = 0,
      },
      .listener_ref = LUA_NOREF,
      .callback_count = 0,
      .generation = 1,
      .alive = 1,
      .elements = {
          {.id = "increment", .text = "", .clicks = 0},
          {.id = "output", .text = "ready", .clicks = 0},
      },
  };

  lua_State *L = lua_newstate(quota_allocator, &context);
  if (L == NULL) {
    fputs("native Lua failed to create a quota-limited state\n", stderr);
    return 1;
  }
  *(AuroraLuaBudget **)lua_getextraspace(L) = &context.budget;

  open_library(L, LUA_GNAME, luaopen_base);
  open_library(L, LUA_TABLIBNAME, luaopen_table);
  open_library(L, LUA_STRLIBNAME, luaopen_string);
  open_library(L, LUA_MATHLIBNAME, luaopen_math);
  open_library(L, LUA_UTF8LIBNAME, luaopen_utf8);
  open_library(L, LUA_COLIBNAME, luaopen_coroutine);
  remove_global(L, "loadfile");
  remove_global(L, "dofile");
  remove_global(L, "collectgarbage");
  lua_sethook(L, instruction_hook, LUA_MASKCOUNT, HOOK_GRANULARITY);
  if (install_budget_guard(L) != 0) {
    context.alive = 0;
    lua_close(L);
    return 1;
  }
  install_platform_bindings(L);

  static const char page_source[] =
      "assert(_VERSION == 'Lua 5.4')\n"
      "assert(io == nil and os == nil and debug == nil and package == nil and require == nil)\n"
      "assert(loadfile == nil and dofile == nil and collectgarbage == nil)\n"
      "assert(math.type(9223372036854775807) == 'integer')\n"
      "local button = document:getElementById('increment')\n"
      "local output = document:getElementById('output')\n"
      "assert(button == document:getElementById('increment'))\n"
      "assert(output.textContent == 'ready')\n"
      "local listener = function(event)\n"
      "  assert(event.type == 'click' and event.target == button)\n"
      "  button.clicks = button.clicks + 1\n"
      "  output.textContent = 'clicks:' .. button.clicks\n"
      "end\n"
      "button:addEventListener('click', listener)\n"
      "_G.native_listener = listener\n"
      "local co = coroutine.create(function() return 7, 11 end)\n"
      "local ok, a, b = coroutine.resume(co)\n"
      "assert(ok and a == 7 and b == 11)\n"
      "local meta = { __tostring = function() return 'lua-metatable' end }\n"
      "assert(tostring(setmetatable({}, meta)) == 'lua-metatable')\n";

  reset_instruction_budget(&context, INSTRUCTION_LIMIT);
  if (run_source(L, page_source, sizeof(page_source) - 1,
                 "native-page.lua") != 0 ||
      dispatch_click(L, &context) != 0) {
    context.alive = 0;
    lua_close(L);
    return 1;
  }
  /* Check the DOM write through the native host model and the callback count. */
  if (strcmp(context.elements[1].text, "clicks:1") != 0 ||
      context.elements[0].clicks != 1 || context.callback_count != 1) {
    fputs("native Lua DOM/event binding did not update host state\n", stderr);
    context.alive = 0;
    lua_close(L);
    return 1;
  }

  static const char cancel_source[] =
      "document:getElementById('increment'):removeEventListener('click', native_listener)\n"
      "native_listener = nil\n";
  reset_instruction_budget(&context, INSTRUCTION_LIMIT);
  if (run_source(L, cancel_source, sizeof(cancel_source) - 1,
                 "native-cancel.lua") != 0 ||
      context.listener_ref != LUA_NOREF || dispatch_click(L, &context) != 0) {
    fputs("native Lua event cancellation failed\n", stderr);
    context.alive = 0;
    lua_close(L);
    return 1;
  }
  if (context.callback_count != 1 ||
      strcmp(context.elements[1].text, "clicks:1") != 0) {
    fputs("cancelled native Lua callback ran again\n", stderr);
    context.alive = 0;
    lua_close(L);
    return 1;
  }

  static const char pending_listener_source[] =
      "local pending = function() error('closed host dispatched a callback') end\n"
      "document:getElementById('increment'):addEventListener('click', pending)\n";
  reset_instruction_budget(&context, INSTRUCTION_LIMIT);
  if (run_source(L, pending_listener_source, sizeof(pending_listener_source) - 1,
                 "native-pending-listener.lua") != 0 ||
      context.listener_ref == LUA_NOREF) {
    fputs("native Lua callback retention setup failed\n", stderr);
    context.alive = 0;
    lua_close(L);
    return 1;
  }

  if (run_instruction_quota_check(L, &context) != 0) {
    context.alive = 0;
    lua_close(L);
    return 1;
  }
  if (run_string_work_budget_checks(L, &context) != 0) {
    context.alive = 0;
    lua_close(L);
    return 1;
  }

  context.alive = 0;
  lua_close(L);
  context.listener_ref = LUA_NOREF;
  if (context.bytes_used != 0) {
    fprintf(stderr, "Lua close left %zu native bytes allocated\n",
            context.bytes_used);
    return 1;
  }

  puts("Native Lua 5.4.9 VM/host ABI harness passed (no QuickJS linked)");
  return 0;
}
