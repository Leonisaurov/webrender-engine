/*
 * Build-only harness for the official Lua C API compiled to WebAssembly.
 * This is intentionally separate from Aurora's page runtime.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "lua.h"
#include "lauxlib.h"
#include "lualib.h"

#include "aurora_lua_budget.h"

#define LUA_SANDBOX_MEMORY_LIMIT (12u * 1024u * 1024u)
#define LUA_SANDBOX_INSTRUCTION_LIMIT 100000u
#define LUA_HOOK_GRANULARITY 1000

typedef struct LuaSandbox {
  AuroraLuaBudget budget;
  size_t bytes_used;
  size_t bytes_limit;
} LuaSandbox;

static void *quota_allocator(void *userdata, void *pointer,
                             size_t old_size, size_t new_size) {
  LuaSandbox *sandbox = (LuaSandbox *)userdata;
  size_t accounted_old = pointer == NULL ? 0 : old_size;

  if (new_size == 0) {
    if (pointer != NULL) {
      free(pointer);
      sandbox->bytes_used -= accounted_old;
    }
    return NULL;
  }

  if (new_size > accounted_old) {
    size_t increase = new_size - accounted_old;
    if (sandbox->bytes_used > sandbox->bytes_limit ||
        increase > sandbox->bytes_limit - sandbox->bytes_used) {
      return NULL;
    }
  }

  void *resized = realloc(pointer, new_size);
  if (resized != NULL) {
    sandbox->bytes_used = sandbox->bytes_used - accounted_old + new_size;
  }
  return resized;
}

static LuaSandbox *sandbox_for(lua_State *L) {
  return (LuaSandbox *)aurora_lua_budget(L);
}

static void instruction_hook(lua_State *L, lua_Debug *debug) {
  (void)debug;
  LuaSandbox *sandbox = sandbox_for(L);
  if (sandbox == NULL || sandbox->budget.instructions_remaining <= LUA_HOOK_GRANULARITY) {
    if (sandbox != NULL) {
      sandbox->budget.instruction_limit_hit = 1;
      sandbox->budget.instructions_remaining = 0;
    }
    luaL_error(L, "Lua instruction budget exceeded");
    return;
  }
  sandbox->budget.instructions_remaining -= LUA_HOOK_GRANULARITY;
}

static void reset_instruction_budget(LuaSandbox *sandbox, size_t limit) {
  sandbox->budget.instructions_remaining = limit;
  sandbox->budget.instruction_limit_hit = 0;
}

static void open_library(lua_State *L, const char *name, lua_CFunction open_fn) {
  luaL_requiref(L, name, open_fn, 1);
  lua_pop(L, 1);
}

static void remove_global(lua_State *L, const char *name) {
  lua_pushnil(L);
  lua_setglobal(L, name);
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

int lua_wasm_smoke(void) {
  LuaSandbox sandbox = {
    .bytes_used = 0,
    .bytes_limit = LUA_SANDBOX_MEMORY_LIMIT,
    .budget = {
      .instructions_remaining = LUA_SANDBOX_INSTRUCTION_LIMIT,
      .instruction_limit_hit = 0,
    },
  };
  lua_State *L = lua_newstate(quota_allocator, &sandbox);
  if (L == NULL) {
    fprintf(stderr, "Lua 5.4.9 failed to create a quota-limited state\n");
    return 1;
  }

  /* Lua 5.4 copies main-thread extraspace and hooks into lua_newthread states. */
  *(AuroraLuaBudget **)lua_getextraspace(L) = &sandbox.budget;
  open_library(L, LUA_GNAME, luaopen_base);
  open_library(L, LUA_TABLIBNAME, luaopen_table);
  open_library(L, LUA_STRLIBNAME, luaopen_string);
  open_library(L, LUA_MATHLIBNAME, luaopen_math);
  open_library(L, LUA_UTF8LIBNAME, luaopen_utf8);
  open_library(L, LUA_COLIBNAME, luaopen_coroutine);

  /* The base library includes file-loading helpers; remove them explicitly. */
  remove_global(L, "loadfile");
  remove_global(L, "dofile");
  remove_global(L, "collectgarbage");
  lua_sethook(L, instruction_hook, LUA_MASKCOUNT, LUA_HOOK_GRANULARITY);

  static const char semantics_source[] =
    "assert(_VERSION == 'Lua 5.4')\n"
    "assert(type(print) == 'function')\n"
    "assert(io == nil and os == nil and debug == nil and package == nil and require == nil)\n"
    "assert(loadfile == nil and dofile == nil and collectgarbage == nil)\n"
    "assert(load('return 20 + 22')() == 42)\n"
    "assert(math.type(9223372036854775807) == 'integer')\n"
    "local value = setmetatable({}, { __index = function(_, key) return key end })\n"
    "assert(value.answer == 'answer')\n"
    "local orderMeta = { __lt = function(a, b) return a.value < b.value end }\n"
    "local orderA = setmetatable({ value = 1 }, orderMeta)\n"
    "local orderB = setmetatable({ value = 2 }, orderMeta)\n"
    "assert(orderA < orderB and orderA <= orderB and not (orderB < orderA))\n"
    "local co = coroutine.create(function() return 7, 11 end)\n"
    "local ok, a, b = coroutine.resume(co)\n"
    "assert(ok and a == 7 and b == 11)\n"
    "print('Lua official VM smoke:', _VERSION, 'sandbox-ok')\n";

  reset_instruction_budget(&sandbox, LUA_SANDBOX_INSTRUCTION_LIMIT);
  if (run_source(L, semantics_source, sizeof(semantics_source) - 1,
                 "lua-wasm-semantics.lua") != 0) {
    lua_close(L);
    return 1;
  }

  static const char instruction_source[] =
    "local co = coroutine.create(function() while true do end end)\n"
    "local ok = coroutine.resume(co)\n"
    "assert(not ok)\n"
    "print('Lua instruction quota inherited by coroutine: OK')\n";
  reset_instruction_budget(&sandbox, 12000);
  if (run_source(L, instruction_source, sizeof(instruction_source) - 1,
                 "lua-wasm-instruction-quota.lua") != 0 ||
      !sandbox.budget.instruction_limit_hit) {
    fprintf(stderr, "Lua instruction quota was not enforced\n");
    lua_close(L);
    return 1;
  }

  static const char memory_source[] =
    "local ok = pcall(function() return string.rep('x', 33554432) end)\n"
    "assert(not ok, 'allocator quota did not reject a large allocation')\n"
    "print('Lua per-state allocator quota: OK')\n";
  reset_instruction_budget(&sandbox, LUA_SANDBOX_INSTRUCTION_LIMIT);
  if (run_source(L, memory_source, sizeof(memory_source) - 1,
                 "lua-wasm-memory-quota.lua") != 0) {
    lua_close(L);
    return 1;
  }

  lua_close(L);
  if (sandbox.bytes_used != 0) {
    fprintf(stderr, "Lua allocator left %zu bytes allocated after lua_close\n",
            sandbox.bytes_used);
    return 1;
  }
  puts("Lua C API exports and sandbox smoke checks passed");
  return 0;
}

int main(void) {
  return lua_wasm_smoke();
}
