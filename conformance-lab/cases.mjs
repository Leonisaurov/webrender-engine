import {upstreamCases} from './upstream.mjs';
import {localAppCases} from './local-app-cases.mjs';
import {platformCases} from './platform-cases.mjs';
import {guestNavigationCases} from './guest-navigation-cases.mjs';
import {svgClipCases} from './svg-clip-cases.mjs';
import {interactionCases} from './interaction-cases.mjs';
import {compositionCases} from './composition-policy.mjs';
// Authored fixtures; not imported WPT/Test262. Guest expression is identical in both engines.
const doc=(body='',css='')=>'<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:white}'+css+'</style></head><body>'+body+'</body></html>';
const c=(id,spec,module,html,expression,expected,extra={})=>({id,spec,module,html,expression,expected,...extra});
const graphNodes={
 root:{color:'#00aa00',links:[{rel:'match',to:'branch'},{rel:'match',to:'fallback'}]},
 branch:{color:'#00aa00',links:[{rel:'match',to:'leaf'},{rel:'mismatch',to:'red'}]},
 fallback:{color:'#0000ff',links:[]},
 leaf:{color:'#00aa00',links:[]},
 red:{color:'#ff0000',links:[]}
};
const graphDoc=(node)=>'<!doctype html><meta charset="utf-8">'+node.links.map(e=>'<link rel="'+e.rel+'" href="'+e.to+'.html">').join('')+'<style>html,body{margin:0;background:white}div{width:100px;height:100px;background:'+node.color+'}</style><div></div>';
const graphPrefix='upstream/lab-recursive/';
const graphFixture={id:'lab-recursive-reference',spec:'LAB',module:'reftest/recursive',kind:'reftest-recursive',html:graphDoc(graphNodes.root),fixture:graphPrefix+'root.html',nodes:graphNodes,root:'root',resources:Object.fromEntries(Object.entries(graphNodes).map(([key,node])=>[graphPrefix+key+'.html',graphDoc(node)])),prefix:graphPrefix,viewport:{width:320,height:200}};
export const cases=[
 c('html-entities','HTML','html/tokenizer',doc('<p id="x" title="a&amp;b">&lt;hola&gt; &copy;</p>'),'[document.getElementById("x").textContent,document.getElementById("x").getAttribute("title")]',['<hola> ©','a&b']),
 c('html-implied-li','HTML','html/parser',doc('<ul id="x"><li>A<li>B</ul>'),'Array.from(document.querySelectorAll("#x > li"),e=>e.textContent)',['A','B']),
 c('html-template-content','HTML','html/parser',doc('<template id="x"><span>hello</span></template>'),'document.getElementById("x").content.firstChild.textContent','hello'),
 c('dom-reorder','DOM','dom/nodes',doc('<div id="x"><i>A</i><i>B</i></div>'),'(()=>{let x=document.getElementById("x");x.insertBefore(x.lastChild,x.firstChild);return x.textContent})()','BA'),
 c('dom-class-toggle','DOM','dom/nodes',doc('<div id="x" class="a"></div>'),'(()=>{let x=document.getElementById("x");x.classList.toggle("a",false);x.classList.toggle("b",true);return [x.classList.contains("a"),x.classList.contains("b")]})()',[false,true]),
 c('es-map','ECMAScript','js/QuickJS',doc(),'Array.from(new Map([["a",1],["b",2]]).values())',[1,2]),
 c('es-bigint','ECMAScript','js/QuickJS',doc(),'String(9007199254740993n+2n)','9007199254740995'),
 c('es-optional','ECMAScript','js/QuickJS',doc(),'({x:null}).x?.foo ?? 42',42),
 c('css-selector','Selectors 4','css/matcher',doc('<main><p class="a">A</p><p>B</p><p class="a">C</p></main>'),'Array.from(document.querySelectorAll("main > p.a:nth-child(odd)"),e=>e.textContent)',['A','C']),
 c('css-specificity','CSS Cascade','css/cascade',doc('<div id="x" class="a">X</div>','#x{color:red}.a{color:blue}'),'getComputedStyle(document.getElementById("x")).color','rgb(255, 0, 0)',{normalize:'color'}),
 c('css-important','CSS Cascade','css/cascade',doc('<div id="x" style="color:blue">X</div>','#x{color:red!important}'),'getComputedStyle(document.getElementById("x")).color','rgb(255, 0, 0)',{normalize:'color'}),
 c('layout-box','CSS Box','layout/block',doc('<div id="x"></div>','#x{margin:10px;width:80px;height:40px;padding:5px;border:2px solid black}'),'(()=>{let r=document.getElementById("x").getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()',[10,10,94,54],{tolerance:0.5}),
 c('layout-flex','CSS Flexbox','layout/flexbox',doc('<div id="p"><div></div><div id="x"></div></div>','#p{display:flex;width:160px;height:40px;gap:10px}#p>div{flex:1}'),'(()=>{let r=document.getElementById("x").getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()',[85,0,75,40],{tolerance:0.5}),
 c('layout-grid','CSS Grid','layout/grid',doc('<div id="p"><div></div><div id="x"></div></div>','#p{display:grid;grid-template-columns:40px 60px;gap:5px;height:30px}'),'(()=>{let r=document.getElementById("x").getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()',[45,0,60,30],{tolerance:0.5}),
 c('sticky-horizontal-reference','CSS Positioned Layout','layout/sticky',doc('<div id="p"><div id="l"></div><div id="r"></div></div>','html{width:3000px;margin:0}#p{position:relative;display:flex;justify-content:space-between;width:3000px;height:80px;margin:0;padding:0}#l{position:sticky;left:10px;top:0;width:50px;height:20px;margin:0 0 0 5px;background:red}#r{position:sticky;right:10px;top:30px;width:50px;height:20px;margin:0 7px 0 0;background:blue}'),'(()=>{const l=document.getElementById("l"),r=document.getElementById("r");const pos=()=>[l.getBoundingClientRect().x,r.getBoundingClientRect().x];let a=pos();scrollTo(100,0);let b=[scrollX,...pos()];scrollTo(0,0);return [a,b,pos()]})()',null,{referenceOnly:true,viewport:{width:1440,height:900},tolerance:0.5}),
 c('paint-block','CSS Backgrounds','paint/painter',doc('<div id="x"></div>','#x{position:absolute;left:24px;top:20px;width:100px;height:80px;background:#ff0000;border:4px solid #0000ff}'),null,null,{visual:true,samples:[[35,35,[255,0,0,255]],[25,21,[0,0,255,255]],[200,100,[255,255,255,255]]]}),
 c('paint-svg','SVG 2','svg/svgrender',doc('<svg width="180" height="140" viewBox="0 0 180 140" style="display:block"><rect x="15" y="15" width="70" height="60" fill="#00aa00"/><circle cx="125" cy="80" r="30" fill="#0000ff"/></svg>'),null,null,{visual:true,samples:[[30,30,[0,170,0,255]],[125,80,[0,0,255,255]],[200,100,[255,255,255,255]]]}),
 c('event-bubble','DOM Events','events/runtime',doc('<div id="p"><button id="x">X</button></div>'),'(()=>{let out=[],p=document.getElementById("p"),x=document.getElementById("x");p.addEventListener("lab",()=>out.push("parent"));x.addEventListener("lab",e=>{out.push("target");e.preventDefault()});let ret=x.dispatchEvent(new Event("lab",{bubbles:true,cancelable:true}));return [out,ret]})()',[['target','parent'],false]),
 c('async-promise','ECMAScript','js/jobs',doc(),'(()=>{globalThis.__labDone=null;Promise.resolve(7).then(v=>globalThis.__labDone=v);return true})()',7,{async:true}),
 c('async-timer','HTML Timers','js/timers',doc(),'(()=>{globalThis.__labDone=null;setTimeout(()=>globalThis.__labDone=9,10);return true})()',9,{async:true}),
 c('control-wrong-oracle','LAB','control',doc(),'1+1',2,{control:true,wrongExpected:3}),
 ...['grid','flex'].map(layout=>({
  id:'stress-relayout-'+layout,spec:'CSS '+(layout==='grid'?'Grid':'Flexbox'),module:'layout/'+(layout==='grid'?'grid':'flexbox'),kind:'mutation-stress',viewport:{width:320,height:200},
  html:doc('<div id="stage"><div id="a"></div><div id="target"></div></div>','#stage{display:'+layout+';width:120px;height:40px;'+(layout==='grid'?'grid-template-columns:1fr 1fr;grid-template-rows:40px;':'')+'}#stage>div{height:40px;'+(layout==='flex'?'flex:1;':'')+'}#a{background:#00aa00}#target{background:#0000ff}'),
  steps:24,captureSteps:[0,1,11,23]
 })),
 graphFixture,
 ...upstreamCases,
 ...localAppCases,
 ...platformCases,
 ...guestNavigationCases,
 ...svgClipCases,
 ...interactionCases,
 ...compositionCases,
 {id:'test262-unreviewed',spec:'Test262',module:'external',skip:'omitted',reason:'Remaining upstream tests require broader metadata, host hooks and security review; not in selected denominator'},
 {id:'wpt-multi-origin',spec:'WPT',module:'external',skip:'omitted',reason:'Multi-origin infrastructure deliberately out of scope for D1'},
 {id:'es-module-graph',spec:'ECMAScript',module:'js/modules',skip:'unsupported',reason:'Reported by main runtime source: evalModule delegates to evalScript; not an executed probe'}
];
