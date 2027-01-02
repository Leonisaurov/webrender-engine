import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const setup = `(() => {
    document.body.innerHTML = '';
    const make = (id, css, parent = document.body) => {
      const element = document.createElement('div'); element.id = id;
      element.style.cssText = css; parent.appendChild(element); return element;
    };
    const parent = make('percent-parent', 'display:block;width:240px;height:200px');
    make('direct', 'display:block;box-sizing:content-box;width:calc(40px + 60px);height:calc(20px + 30px);padding:10px;border:2px solid', parent);
    make('border-box', 'display:block;box-sizing:border-box;width:calc(40px + 60px);height:50px;padding:10px;border:2px solid', parent);
    const variable = make('variable', 'display:block;--size:calc(30px + 70px);width:var(--size);height:20px', parent);
    make('percentage', 'display:block;width:50%;height:25%', parent);
    make('font-relative', 'display:block;font-size:10px;width:calc(2em + 10px);height:1.5em', parent);
    make('viewport-relative', 'display:block;width:calc(10vw + 4px);height:calc(5vh + 2px)', parent);
    make('transformed', 'display:block;width:100px;height:20px;transform:scale(2)', parent);
    make('no-box', 'display:none;width:calc(20px + 30px);height:calc(5px + 5px)', parent);
    make('logical', 'display:block;writing-mode:vertical-rl;inline-size:50px;block-size:80px', parent);
    make('min-constrained', 'display:block;width:100px;min-width:calc(60px + 60px);height:20px', parent);
    make('max-constrained', 'display:block;width:100px;max-width:calc(30px + 40px);height:20px', parent);
    make('fractional', 'display:block;width:calc(0.125px + 0.125px);height:calc(0.2px + 0.3px)', parent);
    make('contents', 'display:contents;width:calc(20px + 30px);height:calc(5px + 5px)', parent);
    make('inline', 'display:inline;width:100px;height:20px', parent);
    return variable.id;
  })()`;
  await page.evaluate(source => window.__ENGINE__.scriptRuntime.evalScript(source), setup);
  await page.evaluate(() => { window.__ENGINE__.invalidate('style'); window.__ENGINE__.flushLayout(); window.__ENGINE__.paint(); });

  const result = await page.evaluate(() => {
    const guest = source => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify(${source})`));
    const ids = ['direct', 'border-box', 'variable', 'percentage', 'font-relative', 'viewport-relative', 'transformed', 'no-box', 'logical', 'min-constrained', 'max-constrained', 'fractional', 'contents', 'inline'];
    const values = Object.fromEntries(ids.map(id => [id, guest(`(() => { const e=document.getElementById('${id}'),s=getComputedStyle(e),r=e.getBoundingClientRect(); return {specified:e.style.width,inline:e.style.getPropertyValue('width'),computed:s.width,property:s.getPropertyValue('width'),height:s.height,minWidth:s.minWidth,maxWidth:s.maxWidth,inlineSize:s.inlineSize,inlineSizeProperty:s.getPropertyValue('inline-size'),blockSize:s.blockSize,blockSizeProperty:s.getPropertyValue('block-size'),rect:[r.width,r.height]}; })()`)]));
    const info = window.__ENGINE__.getComputedStyleInfo(window.__ENGINE__.document.getElementById('direct'));
    return { values, rawDiagnostic: info?.computed?.find(([property]) => property === 'width')?.[1] };
  });

  assert.equal(result.values.direct.specified, 'calc(40px + 60px)');
  assert.equal(result.values.direct.inline, 'calc(40px + 60px)');
  assert.equal(result.values.direct.computed, '100px');
  assert.equal(result.values.direct.property, '100px');
  assert.equal(result.values.direct.height, '50px');
  assert.deepEqual(result.values.direct.rect, [124, 74]);
  assert.equal(result.rawDiagnostic, 'calc(40px + 60px)', 'internal diagnostic retains the computed-style storage value');

  assert.equal(result.values['border-box'].computed, '100px');
  assert.equal(result.values['border-box'].height, '50px');
  assert.deepEqual(result.values['border-box'].rect, [100, 50]);
  assert.equal(result.values.variable.computed, '100px');
  assert.equal(result.values.variable.inline, 'var(--size)');
  assert.equal(result.values.percentage.computed, '120px');
  assert.equal(result.values.percentage.height, '50px');
  assert.equal(result.values['font-relative'].computed, '30px');
  assert.equal(result.values['font-relative'].height, '15px');
  assert.equal(result.values['viewport-relative'].computed, '68px');
  assert.equal(result.values['viewport-relative'].height, '26px');
  assert.equal(result.values.transformed.computed, '100px');
  assert.equal(result.values.transformed.rect[0], 200, 'transformed client rectangle is not used as CSS width');
  assert.equal(result.values['no-box'].computed, '50px');
  assert.equal(result.values.logical.inlineSize, '50px');
  assert.equal(result.values.logical.inlineSizeProperty, '50px');
  assert.equal(result.values.logical.blockSize, '80px');
  assert.equal(result.values.logical.blockSizeProperty, '80px');
  assert.equal(result.values['min-constrained'].computed, '120px');
  assert.equal(result.values['min-constrained'].minWidth, '120px');
  assert.equal(result.values['max-constrained'].computed, '70px');
  assert.equal(result.values['max-constrained'].maxWidth, '70px');
  assert.equal(result.values.fractional.computed, '0.25px');
  assert.equal(result.values.fractional.height, '0.5px');
  assert.equal(result.values.contents.computed, '50px');
  assert.equal(result.values.inline.computed, '100px', 'non-replaced in-flow inline keeps computed width when used width does not apply');

  await page.evaluate(() => {
    window.__ENGINE__.scriptRuntime.evalScript(`document.getElementById('variable').style.setProperty('--size', 'calc(25px + 35px)'); document.getElementById('percent-parent').style.width = '300px';`);
    window.__ENGINE__.invalidate('style'); window.__ENGINE__.flushLayout(); window.__ENGINE__.paint();
  });
  const dynamic = await page.evaluate(() => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify({variable:getComputedStyle(document.getElementById('variable')).width,percent:getComputedStyle(document.getElementById('percentage')).width})`)));
  assert.deepEqual(dynamic, { variable: '60px', percent: '150px' });

  await page.evaluate(() => {
    window.__ENGINE__.setViewport(800, 600);
    window.__ENGINE__.invalidate('style'); window.__ENGINE__.flushLayout(); window.__ENGINE__.paint();
  });
  const viewportAfterResize = await page.evaluate(() => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify({width:getComputedStyle(document.getElementById('viewport-relative')).width,height:getComputedStyle(document.getElementById('viewport-relative')).height})`)));
  assert.deepEqual(viewportAfterResize, { width: '84px', height: '32px' });

  console.log('PASS CSSOM sizing values resolve through Aurora style and layout');
} finally {
  await browser.close();
}
