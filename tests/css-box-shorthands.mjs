import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const guest = async source => {
    const result = await page.evaluate(source => {
      const wrapped = `JSON.stringify((()=>{try{return (${source})}catch(error){return {__guestError:String(error)}}})())`;
      return window.__ENGINE__.scriptRuntime.evalScript(wrapped);
    }, source);
    if (typeof result !== 'string') throw new Error(`Aurora guest returned no result: ${String(result)}`);
    const value = JSON.parse(result);
    if (value?.__guestError) throw new Error(`Aurora guest failed: ${value.__guestError}`);
    return value;
  };

  const actual = await guest(`(() => {
    document.body.innerHTML = '';
    const make = (id, css) => {
      const e = document.createElement('div'); e.id = id; e.style.cssText = 'display:block;position:absolute;width:100px;height:40px;' + css;
      document.body.appendChild(e); return e;
    };
    const vals = e => ({top:getComputedStyle(e).marginTop,right:getComputedStyle(e).marginRight,bottom:getComputedStyle(e).marginBottom,left:getComputedStyle(e).marginLeft});
    const arities = {};
    for (const [name, shorthand] of [['margin','margin'],['padding','padding'],['inset','inset']]) {
      for (let n=1;n<=4;n++) { const e=make(name+n, shorthand + ':' + ['1px','2px','3px','4px'].slice(0,n).join(' ')); arities[name+n]=name==='margin'?vals(e):name==='padding'?{top:getComputedStyle(e).paddingTop,right:getComputedStyle(e).paddingRight,bottom:getComputedStyle(e).paddingBottom,left:getComputedStyle(e).paddingLeft}:{top:getComputedStyle(e).top,right:getComputedStyle(e).right,bottom:getComputedStyle(e).bottom,left:getComputedStyle(e).left}; }
    }
    const bad = make('bad','margin:8px'); bad.style.setProperty('margin','1px 2px 3px 4px 5px');
    const order = make('order','margin:1px;margin-top:2px;margin:3px');
    const invalidLonghand = make('invalid-longhand','padding:8px;padding-left:-1px');
    const supports = {marginFive:CSS.supports('margin','1px 2px 3px 4px 5px'),paddingNegative:CSS.supports('padding','-1px'),paddingCalc:CSS.supports('padding','calc(2px + 3px)'),insetAuto:CSS.supports('inset','auto -1px')};
    const vars = make('variables','margin:9px;--box:1px 2px 3px 4px 5px;margin:var(--box)');
    const result = {arities,bad:{value:bad.style.getPropertyValue('margin'),cssText:bad.style.cssText,top:getComputedStyle(bad).marginTop,right:getComputedStyle(bad).marginRight,bottom:getComputedStyle(bad).marginBottom,left:getComputedStyle(bad).marginLeft},order:{top:getComputedStyle(order).marginTop,cssText:order.style.cssText},invalidLonghand:{value:invalidLonghand.style.getPropertyValue('padding-left'),left:getComputedStyle(invalidLonghand).paddingLeft},supports,variables:{margin:getComputedStyle(vars).marginTop,cssText:vars.style.cssText}};
    return result;
  })()`);
  console.log('CSS_BOX_SHORTHANDS=' + JSON.stringify(actual));
  // Baseline mode deliberately records the actual production result without
  // asserting the correction. Set CSS_BOX_ASSERT=1 for the final regression gate.
  if (process.env.CSS_BOX_ASSERT === '1') {
    const expectedArities = {
      margin1:{top:'1px',right:'1px',bottom:'1px',left:'1px'},
      margin2:{top:'1px',right:'2px',bottom:'1px',left:'2px'},
      margin3:{top:'1px',right:'2px',bottom:'3px',left:'2px'},
      margin4:{top:'1px',right:'2px',bottom:'3px',left:'4px'},
      padding1:{top:'1px',right:'1px',bottom:'1px',left:'1px'},
      padding2:{top:'1px',right:'2px',bottom:'1px',left:'2px'},
      padding3:{top:'1px',right:'2px',bottom:'3px',left:'2px'},
      padding4:{top:'1px',right:'2px',bottom:'3px',left:'4px'},
      inset1:{top:'1px',right:'1px',bottom:'1px',left:'1px'},
      inset2:{top:'1px',right:'2px',bottom:'1px',left:'2px'},
      inset3:{top:'1px',right:'2px',bottom:'3px',left:'2px'},
      inset4:{top:'1px',right:'2px',bottom:'3px',left:'4px'},
    };
    const failures = [];
    for (const [key, expected] of Object.entries(expectedArities)) if (JSON.stringify(actual.arities[key]) !== JSON.stringify(expected)) failures.push(key);
    if (actual.bad.value !== '8px' || actual.bad.top !== '8px') failures.push('invalid-five-component-recovery');
    if (actual.order.top !== '3px') failures.push('shorthand-longhand-source-order');
    if (actual.invalidLonghand.value !== '8px' || actual.invalidLonghand.left !== '8px') failures.push('negative-padding-rejection');
    if (actual.supports.marginFive || actual.supports.paddingNegative || !actual.supports.paddingCalc || !actual.supports.insetAuto) failures.push('supports-validation');
    if (actual.variables.margin !== '0px') failures.push('computed-time-invalid-shorthand-unset');
    if (failures.length) { console.error('CSS_BOX_ASSERTIONS_FAILED=' + JSON.stringify(failures)); process.exitCode = 1; }
    else console.log('PASS CSS box shorthand production-path assertions');
  }
} finally { await browser.close(); }
