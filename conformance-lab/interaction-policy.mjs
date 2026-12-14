// Trusted CDP transport evidence is distinct from guest event semantics.
const keySpec={a:{key:'a',code:'KeyA',virtual:65,text:'a'},b:{key:'b',code:'KeyB',virtual:66,text:'b'},x:{key:'x',code:'KeyX',virtual:88,text:'x'},y:{key:'y',code:'KeyY',virtual:89,text:'y'},Backspace:{key:'Backspace',code:'Backspace',virtual:8}};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function commands(action,point){
 if(action.type==='click'){
  const {x,y}=point;
  if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('invalid input point');
  return [{method:'Input.dispatchMouseEvent',params:{type:'mouseMoved',x,y,button:'none',buttons:0}},{method:'Input.dispatchMouseEvent',params:{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1}},{method:'Input.dispatchMouseEvent',params:{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1}}];
 }
 if(action.type!=='key'||!Object.hasOwn(keySpec,action.key))throw Error('unreviewed input action');
 const k=keySpec[action.key],common={key:k.key,code:k.code,windowsVirtualKeyCode:k.virtual,nativeVirtualKeyCode:k.virtual};
 return [{method:'Input.dispatchKeyEvent',params:{type:k.text?'keyDown':'rawKeyDown',...common,...(k.text?{text:k.text,unmodifiedText:k.text}:{})}},{method:'Input.dispatchKeyEvent',params:{type:'keyUp',...common}}];
}
export function deliveryExpected(actions){return actions.flatMap(a=>a.type==='click'?[['mousedown',null],['mouseup',null]]:[['keydown',a.key],['keyup',a.key]]);}
export function inputVerdict(actual,reference,expected,actions){
 const valid=r=>r?.transportComplete===true&&Array.isArray(r.trace)&&same(r.trace.map(e=>[e.type,e.key]),deliveryExpected(actions))&&r.trace.every(e=>e.trusted===true&&e.pointOK===true);
 const native=valid(reference)&&same(reference.value,expected),transport=valid(actual);
 const guest=transport&&actual.trace.every(e=>e.targetOK===true)&&same(actual.value,expected);
 return {status:!native||!transport?'blocked':guest?'passed':'failed',blockKind:!native||!transport?'infrastructure':undefined,referenceValid:native,transportValid:transport,actualValid:guest,reason:!native?'native device-input oracle invalid':!transport?'trusted host input delivery incomplete':!guest?'guest input semantics or canvas focus differ':undefined};
}
export async function driveInput(page,t,side,evalGuest){
 const trace=[],points=[],sent=[];
 await page.send('Page.bringToFront');
 const mapping=await page.evaluate(({side,width,height})=>{
  const canvas=side==='actual'?window.__ENGINE__.canvas:null,r=canvas?.getBoundingClientRect();
  return {left:r?.left??0,top:r?.top??0,width:r?.width??width,height:r?.height??height,dpr:devicePixelRatio,canvasWidth:canvas?.width??width,canvasHeight:canvas?.height??height};
 },{side,width:t.viewport?.width??320,height:t.viewport?.height??200});
 const w=t.viewport?.width??320,h=t.viewport?.height??200;
 if(mapping.dpr!==1||mapping.canvasWidth!==w||mapping.canvasHeight!==h||mapping.width<=0||mapping.height<=0)throw Error('unexpected device input mapping '+JSON.stringify(mapping));
 await page.evaluate(side=>{
  const log=[];globalThis.__labHostInputTrace=log;
  for(const type of ['mousedown','mouseup','keydown','keyup'])document.addEventListener(type,e=>log.push({type:e.type,key:e.key??null,trusted:e.isTrusted,targetOK:side==='actual'?e.target===window.__ENGINE__.canvas:true,x:e.clientX??null,y:e.clientY??null}),true);
 },side);
 let error=null;
 try{
  for(const a of t.actions){
   let point;
   if(a.type==='click'){
    if(a.x<0||a.x>=w||a.y<0||a.y>=h)throw Error('point outside logical viewport');
    point={x:mapping.left+a.x*mapping.width/w,y:mapping.top+a.y*mapping.height/h};
    if(side==='actual'&&!await page.evaluate(({x,y})=>document.elementFromPoint(x,y)===window.__ENGINE__.canvas,point))throw Error('host canvas obstructed');
    points.push(point,point);
   }else points.push(null,null);
   for(const c of commands(a,point)){await page.send(c.method,c.params);sent.push(c);}
   await page.waitForTimeout(150);
  }
 }catch(e){error=String(e)}
 const host=await page.evaluate(()=>globalThis.__labHostInputTrace);
 for(const [i,e] of host.entries()){
  const p=points[i];
  trace.push({...e,pointOK:p===null?e.x===null&&e.y===null:!!p&&Math.abs(e.x-p.x)<=1&&Math.abs(e.y-p.y)<=1});
 }
 let value=null,guestError=null;
 try{value=JSON.parse(await evalGuest('JSON.stringify(typeof globalThis.__labInputRead==="function"?globalThis.__labInputRead():null)'))}catch(e){guestError=String(e)}
 return {mapping,sent,trace,value,guestError,error,transportComplete:!error&&sent.length===t.actions.reduce((n,a)=>n+(a.type==='click'?3:2),0)};
}
