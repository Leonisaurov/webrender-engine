#include "quickjs.h"
#include <assert.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>

static void compare(JSRuntime *rt) {
  JSMemoryUsage full;
  int64_t size,limit;
  JS_ComputeMemoryUsage(rt,&full);
  JS_AuroraAllocatorUsage(rt,&size,&limit);
  assert(size==full.malloc_size && limit==full.malloc_limit);
  if(limit>0) {
    size_t threshold=((size_t)limit*3)/5;
    assert(((size_t)size>=threshold)==((size_t)full.malloc_size>=threshold));
    assert(size<=limit);
  }
}

static JSValue eval(JSContext *ctx,const char *source) {
  return JS_Eval(ctx,source,strlen(source),"<allocator-accessor>",JS_EVAL_TYPE_GLOBAL);
}
static void eval_ok(JSContext *ctx,const char *source) {
  JSValue v=eval(ctx,source);
  if(JS_IsException(v)) {
    JSValue e=JS_GetException(ctx);
    const char *message=JS_ToCString(ctx,e);
    fprintf(stderr,"Unexpected allocator fixture exception: %s\n",message?message:"unknown");
    JS_FreeCString(ctx,message);JS_FreeValue(ctx,e);
    assert(0);
  }
  JS_FreeValue(ctx,v);
}
int main(void) {
  const size_t limit=2u*1024u*1024u;
  JSRuntime *rt=JS_NewRuntime();assert(rt);
  JS_SetMemoryLimit(rt,limit);
  JS_SetGCThreshold(rt,(limit*3)/5);
  compare(rt);
  JSContext *ctx=JS_NewContext(rt);assert(ctx);
  compare(rt);
  for(int cycle=0;cycle<24;cycle++) {
    eval_ok(ctx,"globalThis.keep=Array.from({length:1200},(_,i)=>({i,s:'fixture-'+i,arr:[i,i+1,i+2]}))");
    compare(rt);
    JS_RunGC(rt);compare(rt);
    eval_ok(ctx,"globalThis.keep=null");
    JS_RunGC(rt);compare(rt);
  }
  JSValue oom=eval(ctx,"globalThis.oversized=new Array(2000000).fill('oom')");
  assert(JS_IsException(oom));JS_FreeValue(ctx,oom);
  JSValue error=JS_GetException(ctx);JS_FreeValue(ctx,error);
  compare(rt);
  eval_ok(ctx,"globalThis.oversized=null");
  JS_RunGC(rt);compare(rt);
  JSValue recovered=eval(ctx,"6*7");
  int32_t answer=0;assert(!JS_IsException(recovered)&&JS_ToInt32(ctx,&answer,recovered)==0&&answer==42);
  JS_FreeValue(ctx,recovered);
  compare(rt);
  JS_SetMemoryLimit(rt,SIZE_MAX);compare(rt);JS_SetMemoryLimit(rt,limit);compare(rt);
  JS_FreeContext(ctx);compare(rt);JS_RunGC(rt);compare(rt);JS_FreeRuntime(rt);
  puts("QJS_ALLOCATOR_ACCESSOR_EXACT_OK: 24 allocation/reclamation cycles, hard cap OOM, recovery, unlimited sentinel and actual counter parity");
  return 0;
}
