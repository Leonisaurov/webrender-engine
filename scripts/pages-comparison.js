// Native reference view is a separate, opt-in iframe; Aurora remains the renderer.
const wrap = document.querySelector('.canvas-wrap');
const canvas = document.getElementById('document-canvas');
const frame = document.getElementById('reference-frame');
const divider = document.getElementById('comparison-divider');
const toolbar = document.getElementById('comparison-toolbar');
const note = document.getElementById('comparison-note');
const status = document.getElementById('comparison-scroll-status');
const build = status?.dataset.build || '';
let referenceY = NaN, bridgeAck = false, nativeBound = false, lastSource = '—', controlSent = null;
const refLink = document.getElementById('reference-link');
const picker = document.getElementById('demo-picker');
const available = new Set([...picker.options].map(o => o.value));
const owned = new Set([...available].filter(v => /\/target\/[^?#]+\.html?$/i.test(v)));
let mode = 'aurora', position = 50, loadedUrl = '', trusted = false, bridged = false, frameReady = false;
let lastX = NaN, lastY = NaN, dragging = false, engine = null;
let expectedRefX = NaN, expectedRefY = NaN, unbindNativeFrame = null;
const linked = () => mode === 'wipe' || mode === 'side';
function updateStatus() {
  if (!status) return;
  status.hidden = !linked();
  if (!linked()) return;
  const a = engine?.rootScroll?.y;
  const ref = Number.isFinite(referenceY) ? Math.round(referenceY) : '—';
  const state = !trusted && !bridged ? 'No sincronizable (origen externo)' : !frameReady ? 'Cargando referencia' : bridged && !bridgeAck ? 'Esperando comunicación de referencia' : trusted && !nativeBound ? 'Referencia no accesible' : Number.isFinite(a) && Number.isFinite(referenceY) && Math.abs(a-referenceY)<2 ? 'Sincronizado' : 'Posiciones distintas';
  const value = `${state} · Aurora Y: ${Number.isFinite(a)?Math.round(a):'—'} px · Referencia Y: ${ref} px · Entrada: ${lastSource} · ${build}`;
  if(status.textContent!==value) status.textContent=value;
}
function updateFrameLink() {
  const enabled=linked() && frameReady && (trusted && nativeBound || bridged && bridgeAck);
  wrap.dataset.referenceLinked = String(enabled);
  if (bridged && frameReady && controlSent!==linked()) {
    controlSent=linked();
    frame.contentWindow?.postMessage({type:'aurora-reference-control',linked:linked()},'*');
  }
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
  // Bound any externally bridged input; retain sign and pixel units.
  const bound=v=>Math.max(-16384,Math.min(16384,v));
  applyPosition(engine.rootScroll.x+bound(dx),engine.rootScroll.y+bound(dy),source);
}
function wheelDelta(event, height) {
  const factor=event.deltaMode===1 ? 33 : event.deltaMode===2 ? height : 1;
  return [event.deltaX*factor,event.deltaY*factor];
}
function bindNativeFrame() {
  unbindNativeFrame?.();unbindNativeFrame=null;nativeBound=false;
  if (!trusted) return;
  try {
    const win=frame.contentWindow;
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
    win.addEventListener('wheel',wheel,{passive:false,capture:true});
    win.addEventListener('scroll',scroll,{passive:true});
    nativeBound=true;
    unbindNativeFrame=()=>{try{win.removeEventListener('wheel',wheel,true);win.removeEventListener('scroll',scroll);}catch{}};
  }catch{}
}

function resizeReference() {
  const width = parseFloat(canvas.style.width) || canvas.getBoundingClientRect().width;
  const height = parseFloat(canvas.style.height) || canvas.getBoundingClientRect().height;
  frame.style.width = width + 'px';
  frame.style.height = height + 'px';
  wrap.style.setProperty('--reference-width', width + 'px');
}
new ResizeObserver(resizeReference).observe(canvas);
function setPosition(value) {
  position = Math.max(0, Math.min(100, Math.round(value)));
  wrap.style.setProperty('--comparison-position', position + '%');
  divider.setAttribute('aria-valuenow', String(position));
}
function explain(url) {
  if (!url) return 'Carga una página HTTP(S) para compararla; los archivos y el portapapeles aún no tienen una URL de referencia.';
  if (/\/lua-(?:polyglot|grimorio)\.html$/.test(url.pathname)) return 'El navegador convencional no ejecuta scripts Lua de página: esa diferencia es intencional.';
  if (bridged) return 'Desplazamiento conjunto en ambas mitades; la referencia aislada sigue la misma coordenada. Si una página es más corta, se detiene en su límite.';
  if (!trusted) return 'Referencia aislada; algunos sitios bloquean iframes y el desplazamiento entre orígenes no puede sincronizarse. Usa Referencia ↗ si no carga.';
  if (mode === 'wipe' || mode === 'side') return 'Desplázate sobre cualquiera de las dos mitades. Ambas siguen la misma posición en píxeles y el mismo viewport.';
  return 'Referencia interactiva del navegador anfitrión.';
}
function syncScroll() {
  if (!frameReady || (!trusted && !bridged) || !engine || (mode !== 'wipe' && mode !== 'side')) return;
  const {x,y} = engine.rootScroll;
  if (x === lastX && y === lastY) {updateStatus();return;}
  lastX=x;lastY=y;
  if (bridged) {
    // The frame retains an opaque origin. Coordinates are the only transmitted data.
    frame.contentWindow?.postMessage({type:'aurora-reference-scroll',x,y},'*');
  } else {
    try {
      const win=frame.contentWindow;
      win.scrollTo({ left: x, top: y, behavior: 'instant' });
      // A shorter reference clamps at its own end; do not echo that clamp back.
      expectedRefX=win.scrollX;expectedRefY=win.scrollY;referenceY=expectedRefY;
    } catch {}
  }
  updateStatus();
}
function syncDocument() {
  if (mode === 'aurora') return;
  const value = engine?.currentUrl;
  let url = null;
  try {
    const candidate = new URL(value || '', location.href);
    if (value && /^https?:$/.test(candidate.protocol) && !candidate.username && !candidate.password) url = candidate;
  } catch {}
  trusted = !!url && url.origin === location.origin && owned.has(url.pathname);
  bridged = !!url && url.origin === location.origin && available.has(url.pathname) && /\/target-sites\//.test(url.pathname);
  note.textContent = engine?.ready ? explain(url) : 'Esperando a que Aurora cargue el documento…';
  if (!url) {
    frameReady=false;loadedUrl='';frame.hidden=true;frame.removeAttribute('src');updateFrameLink();
    wrap.dataset.referenceAvailable='false';
    return;
  }
  wrap.dataset.referenceAvailable='true';
  frame.hidden=false;
  refLink.href=url.href;
  if (loadedUrl !== url.href) {
    frameReady=false;bridgeAck=false;nativeBound=false;referenceY=NaN;controlSent=null;lastSource='—';loadedUrl=url.href;unbindNativeFrame?.();unbindNativeFrame=null;updateFrameLink();
    // Only repository-owned bundled fixtures are trusted for same-origin scroll access.
    frame.setAttribute('sandbox', trusted ? 'allow-scripts allow-same-origin' : 'allow-scripts');
    const referenceUrl = new URL(url.href);
    if (bridged) {referenceUrl.pathname = referenceUrl.pathname.replace('/target-sites/', '/reference/target-sites/'); if(build)referenceUrl.searchParams.set('aurora-preview',build);}
    delete frame.dataset.scrollY;
    frame.src=referenceUrl.href;
  }
  resizeReference();
  updateFrameLink();
  syncScroll();
}
window.addEventListener('message', event => {
  // Only our current opaque reference copy can request bounded scroll changes.
  if (!bridged || !frameReady || event.source !== frame.contentWindow || event.origin !== 'null') return;
  const data=event.data;
  if(data?.type==='aurora-reference-position' && Number.isFinite(data.y)) {
    frame.dataset.scrollY = String(data.y);referenceY=data.y;bridgeAck=true;updateFrameLink();
  } else if(linked() && data?.type==='aurora-reference-wheel') {
    applyDelta(data.x,data.y,'Referencia');
  } else if(linked() && data?.type==='aurora-reference-user-scroll') {
    applyPosition(data.x,data.y,'Referencia');
  }
});
frame.addEventListener('load', () => {
  if (!loadedUrl || mode === 'aurora') return;
  frameReady=true;controlSent=null;lastX=NaN;lastY=NaN;bindNativeFrame();updateFrameLink();syncScroll();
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
    unbindNativeFrame?.();unbindNativeFrame=null;frame.hidden=true;frameReady=false;bridgeAck=false;nativeBound=false;referenceY=NaN;controlSent=null;loadedUrl='';frame.removeAttribute('src');updateFrameLink();
    note.textContent='Solo Aurora; la referencia no consume recursos.';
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
  applyDelta(...wheelDelta(event,engine.viewport.height),'Aurora');
}, { passive: false, capture: true });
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
  engine.on('ready', () => { if (mode!=='aurora') syncDocument(); });
  engine.on('painted', () => { if (mode!=='aurora') syncScroll(); });
  if(mode!=='aurora') syncDocument();
}
document.getElementById('reload-button').addEventListener('click', () => { if(mode!=='aurora'){loadedUrl='';frameReady=false;} });
setPosition(50);
setMode('aurora');
bindEngine();
