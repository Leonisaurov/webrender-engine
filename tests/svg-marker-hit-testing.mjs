import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 120, height = 60;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineHits = await enginePage.evaluate(({ width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('id', 'root'); svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('style', `position:fixed;left:0;top:0;width:${width}px;height:${height}px`);
    const defs = doc.createElementNS(svg.namespaceURI, 'defs');
    const marker = doc.createElementNS(svg.namespaceURI, 'marker');
    for (const [name, value] of Object.entries({ id: 'arrow', viewBox: '0 0 10 10', markerWidth: 10, markerHeight: 10,
      refX: 8, refY: 5, markerUnits: 'userSpaceOnUse', orient: 'auto' })) marker.setAttribute(name, String(value));
    const arrow = doc.createElementNS(svg.namespaceURI, 'path');
    arrow.setAttribute('d', 'M0 0L10 5L0 10Z'); arrow.setAttribute('fill', '#e03131');
    marker.appendChild(arrow); defs.appendChild(marker); svg.appendChild(defs);
    const line = doc.createElementNS(svg.namespaceURI, 'line');
    for (const [name, value] of Object.entries({ id: 'marker-source', x1: 20, y1: 30, x2: 80, y2: 30,
      stroke: '#1864ab', 'stroke-width': 2, 'marker-end': 'url(#arrow)' })) line.setAttribute(name, String(value));
    svg.appendChild(line); doc.body.appendChild(svg);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const hit = (x, y) => engine.scriptRuntime.evalScript(`document.elementFromPoint(${x},${y})?.id || document.elementFromPoint(${x},${y})?.tagName || null`);
    return [[79, 28], [76, 30]].map(([x, y]) => hit(x, y));
  }, { width, height });

  const referencePage = await browser.newPage({ viewport: { width, height } });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(() => {
    document.body.innerHTML = `<svg id="root" style="position:fixed;left:0;top:0;width:120px;height:60px" viewBox="0 0 120 60"><defs><marker id="arrow" viewBox="0 0 10 10" markerWidth="10" markerHeight="10" refX="8" refY="5" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#e03131"/></marker></defs><line id="marker-source" x1="20" y1="30" x2="80" y2="30" stroke="#1864ab" stroke-width="2" marker-end="url(#arrow)"/></svg>`;
  });
  const chromiumHits = await referencePage.evaluate(() => [[79, 28], [76, 30]]
    .map(([x, y]) => document.elementFromPoint(x, y)?.id || document.elementFromPoint(x, y)?.tagName || null));
  const pass = engineHits[0] === 'marker-source' && engineHits[1] === 'marker-source' &&
    chromiumHits[0] === 'root' && chromiumHits[1] === 'marker-source';
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG marker hit-testing targets its source shape outside the stroke; Chromium currently returns the SVG root there — ${JSON.stringify({ engineHits, chromiumHits })}`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
