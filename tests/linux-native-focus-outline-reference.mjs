import fs from 'node:fs';import path from 'node:path';import pw from './cdp.mjs';
const [url,out]=process.argv.slice(2);const b=await pw.chromium.launch();const report={};
try{
 const page=await b.newPage({viewport:{width:640,height:400}});await page.goto(url);
 for(const [id,y] of [['suppress',45],['default',105],['author',165],['zero',225],['switch-q',45]]){
   const x=id==='switch-q'?350:85;await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y:y+15,button:'left',clickCount:1});await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y:y+15,button:'left',clickCount:1});
   const q=await page.evaluate(id=>{let e=document.getElementById(id),r=e.getBoundingClientRect(),s=getComputedStyle(e);return {rect:[r.x,r.y,r.width,r.height],focused:document.activeElement===e,outlineStyle:s.outlineStyle,outlineWidth:s.outlineWidth,outlineColor:s.outlineColor,outlineOffset:s.outlineOffset,defaultBlur:document.activeElement?.id!=='default'}},id);
   if(!q.focused)throw Error('Reference focus failed '+id);report[id]=q;await page.screenshot({path:path.join(out,'chromium-'+id+'.png')});
 }
}finally{await b.close();fs.writeFileSync(path.join(out,'chromium.json'),JSON.stringify(report,null,2)+'\n')}
