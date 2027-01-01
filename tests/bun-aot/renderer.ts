import { HTMLParser } from '../../src/engine/html/parser';
import { parseStylesheet } from '../../src/engine/css/parser';
import { StyleEngine, ComputedStyle, evaluateMedia } from '../../src/engine/css/cascade';
import { UA_CSS_NORMALIZED } from '../../src/engine/css/uasheet';
import { LayoutEngine } from '../../src/engine/layout/layout';
import { createFlexLayout } from '../../src/engine/layout/flexbox';
import { createGridLayout } from '../../src/engine/layout/grid';
import { createTableLayout } from '../../src/engine/layout/table';
import { installReplacedLayout } from '../../src/engine/layout/replaced';
import type { Box } from '../../src/engine/layout/box';
import type { Element } from '../../src/engine/dom/nodes';
import type { FontStyle, TextBackend } from '../../src/engine/text/metrics';

const textBackend: TextBackend = {
  measureText(text: string, style: FontStyle) { return [...text].length * style.size * 0.5; },
  fontMetrics(style: FontStyle) { return { ascent: style.size * 0.8, descent: style.size * 0.2, lineHeight: style.size, xHeight: style.size * 0.5 }; },
  tabularDigitAdvance(style: FontStyle) { return style.size * 0.5; },
  inlineLineAdvance() { return null; }, lineStrutMetrics() { return null; },
  alignedBaselineShift() { return 0; },
};
const viewport = { width: 960, height: 700 };
const baseCss = 'html,body{margin:0}*{box-sizing:border-box}main{width:900px;margin:10px;padding:12px;background:#111}article{border:2px solid #888;padding:8px;min-width:0}h2{font:18px Arial;margin:0 0 4px}p{font:14px Arial;margin:0}.badge{width:30px;height:15px;background:#f04}';
const fixtures = [
  {name:'flex-wrap', css:baseCss+'main{display:flex;gap:8px;flex-wrap:wrap}article{flex:1 1 180px}article:nth-child(3n){flex-basis:230px}.badge{margin-left:auto}', body:Array.from({length:24},(_,i)=>'<article id="item'+i+'"><h2>Panel '+i+'</h2><p>Performance evidence '+i+'</p><div class="badge"></div></article>').join('') },
  {name:'grid-span', css:baseCss+'main{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;grid-auto-rows:minmax(50px,auto)}article:nth-child(5n){grid-column:span 2}.badge{margin-top:4px}', body:Array.from({length:24},(_,i)=>'<article id="item'+i+'"><h2>Panel '+i+'</h2><p>Grid evidence '+i+'</p><div class="badge"></div></article>').join('') },
];
function run(f: typeof fixtures[number]) {
  const t0=performance.now();
  const doc=HTMLParser.parseDocument('<!doctype html><html><head><title>Fixture</title></head><body><main>'+f.body+'</main></body></html>').getDocument();
  const sheets=[parseStylesheet(f.css)];
  const style=new StyleEngine({viewport,rootFontSize:16,sheets,uaSheet:parseStylesheet(UA_CSS_NORMALIZED),mediaActive:c=>evaluateMedia(c,viewport),containerActive:()=>false});
  const t1=performance.now();
  let computed=0;
  function walk(el:Element,parent:ComputedStyle|null) {
    const s=style.computeStyle(el,parent);
    s.viewportRef=viewport; s.rootFontSizeRef=16;
    el._computedStyle=s;
    computed++;
    for(const child of el.children) walk(child,s);
  }
  if (!doc.documentElement) throw new Error('empty document');
  walk(doc.documentElement,null);
  const t2=performance.now();
  const layout=new LayoutEngine(viewport,textBackend);
  layout._flexImpl=createFlexLayout(layout); layout._gridImpl=createGridLayout(layout); layout._tableImpl=createTableLayout(layout);
  installReplacedLayout(layout);
  const result=layout.layoutDocument(doc);
  const t3=performance.now();
  const boxes: (number|string)[][]=[];
  for(let i=0;i<24;i++){
    const el=doc.getElementById('item'+i);
    const b=(el as (Element & {_primaryBox?:Box}) | null)?._primaryBox;
    if(!b || !(b.width>0 && b.height>0) || !Number.isFinite(b.x+b.y+b.width+b.height)) throw new Error('invalid box '+i);
    boxes.push([b.x,b.y,b.width,b.height,b.contentW,b.contentH,el!._computedStyle!.display]);
  }
  if(computed<90 || boxes.length!==24 || !(result.documentWidth>0&&result.documentHeight>0)) throw new Error('nontrivial layout missing');
  return {parse:t1-t0,cascade:t2-t1,layout:t3-t2,total:t3-t0,geometry:{computed, width:result.documentWidth,height:result.documentHeight,boxes}};
}
type Timings={parse:number;cascade:number;layout:number;total:number};
const results: {name:string;geometry:ReturnType<typeof run>['geometry'];times:Timings[]}[]=[];
for(const f of fixtures){
  const times:Timings[]=[];
  const reference=run(f).geometry;
  for(let i=0;i<2;i++) run(f);
  for(let i=0;i<8;i++){
    const r=run(f);
    if(JSON.stringify(r.geometry)!==JSON.stringify(reference)) throw new Error('geometry drift '+f.name);
    times.push({parse:r.parse,cascade:r.cascade,layout:r.layout,total:r.total});
  }
  results.push({name:f.name,geometry:reference,times});
}
console.log(JSON.stringify(results));
