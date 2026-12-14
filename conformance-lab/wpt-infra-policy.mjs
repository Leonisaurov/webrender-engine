// Narrow parser for the reviewed static WPT infrastructure fixtures.
import {posix} from 'node:path';
import {exactTolerance,graphSatisfied} from './reftest-policy.mjs';
const attr=(tag,name)=>{const m=tag.match(new RegExp('\\b'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i'));return m&&(m[1]??m[2]??m[3]);};
function resolveSibling(path,href){
 if(!/^[-\w./]+\.html(?:\?\d+)?$/.test(href)||href.startsWith('/'))throw Error('unreviewed reference '+href);
 const [p,q]=href.split('?');const resolved=posix.normalize(posix.join(posix.dirname(path),p));
 if(!resolved.startsWith('infrastructure/reftest/'))throw Error('reference escape '+href);
 return {path:resolved,url:resolved+(q?'?'+q:'')};
}
function range(raw,max){
 const m=raw.trim().match(/^(\d+)(?:-(\d+))?$/);
 if(!m)throw Error('invalid fuzzy range '+raw);
 const a=+m[1],b=+(m[2]??m[1]);
 if(!Number.isSafeInteger(b)||a>b||b>max)throw Error('invalid fuzzy bounds');
 return [a,b];
}
export function parseInfra(path,html){
 const links=[];
 for(const [tag] of html.matchAll(/<link\b[^>]*>/gi)){
  const rel=attr(tag,'rel');if(!['match','mismatch'].includes(rel))continue;
  const href=attr(tag,'href');if(!href)throw Error('missing href');
  links.push({rel,href,...resolveSibling(path,href)});
 }
 const fuzzy=new Map();
 for(const [tag] of html.matchAll(/<meta\b[^>]*>/gi)){
  if(attr(tag,'name')!=='fuzzy')continue;
  const content=attr(tag,'content');if(!content)throw Error('missing fuzzy content');
  const i=content.indexOf(':'),key=i<0?'*':resolveSibling(path,content.slice(0,i)).url;
  const values=content.slice(i+1).split(';');
  if(values.length!==2||fuzzy.has(key))throw Error('invalid fuzzy declaration');
  const [d,p]=values.map((v,j)=>v.trim().replace(j===0?/^maxDifference\s*=\s*/:/^totalPixels\s*=\s*/,''));
  fuzzy.set(key,{maxDifference:range(d,255),totalPixels:range(p,Number.MAX_SAFE_INTEGER)});
 }
 for(const key of fuzzy.keys())if(key!=='*'&&!links.some(l=>l.url===key))throw Error('orphan fuzzy reference '+key);
 return links.map(e=>({...e,tolerance:fuzzy.get(e.url)??fuzzy.get('*')??exactTolerance}));
}
// WPT's reference executor explicitly allows an exact image if either
// lower bound is zero, even if the other lower bound is positive.
export function infraWithin(m,t){
 if((m.totalPixels===0&&t.totalPixels[0]===0)||(m.maxDifference===0&&t.maxDifference[0]===0))return true;
 return ['maxDifference','totalPixels'].every(k=>m[k]>=t[k][0]&&m[k]<=t[k][1]);
}
export function infraVerdict(edges){return graphSatisfied(edges)}
