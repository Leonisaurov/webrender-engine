/* Isolated JS-1D portability experiment. Never linked into Aurora production. */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "quickjs.h"

typedef uint32_t abi_ref;
typedef enum { ABI_UNDEFINED, ABI_NULL, ABI_BOOLEAN, ABI_NUMBER, ABI_STRING,
  ABI_BIGINT, ABI_BUFFER, ABI_FUNCTION, ABI_OBJECT, ABI_EXCEPTION } abi_tag;
typedef struct { JSRuntime *rt; JSContext *ctx; uint32_t generation; int active; } abi_context;
typedef struct { abi_context *owner; JSValue value; uint32_t generation; int live; } abi_slot;
static abi_context contexts[8];
static abi_slot slots[256];
static uint32_t next_generation = 1;
static int callback_count;

static abi_ref put(abi_context *c, JSValue v) {
  for (uint32_t i = 1; i < 256; i++) if (!slots[i].live) {
    slots[i] = (abi_slot){c, v, c->generation, 1}; return i;
  }
  JS_FreeValue(c->ctx, v); return 0;
}
static abi_slot *lookup(abi_context *c, abi_ref r) {
  if (!r || r >= 256 || !slots[r].live || slots[r].owner != c || slots[r].generation != c->generation || !c->active) return NULL;
  return &slots[r];
}
static JSValue host_callback(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  (void)this_val; callback_count++;
  double a = 0, b = 0;
  if (argc > 0) JS_ToFloat64(ctx, &a, argv[0]);
  if (argc > 1) JS_ToFloat64(ctx, &b, argv[1]);
  return JS_NewFloat64(ctx, a + b);
}
static abi_context *abi_create(void) {
  for (size_t i = 0; i < 8; i++) if (!contexts[i].active) {
    abi_context *c = &contexts[i]; c->rt = JS_NewRuntime(); if (!c->rt) return NULL;
    c->ctx = JS_NewContext(c->rt); if (!c->ctx) { JS_FreeRuntime(c->rt); return NULL; }
    c->generation = next_generation++; c->active = 1; callback_count = 0; return c;
  } return NULL;
}
static abi_ref abi_eval(abi_context *c, const char *src, size_t len, int module) {
  if (!c || !c->active || !src || len > 65536) return 0;
  JSValue v = JS_Eval(c->ctx, src, len, "abi-poc.js", JS_EVAL_TYPE_GLOBAL | (module ? JS_EVAL_FLAG_COMPILE_ONLY : 0));
  if (JS_IsException(v)) return put(c, v);
  return put(c, v);
}
static abi_tag abi_type(abi_context *c, abi_ref r) {
  abi_slot *s = lookup(c, r); if (!s) return ABI_EXCEPTION;
  JSValueConst v = s->value;
  if (JS_IsUndefined(v)) return ABI_UNDEFINED; if (JS_IsNull(v)) return ABI_NULL;
  if (JS_IsBool(v)) return ABI_BOOLEAN; if (JS_IsNumber(v)) return ABI_NUMBER;
  if (JS_IsString(v)) return ABI_STRING;
#ifdef QJS_NG
  if (JS_IsBigInt(v)) return ABI_BIGINT;
#else
  if (JS_IsBigInt(c->ctx, v)) return ABI_BIGINT;
#endif
  size_t buffer_length = 0;
  if (JS_GetArrayBuffer(c->ctx, &buffer_length, v)) return ABI_BUFFER;
  if (JS_IsFunction(c->ctx, v)) return ABI_FUNCTION; return ABI_OBJECT;
}
static int abi_release(abi_context *c, abi_ref r) {
  abi_slot *s = lookup(c, r); if (!s) return 0;
  JS_FreeValue(c->ctx, s->value); memset(s, 0, sizeof(*s)); return 1;
}
static abi_ref abi_call(abi_context *c, abi_ref fn, const double *numbers, int count) {
  abi_slot *s = lookup(c, fn); if (!s || abi_type(c, fn) != ABI_FUNCTION || count < 0 || count > 16) return 0;
  JSValue args[16]; for (int i = 0; i < count; i++) args[i] = JS_NewFloat64(c->ctx, numbers[i]);
  return put(c, JS_Call(c->ctx, s->value, JS_UNDEFINED, count, (JSValueConst *)args));
}
static int abi_copy_buffer(abi_context *c, abi_ref r, uint8_t *out, size_t capacity, size_t *written) {
  abi_slot *s = lookup(c, r); if (!s) return 0;
  size_t length = 0; uint8_t *bytes = JS_GetArrayBuffer(c->ctx, &length, s->value);
  if (!bytes || length > capacity) return 0;
  memcpy(out, bytes, length); *written = length; return 1;
}
static int drain_jobs(abi_context *c) {
  int count = 0, rc; JSContext *job_ctx = NULL;
  while ((rc = JS_ExecutePendingJob(c->rt, &job_ctx)) > 0 && count < 128) count++;
  return rc < 0 ? -1 : count;
}
static void abi_destroy(abi_context *c) {
  if (!c || !c->active) return;
  for (size_t i = 1; i < 256; i++) if (slots[i].live && slots[i].owner == c) {
    JS_FreeValue(c->ctx, slots[i].value); memset(&slots[i], 0, sizeof(slots[i]));
  }
  c->active = 0; JS_FreeContext(c->ctx); JS_FreeRuntime(c->rt); c->ctx = NULL; c->rt = NULL;
}
int main(void) {
  abi_context *a = abi_create(), *b = abi_create(); assert(a && b);
  abi_ref v = abi_eval(a, "undefined", 9, 0); assert(abi_type(a, v) == ABI_UNDEFINED);
  abi_ref n = abi_eval(a, "-0", 2, 0); assert(abi_type(a, n) == ABI_NUMBER);
  JSValue fn = JS_NewCFunction(a->ctx, host_callback, "hostCallback", 2);
  abi_ref callback = put(a, JS_DupValue(a->ctx, fn));
  JSValue global = JS_GetGlobalObject(a->ctx); JS_SetPropertyStr(a->ctx, global, "hostCallback", fn); JS_FreeValue(a->ctx, global);
  const double values[] = {4, 5}; abi_ref called = abi_call(a, callback, values, 2);
  assert(abi_type(a, called) == ABI_NUMBER && callback_count == 1);
  const char *buffer_source = "new Uint8Array([7,8,9]).buffer";
  abi_ref bytes = abi_eval(a, buffer_source, strlen(buffer_source), 0); uint8_t copied[3] = {0}; size_t written = 0;
  assert(abi_type(a, bytes) == ABI_BUFFER && abi_copy_buffer(a, bytes, copied, sizeof(copied), &written));
  assert(written == 3 && copied[0] == 7 && copied[2] == 9);
  abi_ref thrown = abi_eval(a, "throw new TypeError('poc')", 25, 0); assert(JS_IsException(slots[thrown].value));
  JSValue ex = JS_GetException(a->ctx);
#ifdef QJS_NG
  assert(JS_IsError(ex));
#else
  assert(JS_IsError(a->ctx, ex));
#endif
  JS_FreeValue(a->ctx, ex);
  const char *job_source = "globalThis.job=0;Promise.resolve().then(()=>job=1)";
  abi_ref job = abi_eval(a, job_source, strlen(job_source), 0); assert(abi_type(a, job) == ABI_OBJECT); assert(drain_jobs(a) >= 1);
  assert(abi_release(a, v)); assert(!abi_release(b, n)); assert(abi_type(a, v) == ABI_EXCEPTION);
  global = JS_GetGlobalObject(a->ctx); JS_SetPropertyStr(a->ctx, global, "hostCallback", JS_UNDEFINED); JS_FreeValue(a->ctx, global);
  assert(abi_release(a, callback));
  abi_ref old = n; abi_destroy(a); assert(!abi_release(a, old)); abi_destroy(b);
  puts("JS1D_ABI_POC_OK tagged-values bounded-buffer callback invoke/release exception jobs wrong-owner stale-ref disposal");
  return 0;
}
