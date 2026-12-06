import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const viewport = { width: 340, height: 200 };
const markerDefs = `<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse" markerUnits="userSpaceOnUse" viewBox="0 0 10 10"><path d="M0 0L10 5L0 10Z" fill="context-stroke"/></marker></defs>`;
const style = `fill="none" stroke-width="2" marker-start="url(#arrow)" marker-mid="url(#arrow)" marker-end="url(#arrow)"`;
const referenceMarkup = `<svg viewBox="0 0 340 160" style="position:fixed;left:0;top:0;width:340px;height:160px;background:white">${markerDefs}
  <path d="M18 16H90V58H18Z" stroke="#d6336c" ${style}/>
  <path d="M173 38A23 23 0 0 1 150 61A23 23 0 0 1 127 38A23 23 0 0 1 150 15A23 23 0 0 1 173 38Z" stroke="#1864ab" ${style}/>
  <path d="M295 38A35 21 0 0 1 260 59A35 21 0 0 1 225 38A35 21 0 0 1 260 17A35 21 0 0 1 295 38Z" stroke="#2b8a3e" ${style}/>
</svg>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport, deviceScaleFactor: dpr });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineResult = await enginePage.evaluate(({ html, width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const create = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    const svg = create('svg', { viewBox: '0 0 340 160' });
    svg.style.cssText = 'position:fixed;left:0;top:0;width:340px;height:160px;background:white';
    const defs = create('defs');
    const marker = create('marker', { id: 'arrow', markerWidth: 10, markerHeight: 10, refX: 8, refY: 5,
      orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse', viewBox: '0 0 10 10' });
    marker.appendChild(create('path', { d: 'M0 0L10 5L0 10Z', fill: 'context-stroke' }));
    defs.appendChild(marker); svg.appendChild(defs);
    svg.appendChild(create('rect', { x: 18, y: 16, width: 72, height: 42, fill: 'none', stroke: '#d6336c',
      'stroke-width': 2, 'marker-start': 'url(#arrow)', 'marker-mid': 'url(#arrow)', 'marker-end': 'url(#arrow)' }));
    svg.appendChild(create('circle', { cx: 150, cy: 38, r: 23, fill: 'none', stroke: '#1864ab',
      'stroke-width': 2, 'marker-start': 'url(#arrow)', 'marker-mid': 'url(#arrow)', 'marker-end': 'url(#arrow)' }));
    svg.appendChild(create('ellipse', { cx: 260, cy: 38, rx: 35, ry: 21, fill: 'none', stroke: '#2b8a3e',
      'stroke-width': 2, 'marker-start': 'url(#arrow)', 'marker-mid': 'url(#arrow)', 'marker-end': 'url(#arrow)' }));
    doc.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { html: referenceMarkup, ...viewport });
  const enginePng = PNG.sync.read(Buffer.from(engineResult.split(',')[1], 'base64'));

  const referencePage = await browser.newPage({ viewport, deviceScaleFactor: dpr });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(html => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = html;
  }, referenceMarkup);
  const referencePng = PNG.sync.read(await referencePage.screenshot({ clip: { x: 0, y: 0, ...viewport } }));
  const differences = pixelmatch(referencePng.data, enginePng.data, null, enginePng.width, enginePng.height, { threshold: 0.12 });
  const allowedDifferences = 250 * dpr * dpr;
  const pass = differences <= allowedDifferences;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG rect/circle/ellipse markers match equivalent path geometry at DPR ${dpr} (${differences} differing pixels)`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
