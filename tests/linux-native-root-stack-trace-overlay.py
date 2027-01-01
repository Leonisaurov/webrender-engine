#!/usr/bin/env python3
"""CI-only real recorder stack/paint diagnostics for one fixed local Nébula page."""
from pathlib import Path
p=Path('android/engine/canvas-recorder.ts');s=p.read_text()
pairs=[
("  private static readonly recorders = new WeakMap<object, CanvasRecorder>();","  private diagnosticTrace = new Map<number,string>();\n  private static readonly recorders = new WeakMap<object, CanvasRecorder>();"),
("    this.commands.length = 0;\n    this.serializedBytes = 2;","    this.commands.length = 0;\n    this.diagnosticTrace.clear();\n    this.serializedBytes = 2;"),
("        recorder.append({ op: 'save' });\n        recorder.stack.push(recorder.snapshot());","        recorder.append({ op: 'save' });\n        recorder.diagnosticTrace.set(recorder.commands.length-1,new Error().stack ?? '');\n        recorder.stack.push(recorder.snapshot());"),
("          recorder.append({ op: 'restore' });\n          recorder.stack.pop();","          recorder.append({ op: 'restore' });\n          recorder.diagnosticTrace.set(recorder.commands.length-1,new Error().stack ?? '');\n          recorder.stack.pop();"),
("    this.validateNestedLimits();\n    const project =","    this.validateNestedLimits();\n    const pending:number[]=[]; let underflow:number|null=null;\n    for(let i=0;i<this.commands.length;i++){const op=this.commands[i].op;if(op==='save')pending.push(i);else if(op==='restore'){if(!pending.length){underflow=i;break;}pending.pop();}}\n    (globalThis as any).__auroraLinuxStackDiagnostic=(pending.length||underflow!==null)?JSON.stringify({width:this.canvas.width,height:this.canvas.height,commands:this.commands.length,liveStackDepth:this.stack.length,underflow,unmatched:pending.map(index=>({index,caller:this.diagnosticTrace.get(index)})),lastOps:this.commands.slice(-24).map(x=>x.op)}):null;\n    const project =")
]
for a,b in pairs:
 assert s.count(a)==1,a
 s=s.replace(a,b,1)
p.write_text(s)
p=Path('src/engine/paint/painter.ts');s=p.read_text()
needle='''    } catch {
      // Canvas no legible: dejar que el color translúcido de la caja pinte.
    }'''
assert s.count(needle)==1
s=s.replace(needle,'''    } catch (error) {
      (globalThis as any).__auroraLinuxBackdropDiagnostic = {message:String(error),stack:(error as Error)?.stack};
      // Canvas no legible: dejar que el color translúcido de la caja pinte.
    }''')
p.write_text(s)
p=Path('linux/native/browser.c');s=p.read_text()
needle='        if(a->evidence&&r->surface&&display){r->display=g_strdup(display);'
assert s.count(needle)==1
s=s.replace(needle,'''        if(a->evidence&&r->error&&display&&strlen(display)<=MAX_DISPLAY){
            char*file=g_strdup_printf("%s/failed-%s-display.json",a->evidence,kind_name(c->type));
            g_file_set_contents(file,display,-1,NULL);g_free(file);
            if(p){JSContext*ctx=p->host.ctx;JSValue global=JS_GetGlobalObject(ctx);
                JSValue trace=JS_GetPropertyStr(ctx,global,"__auroraLinuxStackDiagnostic");
                JSValue ex=JS_GetPropertyStr(ctx,global,"__auroraLinuxBackdropDiagnostic");
                JSValue json=JS_JSONStringify(ctx,ex,JS_UNDEFINED,JS_UNDEFINED);
                const char*t=JS_ToCString(ctx,trace),*e=JS_ToCString(ctx,json);
                fprintf(stderr,"NATIVE_ROOT_STACK_DIAGNOSTIC %s\\nNATIVE_BACKDROP_EXCEPTION_DIAGNOSTIC %s\\n",t?t:"unavailable",e?e:"unavailable");
                if(t)JS_FreeCString(ctx,t);if(e)JS_FreeCString(ctx,e);JS_FreeValue(ctx,json);JS_FreeValue(ctx,trace);JS_FreeValue(ctx,ex);JS_FreeValue(ctx,global);
            }
        }
''' + needle)
p.write_text(s)
