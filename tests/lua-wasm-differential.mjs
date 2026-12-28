import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'aurora-lua-wasm-differential-'));
const output = join(scratch, 'lua-wasm-differential.mjs');
try {
  await build({
    entryPoints: ['tests/lua-wasm-differential-entry.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node24'],
    outfile: output,
    logLevel: 'silent',
  });
  await import(pathToFileURL(output).href);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
