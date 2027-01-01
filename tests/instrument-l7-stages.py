#!/usr/bin/env python3
"""Apply narrow diagnostic-only stage timestamps to exact L7 source in CI."""
from pathlib import Path
import sys
root=Path(sys.argv[1])
c=root/'linux/native/browser.c';s=c.read_text()
def patch(a,b):
    global s
    assert s.count(a)==1,(s.count(a),a)
    s=s.replace(a,b)
patch('typedef struct App App;','''typedef struct App App;
typedef struct { gint64 fetch,decode,runtime,bundle,htmlcopy,load,displaycopy,jsonparse,replay,teardown; char *js; } BenchStages;
static BenchStages *bench_active=NULL; /* worker-owned, test build only */
static JSValue bench_clock(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;(void)argc;(void)argv;return JS_NewFloat64(c,g_get_monotonic_time()/1000.0);
}
#define BENCH_BEGIN gint64 bench_t=g_get_monotonic_time()
#define BENCH_STAGE(name) do{gint64 now=g_get_monotonic_time();if(bench_active)bench_active->name=now-bench_t;bench_t=now;}while(0)
''')
patch('LinuxUpdater updater;gint64 started_us;','LinuxUpdater updater;gint64 started_us,bench_publish_us;guint64 bench_draw_doc;')
patch('    NetResponse*r=fetch_url(h,url,TRUE,origin,post_body,error);if(!r)goto fail;','    BENCH_BEGIN;NetResponse*r=fetch_url(h,url,TRUE,origin,post_body,error);BENCH_STAGE(fetch);if(!r)goto fail;')
patch('    p->total_bytes=r->body->len;p->url=g_strdup(r->url);p->response_post=r->response_post;','    BENCH_STAGE(decode);p->total_bytes=r->body->len;p->url=g_strdup(r->url);p->response_post=r->response_post;')
patch('    JSValue eval=JS_Eval(c,a->bundle,strlen(a->bundle),"aurora-engine.js",JS_EVAL_TYPE_GLOBAL);','    JS_SetPropertyStr(c,global,"__auroraBenchmarkNow",JS_NewCFunction(c,bench_clock,"benchClock",0));BENCH_STAGE(runtime);\n    JSValue eval=JS_Eval(c,a->bundle,strlen(a->bundle),"aurora-engine.js",JS_EVAL_TYPE_GLOBAL);BENCH_STAGE(bundle);')
patch('    net_free(r);g_clear_pointer(&html,g_free);JSValue v=await_value(p,invoke(p,"load",4,args),error);if(JS_IsException(v))goto fail;','    net_free(r);g_clear_pointer(&html,g_free);BENCH_STAGE(htmlcopy);JSValue v=await_value(p,invoke(p,"load",4,args),error);BENCH_STAGE(load);if(JS_IsException(v))goto fail;')
patch('    *display=js_string(c,v);JS_FreeValue(c,v);if(!*display){*error=g_strdup("Invalid display list");goto fail;}','''    *display=js_string(c,v);JS_FreeValue(c,v);BENCH_STAGE(displaycopy);if(!*display){*error=g_strdup("Invalid display list");goto fail;}
    if(bench_active){JSValue global=JS_GetGlobalObject(c),fn=JS_GetPropertyStr(c,global,"__auroraBenchmarkStages"),jv=JS_Call(c,fn,JS_UNDEFINED,0,NULL);
        if(!JS_IsException(jv))bench_active->js=js_string(c,jv);
        JS_FreeValue(c,jv);JS_FreeValue(c,fn);JS_FreeValue(c,global);}
''')
patch('    JsonParser*parser=json_parser_new();cairo_surface_t*image=NULL;','    BENCH_BEGIN;JsonParser*parser=json_parser_new();cairo_surface_t*image=NULL;')
patch('    JsonArray*a=json_node_get_array(json_parser_get_root(parser));*commands=json_array_get_length(a);','    JsonArray*a=json_node_get_array(json_parser_get_root(parser));*commands=json_array_get_length(a);BENCH_STAGE(jsonparse);')
patch('    gboolean ok=replay(cr,a,&p->host);cairo_destroy(cr);','    gboolean ok=replay(cr,a,&p->host);cairo_destroy(cr);BENCH_STAGE(replay);')
patch('        if(target&&!r->error){','        BenchStages bench={0};if(target&&!r->error){bench_active=&bench;')
patch('                else {page_free(p);p=next;document_id++;r->navigated=TRUE;','                else {gint64 t=g_get_monotonic_time();page_free(p);bench.teardown=g_get_monotonic_time()-t;p=next;document_id++;r->navigated=TRUE;')
patch('        r->document_id=document_id;r->history_index=at;r->history_count=(int)history->len;r->elapsed_ms=(g_get_monotonic_time()-start)/1000;','''        r->document_id=document_id;r->history_index=at;r->history_count=(int)history->len;r->elapsed_ms=(g_get_monotonic_time()-start)/1000;
        if(r->navigated&&bench.js){g_print("BENCH_NATIVE doc=%llu fetch=%lld decode=%lld runtime=%lld bundle=%lld htmlcopy=%lld load=%lld displaycopy=%lld jsonparse=%lld replay=%lld teardown=%lld worker=%lld commands=%u bytes=%zu js=%s\\n",
            (unsigned long long)document_id,(long long)bench.fetch,(long long)bench.decode,(long long)bench.runtime,(long long)bench.bundle,(long long)bench.htmlcopy,(long long)bench.load,(long long)bench.displaycopy,(long long)bench.jsonparse,(long long)bench.replay,(long long)bench.teardown,(long long)(g_get_monotonic_time()-start),r->commands,display?strlen(display):0,bench.js);fflush(stdout);}
        bench_active=NULL;g_free(bench.js);''')
