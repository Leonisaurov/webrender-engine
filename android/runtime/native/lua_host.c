/* Native Lua 5.4 adapter for the privileged Android QuickJS host.
 * The C sandbox and all JS DOM binding semantics are shared with WebAssembly.
 * No native bridge, pointers, or host callbacks are exposed to guest JavaScript.
 */
#include "quickjs.h"
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#define AURORA_LUA_NATIVE 1
#include "../../../src/engine/lua/wasm/aurora_lua.c"
/* Pinned official Lua internal protected-run API: prevent raw stack API
 * allocation failures from longjmp'ing across QuickJS's C/JS call frames. */
#include "ldo.h"

#define MAX_NATIVE_LUA_THREADS 256
#define MAX_NATIVE_TRANSFER (12u * 1024u * 1024u)

typedef struct ActiveLuaCall {
    lua_State *L;
    uint32_t id;
    struct ActiveLuaCall *previous;
} ActiveLuaCall;

typedef struct {
    lua_State *L;
    uint32_t id;
} NativeLuaThread;

typedef struct {
    JSContext *ctx;
    JSValue callbacks;
    lua_State *main;
    uint32_t main_id;
    uint32_t next_state_id;
    NativeLuaThread threads[MAX_NATIVE_LUA_THREADS];
    ActiveLuaCall *active;
    int calls;
} NativeLuaModule;


static intptr_t lua_address(lua_State *L) { return (intptr_t)(uintptr_t)L; }
/* Android AArch64 may return top-byte-tagged heap pointers. Never mask the
 * tag or send a raw address as a JS Number. State IDs are opaque, per-module,
 * monotonic and never reused; only the trusted native table retains pointers. */
static uint32_t next_state_id(NativeLuaModule *module) {
    if (module->next_state_id >= INT32_MAX) return 0;
    return ++module->next_state_id;
}
static uint32_t lookup_state_id(NativeLuaModule *module, lua_State *L) {
    if (!L || !module->main) return 0;
    if (L == module->main) return module->main_id;
    for (size_t i = 0; i < MAX_NATIVE_LUA_THREADS; i++)
        if (module->threads[i].L == L) return module->threads[i].id;
    for (ActiveLuaCall *call = module->active; call; call = call->previous)
        if (call->L == L) return call->id;
    return 0;
}
static lua_State *state_from_id(NativeLuaModule *module, uint32_t id) {
    if (!id || !module->main) return NULL;
    if (module->main_id == id) return module->main;
    for (size_t i = 0; i < MAX_NATIVE_LUA_THREADS; i++)
        if (module->threads[i].id == id) return module->threads[i].L;
    for (ActiveLuaCall *call = module->active; call; call = call->previous)
        if (call->id == id) return call->L;
    return NULL;
}
static lua_State *read_state(JSContext *ctx, NativeLuaModule *module, JSValueConst value) {
    // State IDs are always provided by this module, not page Lua.
    uint64_t id;
    if (!JS_IsNumber(value)) {
        JS_ThrowTypeError(ctx, "Invalid native Lua state token"); return NULL;
    }
    if (JS_ToIndex(ctx, &id, value) < 0) return NULL;
    lua_State *L = id <= INT32_MAX ? state_from_id(module, (uint32_t)id) : NULL;
    if (!L) JS_ThrowTypeError(ctx, "Unknown or expired native Lua state");
    return L;
}
static uint32_t remember_thread(NativeLuaModule *module, lua_State *thread) {
    size_t available = MAX_NATIVE_LUA_THREADS;
    for (size_t i = 0; i < MAX_NATIVE_LUA_THREADS; i++) {
        if (module->threads[i].L == thread) return module->threads[i].id;
        if (!module->threads[i].L && available == MAX_NATIVE_LUA_THREADS) available = i;
    }
    if (available == MAX_NATIVE_LUA_THREADS) return 0;
    uint32_t id = next_state_id(module);
    if (!id) return 0;
    module->threads[available] = (NativeLuaThread){ thread, id };
    return id;
}
static void forget_thread(NativeLuaModule *module, lua_State *thread) {
    if (!thread) return;
    for (size_t i = 0; i < MAX_NATIVE_LUA_THREADS; i++)
        if (module->threads[i].L == thread) module->threads[i] = (NativeLuaThread){NULL, 0};
}

/* Function identity remains an exact unsigned BigInt in the privileged
 * shared Lua runtime (never visible to a Lua or JavaScript guest). */
