import {build} from 'esbuild';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
const entry=resolve('android/engine/entry.ts'),assets='android/runtime/smoke-test-app/assets/native-media';
mkdirSync(assets,{recursive:true});
const source=readFileSync(entry,'utf8');
const hit=(s,a,b)=>{if(s.split(a).length!==2)throw Error('diagnostic source boundary changed: '+a.slice(0,75));return s.replace(a,b);};
let diagnostic='import {probeFactory,probeChannel} from "../../tests/android-private-media-backend.ts";\n'+source;
diagnostic=hit(diagnostic,'mediaBackendFactory: null,','mediaBackendFactory: url === "http://127.0.0.1:4187/media/browser-player.html" ? probeFactory : null,');
diagnostic=hit(diagnostic,'    clearActivePage();\n    // The JNI evaluation-entry GC','    clearActivePage();\n    probeChannel.document(url);\n    probeDomEvents.length=0;\n    if (/^https?:/.test(url)) { const u=new URL(url);host.location=Object.freeze({href:u.href,origin:u.origin,protocol:u.protocol}); }\n    // The JNI evaluation-entry GC');
diagnostic+=`
const probeDomEvents:string[]=[];
// Android entry supplies window.location but not the host global location
// referenced by the existing MediaSession origin check. Diagnostic alias only.
host.__auroraMediaProbeLocationBefore=typeof host.location;
if(typeof host.location==='undefined')host.location=host.window.location;
host.__auroraMediaProbe=probeChannel;
host.__auroraMediaProbePaint=()=>{if(!activeRecorder)throw Error('No probe page');activeRecorder.resetCommands();return repaintActivePage('private media probe');};
host.__auroraMediaProbeEnsure=()=>{
 const node=activeEngine?.document?.getElementById('video');
 if(!node)throw Error('actual video element missing');
 const result=activeEngine!.media.get(node);
 if(!result)throw Error('actual MediaSession missing');
 for(const name of ['loadstart','loadedmetadata','canplay','play','playing','pause','seeking','seeked','waiting','ended','error']){
  node.addEventListener(name,()=>{if(probeDomEvents.length<128)probeDomEvents.push(name);});
 }
 return JSON.stringify({tag:node.tagName,controls:node.hasAttribute('controls'),sessions:activeEngine!.media.size});
};
host.__auroraMediaProbeDomEvents=()=>JSON.stringify(probeDomEvents.slice());
`;
await build({entryPoints:[entry],bundle:true,format:'iife',platform:'browser',target:'es2020',outfile:assets+'/media-diagnostic-engine.js',plugins:[{name:'android-page-runtime-boundary',setup(builder){builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'android-page-runtime'}));builder.onLoad({filter:/.*/,namespace:'android-page-runtime'},()=>({contents:'export class ScriptRuntime { static async create(){ throw new Error("Android guest runtime is not connected"); } }',loader:'js'}));}},{name:'exact-diagnostic-entry',setup(b){b.onLoad({filter:/android\/engine\/entry\.ts$/},args=>{if(args.path!==entry)throw Error('unexpected diagnostic entry');return {contents:diagnostic,loader:'ts',resolveDir:dirname(entry)};});}}]});
const surface='android/browser/src/dev/aurora/browser/AuroraSurfaceView.java',runtime='android/runtime/src/com/aurora/runtime/NativeQuickJsRuntime.java';
let a=readFileSync(surface,'utf8');
a=hit(a,'    protected void onDraw(Canvas canvas) {','    protected void onDraw(Canvas canvas) {');
a=hit(a,'    @Override\n    protected void onDraw(Canvas canvas) {','    private DiagnosticMediaFrameRegistry diagnosticMediaRegistry;\n    public void setDiagnosticMediaRegistry(DiagnosticMediaFrameRegistry registry){ diagnosticMediaRegistry=registry; invalidate(); }\n    @Override\n    protected void onDraw(Canvas canvas) {');
a=hit(a,'        drawCommands(canvas, displayList, paint);','        DiagnosticMediaFrameRegistry.drawScope(this, diagnosticMediaRegistry, () -> drawCommands(canvas, displayList, paint));');
a=hit(a,'Bitmap bitmap = NativeQuickJsRuntime.imageBitmap(command.imageId);','Bitmap bitmap = DiagnosticMediaFrameRegistry.reserved(command.imageId) ? DiagnosticMediaFrameRegistry.lookup(command) : NativeQuickJsRuntime.imageBitmap(command.imageId);');
writeFileSync(surface,a);
let r=readFileSync(runtime,'utf8');
r=hit(r,'public static synchronized Bitmap imageBitmap(String imageId) {','public static synchronized Bitmap imageBitmap(String imageId) {\n        if (imageId != null && imageId.startsWith("f00d")) return null;');
writeFileSync(runtime,r);
copyFileSync('tests/android-media-capability/DiagnosticMediaFrameRegistry.java','android/browser/src/dev/aurora/browser/DiagnosticMediaFrameRegistry.java');
console.log('ANDROID_MEDIA_CAPABILITY_DIAGNOSTIC_OVERLAY_ONLY');
