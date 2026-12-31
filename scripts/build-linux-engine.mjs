// Same engine code and disabled guest runtime policy as Android's native bundle.
// Linux adds only its privileged resource decode entry; no page API is added.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=path.resolve(process.argv[2]);
await build({
  entryPoints:[path.join(root,'linux/native/engine-entry.ts')],
  outfile:output,bundle:true,platform:'browser',format:'iife',target:'es2020',legalComments:'none',
  plugins:[{name:'linux-page-runtime-disabled',setup(builder){
    builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'linux-page-runtime'}));
    builder.onLoad({filter:/.*/,namespace:'linux-page-runtime'},()=>({
      contents:"export class ScriptRuntime { static async create() { throw new Error('Linux page JavaScript is disabled'); } }",loader:'js'
    }));
  }}],
});
