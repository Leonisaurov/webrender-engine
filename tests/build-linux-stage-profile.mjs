// Test-only stage counters: identical instrumented bundle on both exact binaries.
import path from 'node:path';
import fs from 'node:fs/promises';
import { build } from 'esbuild';
const root=process.cwd();
const source=await fs.readFile(path.join(root,'linux/native/engine-entry.ts'),'utf8');
const probe=`
const stages: Record<string,{count:number,ms:number}> = {};
for (const name of ['computeAllStyles','layoutDocument','paint'] as const) {
  const prior = (RenderEngine.prototype as any)[name];
  (RenderEngine.prototype as any)[name] = function (...args:unknown[]) {
    const row = stages[name] ??= {count:0,ms:0};
    row.count++;
    const start=Date.now();
    try { return prior.apply(this,args); }
    finally { row.ms+=Date.now()-start; }
  };
}
const profileApi=(globalThis as any).AuroraAndroid;
(globalThis as any).AuroraAndroid=Object.freeze({...profileApi,
  getEngineWarnings(){return [...profileApi.getEngineWarnings(),'LINUX_PROFILE '+JSON.stringify({stages,measure:(globalThis as any).__auroraMeasureProfile})];}
});
`;
await build({stdin:{contents:source+'\n'+probe,resolveDir:path.join(root,'linux/native'),sourcefile:'engine-entry-profile.ts',loader:'ts'},
  outfile:path.resolve(process.argv[2]),bundle:true,platform:'browser',format:'iife',target:'es2020',legalComments:'none',
  plugins:[{name:'linux-test-measure-profile',setup(builder){
    builder.onLoad({filter:/entry\.ts$/},async args=>{
      if(!args.path.endsWith('/android/engine/entry.ts'))return;
      const original=await fs.readFile(args.path,'utf8');
      const needle='const nativeTextMeasure = host.__auroraNativeTextMeasure;';
      if(!original.includes(needle))throw new Error('Expected native measure bridge not found');
      const contents=original.replace(needle,`
        const measureProfile = {count:0,ms:0};
        (globalThis as any).__auroraMeasureProfile=measureProfile;
        const rawNativeTextMeasure = host.__auroraNativeTextMeasure;
        const nativeTextMeasure = typeof rawNativeTextMeasure !== 'function' ? rawNativeTextMeasure : function(...args:any[]){
          measureProfile.count++;
          const start=Date.now();
          try { return rawNativeTextMeasure.apply(this,args); }
          finally { measureProfile.ms += Date.now()-start; }
        };
      `);
      return {contents,loader:'ts'};
    });
  }},{name:'linux-page-runtime-disabled',setup(builder){
    builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'linux-page-runtime'}));
    builder.onLoad({filter:/.*/,namespace:'linux-page-runtime'},()=>({
      contents:"export class ScriptRuntime { static async create() { throw new Error('Linux page JavaScript is disabled'); } }",loader:'js'
    }));
  }}],
});
