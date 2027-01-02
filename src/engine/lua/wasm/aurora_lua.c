/* Aurora adapter for the official Lua 5.4 C VM. */
#ifdef AURORA_LUA_NATIVE
#define EMSCRIPTEN_KEEPALIVE
#else
#include <emscripten.h>
#endif
#include <lua.h>
#include <lauxlib.h>
#include <lualib.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "aurora_lua_budget.h"

#define AURORA_MEMORY_LIMIT (12u * 1024u * 1024u)
#define AURORA_INSTRUCTION_LIMIT 250000u
#define AURORA_HOOK_GRANULARITY 1000
#define AURORA_OBJECTS_REGISTRY_KEY "__aurora_opaque_objects"

typedef struct AuroraLuaSandbox {
  AuroraLuaBudget budget;
  size_t bytes_used;
  size_t bytes_limit;
#ifdef AURORA_LUA_NATIVE
  void *native_host;
#endif
} AuroraLuaSandbox;

static void *aurora_quota_allocator(void *userdata, void *pointer,
                                    size_t old_size, size_t new_size) {
  AuroraLuaSandbox *sandbox = (AuroraLuaSandbox *)userdata;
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

static AuroraLuaSandbox *aurora_sandbox(lua_State *L) {
  return (AuroraLuaSandbox *)aurora_lua_budget(L);
}

static void aurora_instruction_hook(lua_State *L, lua_Debug *debug) {
  (void)debug;
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  if (sandbox == NULL ||
      sandbox->budget.instructions_remaining <= AURORA_HOOK_GRANULARITY) {
    if (sandbox != NULL) {
      sandbox->budget.instruction_limit_hit = 1;
      sandbox->budget.instructions_remaining = 0;
    }
    luaL_error(L, "Lua instruction budget exceeded");
    return;
  }
  sandbox->budget.instructions_remaining -= AURORA_HOOK_GRANULARITY;
}

static int aurora_budget_hit(lua_State *L) {
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  lua_pushboolean(L, sandbox != NULL && sandbox->budget.instruction_limit_hit);
  return 1;
}

static void aurora_open_library(lua_State *L, const char *name,
                                lua_CFunction open_fn) {
  luaL_requiref(L, name, open_fn, 1);
  lua_pop(L, 1);
}

static void aurora_remove_global(lua_State *L, const char *name) {
  lua_pushnil(L);
  lua_setglobal(L, name);
}

#ifdef AURORA_LUA_NATIVE
/* The platform bridge owns the trusted host callback context. Lua never sees it. */
static int aurora_host_dispatch(intptr_t state, int operation);
static int aurora_host_index(intptr_t state, int interface_id);
static int aurora_host_newindex(intptr_t state, int interface_id);
static void aurora_host_retain_handle(intptr_t state, int handle_id);
static void aurora_host_release_handle(intptr_t state, int handle_id);
static void aurora_lua_set_native_host(intptr_t state, void *host) {
  aurora_sandbox((lua_State *)(uintptr_t)state)->native_host = host;
}
static void *aurora_lua_native_host(lua_State *L) {
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  return sandbox ? sandbox->native_host : NULL;
}
#else
EM_JS(int, aurora_host_dispatch, (int state, int operation), {
  var dispatch = Module['auroraWebDispatch'];
  if (typeof dispatch !== 'function') {
    var missing = stringToNewUTF8('Aurora Lua host binding is unavailable');
    Module['_lua_pushstring'](state, missing);
    Module['_free'](missing);
    return -1;
  }
  try {
    return dispatch(state, operation) | 0;
  } catch (error) {
    var message = String(error && error.message ? error.message : error);
    var pointer = stringToNewUTF8(message);
    Module['_lua_pushstring'](state, pointer);
    Module['_free'](pointer);
    return -1;
  }
});

EM_JS(int, aurora_host_index, (int state, int interface_id), {
  var dispatch = Module['auroraWebIndex'];
  if (typeof dispatch !== 'function') {
    var missing = stringToNewUTF8('Aurora Lua interface binding is unavailable');
    Module['_lua_pushstring'](state, missing);
    Module['_free'](missing);
    return -1;
  }
  try {
    return dispatch(state, interface_id) | 0;
  } catch (error) {
    var message = String(error && error.message ? error.message : error);
    var pointer = stringToNewUTF8(message);
    Module['_lua_pushstring'](state, pointer);
    Module['_free'](pointer);
    return -1;
  }
});

EM_JS(int, aurora_host_newindex, (int state, int interface_id), {
  var dispatch = Module['auroraWebNewIndex'];
  if (typeof dispatch !== 'function') {
    var missing = stringToNewUTF8('Aurora Lua property binding is unavailable');
    Module['_lua_pushstring'](state, missing);
    Module['_free'](missing);
    return -1;
  }
  try {
    return dispatch(state, interface_id) | 0;
  } catch (error) {
    var message = String(error && error.message ? error.message : error);
    var pointer = stringToNewUTF8(message);
    Module['_lua_pushstring'](state, pointer);
    Module['_free'](pointer);
    return -1;
  }
});

EM_JS(void, aurora_host_retain_handle, (int state, int handle_id), {
  var retain = Module['auroraRetainHandle'];
  if (typeof retain === 'function') retain(state, handle_id);
});

EM_JS(void, aurora_host_release_handle, (int state, int handle_id), {
  var release = Module['auroraReleaseHandle'];
  if (typeof release === 'function') release(state, handle_id);
});

#endif

static int aurora_web_call(lua_State *L) {
  int operation = (int)lua_tointeger(L, lua_upvalueindex(1));
  int results = aurora_host_dispatch((intptr_t)(uintptr_t)L, operation);
  if (results < 0) return lua_error(L);
  return results;
}

static int aurora_index(lua_State *L) {
  int interface_id = (int)lua_tointeger(L, lua_upvalueindex(1));
  int results = aurora_host_index((intptr_t)(uintptr_t)L, interface_id);
  if (results < 0) return lua_error(L);
  return results;
}

static int aurora_newindex(lua_State *L) {
  int interface_id = (int)lua_tointeger(L, lua_upvalueindex(1));
  int results = aurora_host_newindex((intptr_t)(uintptr_t)L, interface_id);
  if (results < 0) return lua_error(L);
  return results;
}

static int aurora_gc(lua_State *L) {
  uint32_t *slot = (uint32_t *)lua_touserdata(L, 1);
  if (slot != NULL) {
    aurora_host_release_handle((intptr_t)(uintptr_t)L, (int)*slot);
  }
  return 0;
}

static int aurora_safe_tostring(lua_State *L) {
  luaL_tolstring(L, 1, NULL);
  return 1;
}

static int aurora_initialize_state(lua_State *L) {
  aurora_open_library(L, LUA_GNAME, luaopen_base);
  aurora_open_library(L, LUA_TABLIBNAME, luaopen_table);
  aurora_open_library(L, LUA_STRLIBNAME, luaopen_string);
  aurora_open_library(L, LUA_MATHLIBNAME, luaopen_math);
  aurora_open_library(L, LUA_UTF8LIBNAME, luaopen_utf8);
  aurora_open_library(L, LUA_COLIBNAME, luaopen_coroutine);

  aurora_remove_global(L, "print");
  aurora_remove_global(L, "load");
  aurora_remove_global(L, "loadfile");
  aurora_remove_global(L, "dofile");
  aurora_remove_global(L, "collectgarbage");

  lua_pushcfunction(L, aurora_budget_hit);
  lua_setglobal(L, "__aurora_budget_hit");

  /* Canonical wrappers are weak values: a live Lua reference preserves
     userdata identity, while wrappers unused by scripts can be collected. */
  lua_newtable(L);
  lua_newtable(L);
  lua_pushliteral(L, "v");
  lua_setfield(L, -2, "__mode");
  lua_setmetatable(L, -2);
  lua_setfield(L, LUA_REGISTRYINDEX, AURORA_OBJECTS_REGISTRY_KEY);

  lua_sethook(L, aurora_instruction_hook, LUA_MASKCOUNT,
              AURORA_HOOK_GRANULARITY);
  return 0;
}

EMSCRIPTEN_KEEPALIVE intptr_t aurora_lua_create(void) {
  AuroraLuaSandbox *sandbox = (AuroraLuaSandbox *)calloc(1, sizeof(*sandbox));
  if (sandbox == NULL) return 0;
  sandbox->bytes_limit = AURORA_MEMORY_LIMIT;
  sandbox->budget.instructions_remaining = AURORA_INSTRUCTION_LIMIT;
  sandbox->budget.instruction_limit_hit = 0;

  lua_State *L = lua_newstate(aurora_quota_allocator, sandbox);
  if (L == NULL) {
    free(sandbox);
    return 0;
  }
  *(AuroraLuaBudget **)lua_getextraspace(L) = &sandbox->budget;

  /* A failed initialization (including native host OOM) must not panic. */
  lua_pushcfunction(L, aurora_initialize_state);
  if (lua_pcall(L, 0, 0, 0) != LUA_OK) {
    lua_close(L);
    free(sandbox);
    return 0;
  }
  return (intptr_t)(uintptr_t)L;
}

EMSCRIPTEN_KEEPALIVE void aurora_lua_close(intptr_t state) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return;
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  lua_close(L);
  free(sandbox);
}

