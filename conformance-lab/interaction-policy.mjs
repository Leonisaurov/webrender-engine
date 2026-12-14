// Trusted CDP transport evidence is distinct from guest event semantics.
const keySpec={a:{key:'a',code:'KeyA',virtual:65,text:'a'},b:{key:'b',code:'KeyB',virtual:66,text:'b'},x:{key:'x',code:'KeyX',virtual:88,text:'x'},y:{key:'y',code:'KeyY',virtual:89,text:'y'},Backspace:{key:'Backspace',code:'Backspace',virtual:8},' ':{key:' ',code:'Space',virtual:32,text:' '},Tab:{key:'Tab',code:'Tab',virtual:9},ArrowLeft:{key:'ArrowLeft',code:'ArrowLeft',virtual:37}};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Each drag is a bounded device sequence with held left button. No synthetic
// guest event or programmatic pointer capture is performed by the laboratory.
export function dragPlan(action,project){
 if(action.type!=='drag'||!Array.isArray(action.points)||action.points.length<1||action.points.length>8)throw Error('invalid drag plan');
 const start=project(action.x,action.y),points=action.points.map(p=>{if(!Array.isArray(p)||p.length!==2)throw Error('invalid drag point');return project(...p);});
 const end=points.at(-1);
 const mouse=(type,p,button,buttons,clickCount)=>({method:'Input.dispatchMouseEvent',params:{type,...p,button,buttons,...(clickCount?{clickCount}:{})}});
 return {sent:[mouse('mouseMoved',start,'none',0),mouse('mousePressed',start,'left',1,1),...points.map(p=>mouse('mouseMoved',p,'left',1)),mouse('mouseReleased',end,'left',0,1)],points:[start,...points,end]};
}
export function commands(action,point){
 if(action.type==='drag')throw Error('use bounded dragPlan for drag');
 if(action.type==='wheel'){
  const {x,y}=point;
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isInteger(action.dy)||action.dy===0||Math.abs(action.dy)>240)throw Error('invalid wheel input');
  return [{method:'Input.dispatchMouseEvent',params:{type:'mouseWheel',x,y,deltaX:0,deltaY:action.dy}}];
 }
 if(action.type==='click'){
  const {x,y}=point;
  if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('invalid input point');
  return [{method:'Input.dispatchMouseEvent',params:{type:'mouseMoved',x,y,button:'none',buttons:0}},{method:'Input.dispatchMouseEvent',params:{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1}},{method:'Input.dispatchMouseEvent',params:{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1}}];
 }
 if(action.type!=='key'||!Object.hasOwn(keySpec,action.key))throw Error('unreviewed input action');
 const k=keySpec[action.key],modifiers=action.modifiers??0;
 if(![0,2,8].includes(modifiers)||modifiers===2&&action.key!=='a'||modifiers===8&&action.key!=='Tab')throw Error('unreviewed keyboard modifier');
 const common={key:k.key,code:k.code,windowsVirtualKeyCode:k.virtual,nativeVirtualKeyCode:k.virtual,...(modifiers?{modifiers}:{})};
 const text=k.text&&!modifiers?k.text:null;
 return [{method:'Input.dispatchKeyEvent',params:{type:text?'keyDown':'rawKeyDown',...common,...(text?{text,unmodifiedText:text}:{})}},{method:'Input.dispatchKeyEvent',params:{type:'keyUp',...common}}];
}
export function deliveryExpected(actions){return actions.flatMap(a=>a.type==='click'?[['mousedown',null],['mouseup',null]]:a.type==='wheel'?[['wheel',null]]:a.type==='drag'?[['mousedown',null],...a.points.map(()=>['mousemove',null]),['mouseup',null]]:[['keydown',a.key],['keyup',a.key]]);}
// CDP receives floating coordinates but trusted host MouseEvent may expose
// integer CSS pixels. Use the actual mouseup and measured canvas transform;
// retain the independent intended-coordinate native oracle.
export function projectedClick(actual){
 const m=actual?.mapping,ups=actual?.trace?.filter(e=>e.type==='mouseup')??[];
 if(ups.length!==1||![m?.left,m?.top,m?.width,m?.height,m?.canvasWidth,m?.canvasHeight,ups[0].x,ups[0].y].every(Number.isFinite)||m.width<=0||m.height<=0||m.dpr!==1)throw Error('invalid click projection evidence');
 return [(ups[0].x-m.left)*m.canvasWidth/m.width,(ups[0].y-m.top)*m.canvasHeight/m.height];
}
export function inputVerdict(actual,reference,expected,actions,coordinatePolicy){

 const expectedWheel=actions.filter(a=>a.type==='wheel').map(a=>[0,a.dy,0]);
 const valid=r=>r?.transportComplete===true&&Array.isArray(r.trace)&&same(r.trace.map(e=>[e.type,e.key]),deliveryExpected(actions))&&r.trace.every(e=>e.trusted===true&&e.pointOK===true)&&same(r.trace.filter(e=>e.type==='wheel').map(e=>[e.deltaX,e.deltaY,e.deltaMode]),expectedWheel);
 const expectedModifiers=actions.filter(a=>a.type==='key').flatMap(a=>Array.from({length:2},()=>a.modifiers??0));
 const modsValid=r=>!actions.some(a=>a.modifiers)||same(r.trace.filter(e=>e.type==='keydown'||e.type==='keyup').map(e=>e.modifiers),expectedModifiers);
 const expectedButtons=actions.flatMap(a=>a.type==='drag'?[1,...a.points.map(()=>1),0]:a.type==='click'?[1,0]:a.type==='wheel'?[0]:[null,null]);
 const buttonsValid=r=>!actions.some(a=>a.type==='drag')||same(r.trace.map(e=>e.buttons??null),expectedButtons);
 const native=valid(reference)&&modsValid(reference)&&buttonsValid(reference)&&same(reference.value,expected),transport=valid(actual)&&modsValid(actual)&&buttonsValid(actual);
 let mappedExpected=expected,coordinateEvidence=null,valuesMatch=same(actual?.value,expected);
 if(coordinatePolicy!==undefined){
  if(coordinatePolicy!=='single-click-bubble')throw Error('unreviewed coordinate policy');
  if(transport){
   const [x,y]=projectedClick(actual);
   mappedExpected=expected.map(e=>[e[0],e[1],x,y]);
   coordinateEvidence={intended:[actions[0].x,actions[0].y],delivered:[x,y],tolerance:0.01};
   valuesMatch=Array.isArray(actual.value)&&actual.value.length===mappedExpected.length&&mappedExpected.every((e,i)=>{
    const a=actual.value[i];
    return Array.isArray(a)&&a.length===4&&a[0]===e[0]&&a[1]===e[1]&&Number.isFinite(a[2])&&Number.isFinite(a[3])&&Math.abs(a[2]-e[2])<=.01&&Math.abs(a[3]-e[3])<=.01;
   });
  }
 }
 const guest=transport&&actual.trace.every(e=>e.targetOK===true)&&valuesMatch;
 return {status:!native||!transport?'blocked':guest?'passed':'failed',blockKind:!native||!transport?'infrastructure':undefined,referenceValid:native,transportValid:transport,actualValid:guest,mappedExpected,coordinateEvidence,reason:!native?'native device-input oracle invalid':!transport?'trusted host input delivery incomplete':!guest?'guest input semantics or canvas focus differ':undefined};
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
  for(const type of ['mousedown','mousemove','mouseup','keydown','keyup','wheel'])document.addEventListener(type,e=>{if(type==='mousemove'&&!e.buttons)return;log.push({type:e.type,key:e.key??null,buttons:e.buttons??null,trusted:e.isTrusted,modifiers:(e.altKey?1:0)|(e.ctrlKey?2:0)|(e.metaKey?4:0)|(e.shiftKey?8:0),targetOK:side==='actual'?e.target===window.__ENGINE__.canvas:true,x:e.clientX??null,y:e.clientY??null,...(type==='wheel'?{deltaX:e.deltaX,deltaY:e.deltaY,deltaMode:e.deltaMode}:{})});},{capture:true,passive:true});
 },side);
 let error=null;
 try{
  for(const a of t.actions){
   let point;
   if(a.type==='drag'){
    const plan=dragPlan(a,(x,y)=>{
     if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>=w||y<0||y>=h)throw Error('drag outside logical viewport');
     return {x:mapping.left+x*mapping.width/w,y:mapping.top+y*mapping.height/h};
    });
    if(side==='actual')for(const p of plan.points)if(!await page.evaluate(({x,y})=>document.elementFromPoint(x,y)===window.__ENGINE__.canvas,p))throw Error('host canvas obstructed during drag');
    points.push(...plan.points);
    for(const c of plan.sent){await page.send(c.method,c.params);sent.push(c);await page.waitForTimeout(90);}
    await page.waitForTimeout(150);
    continue;
   }
   if(a.type==='click'||a.type==='wheel'){
    if(a.x<0||a.x>=w||a.y<0||a.y>=h)throw Error('point outside logical viewport');
    point={x:mapping.left+a.x*mapping.width/w,y:mapping.top+a.y*mapping.height/h};
    if(side==='actual'&&!await page.evaluate(({x,y})=>document.elementFromPoint(x,y)===window.__ENGINE__.canvas,point))throw Error('host canvas obstructed');
    points.push(point);if(a.type==='click')points.push(point);
   }else points.push(null,null);
   for(const c of commands(a,point)){await page.send(c.method,c.params);sent.push(c);}
   await page.waitForTimeout(a.type==='wheel'?650:150);
  }
 }catch(e){error=String(e)}
 const host=await page.evaluate(()=>globalThis.__labHostInputTrace);
 for(const [i,e] of host.entries()){
  const p=points[i];
  trace.push({...e,pointOK:p===null?e.x===null&&e.y===null:!!p&&Math.abs(e.x-p.x)<=1&&Math.abs(e.y-p.y)<=1});
 }
 let value=null,guestError=null;
 try{value=JSON.parse(await evalGuest('JSON.stringify(typeof globalThis.__labInputRead==="function"?globalThis.__labInputRead():null)'))}catch(e){guestError=String(e)}
 return {mapping,sent,trace,value,guestError,error,transportComplete:!error&&sent.length===t.actions.reduce((n,a)=>n+(a.type==='click'?3:a.type==='wheel'?1:a.type==='drag'?a.points.length+3:2),0)};
}
