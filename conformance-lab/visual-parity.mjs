// Cross-engine pixel diagnostics are independent of official reftest verdicts.
import {PNG} from 'pngjs';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,lstatSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const sha=b=>createHash('sha256').update(b).digest('hex');
const invariant=(ok,msg)=>{if(!ok)throw Error(msg)};
export function pairedPaths(paths={}){
 const pairs=[];
 const used=new Set();
 for(const [key,path] of Object.entries(paths)){
  if(!key.startsWith('aurora')||/diff/i.test(key))continue;
  const other='chromium'+key.slice(6);
  invariant(Object.hasOwn(paths,other),'Missing Chromium counterpart: '+key);
  pairs.push({label:key.slice(6)||'image',actual:path,reference:paths[other]});used.add(other);
 }
 for(const key of Object.keys(paths))if(key.startsWith('chromium')&&!/diff/i.test(key))invariant(used.has(key),'Missing Aurora counterpart: '+key);
 if(paths.actual||paths.reference){
  invariant(paths.actual&&paths.reference,'Incomplete actual/reference pair');
  pairs.push({label:'main',actual:paths.actual,reference:paths.reference});
 }
 return pairs;
}
export function pixelParity(a,b){
 invariant(a.width===b.width&&a.height===b.height&&a.data.length===b.data.length&&a.data.length===a.width*a.height*4,'Pixel dimensions mismatch');
 const diff=new PNG({width:a.width,height:a.height}),pixels=a.width*a.height;
 let changed=0,gt16=0,gt64=0,max=0,sum=0,inkA=0,inkB=0,inkDisagreement=0,minX=a.width,minY=a.height,maxX=-1,maxY=-1;
 for(let p=0;p<pixels;p++){
  const i=p*4;let delta=0;
  for(let j=0;j<4;j++)delta=Math.max(delta,Math.abs(a.data[i+j]-b.data[i+j]));
  const ia=a.data[i]!==255||a.data[i+1]!==255||a.data[i+2]!==255,ib=b.data[i]!==255||b.data[i+1]!==255||b.data[i+2]!==255;
  if(ia)inkA++;if(ib)inkB++;if(ia!==ib)inkDisagreement++;
  if(delta){changed++;const x=p%a.width,y=Math.floor(p/a.width);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
  if(delta>16)gt16++;if(delta>64)gt64++;max=Math.max(max,delta);sum+=delta;
  diff.data.set(delta?[255,0,80,255]:[245,245,245,255],i);
 }
 return {width:a.width,height:a.height,pixels,changed,changedOver16:gt16,changedOver64:gt64,maxChannelDifference:max,meanMaxChannelDifference:sum/pixels,inkActual:inkA,inkReference:inkB,inkDisagreement,bounds:changed?[minX,minY,maxX,maxY]:null,diff};
}
function image(dir,name){
 invariant(/^[A-Za-z0-9_.-]+\.png$/.test(name),'Unsafe capture name '+name);
 const p=join(dir,name);const st=lstatSync(p);invariant(st.isFile()&&!st.isSymbolicLink(),'Capture is not a regular file '+name);
 const bytes=readFileSync(p);return {png:PNG.sync.read(bytes),sha256:sha(bytes)};
}
export function auditVisual(dir,report,out){
 invariant(report.meta?.commit&&Array.isArray(report.results),'Invalid report');
 mkdirSync(out,{recursive:true});const pairs=[],issues=[];
 for(const row of report.results){
  if(!row.executed||!row.paths)continue;
  try{
   invariant(/^[A-Za-z0-9_.-]+$/.test(row.id),'Unsafe case ID');
   for(const pair of pairedPaths(row.paths)){
    const a=image(dir,pair.actual),b=image(dir,pair.reference);
    invariant(/^[A-Za-z0-9_.-]+$/.test(pair.label),'Unsafe pair label');
    const {diff,...metrics}=pixelParity(a.png,b.png);
    const diffName=row.id+'-'+pair.label+'-cross.png';
    writeFileSync(join(out,diffName),PNG.sync.write(diff));
    pairs.push({id:row.id,module:row.module,suite:row.suite,status:row.status,control:row.control===true||row.spec==='LAB'||row.suite==='wpt-infra',pair:pair.label,actual:pair.actual,reference:pair.reference,actualSha256:a.sha256,referenceSha256:b.sha256,actualPixelSha256:sha(a.png.data),referencePixelSha256:sha(b.png.data),diff:diffName,...metrics});
   }
  }catch(e){issues.push({id:row.id,error:String(e)})}
 }
 const conformant=pairs.filter(p=>!p.control),statusPass=conformant.filter(p=>p.status==='passed');
 return {schema:1,commit:report.meta.commit,ci:report.meta.ci,method:'Same captured document across engines. Exact RGBA differences, >16 and >64 max-channel thresholds (diagnostic, not WPT tolerance), nonwhite masks. Font antialiasing and rasterization can differ legitimately. Pair counts, not independent test counts. Does not change WPT or authored assertion verdicts.',pairs,issues,summary:{pairs:pairs.length,conformancePairs:conformant.length,exact:conformant.filter(p=>p.changed===0).length,passedCasesWithDifferingPairs:[...new Set(statusPass.filter(p=>p.changed>0).map(p=>p.id))],totalComparedPixels:conformant.reduce((n,p)=>n+p.pixels,0),totalChangedPixels:conformant.reduce((n,p)=>n+p.changed,0)}};
}
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function visualHTML(d){
 const ordered=[...d.pairs].sort((a,b)=>Number(a.control)-Number(b.control)||b.changed/b.pixels-a.changed/a.pixels);
 return '<!doctype html><html lang="en"><meta charset="utf-8"><title>Aurora visual parity diagnostics</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;padding:1rem}table{border-collapse:collapse;width:100%}th,td{padding:.6rem;border-bottom:1px solid #ccc;text-align:left}code{overflow-wrap:anywhere}small{color:#555}img{max-width:220px;height:auto;display:block}a{color:inherit}</style><h1>Cross-engine visual parity</h1><p>Commit <code>'+esc(d.commit)+'</code> · CI '+esc(d.ci)+'</p><p>'+esc(d.method)+'</p><p>'+d.summary.conformancePairs+' conformance image pairs · '+d.summary.exact+' exact · '+d.summary.passedCasesWithDifferingPairs.length+' passing cases with at least one differing pair · '+d.issues.length+' evidence issues. <a href="report.json">JSON</a></p><table><thead><tr><th>Case / pair</th><th>Verdict</th><th>RGBA changes</th><th>&gt;16 / &gt;64</th><th>Ink mismatch</th><th>Diff</th></tr></thead><tbody>'+ordered.map(p=>'<tr><td><code>'+esc(p.id)+'</code><br><small>'+esc(p.pair)+(p.control?' · control':'')+'</small></td><td>'+esc(p.status)+'</td><td>'+p.changed+'/'+p.pixels+' ('+(100*p.changed/p.pixels).toFixed(3)+'%)</td><td>'+p.changedOver16+' / '+p.changedOver64+'</td><td>'+p.inkDisagreement+'</td><td><a href="'+esc(p.diff)+'"><img loading="lazy" alt="Changed pixels" src="'+esc(p.diff)+'"></a></td></tr>').join('')+'</tbody></table></html>';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [dir,out]=process.argv.slice(2);invariant(dir&&out,'usage: visual-parity.mjs REPORT_DIR OUTPUT_DIR');
 const data=auditVisual(dir,JSON.parse(readFileSync(join(dir,'report.json'),'utf8')),out);
 writeFileSync(join(out,'report.json'),JSON.stringify(data,null,2));writeFileSync(join(out,'index.html'),visualHTML(data));
 console.log(JSON.stringify({summary:data.summary,issues:data.issues}));
 if(data.issues.length||!data.pairs.length)process.exitCode=1;
}
