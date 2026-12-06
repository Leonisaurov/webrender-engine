import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 900, height: 700 };
const styles = `
  .column-parent { display:grid; position:fixed; left:10px; top:10px; width:500px; margin:0; padding:0; border:0;
    grid-template-columns:min-content min-content; grid-template-rows:40px 20px; gap:0; justify-content:start; }
  .column-subgrid, .column-nested { display:grid; position:static; left:auto; top:auto; transform:none;
    min-width:0; margin:0; padding:0; border:0; grid-template-columns:subgrid; }
  .column-subgrid { grid-column:1/3; grid-row:1; }
  .column-nested { grid-column:1/3; grid-row:1; }
  .column-short { grid-column:1; grid-row:1; margin:0; padding:0; border:0; white-space:nowrap; font:20px/24px Arial; }
  .column-long { grid-column:2; grid-row:1; margin:0; padding:0; border:0; white-space:nowrap; font:20px/24px Arial; }
  .column-probe { grid-column:2; grid-row:2; width:1px; height:1px; margin:0; padding:0; border:0; }
  .row-parent { display:grid; position:fixed; left:10px; top:100px; width:160px; margin:0; padding:0; border:0;
    grid-template-columns:160px; grid-template-rows:min-content min-content; column-gap:0; row-gap:0; align-content:start; }
  .row-subgrid, .row-nested { display:grid; position:static; left:auto; top:auto; transform:none;
    min-height:0; margin:0; padding:0; border:0; grid-template-rows:subgrid; }
  .row-subgrid { grid-column:1; grid-row:1/3; }
  .row-nested { grid-column:1; grid-row:1/3; }
  .row-short { grid-column:1; grid-row:1; height:13px; margin:0; padding:0; border:0; }
  .row-long { grid-column:1; grid-row:2; height:73px; margin:0; padding:0; border:0; }
  .row-probe { grid-column:1; grid-row:2; width:1px; height:1px; margin:0; padding:0; border:0; align-self:start; justify-self:start; }
`;

async function measureEngine(page) {
  return page.evaluate(css => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    engine.styleSheets.push(window.__auroraParseCSS(css));
    const create = (tag, className, text = '') => {
      const el = doc.createElement(tag); el.className = className; el.textContent = text; return el;
    };
    const columnParent = create('div', 'column-parent');
    const columnSubgrid = create('div', 'column-subgrid');
    const columnNested = create('div', 'column-nested');
    columnNested.append(create('div', 'column-short', 'i'));
    columnNested.append(create('div', 'column-long', 'WWWWWWWWWWWW'));
    columnSubgrid.append(columnNested);
    const columnProbe = create('div', 'column-probe');
    columnParent.append(columnSubgrid, columnProbe); doc.body.append(columnParent);

    const rowParent = create('div', 'row-parent');
    const rowSubgrid = create('div', 'row-subgrid');
    const rowNested = create('div', 'row-nested');
    rowNested.append(create('div', 'row-short'));
    rowNested.append(create('div', 'row-long'));
    rowSubgrid.append(rowNested);
    const rowProbe = create('div', 'row-probe');
    rowParent.append(rowSubgrid, rowProbe); doc.body.append(rowParent);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return {
      columnTrack: columnProbe._primaryBox.x - columnNested.children[0]._primaryBox.x,
      rowTrack: rowNested.children[1]._primaryBox.y - rowNested.children[0]._primaryBox.y,
      columnNestedWidth: columnNested._primaryBox.width,
      rowNestedHeight: rowNested._primaryBox.height,
    };
  }, styles);
}

async function measureNative(page) {
  return page.evaluate(css => {
    const frame = document.createElement('iframe');
    Object.assign(frame.style, { position:'fixed', left:'-2000px', top:'0', width:'800px', height:'500px', border:'0' });
    document.body.append(frame);
    const doc = frame.contentDocument;
    const style = doc.createElement('style'); style.textContent = css; doc.head.append(style);
    const create = (tag, className, text = '') => {
      const el = doc.createElement(tag); el.className = className; el.textContent = text; return el;
    };
    const columnParent = create('div', 'column-parent');
    const columnSubgrid = create('div', 'column-subgrid');
    const columnNested = create('div', 'column-nested');
    columnNested.append(create('div', 'column-short', 'i'));
    columnNested.append(create('div', 'column-long', 'WWWWWWWWWWWW'));
    columnSubgrid.append(columnNested);
    const columnProbe = create('div', 'column-probe');
    columnParent.append(columnSubgrid, columnProbe); doc.body.append(columnParent);

    const rowParent = create('div', 'row-parent');
    const rowSubgrid = create('div', 'row-subgrid');
    const rowNested = create('div', 'row-nested');
    rowNested.append(create('div', 'row-short'));
    rowNested.append(create('div', 'row-long'));
    rowSubgrid.append(rowNested);
    const rowProbe = create('div', 'row-probe');
    rowParent.append(rowSubgrid, rowProbe); doc.body.append(rowParent);
    const value = {
      columnTrack: columnProbe.getBoundingClientRect().x - columnNested.children[0].getBoundingClientRect().x,
      rowTrack: rowNested.children[1].getBoundingClientRect().y - rowNested.children[0].getBoundingClientRect().y,
      columnNestedWidth: columnNested.getBoundingClientRect().width,
      rowNestedHeight: rowNested.getBoundingClientRect().height,
    };
    frame.remove();
    return value;
  }, styles);
}

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engine = await measureEngine(enginePage);
  const referencePage = await browser.newPage({ viewport });
  await referencePage.goto('about:blank');
  const native = await measureNative(referencePage);
  const close = (a, b) => Math.abs(a - b) < 1;
  const pass = close(engine.columnTrack, native.columnTrack) && close(engine.rowTrack, native.rowTrack) &&
    close(engine.columnNestedWidth, native.columnNestedWidth) && close(engine.rowNestedHeight, native.rowNestedHeight);
  console.log(`${pass ? 'PASS' : 'FAIL'} Grid nested subgrids propagate per-track intrinsic contributions — ${JSON.stringify({ engine, native })}`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
