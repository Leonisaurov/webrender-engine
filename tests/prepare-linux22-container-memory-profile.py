#!/usr/bin/env python3
"""Test-only identical probes for both exact L22 worktrees. No GC or limit changes."""
import pathlib,sys
root=pathlib.Path(sys.argv[1])
def once(s,a,b):
    assert s.count(a)==1, a
    return s.replace(a,b)
p=root/'src/engine/engine.ts';s=p.read_text()
s=once(s,"  private containerQuerySignature(): string {","""  private sampleContainerReconcileMemory(phase: string) {
    const observer = (globalThis as any).__auroraContainerReconcileMemory;
    if (typeof observer === 'function') observer(phase);
  }

  private containerQuerySignature(): string {""")
s=once(s,"    const parser = HTMLParser.parseDocument(html);","    this.sampleContainerReconcileMemory('before-parse');\n    const parser = HTMLParser.parseDocument(html);\n    this.sampleContainerReconcileMemory('after-parse');")
s=once(s,"    console.log('[aurora] stylesheets ok:', this.styleSheets.length);","    this.sampleContainerReconcileMemory('after-sheets');\n    console.log('[aurora] stylesheets ok:', this.styleSheets.length);")
s=once(s,"    this.status = 'calculando estilos';\n    this.computeAllStyles();","    this.status = 'calculando estilos';\n    this.sampleContainerReconcileMemory('before-style');\n    this.computeAllStyles();\n    this.sampleContainerReconcileMemory('after-style');")
s=once(s,"    this.scrollToInitialFragment();","    this.scrollToInitialFragment();\n    this.sampleContainerReconcileMemory('after-layout');")
s=once(s,"    console.log('[aurora] paint ok');","    this.sampleContainerReconcileMemory('after-paint');\n    console.log('[aurora] paint ok');")
assert s.count("onStyleBatch?.(this.styleElementsVisited, this.styleElementsComputed);")==2
s=s.replace("onStyleBatch?.(this.styleElementsVisited, this.styleElementsComputed);","this.sampleContainerReconcileMemory('style-batch'); onStyleBatch?.(this.styleElementsVisited, this.styleElementsComputed);")
s=once(s,"    if (!rules.length) return '';\n    const groupedStates","    if (!rules.length) return '';\n    this.sampleContainerReconcileMemory('before-signature');\n    const groupedStates")
s=once(s,"    return states.join(',');","    this.sampleContainerReconcileMemory('after-signature');\n    return states.join(',');")
p.write_text(s)
p=root/'linux/native/browser.c';s=p.read_text()
marker='static Page *page_new(App*a,Command*cmd,const char*url,const char*post_body,const char*origin,char**error,char**display,const char**stage){'
s=once(s,marker,r'''static gboolean reconcile_memory_sample_enabled(App*a,Page*p){
    return a->evidence&&!p->pilot.enabled&&!g_strcmp0(g_getenv("AURORA_CONTAINER_RECONCILE_MEMORY"),"sample");
}
static void reconcile_memory_sample(Host*h,const char*phase){
    JSMemoryUsage mem;JS_ComputeMemoryUsage(h->rt,&mem);
    g_print("RECONCILE_MEMORY phase=%s malloc=%"G_GINT64_FORMAT" used=%"G_GINT64_FORMAT" limit=%"G_GINT64_FORMAT" remaining_us=%"G_GINT64_FORMAT"\n",
        phase,(gint64)mem.malloc_size,(gint64)mem.memory_used_size,(gint64)mem.malloc_limit,(gint64)(h->deadline-g_get_monotonic_time()));fflush(stdout);
}
static JSValue reconcile_memory_observation(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Host*h=JS_GetContextOpaque(c);if(!h||argc!=1)return JS_UNDEFINED;
    const char*phase=JS_ToCString(c,argv[0]);if(!phase)return JS_EXCEPTION;
    reconcile_memory_sample(h,phase);JS_FreeCString(c,phase);return JS_UNDEFINED;
}
'''+marker)
hook='    for(gsize i=0;i<G_N_ELEMENTS(funcs);i++)JS_SetPropertyStr(c,global,funcs[i].name,JS_NewCFunction(c,funcs[i].func,funcs[i].name,funcs[i].count));'
s=once(s,hook,hook+'\n    if(reconcile_memory_sample_enabled(a,p))JS_SetPropertyStr(c,global,"__auroraContainerReconcileMemory",JS_NewCFunction(c,reconcile_memory_observation,"__auroraContainerReconcileMemory",1));')
terminal='JSValue v=await_value(p,invoke(p,"load",4,args),error);if(JS_IsException(v))goto fail;'
s=once(s,terminal,'JSValue v=await_value(p,invoke(p,"load",4,args),error);if(reconcile_memory_sample_enabled(a,p))reconcile_memory_sample(h,"terminal");if(JS_IsException(v))goto fail;')
assert 'JS_SetMemoryLimit(h->rt,192u*1024u*1024u);JS_SetMaxStackSize(h->rt,2u*1024u*1024u)' in s
assert 'h->deadline=g_get_monotonic_time()+18000000;' in s
p.write_text(s)
print('identical read-only sampling probes prepared; guard source unchanged')
