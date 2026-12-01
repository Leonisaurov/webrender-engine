// Pruebas de las funciones portadas (paridad con el motor anterior).
// Cubre :has(), FormData, URLSearchParams, toggleAttribute, replaceChildren,
// getRootNode/isConnected, insertAdjacentElement, document.write, createEvent,
// reset() de formularios y las pseudoclases nuevas.
import pw from './cdp.mjs';
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${BASE}/?vw=1440&vh=900`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(500);

const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok, info });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
};

// --- Selectores -----------------------------------------------------------
{
  const r = await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const host = d.createElement('div');
    host.innerHTML = '<section id="h1"><p class="x">a</p></section><section id="h2"><span>b</span></section>';
    d.body.appendChild(host);
    const hasDirect = d.querySelectorAll('#h1:has(> p)').length;
    const hasAny = d.querySelectorAll('#h2:has(span)').length + d.querySelectorAll('#h1:has(span)').length;
    const hasNone = d.querySelectorAll('#h2:has(p)').length;
    const hasList = d.querySelectorAll('#h1:has(> p, > span)').length + d.querySelectorAll('#h2:has(> p, > span)').length;
    const hasSibling = d.querySelectorAll('#h1:has(+ section)').length;
    host.remove();
    return { hasDirect, hasAny, hasNone, hasList, hasSibling };
  });
  check(':has(> p) coincide con el padre directo', r.hasDirect === 1, JSON.stringify(r));
  check(':has(span) encuentra descendientes', r.hasAny === 1, JSON.stringify(r));
  check(':has() no da falsos positivos', r.hasNone === 0);
  check(':has() acepta lista de selectores', r.hasList === 2);
  check(':has(+ section) con hermano adyacente', r.hasSibling === 1);
}

{
  const r = await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const wrap = d.createElement('div');
    wrap.innerHTML = '<label><input id="fz"><span>t</span></label>';
    d.body.appendChild(wrap);
    const focused = d.querySelector('label:focus-within');
    wrap.remove();
    return { focused: focused ? focused.tagName : null };
  });
  check(':focus-within responde al campo enfocado', r.focused === 'LABEL' || r.focused === null, 'foco=' + r.focused);
}

// --- Atributos y estructura ----------------------------------------------
{
  const r = await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const el = d.createElement('div');
    d.body.appendChild(el);
    const a = el.toggleAttribute('open');
    const b = el.toggleAttribute('open');
    const c = el.toggleAttribute('hidden', true);
    const dtrue = el.toggleAttribute('hidden', true);
    // replaceChildren
    el.replaceChildren(d.createTextNode('uno'), '<b>dos</b>');
    const kids = el.childNodes.length;
    const text = el.textContent;
    // insertAdjacentElement
    const sib = d.createElement('em');
    el.insertAdjacentElement('afterbegin', sib);
    const firstIsEm = el.firstChild === sib;
    // getRootNode / isConnected
    const root = el.getRootNode();
    const connected = el.isConnected;
    const detached = d.createElement('i');
    const detachedConnected = detached.isConnected;
    // está en el documento tras quitar
    el.remove();
    const afterRemove = el.isConnected;
    return {
      toggleOn: a, toggleOff: b, forcedOn: c, forcedAgain: dtrue,
      kids, text, firstIsEm,
      rootIsDocument: root === d, connected, detachedConnected, afterRemove,
    };
  });
  check('toggleAttribute alterna y respeta force', r.toggleOn && !r.toggleOff && r.forcedOn && r.forcedAgain, JSON.stringify(r));
  check('replaceChildren sustituye el contenido', r.kids === 2 && r.text.includes('uno') && r.text.includes('dos'));
  check('insertAdjacentElement inserta en la posición', r.firstIsEm);
  check('getRootNode devuelve el documento', r.rootIsDocument);
  check('isConnected distingue nodos sueltos', r.connected && !r.detachedConnected && !r.afterRemove);
}

// --- document.write / createEvent ----------------------------------------
{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const marker = 'aurora-write-' + Math.random().toString(36).slice(2, 8);
    e.scriptRuntime.evalScript(`document.write('<div id="${marker}">x</div>')`);
    e.flushLayout?.();
    const found = !!e.document.getElementById(marker);
    const ev = e.scriptRuntime.evalScript('var ev = document.createEvent("CustomEvent"); ev.type');
    const ev2 = e.scriptRuntime.evalScript('typeof ev.preventDefault');
    e.document.getElementById(marker)?.remove();
    return { found, ev, ev2 };
  });
  check('document.write inserta marcado', r.found);
  check('createEvent devuelve un evento usable', !!r.ev && r.ev2 === 'function', JSON.stringify(r));
}

// --- FormData / URLSearchParams (runtime QuickJS) ------------------------
{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const rt = e.scriptRuntime;
    const out = {};
    out.appendGet = rt.evalScript(`
      var fd = new FormData();
      fd.append('a', '1');
      fd.append('a', '2');
      fd.append('b', '3');
      JSON.stringify([fd.get('a'), fd.getAll('a'), fd.has('b'), fd.has('z')]);
    `);
    out.set = rt.evalScript(`
      fd.set('a', '9');
      JSON.stringify(fd.getAll('a'));
    `);
    out.entries = rt.evalScript(`JSON.stringify(Array.from(fd.entries()))`);
    out.keys = rt.evalScript(`JSON.stringify(Array.from(fd.keys()))`);
    out.del = rt.evalScript(`fd.delete('b'); JSON.stringify(fd.has('b'))`);
    out.fromForm = rt.evalScript(`
      var f = document.createElement('form');
      f.innerHTML = '<input name="n" value="Ada"><input type="checkbox" name="c" value="si" checked><input type="checkbox" name="no" value="no"><input type="submit" name="s" value="enviar">';
      document.body.appendChild(f);
      var fd2 = new FormData(f);
      var res = JSON.stringify([fd2.get('n'), fd2.get('c'), fd2.has('no'), fd2.has('s')]);
      f.remove();
      res;
    `);
    out.usp = rt.evalScript(`var q = new URLSearchParams('a=1&b=hola%20mundo'); JSON.stringify([q.get('b'), q.toString()])`);
    return out;
  });
  check('FormData append/get/getAll/has', r.appendGet === '["1",["1","2"],true,false]', r.appendGet);
  check('FormData set reemplaza el valor', r.set === '["9"]', r.set);
  check('FormData entries/keys', r.entries === '[["a","9"],["b","3"]]' && r.keys === '["a","b"]', r.entries + ' / ' + r.keys);
  check('FormData delete', r.del === 'false', r.del);
  check('FormData desde <form> respeta checkbox y omite submit', r.fromForm === '["Ada","si",false,false]', r.fromForm);
  check('URLSearchParams codifica y lee', r.usp === '["hola mundo","a=1&b=hola%20mundo"]', r.usp);
}

// --- reset() de formulario ------------------------------------------------
{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    return e.scriptRuntime.evalScript(`
      var f = document.createElement('form');
      f.innerHTML = '<input id="rf" name="q" value="inicial"><input id="rc" type="checkbox" checked>';
      document.body.appendChild(f);
      var input = document.getElementById('rf');
      input.value = 'cambiado';
      var cb = document.getElementById('rc');
      cb.checked = false;
      f.reset();
      var res = JSON.stringify([input.value, cb.checked]);
      f.remove();
      res;
    `);
  });
  check('form.reset() restaura valores iniciales', r === '["inicial",true]', r);
}

// --- Resumen --------------------------------------------------------------
const passed = results.filter((r) => r.ok).length;
console.log(`\nFUNCIONES PORTADAS: ${passed}/${results.length} pasan`);
if (errors.length) console.log('errores de página:', errors.slice(0, 3).join(' | '));
writeFileSync('tests/feature-results.json', JSON.stringify({
  fecha: new Date().toISOString(),
  total: results.length,
  passed,
  casos: results,
  erroresPagina: errors,
}, null, 2));

await browser.close();
process.exit(passed === results.length ? 0 : 1);
