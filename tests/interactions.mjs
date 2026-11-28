// Verificación interactiva end-to-end: cada flujo de usuario de la página
// objetivo se ejecuta sobre el canvas del motor y se comprueba el resultado.
import pw from 'playwright-core';
import { writeFileSync } from 'fs';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(1000);

// helper: convertir coordenadas documento → coordenadas pantalla del canvas
const clickAt = async (docX, docY) => {
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('canvas');
    const rect = canvas.getBoundingClientRect();
    const e = new MouseEvent('mousedown', {
      clientX: rect.left + x, clientY: rect.top + y, bubbles: true,
    });
    canvas.dispatchEvent(e);
    const e2 = new MouseEvent('mouseup', {
      clientX: rect.left + x, clientY: rect.top + y, bubbles: true,
    });
    canvas.dispatchEvent(e2);
  }, { x: docX, y: docY });
};

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok, info }); console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (info ? ' — ' + info : '')); };

// centro de un elemento según la caja primaria del motor
const centerOf = sel => page.evaluate(sel => {
  const e = window.__ENGINE__;
  const el = e.document.querySelector(sel);
  const b = el._primaryBox;
  if (!b) return null;
  const scroll = e.rootScroll;
  return { x: b.x + b.width / 2 - scroll.x, y: b.y + Math.min(b.height / 2, 20) - scroll.y };
}, sel);

// ------------------------------------------------------------------
// 1. Dropdown: clic en "Soluciones" abre el panel
// ------------------------------------------------------------------
{
  const c = await centerOf('#dropdownTrigger');
  await clickAt(c.x, c.y);
  await page.waitForTimeout(250);
  const open = await page.evaluate(() => window.__ENGINE__.document.querySelector('#productsDropdown').classList.contains('open'));
  check('dropdown: clic abre el panel', open);
  // clic fuera cierra
  await clickAt(700, 800);
  await page.waitForTimeout(200);
  const closed = await page.evaluate(() => !window.__ENGINE__.document.querySelector('#productsDropdown').classList.contains('open'));
  check('dropdown: clic fuera cierra', closed);
}

// ------------------------------------------------------------------
// 2. Tema claro/oscuro (variables CSS vía clase)
// ------------------------------------------------------------------
{
  const c = await centerOf('#themeToggle');
  await clickAt(c.x, c.y);
  await page.waitForTimeout(250);
  const dark = await page.evaluate(() => window.__ENGINE__.document.documentElement.classList.contains('theme-dark'));
  const bg = await page.evaluate(() => window.__ENGINE__.document.body._computedStyle.get('background-color'));
  check('tema: toggle activa clase theme-dark', dark, 'bg=' + bg);
  await clickAt(c.x, c.y);
}

// ------------------------------------------------------------------
// 3. Pestañas
// ------------------------------------------------------------------
{
  const tab2 = await centerOf('[data-tab="tab-tools"]');
  await clickAt(tab2.x, tab2.y);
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
  const q = await centerOf('.faq-item:first-child .faq-question');
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#faq')));
  await page.waitForTimeout(450);
  const c2 = await centerOf('.faq-item:first-child .faq-question');
  await clickAt(c2.x, c2.y);
  await page.waitForTimeout(250);
  const diag = await page.evaluate(({ x, y }) => {
    const e = window.__ENGINE__;
    const hit = e.input.hit({ clientX: x, clientY: y, docX: x + e.rootScroll.x, docY: y + e.rootScroll.y });
    return {
      hit: hit?.element?.tagName + '.' + (hit?.element?.getAttribute('class') ?? ''),
      qIsHit: hit?.element === e.document.querySelector('.faq-item:first-child .faq-question'),
      open: e.document.querySelector('.faq-item').classList.contains('open'),
      scrollY: Math.round(e.rootScroll.y),
    };
  }, { x: c2.x, y: c2.y });
  const open = diag.open;
  check('faq: acordeón abre', open, JSON.stringify(diag));
}

