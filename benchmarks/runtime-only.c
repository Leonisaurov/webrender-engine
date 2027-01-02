#define _POSIX_C_SOURCE 200809L
#include <inttypes.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifdef BENCH_LUA
#include "lua.h"
#include "lauxlib.h"
#include "lualib.h"
typedef lua_State *VM;
static size_t used_bytes, peak_bytes;
static void *quota_alloc(void *ud, void *p, size_t oldn, size_t newn) {
  (void)ud; size_t old = p ? oldn : 0;
  if (!newn) { free(p); used_bytes -= old; return NULL; }
  void *q = realloc(p, newn);
  if (q) { used_bytes = used_bytes - old + newn; if (used_bytes > peak_bytes) peak_bytes = used_bytes; }
  return q;
}
static VM create_vm(void) {
  VM L = lua_newstate(quota_alloc, NULL);
  if (!L) return NULL;
  luaL_requiref(L, LUA_GNAME, luaopen_base, 1); lua_pop(L, 1);
  luaL_requiref(L, LUA_TABLIBNAME, luaopen_table, 1); lua_pop(L, 1);
  luaL_requiref(L, LUA_STRLIBNAME, luaopen_string, 1); lua_pop(L, 1);
  luaL_requiref(L, LUA_MATHLIBNAME, luaopen_math, 1); lua_pop(L, 1);
  luaL_requiref(L, LUA_UTF8LIBNAME, luaopen_utf8, 1); lua_pop(L, 1);
  luaL_requiref(L, LUA_COLIBNAME, luaopen_coroutine, 1); lua_pop(L, 1);
  return L;
}
static void destroy_vm(VM L) { lua_close(L); }
static int run(VM L, const char *s) { return luaL_dostring(L, s); }
static void collect(VM L) { lua_gc(L, LUA_GCCOLLECT); }
static int result_ok(VM L, const char *name, int64_t expected) {
  lua_getglobal(L, name); int ok = lua_isinteger(L, -1) && lua_tointeger(L, -1) == expected; lua_pop(L, 1); return ok;
}
static const char *language = "Lua 5.4.9 C";
static const char *boot = "result=0";
static const char *work[] = {
  "local s=0; for i=1,50000 do s=s+i end; result0=s",
  "local t={}; for i=1,5000 do t[i]='aurora/' end; result1=#table.concat(t)",
  "local t={}; local s=0; for i=1,12000 do t[i]={v=i}; s=s+t[i].v end; result2=s",
  "local s=0; for i=1,25000 do s=s+(i%97) end; result3=s",
  "local t={}; for i=1,4000 do t[i]=string.rep('x',32) end; result4=#table.concat(t)",
  "function bench_f(a) return a+1 end; local s=0; for i=0,49999 do s=s+bench_f(i) end; result5=s"
};
#else
#include "quickjs.h"
typedef JSRuntime *VM;
static size_t peak_bytes;
static const char *language = "QuickJS-NG native";
static const char *boot = "globalThis.result=0";
static const char *work[] = {
  "{let s=0; for(let i=1;i<=50000;i++) s+=i; globalThis.result0=s}",
  "{const t=[]; for(let i=0;i<5000;i++) t.push('aurora/'); globalThis.result1=t.join('').length}",
  "{const t=[]; let s=0; for(let i=1;i<=12000;i++){t.push({v:i});s+=t[i-1].v} globalThis.result2=s}",
  "{let s=0; for(let i=1;i<=25000;i++) s+=(i%97); globalThis.result3=s}",
  "{const t=[]; for(let i=0;i<4000;i++) t.push('x'.repeat(32)); globalThis.result4=t.join('').length}",
  "{globalThis.bench_f=(a)=>a+1; let s=0; for(let i=0;i<50000;i++) s+=bench_f(i); globalThis.result5=s}"
};
static void update_peak(VM r) { JSMemoryUsage u; JS_ComputeMemoryUsage(r,&u); if(u.malloc_size>peak_bytes) peak_bytes=u.malloc_size; }
static VM create_vm(void) { VM r = JS_NewRuntime(); if (!r) return NULL; JS_SetMemoryLimit(r, 64u*1024u*1024u); JSContext *c=JS_NewContext(r); if (!c) { JS_FreeRuntime(r); return NULL; } JS_SetRuntimeOpaque(r,c); update_peak(r); return r; }
static void destroy_vm(VM r) { JSContext *c=(JSContext *)JS_GetRuntimeOpaque(r); JS_FreeContext(c); JS_FreeRuntime(r); }
static int run(VM r, const char *s) { JSContext *c=(JSContext *)JS_GetRuntimeOpaque(r); JSValue v=JS_Eval(c,s,strlen(s),"bench.js",JS_EVAL_TYPE_GLOBAL); if(JS_IsException(v)){JS_FreeValue(c,v);return -1;} JS_FreeValue(c,v); update_peak(r); return 0; }
static void collect(VM r) { JS_RunGC(r); }
static int result_ok(VM r,const char *name,int64_t expected) { JSContext *c=(JSContext *)JS_GetRuntimeOpaque(r); JSValue g=JS_GetGlobalObject(c),x=JS_GetPropertyStr(c,g,name); int64_t n=0; int ok=JS_ToInt64(c,&n,x)==0&&n==expected; JS_FreeValue(c,x); JS_FreeValue(c,g); return ok; }
#endif

