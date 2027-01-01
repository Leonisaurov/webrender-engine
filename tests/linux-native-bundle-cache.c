#include <glib.h>
#include <quickjs.h>
#include <string.h>
#include "../linux/native/bundle_cache.h"

static JSRuntime *runtime(void) { return JS_NewRuntime(); }
static gboolean evaluate(AuroraBundleCache *cache, const char *source,
        gboolean use_bytecode, gboolean *used_bytecode, int expected) {
    JSRuntime *rt = runtime();
    JSContext *ctx = JS_NewContext(rt);
    JSValue v = aurora_bundle_eval(cache, ctx, source, strlen(source), use_bytecode, used_bytecode);
    gboolean ok = !JS_IsException(v);
    JS_FreeValue(ctx, v);
    JSValue global = JS_GetGlobalObject(ctx);
    JSValue boot = JS_GetPropertyStr(ctx, global, "boot");
    int32_t got = -1;
    ok = ok && !JS_ToInt32(ctx, &got, boot) && got == expected;
    JS_FreeValue(ctx, boot);
    JS_FreeValue(ctx, global);
    JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    return ok;
}

int main(void) {
    const char *source = "globalThis.boot = (globalThis.boot || 0) + 1;";
    const char *other = "globalThis.boot = 9;";
    AuroraBundleCache cache = {0};
    JSRuntime *compile_rt = runtime();
    JSContext *compile_ctx = JS_NewContext(compile_rt);
    g_assert_true(aurora_bundle_cache_compile(&cache, compile_rt, compile_ctx, source, strlen(source)));
    JS_FreeContext(compile_ctx);
    JS_FreeRuntime(compile_rt);

    gboolean used = FALSE;
    g_assert_true(evaluate(&cache, source, TRUE, &used, 1));
    g_assert_true(used);
    g_assert_true(aurora_bundle_cache_valid(&cache, source, strlen(source)));
    g_assert_true(evaluate(&cache, source, TRUE, &used, 1));
    g_assert_true(used); /* each page context starts without the prior page's global */

    g_assert_true(evaluate(&cache, other, TRUE, &used, 9));
    g_assert_false(used); /* source digest mismatch falls back */
    g_assert_true(evaluate(&cache, source, FALSE, &used, 1));
    g_assert_false(used); /* source-mode comparison path */

    g_free(cache.bytecode_digest);
    cache.bytecode_digest = g_strdup("corrupt");
    g_assert_true(evaluate(&cache, source, TRUE, &used, 1));
    g_assert_false(used); /* corrupted artifact fails its digest and falls back */

    /* Simulate a cache with matching metadata but malformed serialized bytes. */
    gsize n = 0;
    const guint8 *old = g_bytes_get_data(cache.bytecode, &n);
    guint8 *bad = g_memdup2(old, n);
    bad[0] ^= 0xff;
    g_bytes_unref(cache.bytecode);
    cache.bytecode = g_bytes_new_take(bad, n);
    g_free(cache.bytecode_digest);
    cache.bytecode_digest = aurora_bundle_digest(bad, n);
    g_assert_true(evaluate(&cache, source, TRUE, &used, 1));
    g_assert_false(used); /* QuickJS rejects corrupt bytes; source fallback succeeds */

    g_free(cache.build_id);
    cache.build_id = g_strdup("wrong-quickjs-build");
    g_assert_true(evaluate(&cache, source, TRUE, &used, 1));
    g_assert_false(used);
    aurora_bundle_cache_clear(&cache);
    g_print("LINUX_BUNDLE_CACHE_OK trusted-bytecode fresh-context digest-mismatch corrupt-bytecode build-mismatch source-fallback\n");
    return 0;
}
