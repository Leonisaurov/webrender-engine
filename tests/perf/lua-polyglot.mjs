import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const seisRoot = resolve(process.env.SEIS_TONOS_ROOT || join(root, '../../work/seis-tonos'));
const corpusPath = join(root, 'tests/perf/lua-corpus.lua');
const corpus = readFileSync(corpusPath, 'utf8');

if (!existsSync(join(root, 'public/lua-wasm/aurora-lua.js'))) {
  throw new Error('Missing public/lua-wasm/aurora-lua.js; build Aurora Wasm artifacts first.');
}
for (const file of ['src/emit.ts', 'src/luaHost.ts', 'src/lexer.ts']) {
  if (!existsSync(join(seisRoot, file))) {
    throw new Error(`Seis Tonos translator source not found at ${seisRoot}; set SEIS_TONOS_ROOT.`);
  }
}

if (process.env.LUA_BIN && !existsSync(process.env.LUA_BIN)) {
  throw new Error(`LUA_BIN does not exist: ${process.env.LUA_BIN}`);
}
const luaCandidates = process.env.LUA_BIN ? [process.env.LUA_BIN] : [
  join(root, '../../work/lua-5.4.9/src/lua'),
  '/usr/bin/lua5.4',
  '/usr/local/bin/lua5.4',
];
const luaBin = luaCandidates.find((candidate) => existsSync(candidate));
if (!luaBin) {
  throw new Error('Lua 5.4.9 CLI not found; set LUA_BIN to the official Lua CLI executable.');
}
const versionResult = spawnSync(luaBin, ['-v'], { encoding: 'utf8' });
const luaVersion = `${versionResult.stdout ?? ''}${versionResult.stderr ?? ''}`.trim();
if (versionResult.status !== 0 || !/^Lua 5\.4\.9\b/.test(luaVersion)) {
  throw new Error(`Expected the official Lua 5.4.9 CLI at ${luaBin}; got ${luaVersion || `exit ${versionResult.status}`}.`);
}

const runCli = () => execFileSync(luaBin, ['-'], {
  input: corpus,
  encoding: 'utf8',
  timeout: 10_000,
  env: { ...process.env, LUA_INIT: '', LUA_PATH: '', LUA_CPATH: '' },
});

