import fs from 'node:fs';import path from 'node:path';import pw from './cdp.mjs';
const [url,out]=process.argv.slice(2),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const b=await pw.chromium.launch();const report={viewport:[640,400],javascript:'disabled',controls:[],images:[],svg:0,media:{touch:true,displayMode:'standalone',scripting:'none'}};
try{
 const p=await b.newPage({viewport:{width:640,height:400}});
 await p.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
 await p.send('Emulation.setEmulatedMedia',{features:[{name:'display-mode',value:'standalone'},{name:'scripting',value:'none'}]});
 await p.send('Emulation.setScriptExecutionDisabled',{value:true});await p.send('DOM.enable');await p.send('CSS.enable');await p.send('Network.enable');
 let ready=false;let external=0;p.on('Page.loadEventFired',()=>ready=true);p.on('Network.requestWillBeSent',({request})=>{if(/^https?:/.test(request.url)&&new URL(request.url).origin!==new URL(url).origin)external++});
 await p.send('Page.navigate',{url});for(let i=0;i<120&&!ready;i++)await sleep(100);
 const root=(await p.send('DOM.getDocument',{depth:-1,pierce:false})).root,nodes=[];
 function visit(n){nodes.push(n);for(const c of n.children??[])visit(c)}visit(root);
 const attrs=n=>Object.fromEntries(Array.from({length:(n.attributes??[]).length/2},(_,i)=>[n.attributes[2*i],n.attributes[2*i+1]]));
 const properties=new Set(['display','position','box-sizing','width','height','min-width','max-width','border-top-width','border-top-style','border-top-color','border-top-left-radius','padding-top','padding-right','margin-top','margin-left','background-color','font-family','font-size','text-align','line-height','appearance','flex-grow','flex-shrink']);
 const inspect=async n=>{const a=attrs(n),row={tag:n.nodeName,name:a.name??null,type:a.type??null};
   try{const {model}=await p.send('DOM.getBoxModel',{nodeId:n.nodeId});row.box={x:model.border[0],y:model.border[1],width:model.width,height:model.height}}catch{}
   try{row.style=Object.fromEntries((await p.send('CSS.getComputedStyleForNode',{nodeId:n.nodeId})).computedStyle.filter(x=>properties.has(x.name)).map(x=>[x.name,x.value]))}catch{}
   return row};
 for(const n of nodes.filter(n=>/^(INPUT|TEXTAREA|BUTTON)$/.test(n.nodeName)&&['q','btnK','btnI'].includes(attrs(n).name??'')).slice(0,12))report.controls.push(await inspect(n));
 for(const n of nodes.filter(n=>n.nodeName==='IMG'&&(attrs(n).alt==='Google'||attrs(n).id==='hplogo'||attrs(n).id==='logo')).slice(0,4))report.images.push(await inspect(n));
 report.svg=nodes.filter(n=>n.nodeName.toLowerCase()==='svg').length;report.loadEvent=ready;report.externalRequests=external;
 if(external)throw new Error('External request in sanitized replay');
 await p.screenshot({path:path.join(out,'reference-home.png')});
}finally{await b.close();fs.writeFileSync(path.join(out,'reference.json'),JSON.stringify(report,null,2)+'\n')}
