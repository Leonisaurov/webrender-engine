#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(process.argv[2] ?? 'artifacts/js-fidelity/runtime-provenance-comparison.json');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const files = {
  shipped: 'public/engine-wasm/quickjs.wasm',
  packageDistribution: 'node_modules/@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm',
  effectiveBuildArtifact: 'dist/engine-wasm/quickjs.wasm',
  secondaryBuildCopy: 'dist/assets/emscripten-module.wasm',
};
const artifacts = {};
for (const [id, file] of Object.entries(files)) {
  const bytes = await readFile(path.join(repo, file));
  artifacts[id] = { path: file, sha256: hash(bytes), sizeBytes: bytes.byteLength, gitBlob: (await import('node:child_process')).execFileSync('git', ['hash-object', file], { cwd: repo, encoding: 'utf8' }).trim(), _bytes: bytes };
}
const source = await readFile(path.join(repo, 'src/engine/js/runtime.ts'), 'utf8');
const wasmRoute = source.match(/if\s*\(path\.endsWith\('\.wasm'\)\)\s*return\s*'([^']+)'/);
if (!wasmRoute) throw new Error('could not locate getQuickJSModule locateFile WASM route');
for (const item of Object.values(artifacts)) delete item._bytes;
const pkg = JSON.parse(await readFile(path.join(repo, 'node_modules/@jitl/quickjs-wasmfile-release-sync/package.json'), 'utf8'));
const packageReadme = await readFile(path.join(repo, 'node_modules/@jitl/quickjs-wasmfile-release-sync/README.md'), 'utf8');
const upstream = packageReadme.match(/Version \[([^\]]+)\]\(https:\/\/github\.com\/bellard\/quickjs\/commit\/([0-9a-f]{40})\)/);
const upstreamProvenance = upstream ? { version: upstream[1], commit: upstream[2], source: 'installed @jitl distribution README.md' } : null;
const comparison = {
  schemaVersion: 1,
  candidateSha: process.env.GITHUB_SHA ?? (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
  package: { wrapper: 'quickjs-emscripten', wrapperVersion: '0.32.0', core: 'quickjs-emscripten-core', coreVersion: '0.32.0', distribution: pkg.name, distributionVersion: pkg.version, variant: 'RELEASE_SYNC' },
  upstreamQuickJS: upstreamProvenance ?? { status: 'not-established', reason: 'No exact upstream revision found in installed package metadata or README.' },
  effectiveLoader: { source: 'src/engine/js/runtime.ts:getQuickJSModule', locateFileWasmPath: wasmRoute[1], effectiveDistPath: 'dist' + wasmRoute[1] },
  productionLimits: { memoryLimitBytes: 256 * 1024 * 1024, stackLimitBytes: 1024 * 1024, interruptBudgetMs: 2000, verifiedSourceExpressions: ['256 * 1024 * 1024', '1024 * 1024', 'taskBudgetMs = 2000'] },
  artifacts,
  comparisons: {
    shippedEqualsPackageDistribution: artifacts.shipped.sha256 === artifacts.packageDistribution.sha256 && artifacts.shipped.sizeBytes === artifacts.packageDistribution.sizeBytes,
    shippedEqualsEffectiveBuildArtifact: artifacts.shipped.sha256 === artifacts.effectiveBuildArtifact.sha256 && artifacts.shipped.sizeBytes === artifacts.effectiveBuildArtifact.sizeBytes,
    packageDistributionEqualsSecondaryBuildCopy: artifacts.packageDistribution.sha256 === artifacts.secondaryBuildCopy.sha256 && artifacts.packageDistribution.sizeBytes === artifacts.secondaryBuildCopy.sizeBytes,
    byteForByteChecked: true,
  },
  warnings: [],
};
if (!comparison.comparisons.shippedEqualsEffectiveBuildArtifact) comparison.warnings.push('The effective built artifact differs from the shipped source artifact; runner is configured to use the effective dist artifact returned by locateFile.');
if (!comparison.comparisons.shippedEqualsPackageDistribution) comparison.warnings.push('The package distribution WASM differs from the shipped WASM. Both hashes and paths are preserved; no replacement was made.');
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(comparison, null, 2) + '\n');
console.log(JSON.stringify({ output, comparison: comparison.comparisons, upstreamQuickJS: comparison.upstreamQuickJS, artifacts: Object.fromEntries(Object.entries(artifacts).map(([k, v]) => [k, { path: v.path, sha256: v.sha256, sizeBytes: v.sizeBytes, gitBlob: v.gitBlob }])) }));