static JSValue function_identity(JSContext *ctx, const void *pointer) {
    return JS_NewBigUint64(ctx, (uint64_t)(uintptr_t)pointer);
}

#ifdef AURORA_NATIVE_LUA_TEST
/* Synthetic high-bit tags exercise the exact native map, not a dereference.
 * They also exercise the exact function BigInt boundary used by production. */
int aurora_native_lua_test_tagged_handles(JSContext *ctx) {
#if UINTPTR_MAX > UINT32_MAX
    uintptr_t main_bits = UINT64_C(0xab00000012345678);
    uintptr_t thread_bits = UINT64_C(0xcd00000012345678);
    lua_State *main = (lua_State *)main_bits;
    lua_State *thread = (lua_State *)thread_bits;
    NativeLuaModule fake = {0};
    fake.main = main;
    fake.main_id = next_state_id(&fake);
    uint32_t id = remember_thread(&fake, thread);
    if (!id || id == fake.main_id ||
        (uintptr_t)state_from_id(&fake, fake.main_id) != main_bits ||
        (uintptr_t)state_from_id(&fake, id) != thread_bits ||
        lookup_state_id(&fake, thread) != id) return 0;
    forget_thread(&fake, thread);
    if (state_from_id(&fake, id) || lookup_state_id(&fake, thread)) return 0;
    uint32_t next = remember_thread(&fake, thread);
    if (!next || next == id || (uintptr_t)state_from_id(&fake, next) != thread_bits) return 0;
    // Test transient coroutine IDs and reuse rejection without touching memory.
    lua_State *transient = (lua_State *)(uintptr_t)UINT64_C(0xef00000011223344);
    ActiveLuaCall active = { transient, next_state_id(&fake), NULL };
    fake.active = &active;
    if (state_from_id(&fake, active.id) != transient || lookup_state_id(&fake, transient) != active.id) return 0;
    fake.active = NULL;
    if (state_from_id(&fake, active.id)) return 0;
    JSValue identity = function_identity(ctx, thread);
    int64_t recovered = 0;
    int valid = JS_IsBigInt(identity) && JS_ToBigInt64(ctx, &recovered, identity) == 0 &&
        (uint64_t)recovered == (uint64_t)thread_bits;
    JS_FreeValue(ctx, identity);
    return valid;
#else
    (void)ctx;
    return 1; // Non-Android 32-bit host lacks top-byte tags.
#endif
}
#endif

/* JS exceptions are consumed before producing a Lua error. In particular,
 * no JS temporary or callback frame is live when lua_error may longjmp. */
static int invoke_host(lua_State *L, const char *name, int operation, int result_count) {
    NativeLuaModule *module = (NativeLuaModule *)aurora_lua_native_host(L);
    if (!module || !module->ctx) {
        if (result_count) return luaL_error(L, "Aurora Lua host binding is unavailable");
        return 0;
    }
    JSContext *ctx = module->ctx;
    uint32_t id = lookup_state_id(module, L);
    if (!id) id = next_state_id(module);
    if (!id) {
        if (result_count) return luaL_error(L, "Native Lua state token space exhausted");
        return 0;
    }
    ActiveLuaCall active = { L, id, module->active };
    module->active = &active;
    JSValue fn = JS_GetPropertyStr(ctx, module->callbacks, name);
    JSValue args[] = { JS_NewInt32(ctx, (int32_t)id), JS_NewInt32(ctx, operation) };
    JSValue result = JS_IsException(fn) || JS_IsException(args[0])
        ? JS_EXCEPTION : JS_Call(ctx, fn, JS_UNDEFINED, 2, args);
    JS_FreeValue(ctx, fn);
    JS_FreeValue(ctx, args[0]);
    JS_FreeValue(ctx, args[1]);
    int32_t count = 0;
    int failed = JS_IsException(result);
    if (!failed && result_count) failed = JS_ToInt32(ctx, &count, result) < 0;
    JS_FreeValue(ctx, result);
    char message[1024] = "Aurora native Lua host binding failed";
    if (failed) {
        JSValue exception = JS_GetException(ctx);
        const char *description = JS_ToCString(ctx, exception);
        if (description) {
            size_t n = strlen(description);
            if (n >= sizeof(message)) n = sizeof(message) - 1;
            memcpy(message, description, n);
            message[n] = '\0';
            JS_FreeCString(ctx, description);
        } else {
            JSValue conversion_error = JS_GetException(ctx);
            JS_FreeValue(ctx, conversion_error);
        }
        JS_FreeValue(ctx, exception);
    }
    module->active = active.previous;
    if (failed && result_count) return luaL_error(L, "%s", message);
    return count;
}