/* Host-only test hook: Lua pages cannot access this operation or collectgarbage. */
EMSCRIPTEN_KEEPALIVE int aurora_lua_force_gc(intptr_t state) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return LUA_ERRRUN;
  return lua_gc(L, LUA_GCCOLLECT, 0);
}

static int aurora_handle_cache_contains(lua_State *L, uint32_t handle_id) {
  int top = lua_gettop(L);
  lua_getfield(L, LUA_REGISTRYINDEX, AURORA_OBJECTS_REGISTRY_KEY);
  lua_rawgeti(L, -1, (lua_Integer)handle_id);
  int contains = !lua_isnil(L, -1);
  lua_settop(L, top);
  return contains;
}

/* Host-only test hook: stop after weak-cache clearing, before pending __gc calls. */
EMSCRIPTEN_KEEPALIVE int aurora_lua_begin_handle_gc_window(intptr_t state,
                                                            uint32_t handle_id) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL || handle_id == 0 ||
      !aurora_handle_cache_contains(L, handle_id)) return 0;

  /* A one-unit incremental step makes the weak-cache/finalizer boundary stable. */
  lua_gc(L, LUA_GCINC, 0, 1, 1);
  for (int step = 1; step <= 100000; step++) {
    lua_gc(L, LUA_GCSTEP, 0);
    if (!aurora_handle_cache_contains(L, handle_id)) {
      lua_gc(L, LUA_GCSTOP);
      return step;
    }
  }
  return 0;
}

