/* Host-only smoke for the native QuickJS/Lua 5.4 bridge.
 * Uses the official native VM, not Wasm, and exercises its actual C ABI. */
#include "quickjs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int aurora_install_native_lua(JSContext *ctx, JSValueConst global);
#ifdef AURORA_NATIVE_LUA_TEST
int aurora_native_lua_test_tagged_handles(JSContext *ctx);
#endif

static const char program[] =
"const assert = (value, message) => { if (!value) throw Error(message); };\n"
"const bytes = source => Uint8Array.from([...source].map(ch => ch.charCodeAt(0))).buffer;\n"
"let module, retains = 0, releases = 0, title = 'native', callbackStates = [];\n"
"const callbacks = {\n"
"  auroraWebDispatch(state, op) {\n"
"    if (op === 2) throw Error('native host error'); callbackStates.push(state); assert(Number.isSafeInteger(state) && state>0,'opaque callback token');\n"
"    assert(module._lua_tointegerx(state, 1, 0) === 9223372036854775807n, 'integer ABI');\n"
"    module._lua_pushinteger(state, 13n); return 1;\n"
"  },\n"
"  auroraWebIndex(state, op) {\n"
"    assert(op === 1 && module._aurora_lua_handle_id(state, 1) === 7, 'DOM handle ABI');\n"
"    module._aurora_lua_push_bytes(state, bytes(title)); return 1;\n"
"  },\n"
"  auroraWebNewIndex(state, op) {\n"
"    title = String.fromCharCode(...new Uint8Array(module._aurora_lua_read_bytes(state, 3, 100)));\n"
"    return 0;\n"
"  },\n"
"  auroraRetainHandle(state, id) { assert(id === 7, 'retain id'); retains++; },\n"
"  auroraReleaseHandle(state, id) { assert(id === 7, 'release id'); releases++; },\n"
"};\n"
"module = __auroraNativeLuaModule(callbacks);\n"
"const L = module._aurora_lua_create(); assert(L === 1, 'opaque native state ID');\n"
"assert(module._aurora_lua_register_interface(L, 'Element', 1), 'element interface');\n"
"assert(module._aurora_lua_push_object(L, 7, 'Element'), 'element wrapper');\n"
"module._lua_setglobal(L, 'element');\n"
"module._aurora_lua_push_object(L, 7, 'Element'); module._lua_setglobal(L, 'same');\n"
"module._aurora_lua_register_global(L, 'hostCall', 1);\n"
"module._aurora_lua_register_global(L, 'hostFail', 2);\n"
"const run = source => module._aurora_lua_load_bytes(L, bytes(source), '@native-smoke.lua', 1);\n"
"const err = () => String.fromCharCode(...new Uint8Array(module._aurora_lua_read_bytes(L, -1, 4096)));\n"
"const status = run('assert(_VERSION == \"Lua 5.4\"); assert(os == nil and io == nil and debug == nil and loadfile == nil); assert(element == same); assert(element.textContent == \"native\"); element.textContent = \"updated\"; assert(element.textContent == \"updated\"); assert(hostCall(9223372036854775807) == 13); coroutine.wrap(function() assert(hostCall(9223372036854775807) == 13) end)(); local ok,e = pcall(hostFail); assert(not ok and tostring(e):find(\"native host error\",1,true))');\n"
"assert(status === 0, 'Lua host binding: ' + (status ? err() : '')); assert(title === 'updated' && retains === 1, 'identity and mutation');\n"
"let expiredCallback=false; try{module._lua_gettop(callbackStates[1]);}catch{expiredCallback=true;} assert(callbackStates[0]===L && expiredCallback,'transient coroutine token lifetime'); const T = module._lua_newthread(L); assert(T > L && T !== callbackStates[1], 'opaque coroutine ID'); const ref = module._aurora_lua_reference(L, -1); module._lua_settop(L, 0);\n"
"assert(module._aurora_lua_load_bytes(T, bytes('assert(hostCall(9223372036854775807) == 13); coroutine.yield(77); return 88'), '@task.lua', 0) === 0, 'thread load');\n"
"const first = module._aurora_lua_resume_native(T, L, 0); assert(first[0] === 1 && first[1] === 1 && module._lua_tointegerx(T, -1, 0) === 77n, 'coroutine yield');\n"
"module._lua_settop(T, 0); const second = module._aurora_lua_resume_native(T, L, 0); assert(second[0] === 0 && module._lua_tointegerx(T, -1, 0) === 88n, 'coroutine resume');\n"
"module._aurora_lua_unref(L, ref); assert(run('element=nil; same=nil') === 0, 'release source');\n"
"module._aurora_lua_force_gc(L); assert(releases === 1, 'userdata finalizer');\n"
"assert(run('local function f() error(\"fault\") end; f()') !== 0 && err().includes('native-smoke.lua') && err().includes('stack traceback'), 'native traceback');\n"
"assert(run('while true do end') !== 0 && err().includes('Lua instruction budget exceeded'), 'instruction budget');\n"
"assert(run('local s = string.rep(\"x\", 13*1024*1024)') !== 0, 'memory quota');\n"
"assert(run('assert(2+2==4)') === 0, 'runtime recovery after Lua errors');\n"
"module._aurora_lua_close(L); const reopened=module._aurora_lua_create(); assert(reopened > T, 'fresh nonreused state ID'); let stale=false; try{module._lua_gettop(L);}catch{stale=true;} assert(stale,'expired state rejected');\n"
"module = null; 1;\n";

int main(void) {
    JSRuntime *rt = JS_NewRuntime();
    JSContext *ctx = rt ? JS_NewContext(rt) : NULL;
    if (!ctx) return 1;
#ifdef AURORA_NATIVE_LUA_TEST
    if (!aurora_native_lua_test_tagged_handles(ctx)) {
        fprintf(stderr, "Synthetic tagged native Lua state/function identity roundtrip failed\n");
        JS_FreeContext(ctx); JS_FreeRuntime(rt); return 1;
    }
    puts("ANDROID_NATIVE_LUA_TAGGED_POINTER_OK");
#endif
    JS_SetMemoryLimit(rt, 32 * 1024 * 1024);
    JS_SetMaxStackSize(rt, 1024 * 1024);
    JSValue global = JS_GetGlobalObject(ctx);
    if (aurora_install_native_lua(ctx, global) < 0) {
        JS_FreeValue(ctx, global); JS_FreeContext(ctx); JS_FreeRuntime(rt); return 1;
    }
    JS_FreeValue(ctx, global);
    JSValue result = JS_Eval(ctx, program, sizeof(program)-1, "native-lua-host-smoke.js", JS_EVAL_TYPE_GLOBAL);
    int ok = !JS_IsException(result);
    if (!ok) {
        JSValue error = JS_GetException(ctx);
        const char *text = JS_ToCString(ctx, error);
        fprintf(stderr, "%s\n", text ? text : "native Lua host JS exception");
        if (text) JS_FreeCString(ctx, text);
        JSValue stack = JS_GetPropertyStr(ctx, error, "stack");
        const char *frames = JS_ToCString(ctx, stack);
        if (frames) { fprintf(stderr, "%s\n", frames); JS_FreeCString(ctx, frames); }
        JS_FreeValue(ctx, stack);
        JS_FreeValue(ctx, error);
    }
    JS_FreeValue(ctx, result);
    JS_RunGC(rt);
    JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    if (!ok) return 1;
    puts("ANDROID_NATIVE_LUA_HOST_ABI_OK");
    return 0;
}
