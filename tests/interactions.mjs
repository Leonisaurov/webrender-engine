// Pruebas de interacciones del motor sobre la página objetivo (Página B).
// Clics ATÓMICOS: centro del elemento y dispatch en la misma evaluación,
// para que un tick del reloj de la página no mueva el layout entre ambos.
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const VW = Number(process.env.AURORA_VW || 1440);
const VH = Number(process.env.AURORA_VH || 900);

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: VW, height: VH } });
page.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 150)));
await page.goto(`${BASE}/?doc=/target/index.html&vw=${VW}&vh=${VH}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
// esperar imágenes: mientras cargan el layout crece y los clics calculados
// quedan desfasados (fuente de parpadeo en pruebas de interacción)
await page.waitForFunction(() => {
  const E = window.__ENGINE__;
  return !E.resources || E.resources.pendingImages.size === 0;
}, null, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(800);

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok, info }); console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (info ? ' — ' + info : '')); };

/** Clic atómico: espera estabilización del documento (las imágenes cargando
 * crecen el flujo) y calcula centro + dispatch en la MISMA evaluación. */
const clickSel = async (sel) => {
  for (let i = 0; i < 20; i++) {
    const h1 = await page.evaluate(() => Math.round(window.__ENGINE__.documentHeight));
    await page.waitForTimeout(120);
    const h2 = await page.evaluate(() => Math.round(window.__ENGINE__.documentHeight));
    if (h1 === h2) break;
  }
  await page.evaluate(sel => {
    const e = window.__ENGINE__;
    const el = e.document.querySelector(sel);
    if (!el || !el._primaryBox) { console.log('   [clickSel] NO BOX para ' + sel); return; }
    const b = el._primaryBox;
    const s = e.rootScroll;
    const x = b.x + b.width / 2 - s.x;
    const y = b.y + Math.min(b.height / 2, 20) - s.y;
    const canvas = document.querySelector('canvas');
    const rect = canvas.getBoundingClientRect();
    const mk = (t) => new MouseEvent(t, { clientX: rect.left + x, clientY: rect.top + y, bubbles: true });
    const h = e.input.hit({ clientX: x, clientY: y, docX: x + s.x, docY: y + s.y });
    const hitEl = h && h.element;
    if (sel === '#submitBtn') {
      window.__clickDiag = {
        docH: Math.round(e.documentHeight), sy: Math.round(s.y),
        btnY: Math.round(b.y), pointY: Math.round(y),
        hit: hitEl ? hitEl.tagName + '#' + (hitEl.id || '') : 'NULL',
      };
    }
    canvas.dispatchEvent(mk('mousedown'));
    canvas.dispatchEvent(mk('mouseup'));
  }, sel);
};

/** Clic en coordenadas de documento arbitrarias. */
const clickAt = async (docX, docY) => {
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('canvas');
    const rect = canvas.getBoundingClientRect();
    const mk = (t) => new MouseEvent(t, { clientX: rect.left + x, clientY: rect.top + y, bubbles: true });
    canvas.dispatchEvent(mk('mousedown'));
    canvas.dispatchEvent(mk('mouseup'));
  }, { x: docX, y: docY });
};

// ------------------------------------------------------------------
// 1. Dropdown: clic en "Soluciones" abre el panel
// ------------------------------------------------------------------
{
  if (VW > 860) {
    await clickSel('#dropdownTrigger');
    await page.waitForTimeout(250);
    const open = await page.evaluate(() => window.__ENGINE__.document.querySelector('#productsDropdown').classList.contains('open'));
    check('dropdown: clic abre el panel', open);
    // clic fuera cierra
    await clickAt(VW - 10, VH - 10);
    await page.waitForTimeout(200);
    const closed = await page.evaluate(() => !window.__ENGINE__.document.querySelector('#productsDropdown').classList.contains('open'));
    check('dropdown: clic fuera cierra', closed);
  } else {
    await clickSel('#navBurger');
    await page.waitForTimeout(250);
    const open = await page.evaluate(() => window.__ENGINE__.document.querySelector('.main-nav').classList.contains('mobile-open'));
    await clickSel('#navBurger');
    await page.waitForTimeout(200);
    const closed = await page.evaluate(() => !window.__ENGINE__.document.querySelector('.main-nav').classList.contains('mobile-open'));
    check('móvil: el menú hamburguesa abre y cierra', open && closed);
  }
}

// ------------------------------------------------------------------
// 2. Tema claro/oscuro (variables CSS vía clase)
// ------------------------------------------------------------------
{
  await clickSel('#themeToggle');
  await page.waitForTimeout(250);
  const dark = await page.evaluate(() => window.__ENGINE__.document.documentElement.classList.contains('theme-dark'));
  const bg = await page.evaluate(() => window.__ENGINE__.document.body._computedStyle.get('background-color'));
  check('tema: toggle activa clase theme-dark', dark, 'bg=' + bg);
  await clickSel('#themeToggle');
}

// ------------------------------------------------------------------
// 3. Pestañas
// ------------------------------------------------------------------
{
  await clickSel('[data-tab="tab-tools"]');
  await page.waitForTimeout(200);
  const state = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const active = e.document.querySelector('.tab-btn.is-active').getAttribute('data-tab');
    const panel = e.document.querySelector('#tab-tools')._computedStyle.get('display');
    const panel1 = e.document.querySelector('#tab-warehouse')._computedStyle.get('display');
    return { active, panel, panel1 };
  });
  check('pestañas: cambia panel activo', state.active === 'tab-tools' && state.panel === 'block' && state.panel1 === 'none', JSON.stringify(state));
}

// ------------------------------------------------------------------
// 4. Acordeón FAQ
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#faq')));
  await page.waitForTimeout(450);
  await clickSel('.faq-item:first-child .faq-question');
  await page.waitForTimeout(300);
  const diag = await page.evaluate(() => {
    const e = window.__ENGINE__;
    return {
      open: e.document.querySelector('.faq-item').classList.contains('open'),
      scrollY: Math.round(e.rootScroll.y),
    };
  });
  check('faq: acordeón abre', diag.open, JSON.stringify(diag));
}

// ------------------------------------------------------------------
// 5. Modal: abrir, cerrar con Esc
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(
    window.__ENGINE__.document.querySelector('#openModal'), { block: 'center' },
  ));
  await page.waitForTimeout(450);
  await clickSel('#openModal');
  await page.waitForTimeout(400);
  const visible = await page.evaluate(() => !window.__ENGINE__.document.querySelector('#modalOverlay').hidden);
  check('modal: se abre con el botón', visible);
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  // closeModal aplica el atributo hidden desde un timer de 260 ms; espera al
  // estado observable para tolerar carga del runner sin fijar una pausa corta.
  await page.waitForFunction(() => window.__ENGINE__.document.querySelector('#modalOverlay').hidden, null, { timeout: 2000 }).catch(() => {});
  const closed = await page.evaluate(() => window.__ENGINE__.document.querySelector('#modalOverlay').hidden);
  check('modal: Esc lo cierra', closed);
}

// ------------------------------------------------------------------
// 6. Formulario: validación con mensajes de error creados por JS
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#contactForm')));
  await page.waitForTimeout(450);
  const diagForm = await page.evaluate(() => {
    const E = window.__ENGINE__;
    const btn = E.document.getElementById('submitBtn');
    const b = btn?._primaryBox;
    const s = E.rootScroll;
    const x = b ? b.x + b.width / 2 - s.x : null, y = b ? b.y + Math.min(b.height / 2, 20) - s.y : null;
    const h = (x !== null) ? E.input.hit({ clientX: x, clientY: y, docX: x + s.x, docY: y + s.y }) : null;
    const el = h && h.element;
    return {
      docH: Math.round(E.documentHeight), sy: Math.round(s.y),
      btnDocY: b ? Math.round(b.y) : null,
      point: { x: Math.round(x), y: Math.round(y) },
      hit: el ? el.tagName + '#' + (el.id || '') + '.' + (el.getAttribute('class') || '') : 'NULL',
      pendingImgs: E.resources ? E.resources.pendingImages.size : -1,
    };
  });
  console.log('   [diag]', JSON.stringify(diagForm));
  await clickSel('#submitBtn');
  await page.waitForTimeout(300);
  const errs = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const msgs = [...e.document.querySelectorAll('.form-error')].map(el => el.textContent).filter(Boolean);
    const hasError = !!e.document.querySelector('.form-field.has-error');
    return { msgs, hasError, diag: window.__clickDiag };
  });
  check('formulario: validación muestra errores', errs.msgs.length >= 2 && errs.hasError, JSON.stringify(errs.diag) + ' | ' + JSON.stringify(errs.msgs.slice(0, 2)));
  // escribir email válido y reenviar
  await page.evaluate(() => {
    const e = window.__ENGINE__;
    e.document.getElementById('fName').value = 'Ada Lovelace';
    e.document.getElementById('fEmail').value = 'ada@empresa.com';
    e.document.getElementById('fMessage').value = 'Quiero medir ventas por región y churn.';
    e.document.getElementById('fTerms').checked = true;
  });
  await clickSel('#submitBtn');
  await page.waitForTimeout(300);
  const ok = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const success = !e.document.querySelector('#formSuccess').hidden;
    const btn = e.document.getElementById('submitBtn').textContent;
    return { success, btn };
  });
  check('formulario: envío válido muestra éxito', ok.success, JSON.stringify(ok));
}

// ------------------------------------------------------------------
// 7. Precios: toggle mensual/anual
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#pricing')));
  await page.waitForTimeout(450);
  await clickSel('#billingToggle');
  await page.waitForTimeout(300);
  const price = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const el = e.document.querySelector('.price-card .price-amount') || e.document.querySelector('[data-price]');
    return el ? el.textContent : null;
  });
  check('precios: toggle anual actualiza', price && price !== '49', price);
}

// ------------------------------------------------------------------
// 8. Teclado de escritorio o navegación táctil móvil
// ------------------------------------------------------------------
{
  if (VW > 860) {
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    });
    await page.waitForTimeout(250);
    const focused = await page.evaluate(() => {
      const e = window.__ENGINE__;
      const el = e.focusedElement;
      return el ? el.tagName + (el.id ? '#' + el.id : '') : 'none';
    });
    check('teclado: "/" enfoca la búsqueda', focused.toLowerCase().includes('search'), focused);
  } else {
    await clickSel('#navBurger');
    await page.waitForTimeout(250);
    const open = await page.evaluate(() => {
      const e = window.__ENGINE__;
      const nav = e.document.querySelector('.main-nav');
      return nav.classList.contains('mobile-open') && nav._computedStyle.get('display') !== 'none';
    });
    check('móvil: el botón hamburguesa abre la navegación', open);
  }
}

// ------------------------------------------------------------------
// 9. Scroll: barra de progreso se llena
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.setRootScroll(0, 4000));
  await page.waitForTimeout(300);
  const w = await page.evaluate(() => window.__ENGINE__.document.querySelector('#scrollProgress')?.style?.getPropertyValue('width'));
  check('scroll: barra de progreso se llena', !!w && parseFloat(w) > 10, 'width=' + w);
}

// ------------------------------------------------------------------
// 10. Navegación: ancla desplaza a la sección
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.setRootScroll(0, 0));
  await page.waitForTimeout(200);
  await clickSel('.nav-link[href="#pricing"]');
  await page.waitForTimeout(600);
  const y = await page.evaluate(() => window.__ENGINE__.rootScroll.y);
  check('navegación: ancla desplaza a la sección', y > 1000, 'scrollY=' + Math.round(y));
}

import { writeFileSync } from 'node:fs';
const passed = results.filter(r => r.ok).length;
writeFileSync('tests/interaction-results.json', JSON.stringify({
  fecha: new Date().toISOString(),
  total: results.length,
  passed,
  results,
}, null, 1));
console.log(`\nINTERACCIONES: ${passed}/${results.length} pasan`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
