export const lifecycleSizes=[100,1000,3000,0,100,1000,3000,0,100,1000,3000,0];
export const lifecycleCases=['aurora','chromium'].map(side=>({id:'lifecycle-'+side,spec:'LAB',module:'stability/navigation',kind:'lifecycle',side,sizes:lifecycleSizes,oracleVersion:2}));
export function lifecycleHTML(n){
 if(![0,100,1000,3000].includes(n))throw Error('unexpected lifecycle fixture size');
 return '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}#stage{width:160px;height:40px;background:#00aa00}#stage.changed{width:200px;background:#0000ff}#nodes{width:160px}#nodes>i{display:block;height:1px;width:1px}</style><div id="stage"></div><div id="nodes">'+Array.from({length:n},(_,i)=>'<i data-index="'+i+'"></i>').join('')+'</div>';
}
export function distribution(values){
 const s=values.filter(v=>Number.isFinite(v)).sort((a,b)=>a-b);
 const q=p=>{const i=(s.length-1)*p;return s.length?s[Math.floor(i)]+(s[Math.ceil(i)]-s[Math.floor(i)])*(i-Math.floor(i)):null};
 return {samples:s.length,min:s[0]??null,p50:q(.5),p95:q(.95),max:s.at(-1)??null};
}
export function trend(samples){
 const s=samples.filter(v=>Number.isFinite(v));
 return {samples:s.length,first:s[0]??null,last:s.at(-1)??null,delta:s.length>1?s.at(-1)-s[0]:null,nondecreasing:s.length>1&&s.slice(1).every((v,i)=>v>=s[i]),values:s};
}
