// Runs only inside an opaque sandboxed reference copy, never in Aurora's document.
(() => {
  if (window.parent === window) return;
  const parentOrigin = new URL(document.currentScript.src).origin;
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.origin !== parentOrigin) return;
    const message = event.data;
    if (message?.type !== 'aurora-reference-scroll' || !Number.isFinite(message.x) || !Number.isFinite(message.y)) return;
    window.scrollTo({ left: Math.max(0, message.x), top: Math.max(0, message.y), behavior: 'instant' });
    requestAnimationFrame(() => window.parent.postMessage({
      type:'aurora-reference-position', x:window.scrollX, y:window.scrollY,
    },parentOrigin));
  });
})();