static int aurora_host_dispatch(intptr_t state, int operation) {
    return invoke_host((lua_State *)(uintptr_t)state, "auroraWebDispatch", operation, 1);
}
static int aurora_host_index(intptr_t state, int operation) {
    return invoke_host((lua_State *)(uintptr_t)state, "auroraWebIndex", operation, 1);
}
static int aurora_host_newindex(intptr_t state, int operation) {
    return invoke_host((lua_State *)(uintptr_t)state, "auroraWebNewIndex", operation, 1);
}
static void aurora_host_retain_handle(intptr_t state, int handle_id) {
    (void)invoke_host((lua_State *)(uintptr_t)state, "auroraRetainHandle", handle_id, 0);
}
static void aurora_host_release_handle(intptr_t state, int handle_id) {
    (void)invoke_host((lua_State *)(uintptr_t)state, "auroraReleaseHandle", handle_id, 0);
}

static void close_module_state(NativeLuaModule *module) {
    if (module->main) {
        /* Closing may run Lua finalizers; the TS owner has already disposed
         * all handles. Never run JS callbacks during QuickJS GC. */
        lua_State *L = module->main;
        module->main = NULL;
        module->main_id = 0;
        memset(module->threads, 0, sizeof(module->threads));
        aurora_lua_set_native_host(lua_address(L), NULL);
        aurora_lua_close(lua_address(L));
    }
}
static void native_lua_finalizer(JSRuntime *rt, JSValueConst obj) {
    NativeLuaModule *module = JS_GetOpaque(obj, JS_GetClassID(obj));
    if (!module) return;
    close_module_state(module);
    JS_FreeValueRT(rt, module->callbacks);
    free(module);
}
static void native_lua_mark(JSRuntime *rt, JSValueConst obj, JS_MarkFunc *mark) {
    NativeLuaModule *module = JS_GetOpaque(obj, JS_GetClassID(obj));
    if (module) JS_MarkValue(rt, module->callbacks, mark);
}

/* Methods mirror the shared runtime's ABI. 'S' and 'B' are direct C strings
 * and owned JS ArrayBuffers respectively, not addresses into a fake Wasm heap.
 * L is a verified state, P another verified state, J a 64-bit Lua integer. */