patch('if(r->surface){a->document_id=r->document_id;if(a->surface)cairo_surface_destroy(a->surface);','if(r->surface){if(r->navigated){a->bench_publish_us=g_get_monotonic_time();a->bench_draw_doc=r->document_id;}a->document_id=r->document_id;if(a->surface)cairo_surface_destroy(a->surface);')
patch('if(a->surface){cairo_set_source_surface(cr,a->surface,0,0);cairo_paint(cr);if(!a->drawn){','''if(a->surface){gint64 t=g_get_monotonic_time();cairo_set_source_surface(cr,a->surface,0,0);cairo_paint(cr);
    if(a->bench_draw_doc){g_print("BENCH_GTK doc=%llu queue=%lld draw=%lld startupAge=%lld\\n",(unsigned long long)a->bench_draw_doc,(long long)(t-a->bench_publish_us),(long long)(g_get_monotonic_time()-t),(long long)(g_get_monotonic_time()-a->started_us));fflush(stdout);a->bench_draw_doc=0;}
    if(!a->drawn){''')
c.write_text(s)
entry=root/'linux/native/engine-entry.ts'
entry.write_text(entry.read_text()+'''
// Test-only measurements within the same Linux host bundle. Monotonic native clock,
// not guest timers; timings inclusive and counts retained. No guest script enabled.
const benchClock = (globalThis as any).__auroraBenchmarkNow as () => number;
const benchStages: Record<string,{elapsedMs:number,count:number}> = {};
function benchWrap(target:any,key:string,label:string) {
  const original=target[key];
  if(typeof original!=='function')throw new Error('Missing benchmark stage '+label);
  target[key]=function(this:any,...args:any[]){
    const t=benchClock();
    try{return original.apply(this,args);}
    finally{const row=benchStages[label]??={elapsedMs:0,count:0};row.elapsedMs+=benchClock()-t;row.count++;}
  };
}
benchWrap(HTMLParser,'parseDocument','htmlParse');
benchWrap(RenderEngine.prototype,'computeAllStyles','style');
benchWrap(RenderEngine.prototype,'layoutDocument','layout');
benchWrap(RenderEngine.prototype,'paint','paint');
benchWrap(CanvasRecorder.prototype,'toJSON','serialization');
Object.defineProperty(globalThis,'__auroraBenchmarkStages',{value:()=>JSON.stringify(benchStages)});
''')
