import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(process.argv[2] ?? path.join(repoRoot, 'android/browser/assets/aurora-engine.js'));
await mkdir(path.dirname(output), { recursive: true });

const androidPageRuntimeStub = {
  name: 'android-page-runtime-boundary',
  setup(builder) {
    builder.onResolve({ filter: /^\.\/js\/runtime$/ }, args => ({
      path: args.path,
      namespace: 'android-page-runtime',
      pluginData: { resolveDir: args.resolveDir },
    }));
    builder.onLoad({ filter: /.*/, namespace: 'android-page-runtime' }, () => ({
      contents: `export class ScriptRuntime {
        static async create() {
          throw new Error('Android guest JavaScript runtime is not connected');
        }
      }`,
      loader: 'js',
    }));
  },
};

await build({
  entryPoints: [path.join(repoRoot, 'android/engine/entry.ts')],
  outfile: output,
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2020',
  legalComments: 'none',
  plugins: [androidPageRuntimeStub],
  logLevel: 'info',
});

console.log(`Aurora Android engine bundle written to ${output}`);
