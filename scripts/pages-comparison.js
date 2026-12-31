// Native reference view is a separate, opt-in iframe; Aurora remains the renderer.
const wrap = document.querySelector('.canvas-wrap');
const canvas = document.getElementById('document-canvas');
const frame = document.getElementById('reference-frame');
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
function updateStatus() {
  if (!status) return;
  status.hidden = !linked();
  if (!linked()) return;
  const a = engine?.rootScroll?.y;
  const ref = Number.isFinite(referenceY) ? Math.round(referenceY) : '—';
  const state = !trusted && !staticSnapshot ? 'No sincronizable (origen externo)' : !frameReady ? 'Cargando referencia' : !nativeBound ? 'Referencia no accesible' : Number.isFinite(a) && Number.isFinite(referenceY) && Math.abs(a-referenceY)<2 ? 'Sincronizado' : 'Posiciones distintas';
  const value = `${state} · Aurora Y: ${Number.isFinite(a)?Math.round(a):'—'} px · Referencia Y: ${ref} px · Entrada: ${lastSource} · ${build}`;
  if(status.textContent!==value) status.textContent=value;
}
function updateFrameLink() {
  const enabled=linked() && frameReady && nativeBound;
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
  set(wrap,'width',(columns*displayedWidth+gap)+'px');set(wrap,'height',displayedHeight+'px');
  set(wrap,'--comparison-scale',String(scale));
  set(wrap,'--comparison-frame-left',(displayedWidth+gap)+'px');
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
  if (!trusted) return 'Referencia aislada; algunos sitios bloquean iframes y el desplazamiento entre orígenes no puede sincronizarse. Usa Referencia ↗ si no carga.';
  if (mode === 'wipe' || mode === 'side') return 'Desplázate sobre cualquiera de las dos mitades. Ambas siguen la misma posición en píxeles y el mismo viewport.';
  return 'Referencia interactiva del navegador anfitrión.';
}
function syncScroll() {
  if (!frameReady || !nativeBound || !engine || (mode !== 'wipe' && mode !== 'side')) return;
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
  const value = engine?.currentUrl;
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
  if (!url || officialDdg(url)) {
    frameReady=false;loadedUrl='';frame.hidden=true;frame.removeAttribute('src');updateFrameLink();
    wrap.dataset.referenceAvailable='false';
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
  if (!['aurora','reference','side','wipe'].includes(next)) return;
  mode=next;
  wrap.dataset.comparisonMode=next;
  for (const button of toolbar.querySelectorAll('[data-compare-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.compareMode === next));
  }
  divider.hidden=next!=='wipe';
  resizeReference();
  if (next==='aurora') {
    unbindNativeFrame?.();unbindNativeFrame=null;frame.hidden=true;frameReady=false;nativeBound=false;referenceY=NaN;loadedUrl='';frame.removeAttribute('src');frame.removeAttribute('srcdoc');updateFrameLink();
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
    if(linked()){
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
  engine.on('ready', () => { resizeReference(); if (mode!=='aurora') syncDocument(); else note.textContent=auroraOnlyNote(); });
  engine.on('painted', () => { if (mode!=='aurora') syncScroll(); });
  if(mode!=='aurora') syncDocument();
}
document.getElementById('reload-button').addEventListener('click', () => { if(mode!=='aurora'){loadedUrl='';frameReady=false;} });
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
bindEngine();
