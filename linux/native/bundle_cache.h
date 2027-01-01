#ifndef AURORA_BUNDLE_CACHE_H
#define AURORA_BUNDLE_CACHE_H

#include <glib.h>
#include <quickjs.h>
#include <string.h>

/* This cache is deliberately process-local. Its bytecode is generated from the
 * packaged source by this exact QuickJS build and is never read from disk or
 * accepted from a page, network response, or update manifest. */
typedef struct {
    GBytes *bytecode;
    char *source_digest;
    char *bytecode_digest;
    char *build_id;
} AuroraBundleCache;

#define AURORA_QJS_BUILD_ID "quickjs-ng-6ec23107805f2bec02cd06d70eceee037c6095b9;ptr=" G_STRINGIFY(__SIZEOF_POINTER__) ";endian=" G_STRINGIFY(__BYTE_ORDER__) ";compiler=" __VERSION__

static inline char *aurora_bundle_digest(const void *data, gsize len) {
    return g_compute_checksum_for_data(G_CHECKSUM_SHA256, data, len);
}

static inline void aurora_bundle_cache_clear(AuroraBundleCache *cache) {
    if (!cache) return;
    g_clear_pointer(&cache->bytecode, g_bytes_unref);
    g_clear_pointer(&cache->source_digest, g_free);
    g_clear_pointer(&cache->bytecode_digest, g_free);
    g_clear_pointer(&cache->build_id, g_free);
}

static inline gboolean aurora_bundle_cache_compile(AuroraBundleCache *cache,
        JSRuntime *rt, JSContext *ctx, const char *source, size_t source_len) {
    JSValue compiled = JS_Eval(ctx, source, source_len, "aurora-engine.js",
        JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_COMPILE_ONLY);
    if (JS_IsException(compiled)) {
        JSValue exception = JS_GetException(ctx);
        JS_FreeValue(ctx, exception);
        return FALSE;
    }
    size_t bytecode_len = 0;
    uint8_t *serialized = JS_WriteObject(ctx, &bytecode_len, compiled,
        JS_WRITE_OBJ_BYTECODE);
    JS_FreeValue(ctx, compiled);
    if (!serialized || !bytecode_len) {
        js_free(ctx, serialized);
        return FALSE;
    }
    aurora_bundle_cache_clear(cache);
    /* JS_WriteObject storage must be released through QuickJS's allocator. */
    cache->bytecode = g_bytes_new(serialized, bytecode_len);
    js_free(ctx, serialized);
    cache->source_digest = aurora_bundle_digest(source, source_len);
    gsize n = 0;
    const void *bytes = g_bytes_get_data(cache->bytecode, &n);
    cache->bytecode_digest = aurora_bundle_digest(bytes, n);
    cache->build_id = g_strdup(AURORA_QJS_BUILD_ID);
    (void)rt;
    return TRUE;
}

static inline gboolean aurora_bundle_cache_valid(const AuroraBundleCache *cache,
        const char *source, size_t source_len) {
    if (!cache || !cache->bytecode || !cache->source_digest ||
        !cache->bytecode_digest || !cache->build_id ||
        strcmp(cache->build_id, AURORA_QJS_BUILD_ID)) return FALSE;
    char *source_digest = aurora_bundle_digest(source, source_len);
    gboolean source_ok = !strcmp(source_digest, cache->source_digest);
    g_free(source_digest);
    if (!source_ok) return FALSE;
    gsize n = 0;
    const void *bytes = g_bytes_get_data(cache->bytecode, &n);
    char *bytecode_digest = aurora_bundle_digest(bytes, n);
    gboolean bytecode_ok = !strcmp(bytecode_digest, cache->bytecode_digest);
    g_free(bytecode_digest);
    return bytecode_ok;
}

/* Always returns an evaluated result. If the in-memory trusted artifact fails
 * validation or deserialization, it is discarded and the authenticated source
 * is compiled/evaluated in the page's own fresh context. */
static inline JSValue aurora_bundle_eval(AuroraBundleCache *cache, JSContext *ctx,
        const char *source, size_t source_len, gboolean use_bytecode,
        gboolean *used_bytecode) {
    if (used_bytecode) *used_bytecode = FALSE;
    if (use_bytecode && aurora_bundle_cache_valid(cache, source, source_len)) {
        gsize n = 0;
        const uint8_t *bytes = g_bytes_get_data(cache->bytecode, &n);
        /* QuickJS deserialization is given a private copy so a page runtime
         * can never mutate the process cache shared by later fresh contexts. */
        uint8_t *copy = g_memdup2(bytes, n);
        JSValue object = JS_ReadObject(ctx, copy, n, JS_READ_OBJ_BYTECODE);
        g_free(copy);
        if (!JS_IsException(object)) {
            JSValue result = JS_EvalFunction(ctx, object);
            if (!JS_IsException(result)) {
                if (used_bytecode) *used_bytecode = TRUE;
                return result;
            }
            JSValue exception = JS_GetException(ctx);
            JS_FreeValue(ctx, exception);
        } else {
            JSValue exception = JS_GetException(ctx);
            JS_FreeValue(ctx, exception);
        }
    }
    return JS_Eval(ctx, source, source_len, "aurora-engine.js", JS_EVAL_TYPE_GLOBAL);
}

#endif
