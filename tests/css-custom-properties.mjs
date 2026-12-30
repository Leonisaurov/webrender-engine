import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const viewport = { width: 640, height: 480 };

const sheetText = '#sheet { --Size: 40px; --size: 80px; width: var(--Size); height: var(--size); color: var(--Size); } #cascade-parent { --sheet: 30px; --important: 20px !important; }';
const htmlMarkup = '<main id=parent><div id=sheet></div><div id=inline></div><div id=css-text></div><div id=setter></div><div id=missing-fallback></div><div id=missing-invalid></div><div id=missing-expression></div><div id=empty-fallback></div><div id=bad-value></div><div id=cycles></div><div id=cycle-fallback></div><div id=chain-forward></div><div id=chain-reverse></div><div id=inherited-parent><div id=inherited-child></div></div><div id=cascade-parent style="--parent:25px;--reset:40px;--inherit:50px;--initial:35px;--important:80px"><div id=cascade-child style="--parent:60px;--reset:unset;--inherit:inherit;--initial:initial"></div></div><div id=invalid-width></div><div id=invalid-color></div><div id=literal></div><div id=upper-var></div></main>';
const auroraSetup = [
  'document.body.innerHTML = ' + JSON.stringify(htmlMarkup) + ';',
  "document.getElementById('inline').style.cssText = '--Size:40px;--size:80px;width:var(--Size);height:var(--size)';",
  "document.getElementById('css-text').style.cssText = '--Size:30px;--size:70px';",
  "const setter = document.getElementById('setter'); setter.style.setProperty('--Size','35px'); setter.style.setProperty('--size','75px'); setter.style.setProperty('WIDTH','55px');",
  "document.getElementById('missing-fallback').style.cssText = 'color:var(--missing, rgb(1, 2, 3)); --nested:var(--absent, var(--also-absent, rgb(3, 4, 5)))';",
  "document.getElementById('missing-invalid').style.cssText = 'color:rgb(4, 5, 6);color:var(--missing)';",
  "document.getElementById('missing-expression').style.cssText = 'display:block;width:calc(var(--missing) 40px)';",
  "document.getElementById('empty-fallback').style.cssText = '--empty: ;color:var(--empty, rgb(7, 8, 9))';",
  "document.getElementById('bad-value').style.cssText = '--bad:12px;color:var(--bad, rgb(9, 8, 7))';",
  "document.getElementById('cycles').style.cssText = '--self:var(--self, 11px);--a:var(--b, 1px);--b:var(--a, 2px);--stable:30px;width:var(--a, 3px);height:var(--self, 12px)';",
  "document.getElementById('cycle-fallback').style.cssText = '--a:var(--b, 1px);--b:var(--a, 2px);width:var(--a, 3px)';",
  "document.getElementById('chain-forward').style.cssText = '--a:var(--b);--b:var(--c);--c:30px;width:var(--a)';",
  "document.getElementById('chain-reverse').style.cssText = '--c:30px;--b:var(--c);--a:var(--b);width:var(--a)';",
  "document.getElementById('inherited-parent').style.cssText = '--base:40px;--derived:var(--base)';",
  "document.getElementById('inherited-child').style.cssText = '--base:80px;width:var(--derived)';",
  "document.getElementById('parent').style.cssText = 'width:240px;color:rgb(0, 0, 200)';",
  "document.getElementById('invalid-width').style.cssText = 'display:block;width:100px;width:var(--missing);height:10px';",
  "document.getElementById('invalid-color').style.cssText = 'color:rgb(200, 0, 0);color:var(--missing)';",
  "document.getElementById('literal').style.cssText = '--literal:\"var(--missing)\";content:var(--literal)';",
  "document.getElementById('upper-var').style.cssText = '--upper:45px;width:VAR(--upper)';",
  "const remove = document.getElementById('setter').style; remove.setProperty('--remove-me','9px'); const beforeEmptyRemoval=remove.getPropertyValue('--remove-me'); remove.setProperty('--remove-me',''); window.__customPropertyEmptyRemoval={before:beforeEmptyRemoval,after:remove.getPropertyValue('--remove-me')};",
].join('\n');

