/* Native Lua qualification through the actual bundled Android engine.
 * Desktop harness stubs Android scheduler/network/storage platform boundary
 * only; DOM, painting, input, Lua VM and bindings are real. */
#include "quickjs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int aurora_install_native_lua(JSContext *ctx, JSValueConst global);
static const char prelude[] = "globalThis.__nativeTestTimers = new Set();\nglobalThis.__nativeTestStorage = new Map();\nglobalThis.__nativeGuestCalls = 0;\nglobalThis.__auroraNativeResourceRequest = (url,destination) => {\n  if (destination !== 'storage') throw Error('Unexpected resource: ' + destination);\n  const r=JSON.parse(url); let values=__nativeTestStorage.get(r.origin);\n  if(!values){values=new Map();__nativeTestStorage.set(r.origin,values);}\n  let result={}; if(r.operation==='load') result={entries:[...values],nextOffset:values.size,done:true};\n  if(r.operation==='set')values.set(r.key,r.value); if(r.operation==='remove')values.delete(r.key);\n  if(r.operation==='clear')values.clear();\n  return {status:200,statusText:'OK',url:'https://native.test/',redirected:false,type:'basic',headers:{},body:JSON.stringify(result)};\n};\nglobalThis.__auroraNativeResourceStart=()=>{throw Error('Unexpected resource start')};\nglobalThis.__auroraNativeResourcePoll=()=>null;\nglobalThis.__auroraNativeResourceCancel=()=>{};\nglobalThis.__auroraNativeScheduleTimer=id=>__nativeTestTimers.add(id);\nglobalThis.__auroraNativeCancelTimer=id=>__nativeTestTimers.delete(id);\nglobalThis.__auroraNativeRequestFrame=()=>{};\nglobalThis.__auroraNativeCancelFrame=()=>{};\nglobalThis.__auroraNativeGuestEval=()=>{__nativeGuestCalls++;throw Error('Disabled guest JS ran')};\nglobalThis.__auroraNativeGuestDispose=()=>{};\n";
static const char test_script[] = "(async () => {\n const assert=(c,m)=>{if(!c)throw Error(m);};\n assert(typeof globalThis.__auroraNativeLuaModule==='undefined','Native Lua factory leaked to host globals');\n const html=\"<style>body{margin:0}#button{position:absolute;left:10px;top:10px;width:120px;height:50px}#out{position:absolute;top:80px;left:10px}</style><button id=\\\"button\\\">Click</button><p id=\\\"out\\\">Initial</p><script>throw new Error('Guest JS must be disabled')</script><script type=\\\"text/lua\\\">\\nlocal output = document:getElementById('out')\\noutput.textContent = 'Lua initialized'\\nprint('native ready')\\nlocal storage = window.localStorage\\nstorage:setItem('native-test','persisted')\\ndocument:getElementById('button'):addEventListener('click',function()\\n  output.textContent = 'Clicked from Lua'; print('native clicked')\\nend)\\nsetTimeout(function() output.textContent='Native timer ran';print('native timer') end,20)\\n</script>\";\n const display = await AuroraAndroid.load(html,360,480,'https://lab.aurora.test/',true);\n assert(display.includes('\"text\":\"Lua\"') && display.includes('\"text\":\"initialized\"'),'Lua DOM render: '+display.slice(0,400)+' '+AuroraAndroid.getPageErrors());\n assert(AuroraAndroid.getPageErrors().length===0,'Lua load errors: '+AuroraAndroid.getPageErrors());\n assert(__nativeGuestCalls===0,'Lua-only policy');\n assert(AuroraAndroid.getPageConsole().some(x=>x.message.includes('native ready')),'Lua console');\n const tree = AuroraAndroid.inspectTree();\n assert(tree && tree.nodes.length===1 && tree.nodes[0].tag==='html','Inspector root');\n const picked = AuroraAndroid.inspectAt(30,30);\n assert(picked && picked.selected.label.includes('#button'),'Inspector hit-test: '+JSON.stringify(picked));\n assert(picked.ancestors.map(x=>x.tag).join(',')==='html,body','Inspector ancestors');\n assert(picked.bounds && picked.bounds.x===10 && picked.bounds.y===10,'Inspector viewport geometry');\n assert(picked.computed.some(x=>x.name==='width' && x.value==='120px'),'Inspector computed width');\n assert(picked.matched.some(x=>x.selector==='#button' && x.declarations.some(d=>d.name==='width' && d.value==='120px')),'Inspector authored matched width');\n assert(AuroraAndroid.inspectSelect(tree.generation,picked.selected.id).selected.id===picked.selected.id,'Inspector stable selection');\n assert(AuroraAndroid.inspectConsole().some(x=>x.message.includes('native ready')),'Inspector Lua console');\n assert(!AuroraAndroid.inspectConsole().some(x=>x.message.includes('native clicked')),'Inspect hit must not click guest');\n const tap= AuroraAndroid.tapAt(30,30);\n assert(tap.includes('\"text\":\"Clicked\"') && tap.includes('\"text\":\"Lua\"'),'Lua click repaint: '+tap.slice(0,300));\n assert(AuroraAndroid.getPageConsole().some(x=>x.message.includes('native clicked')),'Lua event callback');\n for(const id of [...__nativeTestTimers]) {__nativeTestTimers.delete(id);AuroraAndroid.runScheduledTimer(id);}\n assert(AuroraAndroid.getPageConsole().some(x=>x.message.includes('native timer')),'Lua timer callback');\n const reload=\"<p id='out'></p><script type='text/lua'>document:getElementById('out').textContent=window.localStorage:getItem('native-test') or 'missing'; print('storage read');</script>\";\n assert((await AuroraAndroid.load(reload,360,480,'https://lab.aurora.test/second',true)).includes('persisted'),'Lua storage persistence');\n assert((await AuroraAndroid.load(reload,360,480,'https://other.aurora.test/',true)).includes('missing'),'Lua origin isolation');\n assert(AuroraAndroid.inspectSelect(tree.generation,picked.selected.id)===null,'Inspector stale generation rejected');\n await AuroraAndroid.load('<script type=\"text/lua\">local function f() error(\"native-trace\") end; f()</script>',360,480,'https://lab.aurora.test/',true);\n assert(AuroraAndroid.getPageErrors().some(x=>x.includes('native-trace')),'Lua error reaches diagnostics');\n assert(AuroraAndroid.inspectConsole().some(x=>x.level==='error' && x.message.includes('native-trace')),'Inspector Lua error');\n await AuroraAndroid.load('<style>html,body{margin:0;padding:0}html{width:700px}#s{height:1000px}</style><div id=\"s\">Scroll</div>',360,480,'https://lab.aurora.test/scroll',true);\n const scroll=AuroraAndroid.getRootScroll();\n assert(scroll && scroll.maxX===340 && scroll.maxY===520,'native root scroll bounds');\n const rendered=AuroraAndroid.setRootScroll(scroll.generation,30,120);\n assert(rendered && rendered.startsWith('[') && AuroraAndroid.getRootScroll().y===120 && AuroraAndroid.getRootScroll().x===30,'native trusted root scroll');\n await AuroraAndroid.load('<p>new document</p>',360,480,'https://lab.aurora.test/scroll-next',true);\n assert(AuroraAndroid.setRootScroll(scroll.generation,0,200)===null,'native stale root scroll');\n AuroraAndroid.close(); assert(__nativeTestTimers.size===0,'Timer disposal');\n assert(AuroraAndroid.inspectTree()===null && AuroraAndroid.inspectConsole().length===0,'Inspector teardown');\n return 'ANDROID_NATIVE_LUA_ENGINE_OK';\n})()";