#define METHODS(X) \
 X(CREATE, "_aurora_lua_create", "") \
 X(CLOSE, "_aurora_lua_close", "L") \
 X(FORCE_GC, "_aurora_lua_force_gc", "L") \
 X(BEGIN_GC, "_aurora_lua_begin_handle_gc_window", "LI") \
 X(FINISH_GC, "_aurora_lua_finish_handle_gc_window", "L") \
 X(LOAD_BYTES, "_aurora_lua_load_bytes", "LBSI") \
 X(PUSH_CALLER, "_aurora_lua_push_caller_source", "L") \
 X(PCALL, "_aurora_lua_pcall", "LII") \
 X(REGISTER_INTERFACE, "_aurora_lua_register_interface", "LSI") \
 X(PUSH_METHOD, "_aurora_lua_push_method", "LI") \
 X(REGISTER_GLOBAL, "_aurora_lua_register_global", "LSI") \
 X(REGISTER_TABLE, "_aurora_lua_register_table_method", "LISI") \
 X(PUSH_OBJECT, "_aurora_lua_push_object", "LIS") \
 X(REFERENCE, "_aurora_lua_reference", "LI") \
 X(PUSH_REFERENCE, "_aurora_lua_push_reference", "LI") \
 X(UNREF, "_aurora_lua_unref", "LI") \
 X(REGISTRY_INDEX, "_aurora_lua_registry_index", "") \
 X(MEMORY_REMAINING, "_aurora_lua_memory_remaining", "L") \
 X(INSTRUCTION_LIMIT, "_aurora_lua_instruction_limit", "") \
 X(RESUME, "_aurora_lua_resume_native", "LPI") \
 X(CLOSE_THREAD, "_aurora_lua_close_thread", "LP") \
 X(TOSTRING, "_aurora_lua_tostring", "LI") \
 X(GETTOP, "_lua_gettop", "L") \
 X(SETTOP, "_lua_settop", "LI") \
 X(TYPE, "_lua_type", "LI") \
 X(ISINTEGER, "_lua_isinteger", "LI") \
 X(TOBOOLEAN, "_lua_toboolean", "LI") \
 X(TOINTEGER, "_lua_tointegerx", "LII") \
 X(TONUMBER, "_lua_tonumberx", "LII") \
 X(READ_BYTES, "_aurora_lua_read_bytes", "LII") \
 X(RAWLEN, "_lua_rawlen", "LI") \
 X(HANDLE_ID, "_aurora_lua_handle_id", "LI") \
 X(TOTHREAD, "_lua_tothread", "LI") \
 X(TOPOINTER, "_lua_topointer", "LI") \
 X(GETGLOBAL, "_lua_getglobal", "LS") \
 X(SETGLOBAL, "_lua_setglobal", "LS") \
 X(PUSHNIL, "_lua_pushnil", "L") \
 X(PUSHBOOLEAN, "_lua_pushboolean", "LI") \
 X(PUSHINTEGER, "_lua_pushinteger", "LJ") \
 X(PUSHNUMBER, "_lua_pushnumber", "LD") \
 X(PUSH_BYTES, "_aurora_lua_push_bytes", "LB") \
 X(PUSHVALUE, "_lua_pushvalue", "LI") \
 X(CREATETABLE, "_lua_createtable", "LII") \
 X(RAWSET, "_lua_rawset", "LI") \
 X(RAWSETI, "_lua_rawseti", "LIJ") \
 X(RAWGETI, "_lua_rawgeti", "LIJ") \
 X(GETFIELD, "_lua_getfield", "LIS") \
 X(SETFIELD, "_lua_setfield", "LIS") \
 X(RAWGET, "_lua_rawget", "LI") \
 X(NEWTHREAD, "_lua_newthread", "L") \
 X(XMOVE, "_lua_xmove", "LPI")

#define ENUM_ENTRY(op, name, signature) OP_##op,
typedef enum { METHODS(ENUM_ENTRY) OP_COUNT } LuaNativeOp;
#undef ENUM_ENTRY
typedef struct { const char *name; const char *signature; } NativeMethod;
#define METHOD_ENTRY(op, name, signature) { name, signature },
static const NativeMethod native_methods[] = { METHODS(METHOD_ENTRY) };
#undef METHOD_ENTRY

typedef struct {
    NativeLuaModule *module;
    LuaNativeOp op;
    lua_State *L;
    lua_State *other;
    int32_t ints[4];
    int64_t integer;
    double number;
    const char *strings[4];
    const uint8_t *bytes;
    size_t byte_length;
    JSValue result;
} NativeOperation;

/* Execute using a protected Lua API boundary. Allocating operations may throw
 * Lua errors, but they cannot unwind a live QuickJS call. */
