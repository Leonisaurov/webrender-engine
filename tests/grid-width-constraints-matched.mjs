import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const cases = [
      ['auto-max','display:grid;max-width:200px;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px',320],
      ['explicit-max','display:grid;width:240px;max-width:120px;grid-template-columns:1fr 1fr;gap:8px',320],
      ['min-wins','display:grid;width:140px;min-width:240px;max-width:180px;grid-template-columns:1fr 1fr;gap:8px',320],
      ['explicit-min','display:grid;width:160px;min-width:260px;grid-template-columns:1fr 1fr',320],
      ['border-box','display:grid;max-width:200px;box-sizing:border-box;padding:10px;border:5px solid black;grid-template-columns:1fr 1fr;gap:8px',320],
      ['content-box','display:grid;max-width:200px;box-sizing:content-box;padding:10px;border:5px solid black;grid-template-columns:1fr 1fr;gap:8px',320],
      ['percentage-max','display:grid;max-width:50%;grid-template-columns:1fr 1fr',320],
      ['narrow-auto-max','display:grid;max-width:200px;grid-template-columns:1fr 1fr;gap:8px',180],
      ['inline-intrinsic-max','display:inline-grid;max-width:100px;grid-template-columns:70px 70px',320],
      ['inline-intrinsic-min','display:inline-grid;min-width:120px;grid-template-columns:30px 30px',320],
      ['inline-under-max','display:inline-grid;max-width:200px;grid-template-columns:30px 30px',320],
      ['fixed-track-overflow','display:grid;max-width:100px;grid-template-columns:70px 70px',320],
      ['vertical-auto-diagnostic','display:grid;writing-mode:vertical-rl;height:100px;max-width:160px;grid-template-columns:30px;grid-template-rows:1fr 1fr;row-gap:8px',320],
      ['vertical-explicit-max','display:grid;writing-mode:vertical-rl;width:240px;height:100px;max-width:160px;grid-template-columns:30px;grid-template-rows:1fr 1fr;row-gap:8px',320],
      ['vertical-explicit-min','display:grid;writing-mode:vertical-rl;width:90px;height:100px;min-width:180px;grid-template-columns:30px;grid-template-rows:1fr 1fr;row-gap:8px',320],
      ['unconstrained','display:grid;grid-template-columns:1fr 1fr;gap:8px',320],
    ];
    const pairs = [];
    for(const [name,style,w] of cases){
      const wrapper=engine.document.createElement('div');
      wrapper.setAttribute('style',`position:fixed;left:-2000px;top:0;width:${w}px;visibility:hidden;margin:0;padding:0;border:0`);
      const grid=engine.document.createElement('div');
      grid.setAttribute('style',style);
      wrapper.appendChild(grid);engine.document.body.appendChild(wrapper);
      const nativeWrapper=document.createElement('div');
      nativeWrapper.style.cssText=`position:fixed;left:-2000px;top:0;width:${w}px;visibility:hidden;margin:0;padding:0;border:0`;
      const nativeGrid=document.createElement('div');nativeGrid.style.cssText=style;
      nativeWrapper.appendChild(nativeGrid);document.body.appendChild(nativeWrapper);
      const children=[],nativeChildren=[];
      for(let i=0;i<2;i++){
        const child=engine.document.createElement('div'),nativeChild=document.createElement('div');
        const childStyle='min-width:0;height:20px;margin:0;padding:0;border:0';
        child.setAttribute('style',childStyle);nativeChild.style.cssText=childStyle;
        grid.appendChild(child);nativeGrid.appendChild(nativeChild);children.push(child);nativeChildren.push(nativeChild);
      }
      pairs.push({name,wrapper,nativeWrapper,grid,nativeGrid,children,nativeChildren});
    }
    engine.invalidate('style');engine.flushLayout();
    const measurements=pairs.map(({name,grid,nativeGrid,children,nativeChildren})=>{
      const box=grid._primaryBox,native=nativeGrid.getBoundingClientRect();
      const actual=[box.width,...children.flatMap(child=>[child._primaryBox.x-box.x,child._primaryBox.width])];
      const reference=[native.width,...nativeChildren.flatMap(child=>{const r=child.getBoundingClientRect();return [r.x-native.x,r.width]})];
      return {name,actual,reference};
    });
    pairs.forEach(({wrapper,nativeWrapper})=>{wrapper.remove();nativeWrapper.remove()});
    engine.invalidate('dom');engine.flushLayout();return measurements;
  });
  console.log('GRID_MIN_MAX_MATCHED '+JSON.stringify(result));
  const scope=process.env.GRID_SCOPE ?? 'all';
  assert.ok(['all','clamp','intrinsic'].includes(scope));
  const relevant=name=>name!=='vertical-auto-diagnostic' &&
    (scope==='all'||(scope==='intrinsic'?name.startsWith('inline-'):!name.startsWith('inline-')));
  const mismatches=result.filter(({name,actual,reference})=>relevant(name)&&actual.some((v,i)=>Math.abs(v-reference[i])>1e-3));
  const deferred=result.filter(({name,actual,reference})=>!relevant(name)&&actual.some((v,i)=>Math.abs(v-reference[i])>1e-3));
  console.log('GRID_SCOPE '+JSON.stringify({scope,deferred}));
  assert.deepEqual(mismatches,[],'Shared grid width constraints and track positions must match actual Chromium in '+scope+' scope');
}finally{await browser.close();}
