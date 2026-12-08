import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

assert.ok(
  existsSync(join(process.cwd(), 'public/lua-wasm/aurora-lua.js')),
  'Run this from the repository root: node tests/perf/lua.mjs',
);

const scratch = mkdtempSync(join(tmpdir(), 'aurora-lua-perf-'));
const output = join(scratch, 'lua-perf.mjs');
try {
  await build({
    entryPoints: ['tests/perf/lua-entry.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node24'],
    outfile: output,
    logLevel: 'silent',
  });
  const { result } = await import(pathToFileURL(output).href);
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const p95 = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * 0.95) - 1];
  };

  console.log(result.title);
  console.log(`${process.version} · ${process.platform}/${process.arch}`);
  console.log(result.note);
  console.log(`First runtime initialization: ${result.initializationMs.toFixed(3)} ms`);
  console.log('');
  console.log('Benchmark                                      median       p95        per operation');
  for (const sample of result.samples) {
    const med = median(sample.values);
    const tail = p95(sample.values);
    const perOperation = med / sample.operations;
    const label = sample.name.padEnd(46);
    console.log(`${label}${med.toFixed(3).padStart(8)} ms  ${tail.toFixed(3).padStart(8)} ms  ${perOperation.toFixed(5)} ms`);
  }
  console.log('');
  console.log('Raw samples:');
  console.log(JSON.stringify(result, null, 2));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
