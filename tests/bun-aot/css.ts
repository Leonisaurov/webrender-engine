import { parseStylesheet } from '../../src/engine/css/parser';
import { expandShorthand } from '../../src/engine/css/cascade';
const css=Array.from({length:48},(_,i)=>'.card'+i+'{margin:1px 2px 3px 4px;padding:2px 4px;display:grid;grid-template-columns:repeat(3,1fr);color:#123456}').join('\n');
function run() {
 const start=performance.now();
 let count=0, values='';
 for(let j=0;j<40;j++){
  const sheet=parseStylesheet(css);
  count+=sheet.rules.length;
  values+=JSON.stringify(expandShorthand('margin','1px 2px 3px 4px'));
 }
 if(count!==1920) throw new Error('invalid rule count '+count);
 return {parse:performance.now()-start,cascade:0,layout:0,total:performance.now()-start,geometry:{count,values}};
}
const baseline=run().geometry;
for(let i=0;i<2;i++)run();
const times: {parse:number;cascade:number;layout:number;total:number}[]=[];
for(let i=0;i<8;i++){const r=run();if(JSON.stringify(baseline)!==JSON.stringify(r.geometry))throw new Error('semantic drift');times.push({parse:r.parse,cascade:r.cascade,layout:r.layout,total:r.total});}
console.log(JSON.stringify([{name:'CSS parser + shorthand only',geometry:baseline,times}]));
