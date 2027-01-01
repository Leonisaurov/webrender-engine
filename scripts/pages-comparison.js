// Native reference view is a separate, opt-in iframe; Aurora remains the renderer.
const wrap = document.querySelector('.canvas-wrap');
const canvas = document.getElementById('document-canvas');
const frame = document.getElementById('reference-frame');
const image = document.getElementById('reference-image');
const imageInput = document.getElementById('reference-image-input');
const imageClear = document.getElementById('reference-image-clear');
const openReference = document.getElementById('comparison-open-reference');
const imageStatus = document.getElementById('reference-image-status');
const diffCanvas = document.getElementById('comparison-diff-canvas');
const diffButton = document.querySelector('[data-compare-mode="diff"]');
const diffHint = document.getElementById('comparison-diff-hint');
const maxDiffPixels=8*1024*1024;
let diffResult=null,diffError='';
let screenshot = null, imageGeneration = 0;
const maxImageBytes=8*1024*1024, maxImageSide=4096, maxImagePixels=16*1024*1024;
const divider = document.getElementById('comparison-divider');
const toolbar = document.getElementById('comparison-toolbar');
const stage = document.getElementById('stage');
const caption = stage.querySelector('.stage-caption');
const note = document.getElementById('comparison-note');
const status = document.getElementById('comparison-scroll-status');
const build = status?.dataset.build || '';
let referenceY = NaN, nativeBound = false, lastSource = '—';
const refLink = document.getElementById('reference-link');
const picker = document.getElementById('demo-picker');
const available = new Set([...picker.options].map(o => o.value));
const owned = new Set([...available].filter(v => /\/target\/[^?#]+\.html?$/i.test(v)));
let mode = 'aurora', position = 50, loadedUrl = '', trusted = false, staticSnapshot = false, frameReady = false;
let lastX = NaN, lastY = NaN, dragging = false, engine = null;
let expectedRefX = NaN, expectedRefY = NaN, unbindNativeFrame = null;
const linked = () => mode === 'wipe' || mode === 'side';
function currentReferenceUrl(){
  try{
    const value=engine?.currentUrl;
    const url=new URL(value || '',location.href);
    return value && /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
  }catch{return null;}
}
function embedAllowed(url){
  return !!url && url.origin===location.origin && (owned.has(url.pathname) ||
      (available.has(url.pathname) && /\/target-sites\//.test(url.pathname)));
}
function imageActive(){return screenshot && screenshot.urlKey===engine?.currentUrl && screenshot.document===engine?.document;}
function captureCoordinates(){
  const v=engine?.viewport,r=engine?.rootScroll;
  return {viewportWidth:v?.width,viewportHeight:v?.height,pixelWidth:canvas.width,pixelHeight:canvas.height,
     dpr:engine?.dpr,scrollX:r?.x,scrollY:r?.y};
}
function diffUnavailableReason(){
  const c=captureCoordinates();
  const required=c.pixelWidth+' × '+c.pixelHeight+' px';
  if(!imageActive())return 'Diferencias: carga una captura real de referencia recortada al viewport ('+required+'). No se pueden leer los píxeles de un iframe.';
  if(!engine?.ready)return 'Esperando el fotograma de Aurora.';
  if(!c.pixelWidth||!c.pixelHeight||c.pixelWidth*c.pixelHeight>maxDiffPixels)return 'El mapa admite hasta 8.388.608 píxeles; reduce el viewport o DPR.';
  if(screenshot.width!==c.pixelWidth||screenshot.height!==c.pixelHeight)return 'La captura no coincide con los píxeles físicos de Aurora: se necesita '+required+' sin escalar (DPR '+c.dpr+').';
  const at=screenshot.coordinates;
  if(!at||at.viewportWidth!==c.viewportWidth||at.viewportHeight!==c.viewportHeight||
    at.pixelWidth!==c.pixelWidth||at.pixelHeight!==c.pixelHeight||at.dpr!==c.dpr)
    return 'Cambió el viewport o el DPR. Vuelve al tamaño original o carga otra captura.';
  if(at.scrollX!==c.scrollX||at.scrollY!==c.scrollY)
    return 'Vuelve a la posición de la captura: X '+at.scrollX+', Y '+at.scrollY+' px.';
  return '';
}
function updateDiffControl(){
  const reason=diffUnavailableReason();
  diffButton.disabled=!!reason;
  const message=reason||diffError||'Usa una captura de la referencia en la misma posición y estado de la página. Rojo: píxel distinto; blanco: igual.';
  if(diffButton.title!==message)diffButton.title=message;
  if(diffHint.textContent!==message)diffHint.textContent=message;
  if(reason&&mode==='diff')setMode(imageActive()?'side':'aurora');
}
function discardDiff(){
  if(diffResult||!diffCanvas.hidden||diffCanvas.width!==1||diffCanvas.height!==1){diffCanvas.hidden=true;diffCanvas.width=1;diffCanvas.height=1;}
  diffResult=null;delete diffCanvas.dataset.different;delete diffCanvas.dataset.over16;
}
function drawDiff(){
  const {pixelWidth:w,pixelHeight:h}=captureCoordinates();
  const src=canvas.getContext('2d');
  if(!src)throw Error('La superficie de Aurora no permite leer sus píxeles.');
  // A static image is the only real raster reference available through
  // standard browser APIs. Compare consecutive strips synchronously from the
  // same frame (no resampling, no iframe capture or DOM approximation).
  const scratch=document.createElement('canvas');
  const rows=Math.min(64,h);scratch.width=w;scratch.height=rows;
  const ref=scratch.getContext('2d',{willReadFrequently:true});
  if(!ref)throw Error('No se pudo leer la captura local.');
  diffCanvas.width=w;diffCanvas.height=h;
  const dest=diffCanvas.getContext('2d');
  if(!dest)throw Error('No se pudo crear el mapa de diferencias.');
  ref.imageSmoothingEnabled=false;
  const white=(channel,alpha)=>alpha===255?channel:Math.round((channel*alpha+255*(255-alpha))/255);
  let different=0,over16=0;
  for(let y=0;y<h;y+=rows){
    const n=Math.min(rows,h-y);
    const a=src.getImageData(0,y,w,n).data;
    ref.clearRect(0,0,w,rows);ref.drawImage(screenshot.decoded,0,y,w,n,0,0,w,n);
    const b=ref.getImageData(0,0,w,n).data;
    const pixels=dest.createImageData(w,n),out=pixels.data;
    for(let i=0;i<a.length;i+=4){
      const d=Math.max(Math.abs(white(a[i],a[i+3])-white(b[i],b[i+3])),
        Math.abs(white(a[i+1],a[i+3])-white(b[i+1],b[i+3])),
        Math.abs(white(a[i+2],a[i+3])-white(b[i+2],b[i+3])));
      if(d)different++;if(d>16)over16++;
      out[i]=255;out[i+1]=out[i+2]=d?0:255;out[i+3]=255;
    }
    dest.putImageData(pixels,0,y);
  }
  diffResult={w,h,different,over16,coordinates:captureCoordinates()};
  diffCanvas.dataset.different=String(different);diffCanvas.dataset.over16=String(over16);
}
function diffExplanation(){
  if(!diffResult)return 'Sin comparación de píxeles.';
  const {w,h,different,over16}=diffResult,n=w*h;
  return 'Mapa estático · '+w+' × '+h+' px · '+different.toLocaleString('es')+' / '+n.toLocaleString('es')+' píxeles distintos ('+
    (different/n*100).toFixed(2)+' %) · '+over16.toLocaleString('es')+' con diferencia >16 RGB. Blanco = igual; rojo = distinto. Pulsa Diferencias para recalcular.';
}
function imageExplanation(){
  const size=engine?.viewport;
  const matched=size && screenshot.width===size.width && screenshot.height===size.height;
  return 'Referencia estática local · '+screenshot.width+' × '+screenshot.height+' px · sin sincronización de scroll.'+
     (matched?'':' No coincide con el viewport de Aurora; la imagen se ajusta sin deformarse.');
}
function updateReferenceControls(){
  const url=currentReferenceUrl();
  const captured=!!privateCapture && engine?.currentUrl===captureUrl;
  const availableReference=!!imageActive()||captured||embedAllowed(url);
  const external=!!url&&!embedAllowed(url);
  openReference.hidden=!external;
  if(external){openReference.href=url.href;refLink.href=url.href;}
  imageInput.disabled=!engine?.currentUrl;
  imageClear.hidden=!imageActive();
  document.querySelector('.compare-badge.reference').textContent=imageActive()?'Captura local':'Referencia';
  for(const button of toolbar.querySelectorAll('[data-compare-mode]')){
    if(button.dataset.compareMode==='diff')continue;
    button.disabled=button.dataset.compareMode!=='aurora'&&!availableReference;
    if(button.disabled)button.title='Referencia no disponible incrustada; abre el sitio o carga una captura local.';
    else button.removeAttribute('title');
  }
  if(!availableReference&&mode!=='aurora')setMode('aurora');
  updateDiffControl();
  return availableReference;
}
function disposeImage(){
  imageGeneration++;
  discardDiff();diffError='';
  if(screenshot)URL.revokeObjectURL(screenshot.url);
  screenshot=null;image.hidden=true;image.removeAttribute('src');imageClear.hidden=true;
  wrap.dataset.referenceImage='false';
}
function resetFrame(){
  unbindNativeFrame?.();unbindNativeFrame=null;
  frame.hidden=true;frameReady=false;nativeBound=false;referenceY=NaN;loadedUrl='';
  frame.removeAttribute('src');frame.removeAttribute('srcdoc');
}
function switchReferenceState(){
  if(screenshot&&!imageActive()){disposeImage();imageStatus.textContent='Captura eliminada al cambiar de documento.';}
  updateReferenceControls();
  if(mode==='aurora')note.textContent=auroraOnlyNote();
  else syncDocument();
}
function updateStatus() {
  if (!status) return;
  status.hidden = !linked();
  if (!linked()) return;
  if(imageActive()){status.textContent=imageExplanation();return;}
  const a = engine?.rootScroll?.y;
  const ref = Number.isFinite(referenceY) ? Math.round(referenceY) : '—';
  const state = !trusted && !staticSnapshot ? 'No sincronizable (origen externo)' : !frameReady ? 'Cargando referencia' : !nativeBound ? 'Referencia no accesible' : Number.isFinite(a) && Number.isFinite(referenceY) && Math.abs(a-referenceY)<2 ? 'Sincronizado' : 'Posiciones distintas';
  const value = `${state} · Aurora Y: ${Number.isFinite(a)?Math.round(a):'—'} px · Referencia Y: ${ref} px · Entrada: ${lastSource} · ${build}`;
  if(status.textContent!==value) status.textContent=value;
}
function updateFrameLink() {
  const enabled=linked() && !imageActive() && frameReady && nativeBound;
  wrap.dataset.referenceLinked = String(enabled);
  wrap.dataset.referenceStatic = String(staticSnapshot);
  updateStatus();
}
function applyPosition(x, y, source='Aurora') {
  if (!linked() || !engine || !Number.isFinite(x) || !Number.isFinite(y)) return;
  lastSource=source;
  engine.setRootScroll(x, y, {behavior:'instant',userInitiated:true});
  lastX=NaN;lastY=NaN;
  syncScroll();updateStatus();
}
function applyDelta(dx,dy,source='Aurora') {
  if (!engine || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  // Bound wheel input; retain sign and pixel units.
  const bound=v=>Math.max(-16384,Math.min(16384,v));
  applyPosition(engine.rootScroll.x+bound(dx),engine.rootScroll.y+bound(dy),source);
}
function wheelDelta(event, height) {
  const factor=event.deltaMode===1 ? 33 : event.deltaMode===2 ? height : 1;
  return [event.deltaX*factor,event.deltaY*factor];
}
// The renderer owns panning only on its display surface. A single finger
// becomes a pan after a small movement threshold, preserving taps and
// honoring cancelled guest gestures/resize interactions. Multi-touch is
// intentionally left alone; trusted reference-only iframes retain native input.
function bindTouchPan(target, allow, move, blocked=()=>false) {
  let touch=null;
  const start=event=>{
    touch=null;
    if(!allow(event)||event.defaultPrevented||blocked()||event.touches.length!==1)return;
    const t=event.touches[0];touch={id:t.identifier,x:t.clientX,y:t.clientY,moved:false};
  };
  const pan=event=>{
    if(!touch)return;
    if(event.defaultPrevented||blocked()||event.touches.length!==1){touch=null;return;}
    const t=event.touches[0];if(t.identifier!==touch.id){touch=null;return;}
    const dx=touch.x-t.clientX,dy=touch.y-t.clientY;
    if(!touch.moved&&Math.hypot(dx,dy)<5)return;
    touch.moved=true;touch.x=t.clientX;touch.y=t.clientY;
    if(event.cancelable)event.preventDefault();
    move(dx,dy,t);
  };
  const end=()=>{touch=null;};
  target.addEventListener('touchstart',start,{passive:true});
  target.addEventListener('touchmove',pan,{passive:false});
  target.addEventListener('touchend',end,{passive:true});
  target.addEventListener('touchcancel',end,{passive:true});
  return ()=>{target.removeEventListener('touchstart',start);target.removeEventListener('touchmove',pan);target.removeEventListener('touchend',end);target.removeEventListener('touchcancel',end);};
}
function bindNativeFrame() {
  unbindNativeFrame?.();unbindNativeFrame=null;nativeBound=false;
  if (!trusted && !staticSnapshot) return;
  try {
    const win=frame.contentWindow;
    // Verify actual document access; never treat an inaccessible frame as synchronized.
    if (!frame.contentDocument || !win) return;
    const wheel=event=>{
      if(!linked())return;
      event.preventDefault();
      event.stopImmediatePropagation();
      applyDelta(...wheelDelta(event,win.innerHeight),'Referencia');
    };
    const scroll=()=>{
      if(!linked())return;
      const x=win.scrollX,y=win.scrollY;referenceY=y;updateStatus();
      if(Math.abs(x-expectedRefX)<1 && Math.abs(y-expectedRefY)<1)return;
      applyPosition(x,y,'Referencia');
    };
    // Snapshots never run child scripts. In comparison mode the parent receives
    // wheel input over their visible region and controls the document directly.
    if (!staticSnapshot) win.addEventListener('wheel',wheel,{passive:false,capture:true});
    const unbindTouch=staticSnapshot?()=>{}:bindTouchPan(win,()=>linked(),(dx,dy)=>applyDelta(dx,dy,'Referencia'));
    win.addEventListener('scroll',scroll,{passive:true});
    nativeBound=true;referenceY=win.scrollY;
    unbindNativeFrame=()=>{try{win.removeEventListener('wheel',wheel,true);win.removeEventListener('scroll',scroll);unbindTouch();}catch{}};
  }catch{}
}

// Fit the two *presentations*, not the document viewports. The iframe retains
// the same CSS viewport as Aurora; both surfaces receive one identical scale.
// The stage's toolbar/caption are reserved before the height is calculated.
function resizeReference() {
  const viewport=engine?.viewport;
  if(!viewport || viewport.width<=0 || viewport.height<=0) return;
  const {width,height}=viewport;
  const cs=getComputedStyle(stage);
  const outerHeight=el=>{
    if(!el)return 0;
    const style=getComputedStyle(el);
    return el.getBoundingClientRect().height+(parseFloat(style.marginTop)||0)+(parseFloat(style.marginBottom)||0);
  };
  const availableWidth=Math.max(1,stage.clientWidth-(parseFloat(cs.paddingLeft)||0)-(parseFloat(cs.paddingRight)||0)-1);
  const availableHeight=Math.max(1,stage.clientHeight-(parseFloat(cs.paddingTop)||0)-(parseFloat(cs.paddingBottom)||0)-outerHeight(toolbar)-outerHeight(caption)-1);
  const columns=mode==='side'?2:1;
  const gap=columns===2?Math.min(16,availableWidth/10):0;
  const scale=Math.min(1,(availableWidth-gap)/(columns*width),availableHeight/height);
  const displayedWidth=width*scale,displayedHeight=height*scale;
  const set=(element,name,value)=>{if(element.style.getPropertyValue(name)!==value)element.style.setProperty(name,value);};
  set(canvas,'width',width+'px');set(canvas,'height',height+'px');
  set(frame,'width',width+'px');set(frame,'height',height+'px');
  set(image,'width',width+'px');set(image,'height',height+'px');
  set(diffCanvas,'width',width+'px');set(diffCanvas,'height',height+'px');
  if(imageActive()&&mode!=='aurora'&&mode!=='diff'){note.textContent=imageExplanation();updateStatus();}
  set(wrap,'width',(columns*displayedWidth+gap)+'px');set(wrap,'height',displayedHeight+'px');
  set(wrap,'--comparison-scale',String(scale));
  set(wrap,'--comparison-frame-left',(displayedWidth+gap)+'px');
  updateDiffControl();
}
const geometryObserver=new ResizeObserver(resizeReference);
for (const el of [stage,toolbar,caption,canvas]) if(el)geometryObserver.observe(el);
function setPosition(value) {
  position = Math.max(0, Math.min(100, Math.round(value)));
  wrap.style.setProperty('--comparison-position', position + '%');
  divider.setAttribute('aria-valuenow', String(position));
}
const officialDdg = url => url?.origin === 'https://html.duckduckgo.com' && /^\/html\/?$/.test(url.pathname);
const localSearch = url => url?.origin === location.origin && url.pathname === document.body.dataset.auroraComparisonDefault;
const captureInput = document.getElementById('ddg-capture-input');
const captureUrl = 'file:///aurora-private-search-capture.html';
let privateCapture = null;
const captureNote = 'Captura estática local verificada de DuckDuckGo HTML (no en vivo): sin scripts, sin envío del formulario, sin subida al servidor.';
const localSearchNote = 'Objetivo: DuckDuckGo HTML oficial. Su servidor bloquea la carga externa y la referencia incrustada; se muestra una prueba local original sin scripts, no una copia ni una prueba visual del sitio oficial.';
function auroraOnlyNote() {
  if(imageActive())return imageExplanation();
  const url=currentReferenceUrl();
  if(url&&!embedAllowed(url))return 'Referencia no disponible incrustada. Abre la referencia en otra pestaña o carga una captura local.';

  if (privateCapture && engine?.currentUrl === captureUrl) return privateCapture.note;
  try {
    const url = new URL(engine?.currentUrl || document.getElementById('document-url').value, location.href);
    if (localSearch(url)) return localSearchNote;
    if (officialDdg(url)) return 'DuckDuckGo HTML: la carga y la referencia externas pueden estar bloqueadas por el sitio. Abre el enlace oficial.';
  } catch {}
  return 'Solo Aurora; la referencia no consume recursos.';
}
function explain(url) {
  if (officialDdg(url)) return 'DuckDuckGo HTML oficial no permite la referencia incrustada. Abre el enlace oficial; esta página no es una comparación.';
  if (localSearch(url)) return localSearchNote;
  if (!url) return 'Carga una página HTTP(S) para compararla; los archivos y el portapapeles aún no tienen una URL de referencia.';
  if (/\/lua-(?:polyglot|grimorio)\.html$/.test(url.pathname)) return 'El navegador convencional no ejecuta scripts Lua de página: esa diferencia es intencional.';
  if (staticSnapshot) return 'Desplazamiento conjunto en ambas mitades. La copia estática no ejecuta scripts; la referencia sigue la misma coordenada hasta su límite.';
  if (!trusted) return 'Referencia no disponible incrustada. Abre la referencia en otra pestaña o carga una captura local.';
  if (mode === 'wipe' || mode === 'side') return 'Desplázate sobre cualquiera de las dos mitades. Ambas siguen la misma posición en píxeles y el mismo viewport.';
  return 'Referencia interactiva del navegador anfitrión.';
}
function syncScroll() {
  if (imageActive() || !frameReady || !nativeBound || !engine || (mode !== 'wipe' && mode !== 'side')) return;
  const {x,y} = engine.rootScroll;
  if (x === lastX && y === lastY) {updateStatus();return;}
  lastX=x;lastY=y;
  try {
    const win=frame.contentWindow;
    win.scrollTo({ left: x, top: y, behavior: 'instant' });
    // A shorter reference clamps at its own end; do not echo that clamp back.
    expectedRefX=win.scrollX;expectedRefY=win.scrollY;referenceY=expectedRefY;
  } catch {nativeBound=false;updateFrameLink();}
  updateStatus();
}
function syncDocument() {
  if (mode === 'aurora') return;
  if (mode === 'diff') {updateDiffControl();if(mode==='diff')note.textContent=diffExplanation();return;}
  const value = engine?.currentUrl;
  if(imageActive()){
    resetFrame();trusted=false;staticSnapshot=false;
    wrap.dataset.referenceAvailable='true';wrap.dataset.referenceImage='true';
    image.hidden=false;image.src=screenshot.url;
    note.textContent=imageExplanation();resizeReference();updateFrameLink();return;
  }
  image.hidden=true;wrap.dataset.referenceImage='false';
  if (privateCapture && value === captureUrl) {
    trusted=false;staticSnapshot=true;
    note.textContent=privateCapture.note;
    wrap.dataset.referenceAvailable='true';frame.hidden=false;
    refLink.href='https://html.duckduckgo.com/html';
    if (loadedUrl!==captureUrl || !frame.hasAttribute('srcdoc')) {
      frameReady=false;nativeBound=false;referenceY=NaN;loadedUrl=captureUrl;unbindNativeFrame?.();unbindNativeFrame=null;
      frame.removeAttribute('src');frame.setAttribute('sandbox','allow-same-origin');
      frame.srcdoc=privateCapture.html;
    }
    resizeReference();updateFrameLink();syncScroll();return;
  }
  if (frame.hasAttribute('srcdoc')) frame.removeAttribute('srcdoc');
  let url = null;
  try {
    const candidate = new URL(value || '', location.href);
    if (value && /^https?:$/.test(candidate.protocol) && !candidate.username && !candidate.password) url = candidate;
  } catch {}
  trusted = !!url && url.origin === location.origin && owned.has(url.pathname);
  staticSnapshot = !!url && url.origin === location.origin && available.has(url.pathname) && /\/target-sites\//.test(url.pathname);
  note.textContent = engine?.ready ? explain(url) : 'Esperando a que Aurora cargue el documento…';
  if (!embedAllowed(url)) {
    resetFrame();wrap.dataset.referenceAvailable='false';updateFrameLink();
    updateReferenceControls();
    return;
  }
  wrap.dataset.referenceAvailable='true';
  frame.hidden=false;
  refLink.href=url.href;
  if (loadedUrl !== url.href) {
    frameReady=false;nativeBound=false;referenceY=NaN;lastSource='—';loadedUrl=url.href;unbindNativeFrame?.();unbindNativeFrame=null;updateFrameLink();
    // Only owned application fixtures execute scripts with same-origin access.
    // Imported static snapshots grant DOM access to the parent but forbid ALL
    // document scripts, forms, popups and top-level navigation.
    frame.setAttribute('sandbox', trusted ? 'allow-scripts allow-same-origin' : staticSnapshot ? 'allow-same-origin' : 'allow-scripts');
    const referenceUrl = new URL(url.href);
    if (staticSnapshot) {referenceUrl.pathname = referenceUrl.pathname.replace('/target-sites/', '/reference/target-sites/'); if(build)referenceUrl.searchParams.set('aurora-preview',build);}
    delete frame.dataset.scrollY;
    frame.src=referenceUrl.href;
  }
  resizeReference();
  updateFrameLink();
  syncScroll();
}
frame.addEventListener('load', () => {
  if (!loadedUrl || mode === 'aurora') return;
  frameReady=true;lastX=NaN;lastY=NaN;bindNativeFrame();updateFrameLink();syncScroll();
});
function setMode(next) {
  if (!['aurora','reference','side','wipe','diff'].includes(next)) return;
  if(next==='diff'){
    const reason=diffUnavailableReason();if(reason){updateDiffControl();return;}
    diffError='';
    try{drawDiff();}
    catch(error){
      discardDiff();
      diffError=error?.name==='SecurityError'?'No se pueden leer los píxeles de Aurora por recursos de otro origen.':'Mapa no calculado: '+(error?.message||'lectura no disponible');
      if(mode==='diff')setMode('side');
      updateDiffControl();imageStatus.textContent=diffError;return;
    }
  }else discardDiff();
  if(next!=='aurora'&&!imageActive()&&!(privateCapture&&engine?.currentUrl===captureUrl)&&!embedAllowed(currentReferenceUrl()))return;
  mode=next;
  wrap.dataset.comparisonMode=next;
  for (const button of toolbar.querySelectorAll('[data-compare-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.compareMode === next));
  }
  divider.hidden=next!=='wipe';
  resizeReference();
  if(mode!==next)return;
  if(next==='diff'){
    resetFrame();image.hidden=true;wrap.dataset.referenceImage='false';
    diffCanvas.hidden=false;note.textContent=diffExplanation();updateFrameLink();return;
  }
  if (next==='aurora') {
    resetFrame();image.hidden=true;wrap.dataset.referenceImage='false';updateFrameLink();
    note.textContent=auroraOnlyNote();
  } else {
    lastX=NaN;lastY=NaN;
    syncDocument();
  }
}
toolbar.addEventListener('click', event => {
  const button=event.target.closest('[data-compare-mode]');
  if (button) setMode(button.dataset.compareMode);
});
function dragPosition(event) {
  const rect=wrap.getBoundingClientRect();
  if (rect.width > 0) setPosition(100*(event.clientX-rect.left)/rect.width);
}
divider.addEventListener('pointerdown', event => {
  if (event.button!==0) return;
  dragging=true;divider.setPointerCapture(event.pointerId);dragPosition(event);event.preventDefault();
});
divider.addEventListener('pointermove', event => { if(dragging) dragPosition(event); });
for (const name of ['pointerup','pointercancel','lostpointercapture']) {
  divider.addEventListener(name, () => { dragging=false; });
}
// Both halves and the divider use the same root scroll in comparison modes.
// Capture before the canvas InputController can scroll a nested element.
wrap.addEventListener('wheel', event => {
  if (!linked() || !engine) return;
  if(imageActive()){
    // Only the live Aurora surface scrolls; the uploaded viewport stays fixed.
    if(event.target===image){event.preventDefault();event.stopImmediatePropagation();}
    return;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  let source='Aurora';
  if (staticSnapshot && frameReady) {
    const r=frame.getBoundingClientRect();
    const onReference=event.clientX>=r.left && event.clientX<r.right && event.clientY>=r.top && event.clientY<r.bottom &&
        (mode==='side' || event.clientX>=r.left+r.width*position/100);
    if(onReference)source='Referencia';
  }
  applyDelta(...wheelDelta(event,engine.viewport.height),source);
}, { passive: false, capture: true });
let guestTouchCancelled=false;
wrap.addEventListener('pointerdown',event=>{if(event.pointerType==='touch'&&event.isPrimary)guestTouchCancelled=event.defaultPrevented;});
wrap.addEventListener('pointermove',event=>{if(event.pointerType==='touch'&&event.defaultPrevented)guestTouchCancelled=true;});
bindTouchPan(wrap,event=>!!engine && mode!=='reference' && !event.target.closest?.('#comparison-divider'),
  (dx,dy,touch)=>{
    const rect=canvas.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0)return;
    const kx=engine.viewport.width/rect.width,ky=engine.viewport.height/rect.height;
    if(linked()&&imageActive()){
      if(touch.clientX<rect.left+rect.width && touch.clientX>=rect.left &&
        (mode==='side'||touch.clientX<rect.left+rect.width*position/100))
        engine.scrollAt((touch.clientX-rect.left)*kx,(touch.clientY-rect.top)*ky,dx*kx,dy*ky);
    }else if(linked()){
      const r=frame.getBoundingClientRect();
      const onReference=staticSnapshot&&frameReady&&touch.clientX>=r.left&&touch.clientX<r.right&&
        touch.clientY>=r.top&&touch.clientY<r.bottom&&(mode==='side'||touch.clientX>=r.left+r.width*position/100);
      applyDelta(dx*kx,dy*ky,onReference?'Referencia':'Aurora');
    }else if(mode==='aurora') engine.scrollAt((touch.clientX-rect.left)*kx,(touch.clientY-rect.top)*ky,dx*kx,dy*ky);
  },()=>guestTouchCancelled);
divider.addEventListener('keydown', event => {
  const step=event.shiftKey?10:2;
  if(event.key==='ArrowLeft')setPosition(position-step);
  else if(event.key==='ArrowRight')setPosition(position+step);
  else if(event.key==='Home')setPosition(0);
  else if(event.key==='End')setPosition(100);
  else return;
  event.preventDefault();
});
let tries=0;
function bindEngine() {
  engine=window.__ENGINE__;
  if (!engine) { if (++tries < 300) requestAnimationFrame(bindEngine); return; }
  resizeReference();
  engine.on('ready', () => { resizeReference(); switchReferenceState(); });
  engine.on('painted', () => { updateDiffControl();if (mode!=='aurora') syncScroll(); });
  switchReferenceState();
}
document.getElementById('reload-button').addEventListener('click', () => { disposeImage();imageStatus.textContent='';updateReferenceControls();if(mode!=='aurora'){loadedUrl='';frameReady=false;} });
window.addEventListener('pagehide',disposeImage);
window.addEventListener('pageshow',event=>{if(event.persisted)switchReferenceState();});
imageClear.addEventListener('click',()=>{disposeImage();imageStatus.textContent='Captura eliminada.';switchReferenceState();});
imageInput.addEventListener('change',async()=>{
  const file=imageInput.files?.[0];
  imageInput.value='';
  if(!file||!engine?.currentUrl)return;
  const generation=++imageGeneration,documentUrl=engine.currentUrl,document=engine.document,coordinates=captureCoordinates();
  let objectUrl='';
  try{
    if(!file.size||file.size>maxImageBytes)throw Error('Usa un archivo de hasta 8 MB.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const ascii=(offset,length)=>String.fromCharCode(...bytes.subarray(offset,offset+length));
    const png=bytes.length>=24&&ascii(1,3)==='PNG'&&bytes[0]===137&&ascii(12,4)==='IHDR';
    const jpeg=bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
    const webp=bytes.length>=16&&ascii(0,4)==='RIFF'&&ascii(8,4)==='WEBP';
    const mime=png?'image/png':jpeg?'image/jpeg':webp?'image/webp':'';
    const view=new DataView(bytes.buffer);
    let headerWidth=0,headerHeight=0;
    if(png){headerWidth=view.getUint32(16);headerHeight=view.getUint32(20);
      for(let i=8;i+12<=bytes.length;){const len=view.getUint32(i);if(len>bytes.length-i-12)throw Error('PNG inválido.');
        if(ascii(i+4,4)==='acTL')throw Error('La captura debe ser estática.');i+=12+len;}
    }else if(jpeg){
      for(let i=2;i+4<=bytes.length;){
        if(bytes[i++]!==255)break;
        while(bytes[i]===255)i++;
        const marker=bytes[i++];if(marker===0xda||marker===0xd9)break;
        if(i+2>bytes.length)break;
        const len=view.getUint16(i);if(len<2||i+len>bytes.length)break;
        if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&len>=7){
          headerHeight=view.getUint16(i+3);headerWidth=view.getUint16(i+5);break;
        }i+=len;
      }
    }else if(webp){
      for(let i=12;i+8<=bytes.length;){
        const kind=ascii(i,4),len=view.getUint32(i+4,true),p=i+8;
        if(len>bytes.length-p)throw Error('WebP inválido.');
        if(kind==='ANIM'||kind==='ANMF')throw Error('La captura debe ser estática.');
        if(kind==='VP8X'&&len>=10){
          if(bytes[p]&2)throw Error('La captura debe ser estática.');
          headerWidth=1+bytes[p+4]+(bytes[p+5]<<8)+(bytes[p+6]<<16);
          headerHeight=1+bytes[p+7]+(bytes[p+8]<<8)+(bytes[p+9]<<16);
        }else if(kind==='VP8 '&&len>=10&&!headerWidth){headerWidth=view.getUint16(p+6,true)&0x3fff;headerHeight=view.getUint16(p+8,true)&0x3fff;}
        else if(kind==='VP8L'&&len>=5&&!headerWidth){const bits=view.getUint32(p+1,true);headerWidth=1+(bits&0x3fff);headerHeight=1+((bits>>>14)&0x3fff);}
        i=p+len+(len&1);
      }
    }
    if(mime&&(!headerWidth||!headerHeight||headerWidth>maxImageSide||headerHeight>maxImageSide||headerWidth*headerHeight>maxImagePixels))throw Error('Dimensiones de captura inválidas o superiores a 4096 × 4096 píxeles.');
    if(!mime)throw Error('Solo se aceptan PNG, JPEG y WebP.');
    objectUrl=URL.createObjectURL(new Blob([bytes],{type:mime}));
    const decoded=new Image();
    decoded.src=objectUrl;await decoded.decode();
    const width=decoded.naturalWidth,height=decoded.naturalHeight;
    if(!width||!height||width>maxImageSide||height>maxImageSide||width*height>maxImagePixels)throw Error('La captura excede 4096 × 4096 píxeles.');
    if(generation!==imageGeneration||documentUrl!==engine.currentUrl||document!==engine.document)return;
    discardDiff();diffError='';
    if(screenshot)URL.revokeObjectURL(screenshot.url);
    screenshot={url:objectUrl,width,height,urlKey:documentUrl,document,coordinates,decoded};objectUrl='';
    imageInput.removeAttribute('aria-invalid');imageStatus.textContent='Captura cargada solo en esta pestaña.';
    updateReferenceControls();setMode('side');
  }catch(error){if(generation===imageGeneration){imageInput.setAttribute('aria-invalid','true');imageStatus.textContent='Captura no cargada: '+error.message;}}
  finally{if(objectUrl)URL.revokeObjectURL(objectUrl);}
});
captureInput?.addEventListener('change',async () => {
  const file=captureInput.files?.[0];
  if(!file||!engine)return;
  const previous=privateCapture;
  try {
    if(file.size>2_000_000)throw new Error('El archivo excede el límite de 2 MB.');
    if(!globalThis.crypto?.subtle)throw new Error('La verificación del archivo necesita un origen seguro.');
    const bytes=await file.arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    const isReal=hash===document.body.dataset.auroraPrivateCaptureSha256;
    const isLocal=hash===document.body.dataset.auroraLocalFixtureSha256;
    if(!isReal&&!isLocal)throw new Error('Archivo no reconocido; usa la captura privada exacta entregada o la prueba local original. No se ejecutó ni cargó su contenido.');
    disposeImage();imageStatus.textContent='';
    privateCapture={html:new TextDecoder('utf-8',{fatal:true}).decode(bytes),note:isReal?captureNote:localSearchNote};
    engine.pageScripting={javascript:false,lua:false};engine.mediaFeatures.scripting='none';
    document.getElementById('document-url').value=captureUrl;picker.value='';
    document.getElementById('comparison-copy-link').hidden=true;
    refLink.href='https://html.duckduckgo.com/html';
    loadedUrl='';frameReady=false;
    await engine.loadDocument(privateCapture.html,captureUrl);
    if(mode==='aurora')note.textContent=privateCapture.note;else syncDocument();
  } catch(error){
    privateCapture=previous;
    note.textContent='Captura privada no cargada: '+error.message;
  } finally {captureInput.value='';}
});
setPosition(50);
setMode('aurora');
updateReferenceControls();
bindEngine();