static void perform_operation(lua_State *L, void *opaque) {
    NativeOperation *a = (NativeOperation *)opaque;
    JSContext *ctx = a->module->ctx;
    intptr_t state = lua_address(L);
    int i = a->ints[1], j = a->ints[2];
    if (!lua_checkstack(L, 32)) luaL_error(L, "Lua stack limit exceeded");
#define RETURN_INT(value) a->result = JS_NewInt64(ctx, (int64_t)(value)); return
    switch (a->op) {
        case OP_FORCE_GC: RETURN_INT(aurora_lua_force_gc(state));
        case OP_BEGIN_GC: RETURN_INT(aurora_lua_begin_handle_gc_window(state, (uint32_t)i));
        case OP_FINISH_GC: RETURN_INT(aurora_lua_finish_handle_gc_window(state));
        case OP_LOAD_BYTES:
            if (a->ints[3]) { RETURN_INT(aurora_lua_execute(state, (const char *)a->bytes, a->byte_length, a->strings[2])); }
            RETURN_INT(aurora_lua_load_module_source(state, (const char *)a->bytes, a->byte_length, a->strings[2]));
        case OP_PUSH_CALLER: RETURN_INT(aurora_lua_push_caller_source(state));
        case OP_PCALL: RETURN_INT(aurora_lua_pcall(state, i, j));
        case OP_REGISTER_INTERFACE: RETURN_INT(aurora_lua_register_interface(state, a->strings[1], j));
        case OP_PUSH_METHOD: RETURN_INT(aurora_lua_push_method(state, i));
        case OP_REGISTER_GLOBAL: RETURN_INT(aurora_lua_register_global(state, a->strings[1], j));
        case OP_REGISTER_TABLE: RETURN_INT(aurora_lua_register_table_method(state, i, a->strings[2], a->ints[3]));
        case OP_PUSH_OBJECT: RETURN_INT(aurora_lua_push_object(state, (uint32_t)i, a->strings[2]));
        case OP_REFERENCE: RETURN_INT(aurora_lua_reference(state, i));
        case OP_PUSH_REFERENCE: RETURN_INT(aurora_lua_push_reference(state, i));
        case OP_UNREF:
            if (i >= 0) {
                lua_rawgeti(L, LUA_REGISTRYINDEX, i);
                forget_thread(a->module, lua_tothread(L, -1));
                lua_pop(L, 1);
            }
            aurora_lua_unref(state, i); return;
        case OP_MEMORY_REMAINING: RETURN_INT(aurora_lua_memory_remaining(state));
        case OP_RESUME: {
            int count = 0;
            int status = aurora_lua_resume(state, lua_address(a->other), j, &count);
            JSValue pair = JS_NewArray(ctx);
            if (!JS_IsException(pair)) {
                if (JS_SetPropertyUint32(ctx, pair, 0, JS_NewInt32(ctx, status)) < 0 ||
                    JS_SetPropertyUint32(ctx, pair, 1, JS_NewInt32(ctx, count)) < 0) {
                    JS_FreeValue(ctx, pair); pair = JS_EXCEPTION;
                }
            }
            a->result = pair; return;
        }
        case OP_CLOSE_THREAD: {
            int status = aurora_lua_close_thread(state, lua_address(a->other));
            forget_thread(a->module, L);
            RETURN_INT(status);
        }
        case OP_TOSTRING: RETURN_INT(aurora_lua_tostring(state, i));
        case OP_GETTOP: RETURN_INT(lua_gettop(L));
        case OP_SETTOP: lua_settop(L, i); return;
        case OP_TYPE: RETURN_INT(lua_type(L, i));
        case OP_ISINTEGER: RETURN_INT(lua_isinteger(L, i));
        case OP_TOBOOLEAN: RETURN_INT(lua_toboolean(L, i));
        case OP_TOINTEGER: a->result = JS_NewBigInt64(ctx, (int64_t)lua_tointegerx(L, i, NULL)); return;
        case OP_TONUMBER: a->result = JS_NewFloat64(ctx, lua_tonumberx(L, i, NULL)); return;
        case OP_READ_BYTES: {
            size_t length = 0;
            const char *value = lua_tolstring(L, i, &length);
            if (!value) a->result = JS_NULL;
            else if (j < 0 || length > (size_t)j || length > MAX_NATIVE_TRANSFER)
                a->result = JS_ThrowRangeError(ctx, "Lua string exceeds its byte conversion limit");
            else a->result = JS_NewArrayBufferCopy(ctx, (const uint8_t *)value, length);
            return;
        }
        case OP_RAWLEN: RETURN_INT(lua_rawlen(L, i));
        case OP_HANDLE_ID: {
            uint32_t *handle = lua_touserdata(L, i);
            RETURN_INT(handle && lua_rawlen(L, i) == sizeof(*handle) ? *handle : 0);
        }
        case OP_TOTHREAD: RETURN_INT(lookup_state_id(a->module, lua_tothread(L, i)));
        case OP_TOPOINTER: a->result = function_identity(ctx, lua_topointer(L, i)); return;
        case OP_GETGLOBAL: RETURN_INT(lua_getglobal(L, a->strings[1]));
        case OP_SETGLOBAL: lua_setglobal(L, a->strings[1]); return;
        case OP_PUSHNIL: lua_pushnil(L); return;
        case OP_PUSHBOOLEAN: lua_pushboolean(L, i); return;
        case OP_PUSHINTEGER: lua_pushinteger(L, (lua_Integer)a->integer); return;
        case OP_PUSHNUMBER: lua_pushnumber(L, (lua_Number)a->number); return;
        case OP_PUSH_BYTES: lua_pushlstring(L, (const char *)a->bytes, a->byte_length); return;
        case OP_PUSHVALUE: lua_pushvalue(L, i); return;
        case OP_CREATETABLE: lua_createtable(L, i, j); return;
        case OP_RAWSET: lua_rawset(L, i); return;
        case OP_RAWSETI: lua_rawseti(L, i, (lua_Integer)a->integer); return;
        case OP_RAWGETI: RETURN_INT(lua_rawgeti(L, i, (lua_Integer)a->integer));
        case OP_GETFIELD: RETURN_INT(lua_getfield(L, i, a->strings[2]));
        case OP_SETFIELD: lua_setfield(L, i, a->strings[2]); return;
        case OP_RAWGET: RETURN_INT(lua_rawget(L, i));
        case OP_NEWTHREAD: {
            lua_State *thread = lua_newthread(L);
            uint32_t id = remember_thread(a->module, thread);
            if (!id) luaL_error(L, "Native Lua task limit exceeded");
            RETURN_INT(id);
        }
        case OP_XMOVE:
            if (j < 0 || !lua_checkstack(a->other, j)) luaL_error(L, "Lua coroutine stack limit exceeded");
            lua_xmove(L, a->other, j); return;
        default: a->result = JS_ThrowInternalError(ctx, "Unknown native Lua operation"); return;
    }
#undef RETURN_INT
}