static void print_exception(JSContext *ctx, JSValueConst value) {
    const char *message = JS_ToCString(ctx, value);
    fprintf(stderr, "%s\n", message ? message : "Unknown QuickJS error");
    if (message) JS_FreeCString(ctx, message);
    JSValue stack = JS_GetPropertyStr(ctx, value, "stack");
    const char *trace = JS_ToCString(ctx, stack);
    if (trace) { fprintf(stderr, "%s\n", trace); JS_FreeCString(ctx, trace); }
    JS_FreeValue(ctx, stack);
}
static int evaluate_sync(JSContext *ctx, const char *source, size_t size, const char *filename) {
    JSValue result = JS_Eval(ctx, source, size, filename, JS_EVAL_TYPE_GLOBAL);
    int success = !JS_IsException(result);
    if (!success) { JSValue e = JS_GetException(ctx); print_exception(ctx,e); JS_FreeValue(ctx,e); }
    JS_FreeValue(ctx,result);
    return success;
}
int main(int argc, char **argv) {
    if (argc != 2) return 2;
    FILE *input = fopen(argv[1], "rb");
    if (!input || fseek(input, 0, SEEK_END) != 0) return 2;
    long length = ftell(input);
    if (length < 1 || length > 4*1024*1024 || fseek(input, 0, SEEK_SET) != 0) return 2;
    char *bundle = malloc((size_t)length+1);
    if (!bundle || fread(bundle, 1, (size_t)length, input) != (size_t)length) return 2;
    fclose(input); bundle[length]=0;
    JSRuntime *rt = JS_NewRuntime();
    JSContext *ctx = rt ? JS_NewContext(rt) : NULL;
    if (!ctx) return 2;
    JS_SetMemoryLimit(rt, 64 * 1024 * 1024);
    JS_SetMaxStackSize(rt, 512 * 1024);
    JSValue global = JS_GetGlobalObject(ctx);
    int ok = aurora_install_native_lua(ctx, global) >= 0;
    JS_FreeValue(ctx,global);
    if (ok) ok=evaluate_sync(ctx,prelude,sizeof(prelude)-1,"native-engine-prelude.js");
    if (ok) ok=evaluate_sync(ctx,bundle,(size_t)length,"aurora-engine.js");
    free(bundle);
    if (ok) {
        JSValue promise=JS_Eval(ctx,test_script,sizeof(test_script)-1,"native-engine-smoke.js",JS_EVAL_TYPE_GLOBAL);
        if (JS_IsException(promise)) { JSValue e=JS_GetException(ctx); print_exception(ctx,e); JS_FreeValue(ctx,e); ok=0; }
        else {
            for(int i=0;i<10000 && JS_PromiseState(ctx,promise)==JS_PROMISE_PENDING;i++) {
                if(!JS_IsJobPending(rt))break;
                JSContext *job_ctx=NULL;
                if(JS_ExecutePendingJob(rt,&job_ctx)<0){JSValue e=JS_GetException(job_ctx);print_exception(job_ctx,e);JS_FreeValue(job_ctx,e);ok=0;break;}
            }
            if(JS_PromiseState(ctx,promise)==JS_PROMISE_FULFILLED){
                JSValue value=JS_PromiseResult(ctx,promise);
                const char *result=JS_ToCString(ctx,value);
                ok=ok && result && strcmp(result,"ANDROID_NATIVE_LUA_ENGINE_OK")==0;
                if(ok)puts(result);
                if(result)JS_FreeCString(ctx,result);
                JS_FreeValue(ctx,value);
            } else if(JS_PromiseState(ctx,promise)==JS_PROMISE_REJECTED) {
                JSValue e=JS_PromiseResult(ctx,promise); print_exception(ctx,e); JS_FreeValue(ctx,e); ok=0;
            } else { fprintf(stderr,"Native engine promise did not settle\n"); ok=0; }
        }
        JS_FreeValue(ctx,promise);
    }
    JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    return ok ? 0 : 1;
}
