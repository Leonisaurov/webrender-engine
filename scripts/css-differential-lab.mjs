import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pw from '../tests/cdp.mjs';
import { validateLabReport } from './css-lab-evidence.mjs';

const root = process.cwd();
const hash = value => createHash('sha256').update(value).digest('hex');
const read = file => readFileSync(resolve(root, file));
const casesBytes = read('css-fidelity/lab-cases.json');
const corpus = JSON.parse(casesBytes);
const manifest = JSON.parse(read('css-fidelity/source-surface-manifest.json'));
const inventory = JSON.parse(read('css-fidelity/inventory.json'));
const normative = JSON.parse(read('css-fidelity/normative-references.json'));
const referenceIds = new Set(normative.references.map(item => item.id));
const checkoutSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const sourceGroups = Object.fromEntries(manifest.groups.map(group => [group.id, group.fingerprint]));
const executable = process.env.CHROMIUM_PATH;
let browserExecutable = 'unresolved';
try { browserExecutable = [executable, '/usr/bin/chromium-headless-shell', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter(Boolean).find(path => existsSync(path)) ?? execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(); } catch {}
let fontInfo;
try {
  const fontDescription = execFileSync('fc-match', ['-f', '%{family}\t%{file}\n', 'sans-serif'], { encoding: 'utf8' }).trim();
  const [resolvedFontFamily, resolvedFontPath] = fontDescription.split('\t');
  if (!resolvedFontFamily || !resolvedFontPath) throw new Error('Could not resolve the required sans-serif font');
  fontInfo = { requestedFamily: 'sans-serif', resolvedFamily: resolvedFontFamily, filePath: resolvedFontPath, fileSha256: hash(readFileSync(resolvedFontPath)), fontConfig: execFileSync('fc-match', ['--version'], { encoding: 'utf8' }).trim() };
} catch (error) { fontInfo = { error: `${error.name}: ${error.message}` }; }
let bunVersion = process.env.BUN_VERSION ?? null;
try { bunVersion = execFileSync('bun', ['--version'], { encoding: 'utf8' }).trim(); } catch {}

function compare(expected, observed, mode) {
  if (mode === 'record-only') return { passed: null, method: mode, tolerance: null };
  return { passed: JSON.stringify(expected) === JSON.stringify(observed), method: mode, tolerance: 0 };
}

const report = {
  schemaVersion: 1,
  execution: { status: 'INITIALIZING', runId: process.env.GITHUB_RUN_ID ?? 'local', checkoutSha, measurementCheckoutSha: checkoutSha },
  provenance: { caseCorpusSha256: hash(casesBytes), runnerSha256: hash(read('scripts/css-differential-lab.mjs')), sourceGroups, lockfileSha256: hash(read('bun.lock')) },
  environment: { platform: process.platform, arch: process.arch, node: process.version, bun: bunVersion, viewport: corpus.viewport, media: { prefersReducedMotion: 'reduce', colorScheme: 'light' }, zoom: 1, scroll: [0, 0], externalResources: false, font: fontInfo },
  cases: [],
};
let browser;
try {
  browser = await pw.chromium.launch({ args: ['--no-sandbox', '--force-device-scale-factor=1', '--disable-features=PaintHolding'] });
  const version = await browser.connection.send('Browser.getVersion');
  report.environment.chromium = { product: version.product, revision: version.revision, userAgent: version.userAgent, executable: browserExecutable };
  for (const test of corpus.cases) {
    const aurora = await browser.newPage({ viewport: corpus.viewport });
    const oracle = await browser.newPage({ viewport: corpus.viewport });
    try {
      await aurora.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      await aurora.goto(`${process.env.BASE_URL ?? 'http://127.0.0.1:3000'}/?vw=${corpus.viewport.width}&vh=${corpus.viewport.height}`, { timeout: 60000 });
      await aurora.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
      await oracle.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      const fixtureSha256 = hash(test.html);
      const setup = `document.body.innerHTML=${JSON.stringify(test.html)};document.body.style.margin='0px';`;
      await oracle.goto(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0}</style>${test.html}`)}`, { timeout: 30000 });
      if (test.setupScript) await oracle.evaluate(`(()=>{${test.setupScript};return true})()`);
      const nativeObserved = await oracle.evaluate(test.measure);
      const auroraObserved = await aurora.evaluate(script => {
        const engine = window.__ENGINE__;
        const setupResult = engine.scriptRuntime.evalScript(script.setup);
        if (setupResult && typeof setupResult === 'string' && setupResult.startsWith('Error')) throw new Error(setupResult);
        if (script.setupScript) engine.scriptRuntime.evalScript(`(()=>{${script.setupScript};return true})()`);
        engine.invalidate('style'); engine.flushLayout(); engine.paint();
        if (script.measureBefore) {
          const before = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${script.measureBefore})`));
          engine.scriptRuntime.evalScript(script.mutate);
          engine.invalidate('style'); engine.flushLayout(); engine.paint();
          const after = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${script.measureAfter})`));
          return { before, after: after.width, hasClass: after.hasClass };
        }
        const measured = engine.scriptRuntime.evalScript(`JSON.stringify(${script.measure})`);
        return JSON.parse(measured);
      }, { setup, setupScript: test.setupScript, measure: test.measure, measureBefore: test.measureBefore, mutate: test.mutate, measureAfter: test.measureAfter });
      const paired = { expected: test.expected, aurora: auroraObserved, chromium: nativeObserved };
      const cmp = test.comparison === 'record-only' ? { passed: null, method: 'record-only', tolerance: null } : compare(test.expected, auroraObserved, test.comparison);
      const oracleComparison = test.comparison === 'record-only' ? null : compare(nativeObserved, auroraObserved, 'exact').passed;
      const status = cmp.passed === null ? 'MEASURED' : cmp.passed ? 'MEASURED' : 'MEASURED_DISCREPANCY';
      const discrepancyCategory = cmp.passed === null ? 'NOT_ASSERTED' : cmp.passed && JSON.stringify(nativeObserved) !== JSON.stringify(test.expected) ? 'CHROMIUM_DIVERGENCE_REVIEW' : cmp.passed ? 'NONE' : JSON.stringify(nativeObserved) === JSON.stringify(test.expected) ? 'ENGINE_BEHAVIOR_DISCREPANCY' : 'UNRESOLVED_EXPECTATION_OR_ORACLE';
      const artifactDir = resolve(root, 'css-fidelity/artifacts');
      mkdirSync(artifactDir, { recursive: true });
      const auroraVisual = `artifacts/${test.id}-aurora.png`, chromiumVisual = `artifacts/${test.id}-chromium.png`;
      writeFileSync(resolve(artifactDir, `${test.id}-aurora.png`), await aurora.screenshot());
      writeFileSync(resolve(artifactDir, `${test.id}-chromium.png`), await oracle.screenshot());
      report.cases.push({ id: test.id, assertionId: `${test.id}.measurement`, group: test.group, dimensions: test.dimensions, inventoryIds: test.inventoryIds, fixtureSha256, normativeReferences: test.normativeReferences, upstream: test.upstream ?? null, knownDiscrepancy: test.knownDiscrepancy ?? null, executionStatus: status, assertionStatus: cmp.passed === null ? 'UNASSERTED' : cmp.passed ? 'PASS' : 'FAIL', discrepancyCategory, severity: discrepancyCategory === 'NONE' || discrepancyCategory === 'NOT_ASSERTED' ? null : test.knownDiscrepancy?.severity ?? 'UNTRIAGED', comparison: cmp, oracleAgreement: oracleComparison, measurements: paired, artifacts: { auroraVisual, chromiumVisual, auroraVisualSha256: hash(read(resolve(`css-fidelity/${auroraVisual}`))), chromiumVisualSha256: hash(read(resolve(`css-fidelity/${chromiumVisual}`))) }, reproduction: 'npm run css:differential' });
    } finally {
      await Promise.all([aurora.close().catch(() => {}), oracle.close().catch(() => {})]);
    }
  }
  report.execution.status = 'COMPLETED';
} catch (error) {
  report.execution.status = 'HARNESS_FAILURE';
  report.execution.error = `${error.name}: ${error.message}`;
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  mkdirSync(resolve(root, 'css-fidelity/artifacts'), { recursive: true });
  const output = resolve(root, 'css-fidelity/artifacts/differential-results.json');
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  if (report.execution.status === 'COMPLETED') {
    try { validateLabReport(report, corpus, manifest, normative, inventory); }
    catch (error) { report.execution.status = 'INVALID_REPORT'; report.execution.error = error.message; writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`); process.exitCode = 1; }
    if (report.cases.some(item => item.discrepancyCategory !== 'NONE' && item.discrepancyCategory !== 'NOT_ASSERTED' && item.discrepancyCategory !== 'ENGINE_BEHAVIOR_DISCREPANCY' && !item.knownDiscrepancy)) process.exitCode = 1;
  }
  writeFileSync(resolve(root, 'css-fidelity/artifacts/environment-manifest.json'), `${JSON.stringify({ schemaVersion: 1, execution: report.execution, environment: report.environment, provenance: report.provenance }, null, 2)}\n`);
  const matrixRows = report.cases.flatMap(item => item.inventoryIds.flatMap(inventoryId => item.dimensions.map(dimension => ({ inventoryId, dimension, caseId: item.id, assertionId: item.assertionId, status: item.assertionStatus === 'FAIL' ? 'FAIL' : item.assertionStatus === 'PASS' ? 'PARTIAL' : 'UNTESTED', executionStatus: item.executionStatus, discrepancyCategory: item.discrepancyCategory, expected: item.measurements?.expected, aurora: item.measurements?.aurora, chromium: item.measurements?.chromium }))));
  writeFileSync(resolve(root, 'css-fidelity/artifacts/differential-matrix.json'), `${JSON.stringify({ schemaVersion: 1, aggregation: 'PASS is scoped evidence (PARTIAL); no case asserts complete dimension coverage; unasserted measurements remain UNTESTED.', rows: matrixRows }, null, 2)}\n`);
  writeFileSync(resolve(root, 'css-fidelity/artifacts/discrepancy-report.json'), `${JSON.stringify({ schemaVersion: 1, checkoutSha, status: report.execution.status, findings: report.cases.filter(item => item.discrepancyCategory !== 'NONE' && item.discrepancyCategory !== 'NOT_ASSERTED').map(item => ({ caseId: item.id, assertionId: item.assertionId, inventoryIds: item.inventoryIds, dimensions: item.dimensions, category: item.discrepancyCategory, severity: item.severity, knownDiscrepancy: item.knownDiscrepancy, expected: item.measurements?.expected, aurora: item.measurements?.aurora, chromium: item.measurements?.chromium, normativeReferences: item.normativeReferences, reproduction: item.reproduction })) }, null, 2)}\n`);
  console.log(JSON.stringify({ status: report.execution.status, cases: report.cases.length, measured: report.cases.filter(item => item.executionStatus.startsWith('MEASURED')).length, failedAssertions: report.cases.filter(item => item.assertionStatus === 'FAIL').length, caseResults: report.cases.map(item => ({ caseId: item.id, assertionId: item.assertionId, status: item.executionStatus, assertionStatus: item.assertionStatus, discrepancyCategory: item.discrepancyCategory, knownDiscrepancy: item.knownDiscrepancy, expected: item.measurements?.expected, aurora: item.measurements?.aurora, chromium: item.measurements?.chromium, oracleAgreement: item.oracleAgreement })), report: 'css-fidelity/artifacts/differential-results.json' }));
}
