// Hosted reference only; the product does not embed Chromium.
import fs from 'node:fs';
import path from 'node:path';
import pw from './cdp.mjs';

const [out, width, height] = process.argv.slice(2);
const home = 'https://html.duckduckgo.com/html';
const sleep = ms => new Promise(r => setTimeout(r,ms));
const result = {url:home, javascript:'disabled', outcome:'not-run', documents:[], css:[], images:[], input:null, form:null, logos:[]};
let browser;
const attrs=node=>Object.fromEntries(Array.from({length:(node.attributes??[]).length/2},(_,i)=>[node.attributes[2*i],node.attributes[2*i+1]]));
const rect=async(page,nodeId)=>{
  try {const m=(await page.send('DOM.getBoxModel',{nodeId})).model;
    return {x:m.border[0],y:m.border[1],width:m.width,height:m.height};
  } catch {return null}
};
try {
  browser=await pw.chromium.launch();
  const page=await browser.newPage({viewport:{width:Number(width),height:Number(height)}});
  await page.send('Emulation.setScriptExecutionDisabled',{value:true});
  await page.send('Network.enable');await page.send('DOM.enable');
  let ready=false;page.on('Page.loadEventFired',()=>{ready=true;});
  page.on('Network.responseReceived',({type,response})=>{
    const row={url:response.url.split('?')[0],status:response.status,mime:response.mimeType};
    if(type==='Document')result.documents.push(row);
    if(type==='Stylesheet')result.css.push(row);
    if(type==='Image')result.images.push(row);
  });
  const nav=await page.send('Page.navigate',{url:home});
  if(nav.errorText)throw new Error(nav.errorText);
  for(let i=0;i<160&&!ready;i++)await sleep(100);
  const root=(await page.send('DOM.getDocument',{depth:-1,pierce:false})).root;
  const nodes=[];const visit=n=>{nodes.push(n);for(const c of n.children??[])visit(c);};visit(root);
  const text=nodes.filter(n=>n.nodeType===3).map(n=>n.nodeValue).join(' ');
  result.challenge=/captcha|unusual traffic|bots use duckduckgo|complete the following challenge|verify (you are|you're) human/i.test(text)||result.documents.some(x=>[403,429].includes(x.status));
  const input=nodes.find(n=>n.nodeName==='INPUT'&&attrs(n).name==='q');
  if(input)result.input={id:attrs(input).id??null,type:attrs(input).type??'text',box:await rect(page,input.nodeId)};
  const form=nodes.find(n=>n.nodeName==='FORM'&&(n.children??[]).some(function contains(c){return c.nodeId===input?.nodeId||(c.children??[]).some(contains);}));
  if(form)result.form={method:(attrs(form).method??'get').toLowerCase(),action:(attrs(form).action??'').split('?')[0]};
  for(const n of nodes.filter(n=>/logo/i.test((attrs(n).id??'')+' '+(attrs(n).class??'')+' '+(attrs(n).alt??''))).slice(0,8))result.logos.push({tag:n.nodeName,box:await rect(page,n.nodeId)});
  await page.screenshot({path:path.join(out,'reference-home.png')});
  result.outcome=result.challenge?'blocked-challenge':result.input&&result.form&&result.documents.some(x=>x.status>=200&&x.status<300)?'actual-home-observed':'home-not-verified';
} catch(e){result.outcome='reference-blocked';result.error=String(e?.message??e);}
finally{if(browser)await browser.close();fs.writeFileSync(path.join(out,'reference.json'),JSON.stringify(result,null,2)+'\n');console.log('DDG_REFERENCE',JSON.stringify(result));}