// ------------------------------------------------------------------
// 5. Modal: abrir, cerrar con Esc
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#openModal')));
  await page.waitForTimeout(450);
  const c = await centerOf('#openModal');
  await clickAt(c.x, c.y);
  await page.waitForTimeout(400);
  const visible = await page.evaluate(() => {
    const e = window.__ENGINE__;
    return !e.document.querySelector('#modalOverlay').hidden;
  });
  check('modal: se abre con el botón', visible);
  // tecla Esc
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await page.waitForTimeout(400);
  const closed = await page.evaluate(() => window.__ENGINE__.document.querySelector('#modalOverlay').hidden);
  check('modal: Esc lo cierra', closed);
}

// ------------------------------------------------------------------
// 6. Formulario: validación con mensajes de error creados por JS
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#contactForm')));
  await page.waitForTimeout(450);
  const c = await centerOf('#submitBtn');
  await clickAt(c.x, c.y);
  await page.waitForTimeout(300);
  const errs = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const msgs = [...e.document.querySelectorAll('.form-error')].map(el => el.textContent).filter(Boolean);
    const hasError = !!e.document.querySelector('.form-field.has-error');
    return { msgs, hasError };
  });
  check('formulario: validación muestra errores', errs.msgs.length >= 2 && errs.hasError, JSON.stringify(errs.msgs.slice(0, 2)));
  // escribir email válido y reenviar
  await page.evaluate(() => {
    const e = window.__ENGINE__;
    e.document.getElementById('fName').value = 'Ada Lovelace';
    e.document.getElementById('fEmail').value = 'ada@empresa.com';
    e.document.getElementById('fMessage').value = 'Quiero medir ventas por región y churn.';
    const terms = e.document.getElementById('fTerms');
    terms.checked = true;
  });
  const c2 = await centerOf('#submitBtn');
  await clickAt(c2.x, c2.y);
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
// 7. Precios: toggle mensual/anual actualiza cifras
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#pricing')));
  await page.waitForTimeout(450);
  const before = await page.evaluate(() => window.__ENGINE__.document.querySelector('.price-featured .price-amount').textContent);
  // clic sintetizado por el motor (Element.click()) — mismo camino que un usuario
  await page.evaluate(() => window.__ENGINE__.document.querySelector('[data-cycle="yearly"]').click());
  await page.waitForTimeout(250);
  const after = await page.evaluate(() => window.__ENGINE__.document.querySelector('.price-featured .price-amount').textContent);
  check('precios: toggle anual actualiza', before === '49' && after === '39', before + '→' + after);
}

// ------------------------------------------------------------------
// 8. Teclado: "/" enfoca la búsqueda
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#top')));
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
  });
  await page.waitForTimeout(250);
  const focused = await page.evaluate(() => {
    const e = window.__ENGINE__;
    return e.focusedElement === e.document.getElementById('headerSearch');
  });
  check('teclado: "/" enfoca la búsqueda', focused);
}

// ------------------------------------------------------------------
// 9. Scroll: barra de progreso responde
// ------------------------------------------------------------------
{
  await page.evaluate(() => {
    const e = window.__ENGINE__;
    e.setRootScroll(0, 2000);
    e.flushLayout();
    e.paint();
  });
  await page.waitForTimeout(300);
  const width = await page.evaluate(() => window.__ENGINE__.document.getElementById('scrollProgress').style.getPropertyValue('width'));
  check('scroll: barra de progreso se llena', width && parseFloat(width) > 10, 'width=' + width);
}

// ------------------------------------------------------------------
// 10. Enlace interno: navegación por anclas
// ------------------------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.setRootScroll(0, 0));
  await page.waitForTimeout(200);
  const c = await centerOf('.nav-link[href="#pricing"]');
  await clickAt(c.x, c.y);
  await page.waitForTimeout(600);
  const y = await page.evaluate(() => window.__ENGINE__.rootScroll.y);
  check('navegación: ancla desplaza a la sección', y > 1000, 'scrollY=' + Math.round(y));
}

writeFileSync('tests/interaction-results.json', JSON.stringify({
  fecha: new Date().toISOString(), total: results.length,
  passed: results.filter(r => r.ok).length, results,
}, null, 2));
const p = results.filter(r => r.ok).length;
console.log(`\nINTERACCIONES: ${p}/${results.length} pasan`);
await page.screenshot({ path: 'tests/comparisons/interactions-final.png' });
await browser.close();
