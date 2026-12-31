
import fs from 'node:fs';
import path from 'node:path';
import pw from './cdp.mjs';
const out=process.argv[2], home='https://www.google.com/', sleep=ms=>new Promise(r=>setTimeout(r,ms));
const result={url:home,javascript:'disabled',viewport:[640,400],outcome:'not-run',documents:[],css:[],images:[],controls:[],svg:0,svgPaths:0};
const clean=u=>{try{let x=new URL(u);return x.origin+x.pathname}catch{return '<unknown>'}};
const attrs=n=>Object.fromEntries(Array.from({length:(n.attributes??[]).length/2},(_,i)=>[n.attributes[2*i],n.attributes[2*i+1]]));
let browser,page;
const rect=async n=>{try{let m=(await page.send('DOM.getBoxModel',{nodeId:n.nodeId})).model;return {x:m.border[0],y:m.border[1],width:m.width,height:m.height}}catch{return null}};
try{
 browser=await pw.chromium.launch();page=await browser.newPage({viewport:{width:640,height:400}});
 await page.send('Emulation.setScriptExecutionDisabled',{value:true});await page.send('Network.enable');await page.send('DOM.enable');
 let ready=false,frameId;page.on('Page.loadEventFired',()=>ready=true);
 page.on('Network.responseReceived',({type,response})=>{
 const row={url:clean(response.url),status:response.status,mime:response.mimeType};
 if(type==='Document')result.documents.push(row);
 if(type==='Stylesheet')result.css.push(row);if(type==='Image')result.images.push(row);
 });
 const nav=await page.send('Page.navigate',{url:home});frameId=nav.frameId;
 if(nav.errorText)throw new Error(nav.errorText);
 for(let i=0;i<150&&!ready;i++)await sleep(100);
 const root=(await page.send('DOM.getDocument',{depth:-1,pierce:false})).root;
 const nodes=[];function visit(n){nodes.push(n);for(const c of n.children??[])visit(c)}visit(root);
 // The DOM includes script text, hidden templates and metadata. Inspect rendered text only.
 const snap=await page.send('DOMSnapshot.captureSnapshot',{computedStyles:['visibility','display','opacity'],includeDOMRects:true});
 const visibleWords=[];
 for(const doc of snap.documents){const l=doc.layout;
   for(let i=0;i<l.nodeIndex.length;i++){
     const bounds=l.bounds[i], style=(l.styles[i]??[]).map(k=>snap.strings[k]);
     if(bounds?.[2]>0&&bounds?.[3]>0&&style[0]!=='hidden'&&style[0]!=='collapse'&&style[1]!=='none'&&style[2]!=='0'&&l.text[i]>=0)visibleWords.push(snap.strings[l.text[i]]);
   }
 }
 const words=visibleWords.join(' ');
 const challengeForm=nodes.some(n=>n.nodeName==='FORM'&&/\/sorry(?:\/|$)/.test(attrs(n).action??''));
 const frame=(await page.send('Page.getFrameTree')).frameTree.frame;result.finalURL=clean(frame.url);result.loadEvent=ready;
 const challenge=challengeForm||/unusual traffic|not a robot|verify (?:that )?you(?: are|.re) human|verify your browser|complete (?:the )?captcha/i.test(words)||/\/sorry(?:\/|$)/.test(result.finalURL);
 const consent=/consent\.google\./i.test(result.finalURL)||/before you continue to google|antes de ir a google|avant d.accéder à google|bevor sie zu google/i.test(words);
 const denied=result.documents.some(x=>[401,403,429].includes(x.status));
 const auth=/accounts\.google\./.test(result.finalURL);
 const primary=nodes.find(n=>/^(INPUT|TEXTAREA)$/i.test(n.nodeName)&&attrs(n).name==='q');
 for(const n of nodes.filter(n=>/^(input|textarea|button)$/i.test(n.nodeName)).slice(0,30)){
  let a=attrs(n),box=await rect(n);if(box)result.controls.push({tag:n.nodeName,type:a.type??null,name:a.name??null,box});
 }
 result.svg=nodes.filter(n=>n.nodeType===1&&n.nodeName.toLowerCase()==='svg').length;
 result.svgPaths=nodes.filter(n=>n.nodeType===1&&n.nodeName.toLowerCase()==='path').length;
 result.logo=await Promise.all(nodes.filter(n=>n.nodeType===1&&(attrs(n).alt==='Google'||attrs(n).id==='logo'||attrs(n).id==='hplogo')).slice(0,4).map(rect));
 result.outcome=challenge?'blocked-challenge':consent?'blocked-consent':denied?'http-access-denied':auth?'authentication-required':primary&&ready&&result.documents.some(x=>x.status>=200&&x.status<300)?'actual-home-observed':'home-not-verified';
 await page.screenshot({path:path.join(out,'reference-home.png')});
} catch(e){result.outcome='reference-unavailable';result.error=String(e?.message??e).slice(0,300);}
finally{if(browser)await browser.close();fs.writeFileSync(path.join(out,'reference.json'),JSON.stringify(result,null,2)+'\n');console.log('GOOGLE_REFERENCE',JSON.stringify(result))}