const measure = "(() => { const read=id=>{const e=document.getElementById(id),s=getComputedStyle(e);return {specified:e.style.cssText,customUpper:e.style.getPropertyValue('--Size'),customLower:e.style.getPropertyValue('--size'),computedUpper:s.getPropertyValue('--Size'),computedLower:s.getPropertyValue('--size'),width:s.width,height:s.height,color:s.color,content:s.content}}; const setter=document.getElementById('setter').style; const names=read('sheet'); const inline=read('inline'); const cssText=read('css-text'); const setterValues={upper:setter.getPropertyValue('--Size'),lower:setter.getPropertyValue('--size'),standard:setter.getPropertyValue('width'),standardUpper:setter.getPropertyValue('WIDTH'),removed:setter.removeProperty('--Size'),afterUpper:setter.getPropertyValue('--Size'),lowerAfterRemove:setter.getPropertyValue('--size')}; const fallback=read('missing-fallback'); fallback.nested=getComputedStyle(document.getElementById('missing-fallback')).getPropertyValue('--nested'); const cycles=read('cycles'); cycles.a=getComputedStyle(document.getElementById('cycles')).getPropertyValue('--a'); cycles.b=getComputedStyle(document.getElementById('cycles')).getPropertyValue('--b'); cycles.stable=getComputedStyle(document.getElementById('cycles')).getPropertyValue('--stable'); const parent=getComputedStyle(document.getElementById('inherited-parent')); const child=document.getElementById('inherited-child'); const cascadeParent=getComputedStyle(document.getElementById('cascade-parent')); const cascadeChild=getComputedStyle(document.getElementById('cascade-child')); const cascade={parent:{sheet:cascadeParent.getPropertyValue('--sheet'),important:cascadeParent.getPropertyValue('--important'),parent:cascadeParent.getPropertyValue('--parent')},child:{parent:cascadeChild.getPropertyValue('--parent'),reset:cascadeChild.getPropertyValue('--reset'),inherit:cascadeChild.getPropertyValue('--inherit'),initial:cascadeChild.getPropertyValue('--initial')}}; const invalidWidth=read('invalid-width'); invalidWidth.raw=window.__ENGINE__?window.__ENGINE__.getComputedStyleInfo(window.__ENGINE__.document.getElementById('invalid-width'))?.computed?.find(([name])=>name==='width')?.[1]:null; const invalidColor=read('invalid-color'); return {names,inline,cssText,setter:setterValues,emptyRemoval:window.__customPropertyEmptyRemoval,fallback,missingInvalid:read('missing-invalid'),missingExpression:read('missing-expression'),emptyFallback:read('empty-fallback'),badValue:read('bad-value'),cycles,cycleFallback:read('cycle-fallback'),chains:{forward:read('chain-forward'),reverse:read('chain-reverse')},inheritance:{parent:parent.getPropertyValue('--derived'),child:getComputedStyle(child).getPropertyValue('--derived'),childBase:getComputedStyle(child).getPropertyValue('--base'),width:getComputedStyle(child).width},cascade,invalidWidth,invalidColor,literal:read('literal'),upperVar:read('upper-var')}; })()";