/* Host-only test hook: finish the paused collection and restore Lua defaults. */
EMSCRIPTEN_KEEPALIVE int aurora_lua_finish_handle_gc_window(intptr_t state) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return LUA_ERRRUN;
  lua_gc(L, LUA_GCRESTART);
  int status = lua_gc(L, LUA_GCCOLLECT, 0);
  lua_gc(L, LUA_GCINC, 200, 100, 13);
  return status;
}

/* Capture the Lua call stack while it still exists, before a protected call
   unwinds it. This is host-only; the guest still has no debug library. */
static int aurora_traceback_handler(lua_State *L) {
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  if (lua_type(L, 1) != LUA_TSTRING ||
      (sandbox != NULL && sandbox->budget.instruction_limit_hit)) return 1;
  luaL_traceback(L, L, lua_tostring(L, 1), 1);
  return 1;
}

static int aurora_pcall_with_traceback(lua_State *L, int nargs, int nresults) {
  int function_index = lua_gettop(L) - nargs;
  if (!lua_checkstack(L, 1)) return lua_pcall(L, nargs, nresults, 0);
  lua_pushcfunction(L, aurora_traceback_handler);
  lua_insert(L, function_index);
  int status = lua_pcall(L, nargs, nresults, function_index);
  lua_remove(L, function_index);
  return status;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_execute(intptr_t state, const char *source,
                                             size_t source_length,
                                             const char *chunk_name) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return LUA_ERRRUN;
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  sandbox->budget.instructions_remaining = AURORA_INSTRUCTION_LIMIT;
  sandbox->budget.instruction_limit_hit = 0;
  lua_settop(L, 0);
  int status = luaL_loadbufferx(L, source, source_length, chunk_name, "t");
  if (status == LUA_OK) status = aurora_pcall_with_traceback(L, 0, 0);
  return status;
}

/* Compile a preloaded module as text on the active Lua stack. This helper does
   not execute code or read from a filesystem; the host must provide an
   explicitly registered source buffer. */
