// Utilidades compartidas por los scripts de rendimiento.
// Arrancan la UI (preview en :3000), cargan el documento objetivo y permiten
// cronometrar fases del motor desde dentro de la página.
import pw from '../cdp.mjs';

export const BASE = process.env.AURORA_URL || 'http://127.0.0.1:3000';
export const DOC = process.env.AURORA_DOC || '/target/index.html';
export const VIEWPORT = {
  width: Number(process.env.AURORA_VW || 1440),
  height: Number(process.env.AURORA_VH || 900),
};

/** Abre el motor listo para medir. */
export async function openEngine(opts = {}) {
  const viewport = opts.viewport ?? VIEWPORT;
  const browser = await pw.chromium.launch();
  const page = await browser.newPage({ viewport });
  const doc = opts.doc ?? DOC;
  await page.goto(`${BASE}/?doc=${doc}&vw=${viewport.width}&vh=${viewport.height}`);
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await page.waitForTimeout(opts.settle ?? 2500);
  return { browser, page, viewport };
}

export function fmt(obj) {
  return JSON.stringify(obj);
}

/** Ejecuta fn en la página y devuelve el número redondeado. */
export async function timed(page, fn) {
  return page.evaluate(fn);
}