static double now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec*1000.0+t.tv_nsec/1e6; }
static int cmp_double(const void *a,const void *b) { double x=*(const double *)a,y=*(const double *)b; return (x>y)-(x<y); }
static double percentile(double *a,int n,double p) { qsort(a,n,sizeof(*a),cmp_double); int i=(int)ceil(p*n)-1; return a[i<0?0:(i>=n?n-1:i)]; }
int main(void) {
  const int rounds=20, warmups=3; double cold[rounds], warm[rounds], gc[rounds];
  for (int i=0;i<rounds+warmups;i++) { double start=now_ms(); VM r=create_vm(); if(!r) return 2;
    if(run(r,boot)) return 3;
    double elapsed=now_ms()-start; destroy_vm(r); if(i>=warmups) cold[i-warmups]=elapsed; }
  VM r=create_vm(); if(!r) return 2;
  if(run(r,boot)) return 3;
  const int64_t expected[]={1250025000LL,35000LL,72006000LL,1199148LL,128000LL,1250025000LL};
  const char *result_names[]={"result0","result1","result2","result3","result4","result5"};
  for(int w=0;w<warmups;w++) for(int j=0;j<6;j++) { if(run(r,work[j])) return 4; if(!result_ok(r,result_names[j],expected[j])) return 5; }
  for(int i=0;i<rounds;i++) { double start=now_ms(); for(int j=0;j<6;j++) if(run(r,work[(j+i)%6])) return 4; warm[i]=now_ms()-start;
    for(int j=0;j<6;j++) { int k=(j+i)%6; if(!result_ok(r,result_names[k],expected[k])) return 5; }
    start=now_ms(); collect(r); gc[i]=now_ms()-start; }
  double cold_copy[rounds],warm_copy[rounds],gc_copy[rounds]; memcpy(cold_copy,cold,sizeof cold); memcpy(warm_copy,warm,sizeof warm); memcpy(gc_copy,gc,sizeof gc);
#ifndef BENCH_LUA
  JSMemoryUsage stats; JS_ComputeMemoryUsage(r,&stats); if(stats.malloc_size>peak_bytes) peak_bytes=stats.malloc_size;
#else
  peak_bytes=peak_bytes>used_bytes?peak_bytes:used_bytes;
#endif
  printf("{\"language\":\"%s\",\"rounds\":%d,\"warmups\":%d,\"cold_create_bootstrap_ms_median\":%.6f,\"cold_create_bootstrap_ms_p95\":%.6f,\"warm_six_workloads_ms_median\":%.6f,\"warm_six_workloads_ms_p95\":%.6f,\"explicit_collection_ms_median\":%.6f,\"explicit_collection_ms_p95\":%.6f,\"peak_runtime_bytes\":%zu,\"verified_workloads\":6}\n",language,rounds,warmups,percentile(cold_copy,rounds,.5),percentile(cold_copy,rounds,.95),percentile(warm_copy,rounds,.5),percentile(warm_copy,rounds,.95),percentile(gc_copy,rounds,.5),percentile(gc_copy,rounds,.95),peak_bytes);
  destroy_vm(r); return 0;
}