EMSCRIPTEN_KEEPALIVE int aurora_lua_load_module_source(
    intptr_t state, const char *source, size_t source_length,
    const char *chunk_name) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL || source == NULL || chunk_name == NULL) return LUA_ERRRUN;
  return luaL_loadbufferx(L, source, source_length, chunk_name, "t");
}

/* Return only the nearest non-Aurora Lua chunk name to the active host call.
   The page never receives the debug library or other stack inspection data. */
EMSCRIPTEN_KEEPALIVE int aurora_lua_push_caller_source(intptr_t state) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return 0;
  lua_Debug frame;
  for (int level = 1; lua_getstack(L, level, &frame); level++) {
    if (!lua_getinfo(L, "S", &frame) || frame.source == NULL) continue;
    const char *source = frame.source;
    if (source[0] == '@') source++;
    if (strncmp(source, "<aurora-", 8) == 0 || source[0] == '=' ||
        strcmp(source, "[C]") == 0) continue;
    lua_pushstring(L, frame.source);
    return 1;
  }
  lua_pushnil(L);
  return 1;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_pcall(intptr_t state, int argument_count,
                                           int result_count) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return LUA_ERRRUN;
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  sandbox->budget.instructions_remaining = AURORA_INSTRUCTION_LIMIT;
  sandbox->budget.instruction_limit_hit = 0;
  return aurora_pcall_with_traceback(L, argument_count, result_count);
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_register_interface(intptr_t state,
                                                       const char *name,
                                                       int interface_id) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return 0;
  if (luaL_newmetatable(L, name)) {
    lua_pushinteger(L, interface_id);
    lua_pushcclosure(L, aurora_index, 1);
    lua_setfield(L, -2, "__index");
    lua_pushinteger(L, interface_id);
    lua_pushcclosure(L, aurora_newindex, 1);
    lua_setfield(L, -2, "__newindex");
    lua_pushcfunction(L, aurora_gc);
    lua_setfield(L, -2, "__gc");
    lua_pushstring(L, name);
    lua_setfield(L, -2, "__name");
    lua_pushstring(L, name);
    lua_setfield(L, -2, "__metatable");
  }
  lua_pop(L, 1);
  return 1;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_push_method(intptr_t state, int operation) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return 0;
  lua_pushinteger(L, operation);
  lua_pushcclosure(L, aurora_web_call, 1);
  return 1;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_register_global(intptr_t state,
                                                    const char *name,
                                                    int operation) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return 0;
  aurora_lua_push_method(state, operation);
  lua_setglobal(L, name);

  /* Stop a repeating host timer when its callback exhausts the VM quota.
     Keep ordinary Lua errors repeatable, matching setInterval behavior. */
  if (strcmp(name, "clearInterval") == 0) {
    static const char interval_guard[] =
        "do\n"
        "  local raw_set_interval = setInterval\n"
        "  local raw_clear_interval = clearInterval\n"
        "  local raw_pcall = pcall\n"
        "  local raw_error = error\n"
        "  local budget_hit = __aurora_budget_hit\n"
        "  setInterval = function(callback, delay)\n"
        "    local interval_id\n"
        "    local guarded = function(...)\n"
        "      local ok, result = raw_pcall(callback, ...)\n"
        "      if budget_hit() then\n"
        "        raw_clear_interval(interval_id)\n"
        "        raw_error(result, 0)\n"
        "      end\n"
        "      if not ok then raw_error(result, 0) end\n"
        "    end\n"
        "    interval_id = raw_set_interval(guarded, delay)\n"
        "    return interval_id\n"
        "  end\n"
        "end\n";
    int status = luaL_loadbufferx(L, interval_guard, sizeof(interval_guard) - 1,
                                  "@<aurora-interval-budget-guard>", "t");
    if (status == LUA_OK) status = lua_pcall(L, 0, 0, 0);
    if (status != LUA_OK) {
      lua_pop(L, 1);
      return 0;
    }
  }
  return 1;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_register_table_method(intptr_t state,
                                                          int table_index,
                                                          const char *name,
                                                          int operation) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return 0;
  table_index = lua_absindex(L, table_index);
  aurora_lua_push_method(state, operation);
  lua_setfield(L, table_index, name);
  return 1;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_push_object(intptr_t state,
                                                uint32_t handle_id,
                                                const char *interface_name) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return 0;

  lua_getfield(L, LUA_REGISTRYINDEX, AURORA_OBJECTS_REGISTRY_KEY);
  int object_table = lua_gettop(L);
  lua_rawgeti(L, object_table, (lua_Integer)handle_id);
  if (!lua_isnil(L, -1)) {
    /* Replace the weak table slot with the cached userdata and drop the copy. */
    lua_copy(L, -1, object_table);
    lua_settop(L, -2);
    return 1;
  }
  lua_pop(L, 1);

  uint32_t *slot = (uint32_t *)lua_newuserdatauv(L, sizeof(uint32_t), 0);
  *slot = handle_id;
  lua_getfield(L, LUA_REGISTRYINDEX, interface_name);
  if (lua_isnil(L, -1)) {
    lua_pop(L, 2);
    return 0;
  }
  lua_setmetatable(L, -2);
  aurora_host_retain_handle(state, (int)handle_id);

  lua_pushvalue(L, -1);
  lua_rawseti(L, object_table, (lua_Integer)handle_id);
  lua_copy(L, -1, object_table);
  lua_settop(L, -2);
  return 1;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_reference(intptr_t state, int index) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return LUA_NOREF;
  lua_pushvalue(L, index);
  return luaL_ref(L, LUA_REGISTRYINDEX);
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_push_reference(intptr_t state, int reference) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return LUA_TNIL;
  return lua_rawgeti(L, LUA_REGISTRYINDEX, reference);
}

