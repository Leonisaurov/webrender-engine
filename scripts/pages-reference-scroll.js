// The reference snapshot keeps its opaque origin; only scroll coordinates and
// bounded wheel deltas are exchanged with the exact parent origin.
(() => {
  if (window.parent === window) return;
  const parentOrigin = new URL(document.currentScript.src).origin;
  let linked=false, expectedX=NaN, expectedY=NaN;
  const send=(type,x,y)=>window.parent.postMessage({type,x,y},parentOrigin);
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.origin !== parentOrigin) return;
    const message = event.data;
    if(message?.type==='aurora-reference-control') { linked=message.linked===true;return; }
    if (message?.type !== 'aurora-reference-scroll' || !Number.isFinite(message.x) || !Number.isFinite(message.y)) return;
    window.scrollTo({ left: Math.max(0, message.x), top: Math.max(0, message.y), behavior: 'instant' });
    expectedX=window.scrollX;expectedY=window.scrollY;
    requestAnimationFrame(() => send('aurora-reference-position',window.scrollX,window.scrollY));
  });
  window.addEventListener('wheel',event=>{
    if(!linked)return;
    event.preventDefault();event.stopImmediatePropagation();
    const factor=event.deltaMode===1?33:event.deltaMode===2?window.innerHeight:1;
    send('aurora-reference-wheel',event.deltaX*factor,event.deltaY*factor);
  },{passive:false,capture:true});
  window.addEventListener('scroll',()=>{
    if(!linked)return;
    if(Math.abs(window.scrollX-expectedX)<1 && Math.abs(window.scrollY-expectedY)<1)return;
    send('aurora-reference-user-scroll',window.scrollX,window.scrollY);
  },{passive:true});
})();