async function runAurora() {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  try {
    await page.goto(base + '/?vw=640&vh=480', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
    await page.evaluate(source => window.__ENGINE__.scriptRuntime.evalScript(source), auroraSetup.split('\n')[0]);
    await page.evaluate(css => { window.__ENGINE__.styleSheets.push(window.__auroraParseCSS(css)); }, sheetText);
    await page.evaluate(source => window.__ENGINE__.scriptRuntime.evalScript(source), auroraSetup.split('\n').slice(1).join('\n'));
    await page.evaluate(() => { window.__ENGINE__.invalidate('style'); window.__ENGINE__.computeAllStyles(); window.__ENGINE__.layoutDocument(); window.__ENGINE__.paint(); });
    const result = await page.evaluate(source => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify(' + source + ')')), measure);
    return result;
  } finally { await page.close(); }
}

async function runChromium() {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  try {
    await page.goto('about:blank');
    const setup = 'document.body.innerHTML = ' + JSON.stringify(htmlMarkup) + "; const style=document.createElement('style'); style.textContent=" + JSON.stringify(sheetText) + "; document.head.appendChild(style);" + auroraSetup.split('\n').slice(1).join('\n');
    await page.evaluate(source => (0, eval)(source), setup);
    const result = await page.evaluate(source => (0, eval)(source), measure);
    return result;
  } finally { await page.close(); }
}

try {
  const [aurora, chromium] = await Promise.all([runAurora(), runChromium()]);
  const report = { schemaVersion: 1, status: 'MEASURED', browser: 'independent Chromium CDP page', aurora, chromium };
  console.log('CSS_CUSTOM_PROPERTIES_PROBE=' + JSON.stringify(report));
  assert.ok(aurora && chromium, 'both independent production measurements must exist');
  assert.equal(report.status, 'MEASURED');
  if (!process.argv.includes('--probe')) {
    const checks = [
      [aurora.names.computedUpper, chromium.names.computedUpper, '40px', 'stylesheet custom-property names preserve case'],
      [aurora.names.computedLower, chromium.names.computedLower, '80px', 'lowercase stylesheet custom property'],
      [aurora.names.width, chromium.names.width, '40px', 'stylesheet var() uses the matching case-sensitive name'],
      [aurora.inline.customUpper, chromium.inline.customUpper, '40px', 'inline cssText preserves custom-property names'],
      [aurora.inline.width, chromium.inline.width, '40px', 'inline var() uses the matching custom-property name'],
      [aurora.cssText.specified, chromium.cssText.specified, '--Size: 30px; --size: 70px;', 'cssText retains distinct custom names'],
      [aurora.setter.upper, chromium.setter.upper, '35px', 'setProperty retains uppercase custom name'],
      [aurora.setter.lowerAfterRemove, chromium.setter.lowerAfterRemove, '75px', 'removeProperty removes only the exact custom name'],
      [aurora.setter.standard, chromium.setter.standard, '55px', 'ordinary property names remain normalized'],
      [aurora.missingExpression.width, chromium.missingExpression.width, '240px', 'missing variable invalidates the whole consuming calculation'],
      [aurora.emptyFallback.color, chromium.emptyFallback.color, 'rgb(0, 0, 200)', 'existing empty custom property suppresses var fallback'],
      [aurora.badValue.color, chromium.badValue.color, 'rgb(0, 0, 200)', 'invalid substituted color becomes inherited unset value'],
      [aurora.cycles.width, chromium.cycles.width, '3px', 'cyclic custom property uses consumer fallback'],
      [aurora.cycles.height, chromium.cycles.height, '12px', 'self-cycle uses consumer fallback'],
      [aurora.cycleFallback.width, chromium.cycleFallback.width, '3px', 'mutual cycle with fallback remains invalid'],
      [aurora.chains.forward.width, chromium.chains.forward.width, '30px', 'forward dependency chain resolves'],
      [aurora.chains.reverse.width, chromium.chains.reverse.width, '30px', 'reverse dependency chain resolves equivalently'],
      [aurora.inheritance.width, chromium.inheritance.width, '40px', 'inherited computed custom value is not re-resolved against child'],
      [aurora.cascade.parent.sheet, chromium.cascade.parent.sheet, '30px', 'stylesheet custom-property declaration is applied'],
      [aurora.cascade.parent.important, chromium.cascade.parent.important, '20px', 'important stylesheet custom property beats normal inline declaration'],
      [aurora.cascade.parent.parent, chromium.cascade.parent.parent, '25px', 'inline style attribute custom property is parsed'],
      [aurora.cascade.child.parent, chromium.cascade.child.parent, '60px', 'child custom property overrides inherited value'],
      [aurora.cascade.child.reset, chromium.cascade.child.reset, '40px', 'unset on unregistered custom property inherits'],
      [aurora.cascade.child.inherit, chromium.cascade.child.inherit, '50px', 'inherit on unregistered custom property uses parent computed value'],
      [aurora.cascade.child.initial, chromium.cascade.child.initial, '', 'initial makes unregistered custom property guaranteed-invalid'],
      [aurora.literal.content, chromium.literal.content, '"var(--missing)"', 'var text inside string is preserved'],
      [aurora.upperVar.width, chromium.upperVar.width, '45px', 'var function matching is ASCII case-insensitive'],
    ];
    for (const [actual, oracle, expected, label] of checks) {
      assert.equal(oracle, expected, `${label}: pinned Chromium expectation`);
      assert.equal(actual, expected, `${label}: Aurora production measurement`);
    }
  }
} finally {
  await browser.close();
}