const scratch = mkdtempSync(join(tmpdir(), 'aurora-lua-polyglot-'));
try {
  const entry = `
    import { LuaScriptRuntime } from ${JSON.stringify(join(root, 'src/engine/lua/runtime.ts'))};
    import { transpile } from ${JSON.stringify(join(seisRoot, 'src/emit.ts'))};
    import { LuaHost } from ${JSON.stringify(join(seisRoot, 'src/luaHost.ts'))};
    import { fromBytes } from ${JSON.stringify(join(seisRoot, 'src/lexer.ts'))};

    const source = ${JSON.stringify(corpus)};
    export function translateCorpus() {
      return transpile(source, { chunkName: 'polyglot-perf.lua' });
    }
    export function createTranslatedRunner(main) {
      const host = new LuaHost();
      host.currentSource = 'polyglot-perf.lua';
      host.maxSteps = 400_000_000;
      host.maxMillis = 25_000;
      return () => {
        host.out = [];
        host.beginRun(25_000);
        main(host, []);
        return fromBytes(host.out.join(''));
      };
    }
    export async function createWasmRunner() {
      const output = [];
      const engine = {
        currentUrl: 'https://benchmark.invalid/index.html',
        viewport: { width: 800, height: 600 },
        invalidateGuard: 0,
        invalidateScopedDom() {},
        invalidate() {},
        requestPaint() {},
        reportError(error, sourceName) {
          throw new Error('Aurora Lua failed in ' + sourceName + ': ' + String(error?.message ?? error));
        },
        log(parts) { output.push(parts.join('\\t') + '\\n'); },
        scheduleTimeout() { throw new Error('unexpected timer in pure Lua corpus'); },
        scheduleInterval() { throw new Error('unexpected timer in pure Lua corpus'); },
        scheduleRaf() { throw new Error('unexpected animation frame in pure Lua corpus'); },
        clearTimer() {},
        cancelRaf() {},
      };
      const started = performance.now();
      const runtime = await LuaScriptRuntime.create(engine);
      const initializationMs = performance.now() - started;
      return {
        initializationMs,
        run() {
          output.length = 0;
          if (!runtime.execute(source, 'polyglot-perf.lua')) throw new Error('Aurora Lua rejected the corpus');
          return output.join('');
        },
        dispose() { runtime.dispose(); },
      };
    }
  `;
  const harnessPath = join(scratch, 'polyglot-harness.mjs');
  await build({
    stdin: { contents: entry, resolveDir: root, sourcefile: 'tests/perf/lua-polyglot-entry.ts' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node24'],
    outfile: harnessPath,
    logLevel: 'silent',
  });

  const harness = await import(pathToFileURL(harnessPath).href);
  const translationValues = [];
  let translatedSource = '';
  for (let index = 0; index < 7; index++) {
    const start = performance.now();
    const generated = harness.translateCorpus();
    translationValues.push(performance.now() - start);
    if (translatedSource && generated !== translatedSource) throw new Error('translator output changed between runs');
    translatedSource = generated;
  }

  const translatedPath = join(scratch, 'translated-corpus.mjs');
  writeFileSync(translatedPath, translatedSource);
  const importStart = performance.now();
  const translatedModule = await import(pathToFileURL(translatedPath).href);
  const translatedImportMs = performance.now() - importStart;
  const translatedRunner = harness.createTranslatedRunner(translatedModule.main);

  const wasm = await harness.createWasmRunner();
  const referenceOutput = runCli();
  assert.equal(wasm.run(), referenceOutput, 'Aurora Wasm output must match official Lua 5.4.9');
  assert.equal(translatedRunner(), referenceOutput, 'translated output must match official Lua 5.4.9');

  const repeats = 9;
  const sample = (name, action) => {
    action(); // one untimed warmup per mode
    const values = [];
    for (let index = 0; index < repeats; index++) {
      const started = performance.now();
      const output = action();
      values.push(performance.now() - started);
      assert.equal(output, referenceOutput, `${name} output changed during measurement`);
    }
    return { name, unit: 'ms/corpus run', operations: 1, values };
  };

  const samples = [
    sample('Official Lua 5.4.9 CLI (process + parse + run)', runCli),
    sample('Aurora Lua 5.4.9 Wasm (parse + run, warm VM)', wasm.run),
    sample('Seis Tonos translated JS (run, warm module)', translatedRunner),
  ];
  wasm.dispose();

  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const p95 = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * 0.95) - 1];
  };
  const report = {
    title: 'Lua polyglot focused comparison',
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    luaVersion,
    luaBin,
    seisTonosRoot: seisRoot,
    corpus: 'tests/perf/lua-corpus.lua',
    corpusOutput: referenceOutput,
    translatorCompileMs: { median: median(translationValues), p95: p95(translationValues), values: translationValues },
    translatedModuleImportMs: translatedImportMs,
    wasmInitializationMs: wasm.initializationMs,
    samples: samples.map((item) => ({ ...item, median: median(item.values), p95: p95(item.values) })),
    note: 'CLI timings include process startup and Lua parsing; warm Wasm timings exclude VM initialization; translated execution excludes Lua-to-JS translation and JS module import, reported separately.',
  };

  console.log(report.title);
  console.log(`${report.luaVersion} · ${report.node} · ${report.platform}`);
  console.log(`Corpus output verified identically: ${JSON.stringify(report.corpusOutput)}`);
  console.log(`Translator compilation: ${report.translatorCompileMs.median.toFixed(3)} ms median / ${report.translatorCompileMs.p95.toFixed(3)} ms p95`);
  console.log(`Translated JS module import: ${report.translatedModuleImportMs.toFixed(3)} ms`);
  console.log(`Aurora Wasm VM initialization: ${report.wasmInitializationMs.toFixed(3)} ms`);
  console.log('');
  console.log('Mode                                                    median       p95');
  for (const item of report.samples) {
    console.log(`${item.name.padEnd(54)}${item.median.toFixed(3).padStart(8)} ms  ${item.p95.toFixed(3).padStart(8)} ms`);
  }
  console.log('');
  console.log(report.note);
  console.log('Raw samples:');
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
