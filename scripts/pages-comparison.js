// Native reference view is a separate, opt-in iframe; Aurora remains the renderer.
const wrap = document.querySelector('.canvas-wrap');
const canvas = document.getElementById('document-canvas');
const frame = document.getElementById('reference-frame');
const divider = document.getElementById('comparison-divider');
const toolbar = document.getElementById('comparison-toolbar');
const note = document.getElementById('comparison-note');
const refLink = document.getElementById('reference-link');
const picker = document.getElementById('demo-picker');
const available = new Set([...picker.options].map(o => o.value));
const owned = new Set([...available].filter(v => /\/target\/[^?#]+\.html?$/i.test(v)));
let mode = 'aurora', position = 50, loadedUrl = '', trusted = false, bridged = false, frameReady = false;
let lastX = NaN, lastY = NaN, dragging = false, engine = null;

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
  if (bridged) return 'Desplazamiento sincronizado en píxeles con la copia aislada. Si una página es más corta, la otra conserva su posición.';
  if (!trusted) return 'Referencia aislada; algunos sitios bloquean iframes y el desplazamiento entre orígenes no puede sincronizarse. Usa Referencia ↗ si no carga.';
  if (mode === 'wipe' || mode === 'side') return 'Desplázate en Aurora para sincronizar la referencia. Ambas vistas mantienen el mismo viewport.';
  return 'Referencia interactiva del navegador anfitrión.';
}
function syncScroll() {
  if (!frameReady || (!trusted && !bridged) || !engine || (mode !== 'wipe' && mode !== 'side')) return;
  const {x,y} = engine.rootScroll;
  if (x === lastX && y === lastY) return;
  lastX=x;lastY=y;
  if (bridged) {
    // The frame retains an opaque origin. Coordinates are the only transmitted data.
    frame.contentWindow?.postMessage({type:'aurora-reference-scroll',x,y},'*');
  } else {
    try { frame.contentWindow.scrollTo({ left: x, top: y, behavior: 'instant' }); } catch {}
  }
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
    frameReady=false;loadedUrl='';frame.hidden=true;frame.removeAttribute('src');
    wrap.dataset.referenceAvailable='false';
    return;
  }
  wrap.dataset.referenceAvailable='true';
  frame.hidden=false;
  refLink.href=url.href;
  if (loadedUrl !== url.href) {
    frameReady=false;loadedUrl=url.href;
    // Only repository-owned bundled fixtures are trusted for same-origin scroll access.
    frame.setAttribute('sandbox', trusted ? 'allow-scripts allow-same-origin' : 'allow-scripts');
    const referenceUrl = new URL(url.href);
    if (bridged) referenceUrl.pathname = referenceUrl.pathname.replace('/target-sites/', '/reference/target-sites/');
    delete frame.dataset.scrollY;
    frame.src=referenceUrl.href;
  }
  resizeReference();
  syncScroll();
}
window.addEventListener('message', event => {
  // Diagnostic acknowledgement only; never trust iframe content to drive Aurora.
  if (!bridged || event.source !== frame.contentWindow || event.origin !== 'null' || event.data?.type !== 'aurora-reference-position') return;
  if (Number.isFinite(event.data.y)) frame.dataset.scrollY = String(event.data.y);
});
frame.addEventListener('load', () => {
  if (!loadedUrl || mode === 'aurora') return;
  frameReady=true;lastX=NaN;lastY=NaN;syncScroll();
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
    frame.hidden=true;frameReady=false;loadedUrl='';frame.removeAttribute('src');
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
divider.addEventListener('wheel', event => {
  if (mode !== 'wipe' || !engine) return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * engine.viewport.width / rect.width;
  const y = (event.clientY - rect.top) * engine.viewport.height / rect.height;
  const factor = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 100 : 1;
  engine.scrollAt(x, y, event.deltaX * factor, event.deltaY * factor);
  event.preventDefault();
}, { passive: false });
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
