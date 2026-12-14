// WPT direct-reference policy. General recursive graphs and per-reference
// fuzzy overrides are intentionally rejected until separately implemented.
export const exactTolerance={maxDifference:[0,0],totalPixels:[0,0]};
export function parseFuzzy(html){
 const tags=[...html.matchAll(/<meta\b[^>]*>/gi)].map(x=>x[0]);
 const fuzzy=tags.filter(t=>/\bname\s*=\s*(?:"fuzzy"|'fuzzy'|fuzzy(?=\s|>))/i.test(t));
 if(!fuzzy.length)return exactTolerance;
 if(fuzzy.length!==1)throw Error('Unsupported multiple fuzzy declarations');
 const text=fuzzy[0].match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1];
 const m=text?.match(/^maxDifference\s*=\s*(\d+)-(\d+)\s*;\s*totalPixels\s*=\s*(\d+)-(\d+)$/);
 if(!m)throw Error('Unreviewed fuzzy syntax: '+text);
 const [d0,d1,p0,p1]=m.slice(1).map(Number);
 if(d0>d1||d1>255||p0>p1||!Number.isSafeInteger(p1))throw Error('Invalid fuzzy range');
 return {maxDifference:[d0,d1],totalPixels:[p0,p1]};
}
export function links(html){
 const found=[];
 for(const [tag] of html.matchAll(/<link\b[^>]*>/gi)){
  const rel=tag.match(/\brel\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const value=rel&&(rel[1]??rel[2]??rel[3]);
  if(!['match','mismatch'].includes(value))continue;
  const href=tag.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const path=href&&(href[1]??href[2]??href[3]);
  if(!path||!/^[-\w.]+\.html$/.test(path))throw Error('Only reviewed sibling HTML references are supported: '+path);
  found.push({rel:value,href:path});
 }
 if(!found.length)throw Error('No WPT references');
 return found;
}
export function pixelMetrics(a,b){
 if(a.width!==b.width||a.height!==b.height||a.data.length!==b.data.length||a.data.length!==a.width*a.height*4)throw Error('Screenshot dimensions differ');
 let totalPixels=0,maxDifference=0,inkA=0,inkB=0;
 const diff=new Uint8Array(a.data.length);
 for(let i=0;i<a.data.length;i+=4){
  if(a.data[i+3]!==255||b.data[i+3]!==255)throw Error('Nonopaque screenshot cannot be compared as WPT RGB');
  if(a.data[i]<250||a.data[i+1]<250||a.data[i+2]<250)inkA++;
  if(b.data[i]<250||b.data[i+1]<250||b.data[i+2]<250)inkB++;
  const d=Math.max(...[0,1,2].map(j=>Math.abs(a.data[i+j]-b.data[i+j])));
  if(d){totalPixels++;maxDifference=Math.max(maxDifference,d)}
  diff.set(d?[255,0,80,255]:[245,245,245,255],i);
 }
 return {totalPixels,maxDifference,inkA,inkB,diff};
}
export function within(metrics,tolerance){
 return ['maxDifference','totalPixels'].every(k=>metrics[k]>=tolerance[k][0]&&metrics[k]<=tolerance[k][1]);
}
export function graphSatisfied(edges){
 const matches=edges.filter(e=>e.rel==='match'),mismatches=edges.filter(e=>e.rel==='mismatch');
 if(!edges.length||edges.some(e=>!['match','mismatch'].includes(e.rel)))throw Error('Invalid graph');
 // Direct WPT alternatives: at least one match, if present; every mismatch
 // must be distinct. No recursive graph support in this adapter.
 return (!matches.length||matches.some(e=>e.equal))&&mismatches.every(e=>!e.equal);
}