EMSCRIPTEN_KEEPALIVE void aurora_lua_unref(intptr_t state, int reference) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L != NULL && reference >= 0) luaL_unref(L, LUA_REGISTRYINDEX, reference);
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_registry_index(void) {
  return LUA_REGISTRYINDEX;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_instruction_limit(void) {
  return AURORA_INSTRUCTION_LIMIT;
}

EMSCRIPTEN_KEEPALIVE size_t aurora_lua_memory_remaining(intptr_t state) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return 0;
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  if (sandbox == NULL || sandbox->bytes_used >= sandbox->bytes_limit) return 0;
  return sandbox->bytes_limit - sandbox->bytes_used;
}

static int aurora_coroutine_traceback(lua_State *L) {
  lua_State *thread = (lua_State *)lua_touserdata(L, 1);
  luaL_traceback(L, thread, lua_tostring(thread, -1), 0);
  return 1;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_resume(intptr_t thread, intptr_t from,
                                            int argument_count,
                                            int *result_count) {
  lua_State *L = (lua_State *)(uintptr_t)thread;
  if (L == NULL) return LUA_ERRRUN;
  AuroraLuaSandbox *sandbox = aurora_sandbox(L);
  sandbox->budget.instructions_remaining = AURORA_INSTRUCTION_LIMIT;
  sandbox->budget.instruction_limit_hit = 0;
  lua_State *caller = (lua_State *)(uintptr_t)from;
  int status = lua_resume(L, caller, argument_count, result_count);
  if (status == LUA_ERRRUN && !sandbox->budget.instruction_limit_hit &&
      caller != NULL && caller != L && lua_type(L, -1) == LUA_TSTRING &&
      lua_checkstack(caller, 2) && lua_checkstack(L, 1)) {
    int top = lua_gettop(caller);
    lua_pushcfunction(caller, aurora_coroutine_traceback);
    lua_pushlightuserdata(caller, L);
    if (lua_pcall(caller, 1, 1, 0) == LUA_OK) {
      lua_xmove(caller, L, 1);
      lua_replace(L, -2);
    }
    lua_settop(caller, top);
  }
  return status;
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_close_thread(intptr_t thread, intptr_t from) {
  lua_State *L = (lua_State *)(uintptr_t)thread;
  if (L == NULL) return LUA_ERRRUN;
  return lua_closethread(L, (lua_State *)(uintptr_t)from);
}

EMSCRIPTEN_KEEPALIVE int aurora_lua_tostring(intptr_t state, int index) {
  lua_State *L = (lua_State *)(uintptr_t)state;
  if (L == NULL) return LUA_ERRRUN;
  index = lua_absindex(L, index);
  lua_pushcfunction(L, aurora_safe_tostring);
  lua_pushvalue(L, index);
  return lua_pcall(L, 1, 1, 0);
}