static JSValue native_lua_operation(JSContext *ctx, JSValueConst this_val,
                                    int argc, JSValueConst *argv, int magic) {
    JSClassID class_id = (JSClassID)(magic / OP_COUNT);
    NativeLuaModule *module = JS_GetOpaque2(ctx, this_val, class_id);
    if (!module) return JS_EXCEPTION;
    LuaNativeOp op = (LuaNativeOp)(magic % OP_COUNT);
    const char *signature = native_methods[op].signature;
    if ((size_t)argc < strlen(signature)) return JS_ThrowTypeError(ctx, "Missing native Lua arguments");
    if (op == OP_CREATE) {
        if (module->main) return JS_ThrowTypeError(ctx, "Native Lua state is already initialized");
        uint32_t id = next_state_id(module);
        if (!id) return JS_ThrowRangeError(ctx, "Native Lua state token space exhausted");
        intptr_t state = aurora_lua_create();
        if (state) {
            module->main = (lua_State *)(uintptr_t)state;
            module->main_id = id;
            aurora_lua_set_native_host(state, module);
        }
        return JS_NewInt32(ctx, state ? (int32_t)id : 0);
    }
    if (op == OP_REGISTRY_INDEX) return JS_NewInt32(ctx, LUA_REGISTRYINDEX);
    if (op == OP_INSTRUCTION_LIMIT) return JS_NewInt32(ctx, aurora_lua_instruction_limit());

    NativeOperation a = { .module = module, .op = op, .result = JS_UNDEFINED };
    for (size_t n = 0; signature[n]; n++) {
        switch (signature[n]) {
            case 'L': a.L = read_state(ctx, module, argv[n]); if (!a.L) goto invalid; break;
            case 'P': a.other = read_state(ctx, module, argv[n]); if (!a.other) goto invalid; break;
            case 'I': if (JS_ToInt32(ctx, &a.ints[n], argv[n]) < 0) goto invalid; break;
            case 'J': if (JS_ToBigInt64(ctx, &a.integer, argv[n]) < 0) goto invalid; break;
            case 'D': if (JS_ToFloat64(ctx, &a.number, argv[n]) < 0) goto invalid; break;
            case 'S': {
                size_t length = 0;
                a.strings[n] = JS_ToCStringLen(ctx, &length, argv[n]);
                if (!a.strings[n]) goto invalid;
                if (length > MAX_NATIVE_TRANSFER || memchr(a.strings[n], 0, length)) {
                    JS_ThrowTypeError(ctx, "Invalid native Lua C string"); goto invalid;
                }
                break;
            }
            case 'B':
                if (!JS_IsArrayBuffer(argv[n])) { JS_ThrowTypeError(ctx, "Expected native Lua ArrayBuffer"); goto invalid; }
                a.bytes = JS_GetArrayBuffer(ctx, &a.byte_length, argv[n]);
                if (!a.bytes && a.byte_length != 0) goto invalid;
                if (a.byte_length > MAX_NATIVE_TRANSFER) {
                    JS_ThrowRangeError(ctx, "Native Lua transfer limit exceeded"); goto invalid;
                }
                if (!a.bytes && a.byte_length == 0) a.bytes = (const uint8_t *)"";
                break;
        }
    }
    if (op == OP_CLOSE) {
        if (a.L != module->main || module->calls)
            return JS_ThrowTypeError(ctx, "Cannot close a running native Lua state");
        close_module_state(module);
        return JS_UNDEFINED;
    }

    module->calls++;
    int top = lua_gettop(a.L);
    int status = luaD_rawrunprotected(a.L, perform_operation, &a);
    module->calls--;
    if (status != LUA_OK) {
        /* Restore the API frame on a memory/stack error. JS returns through
         * the Lua host callback normally before Lua's error path continues. */
        lua_settop(a.L, top);
        JS_FreeValue(ctx, a.result);
        a.result = JS_ThrowInternalError(ctx, "Native Lua stack operation failed (status %d)", status);
    }
    for (size_t n = 0; n < 4; n++) if (a.strings[n]) JS_FreeCString(ctx, a.strings[n]);
    return a.result;

invalid:
    for (size_t n = 0; n < 4; n++) if (a.strings[n]) JS_FreeCString(ctx, a.strings[n]);
    return JS_EXCEPTION;
}

