import { readFileSync } from 'node:fs';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const source = readFileSync(new URL('../src/engine/css/values.ts', import.meta.url), 'utf8');
const table = source.match(/const NAMED_COLORS: Record<string, string> = \{([\s\S]*?)\n\};/);
const names = table?.[1].match(/\b([a-z][a-z0-9]*):/gi)?.map(match => match.slice(0, match.indexOf(':'))) ?? [];
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const report = await page.evaluate(colors => {
    const engine = window.__ENGINE__;
    const host = document.createElement('canvas').getContext('2d');
    if (!host) return { error: 'host canvas unavailable' };
    const probes = colors.map(name => {
      const element = engine.document.createElement('div');
      element.setAttribute('style', `background-color:${name}`);
      engine.document.body.appendChild(element);
      return element;
    });
    engine.invalidate('style');
    engine.flushLayout();
    const results = probes.map((element, index) => {
      const name = colors[index];
      host.clearRect(0, 0, 1, 1);
      host.fillStyle = 'rgb(1, 2, 3)';
      host.fillStyle = name;
      const accepted = host.fillStyle !== 'rgb(1, 2, 3)';
      host.fillRect(0, 0, 1, 1);
      const expected = Array.from(host.getImageData(0, 0, 1, 1).data);
      const color = element._computedStyle.backgroundColor;
      const actual = [color.r, color.g, color.b, color.a * 255];
      return { name, accepted, expected, actual };
    });
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      ${colors.map(name => `CSS.supports('color', '${name}')`).join(',')},
      CSS.supports('color', 'plum2')
    ])`));
    probes.forEach(element => element.remove());
    engine.invalidate('dom');
    engine.flushLayout();
    return { results, supports };
  }, names);

  const mismatches = report.error ? [report.error] : report.results
    .filter(result => !result.accepted || result.expected.some((value, index) => Math.abs(value - result.actual[index]) > 1))
    .map(result => `${result.name}: browser=[${result.expected}] engine=[${result.actual}]`);
  const supportOk = report.supports?.length === 149 && report.supports.slice(0, 148).every(Boolean) && report.supports[148] === false;
  if (names.length !== 148) mismatches.push(`la tabla contiene ${names.length} entradas; se esperaban 148`);
  if (new Set(names).size !== 148) mismatches.push('la tabla contiene nombres duplicados');
  if (!supportOk) mismatches.push('CSS.supports no coincide con los 148 nombres estándar y rechaza plum2');
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} 148 nombres de color CSS contrastados contra Canvas`);
  for (const mismatch of mismatches) console.error(mismatch);
  if (mismatches.length) process.exitCode = 1;
} finally {
  await browser.close();
}