static JSValue create_native_lua_module(JSContext *ctx, JSValueConst this_val,
                                        int argc, JSValueConst *argv, int magic) {
    (void)this_val;
    if (argc != 1 || !JS_IsObject(argv[0]))
        return JS_ThrowTypeError(ctx, "Native Lua module needs privileged binding callbacks");
    static const char *names[] = { "auroraWebDispatch", "auroraWebIndex", "auroraWebNewIndex",
                                  "auroraRetainHandle", "auroraReleaseHandle" };
    for (size_t i = 0; i < sizeof(names)/sizeof(names[0]); i++) {
        JSValue fn = JS_GetPropertyStr(ctx, argv[0], names[i]);
        int callable = JS_IsFunction(ctx, fn);
        int failed = JS_IsException(fn);
        JS_FreeValue(ctx, fn);
        if (failed) return JS_EXCEPTION;
        if (!callable) return JS_ThrowTypeError(ctx, "Missing native Lua binding callback");
    }
    JSValue object = JS_NewObjectClass(ctx, (JSClassID)magic);
    if (JS_IsException(object)) return object;
    NativeLuaModule *module = calloc(1, sizeof(*module));
    if (!module) { JS_FreeValue(ctx, object); return JS_ThrowOutOfMemory(ctx); }
    module->ctx = ctx;
    module->callbacks = JS_DupValue(ctx, argv[0]);
    if (JS_SetOpaque(object, module) < 0) {
        JS_FreeValue(ctx, module->callbacks); free(module); JS_FreeValue(ctx, object);
        return JS_ThrowInternalError(ctx, "Could not initialize native Lua module");
    }
    if (JS_SetPropertyStr(ctx, object, "native", JS_NewBool(ctx, 1)) < 0) goto fail;
    for (int i = 0; i < OP_COUNT; i++) {
        const NativeMethod *method = &native_methods[i];
        JSValue fn = JS_NewCFunctionMagic(ctx, native_lua_operation, method->name,
            (int)strlen(method->signature), JS_CFUNC_generic_magic, magic * OP_COUNT + i);
        if (JS_IsException(fn) || JS_SetPropertyStr(ctx, object, method->name, fn) < 0) goto fail;
    }
    return object;
fail:
    JS_FreeValue(ctx, object);
    return JS_EXCEPTION;
}

/* Install only on the renderer host context. Never call for a page guest. */
int aurora_install_native_lua(JSContext *ctx, JSValueConst global) {
    JSRuntime *rt = JS_GetRuntime(ctx);
    JSClassID class_id = 0;
    JS_NewClassID(rt, &class_id);
    if (class_id > INT32_MAX / OP_COUNT) return -1;
    JSClassDef definition = { .class_name = "AuroraNativeLuaModule",
        .finalizer = native_lua_finalizer, .gc_mark = native_lua_mark };
    if (JS_NewClass(rt, class_id, &definition) < 0) return -1;
    JSValue factory = JS_NewCFunctionMagic(ctx, create_native_lua_module,
        "__auroraNativeLuaModule", 1, JS_CFUNC_generic_magic, (int)class_id);
    if (JS_IsException(factory)) return -1;
    return JS_DefinePropertyValueStr(ctx, global, "__auroraNativeLuaModule", factory,
        JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE);
}
