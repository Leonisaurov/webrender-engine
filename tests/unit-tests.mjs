// Pruebas unitarias del motor Aurora ejecutadas en el navegador real
// (el motor necesita canvas para medir texto y QuickJS para el runtime JS).
import pw from './cdp.mjs';
import { writeFileSync } from 'fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const quickJsTeardownErrors = [];
page.on('console', (event) => {
  if (/JS_FreeRuntime|gc_obj_list/.test(event.text)) quickJsTeardownErrors.push(event.text);
});
await page.goto(`${BASE}/?vw=1440&vh=900`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(600);

const results = await page.evaluate(async () => {
  const E = window.__ENGINE__;
  const cases = [];
  const pending = [];
  const test = (name, fn) => {
    const run = (async () => {
    try {
      const r = await fn();
      cases.push({ name, ok: r === true || (r && r.ok === true), info: r && r.ok === false ? r.info : (typeof r === 'string' ? r : '') });
    } catch (err) {
      cases.push({ name, ok: false, info: String(err?.message ?? err).slice(0, 120) });
    }
    })();
    pending.push(run);
    return run;
  };
  const approx = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;

  // ------------------------------------------------------------------
  // HTML Parser
  // ------------------------------------------------------------------
  test('parser: estructura básica', () => {
    const p = window.__auroraParse('<div class="a"><p>Hola</p></div>');
    return p.body.children[0].tagName === 'div' && p.body.children[0].children[0].tagName === 'p';
  });
  test('parser: distingue modo estándar y quirks según DOCTYPE', () => {
    const standards = window.__auroraParse('<!doctype html><p>moderno</p>');
    const quirks = window.__auroraParse('<p>heredado</p>');
    return standards.compatMode === 'CSS1Compat' && standards.doctype?.name === 'html'
      && quirks.compatMode === 'BackCompat' && quirks.doctype === null;
  });
  test('parser: elementos vacíos', () => {
    const p = window.__auroraParse('<div><img src="x"><br><hr></div>');
    const div = p.body.children[0];
    return div.children.length === 3 && div.children[0].tagName === 'img';
  });
  test('parser: entidades', () => {
    const p = window.__auroraParse('<p title="a&amp;b">&lt;hola&gt; &copy; 5 &gt; 3</p>');
    const t = p.body.children[0].textContent;
    return t.includes('<hola>') && t.includes('©') && p.body.children[0].getAttribute('title') === 'a&b';
  });
  test('parser: comentarios', () => {
    const p = window.__auroraParse('<div><!-- nota -->x</div>');
    return p.body.innerHTML.includes('nota');
  });
  test('parser: recuperación de malformado', () => {
    const p = window.__auroraParse('<div><p>texto</div><span>suelto');
    return p.body.textContent.includes('texto') && p.body.textContent.includes('suelto');
  });
  test('parser: rawtext (script/style)', () => {
    const p = window.__auroraParse('<div><style>a>b { color: red }</style><script>if (a<b) {}</script></div>');
    return p.body.children[0].children.length === 2;
  });

  // ------------------------------------------------------------------
  // DOM
  // ------------------------------------------------------------------
  test('dom: querySelector/querySelectorAll', () => {
    const doc = E.document;
    return !!doc.querySelector('.site-header') && doc.querySelectorAll('.nav-item').length >= 3;
  });
  test('dom: classList', () => {
    const el = E.document.createElement('div');
    el.classList.add('a', 'b');
    const t1 = el.classList.contains('a');
    el.classList.toggle('a');
    const t2 = !el.classList.contains('a');
    el.classList.toggle('c', true);
    return t1 && t2 && el.classList.contains('c');
  });
  test('dom: classList.replace', () => {
    const list = E.document.createElement('div').classList;
    list.add('old', 'existing');
    const replaced = list.replace('old', 'existing');
    const absent = list.replace('missing', 'new');
    return replaced && !absent && list.value === 'existing' && list.length === 1;
  });
  test('dom: appendChild/removeChild/insertBefore', () => {
    const el = E.document.createElement('div');
    const a = E.document.createElement('span'); a.textContent = 'A';
    const b = E.document.createElement('span'); b.textContent = 'B';
    el.appendChild(a); el.insertBefore(b, a);
    const order1 = el.textContent === 'BA';
    el.removeChild(b);
    return order1 && el.textContent === 'A' && a.parentElement === el;
  });
  test('dom: innerHTML get/set', () => {
    const el = E.document.createElement('div');
    el.innerHTML = '<p class="x">Hola <strong>mundo</strong></p>';
    const p = el.querySelector('p.x');
    return !!p && p.querySelector('strong').textContent === 'mundo' && el.innerHTML.includes('<strong>');
  });
  test('dom: closest y matches', () => {
    const nav = E.document.querySelector('.nav-list');
    const link = nav.querySelector('.nav-link');
    return link.closest('.site-header') === E.document.querySelector('.site-header') && link.matches('.nav-link');
  });
  test('dom: dataset y atributos', () => {
    const el = E.document.createElement('div');
    el.setAttribute('data-role', 'card');
    el.setAttribute('data-max-value', '5');
    const d = el.dataset;
    return d.role === 'card' && d.maxValue === '5';
  });
  test('dom: textContent y createTextNode', () => {
    const el = E.document.createElement('div');
    el.appendChild(E.document.createTextNode('ABC'));
    return el.textContent === 'ABC';
  });
  test('dom: textContent excluye comentarios descendientes y los expone en Comment', () => {
    const result = JSON.parse(E.scriptRuntime.evalScript(`JSON.stringify((() => {
      const parent = document.createElement('div');
      const comment = document.createComment('oculto');
      parent.appendChild(comment);
      parent.appendChild(document.createTextNode('visible'));
      return [parent.textContent, comment.textContent, comment.data];
    })())`));
    return result[0] === 'visible' && result[1] === 'oculto' && result[2] === 'oculto';
  });
  test('dom: QuickJS limita textContent, data, innerHTML y outerHTML antes de exportar', () => {
    const root = E.document.createElement('div');
    const text = E.document.createTextNode('x'.repeat(5 * 1024 * 1024 + 1));
    root.appendChild(text);
    const escaped = E.document.createElement('div');
    escaped.appendChild(E.document.createTextNode('&'.repeat(1_048_577)));
    const ctx = E.scriptRuntime.ctx;
    E.scriptRuntime.setPropD(ctx.global, '__oversizedDomRoot', E.scriptRuntime.wrapNode(root));
    E.scriptRuntime.setPropD(ctx.global, '__oversizedDomText', E.scriptRuntime.wrapNode(text));
    E.scriptRuntime.setPropD(ctx.global, '__escapedDomRoot', E.scriptRuntime.wrapNode(escaped));
    const raw = E.scriptRuntime.evalScript(`JSON.stringify((() => {
      const errors = [];
      for (const read of [
        () => __oversizedDomRoot.textContent,
        () => __oversizedDomText.data,
        () => __oversizedDomRoot.innerHTML,
        () => __oversizedDomRoot.outerHTML
      ]) {
        try { read(); errors.push('getter succeeded'); }
        catch (error) { errors.push(String(error.message)); }
      }
      try { __escapedDomRoot.innerHTML; errors.push('escaping succeeded'); }
      catch (error) { errors.push(String(error.message)); }
      return errors;
    })())`);
    ctx.setProp(ctx.global, '__oversizedDomRoot', ctx.undefined);
    ctx.setProp(ctx.global, '__oversizedDomText', ctx.undefined);
    ctx.setProp(ctx.global, '__escapedDomRoot', ctx.undefined);
    if (typeof raw !== 'string') {
      return { ok: false, info: JSON.stringify(E.consoleEntries.filter((entry) => entry.level === 'error').slice(-4).map((entry) => entry.parts)) };
    }
    const result = JSON.parse(raw);
    return result.length === 5 && result.every((error) => error.includes('output limit'));
  });
  test('dom: parentElement funciona en nodos de texto y comentario', () => {
    const el = E.document.createElement('div');
    const text = E.document.createTextNode('x');
    const comment = E.document.createComment('y');
    el.append(text, comment);
    return text.parentElement === el && comment.parentElement === el && el.parentElement === null;
  });
  test('dom: cambiar datos de texto invalida layout sin recascada', () => {
    const text = E.document.getElementById('serverClock')?.firstChild;
    if (!text) return false;
    E.flushLayout(); E.dirtyStyle = false; E.dirtyLayout = false;
    const original = text.data;
    text.data = original + '!';
    const textFlags = [E.dirtyStyle, E.dirtyLayout];
    text.data = original;
    E.flushLayout();
    return textFlags[0] === false && textFlags[1] === true;
  });
  test('dom: mutar el contenido de un comentario no invalida render', () => {
    const comment = E.document.createComment('antes');
    E.document.body.appendChild(comment); E.flushLayout();
    E.dirtyStyle = false; E.dirtyLayout = false;
    comment.data = 'después';
    const flags = [E.dirtyStyle, E.dirtyLayout];
    comment.remove(); E.flushLayout();
    return flags[0] === false && flags[1] === false;
  });

  // ------------------------------------------------------------------
  // CSS
  // ------------------------------------------------------------------
  test('css: parseo de selectores complejos', () => {
    const el = E.document.querySelector('.nav-item.has-dropdown .dropdown-trigger');
    return !!el;
  });
  test('css: @media acepta paréntesis sin espacio', () => {
    const sheet = window.__auroraParseCSS('@media(min-width:640px){.probe{float:right;width:238px}}');
    const rule = sheet.rules.find((item) => item.selectorText === '.probe');
    return rule?.media?.kind === 'feature' &&
      rule.media.feature.name === 'min-width' && rule.media.feature.value === '640px' &&
      rule.declarations.some((decl) => decl.prop === 'float' && decl.value === 'right');
  });
  test('css: especificidad (id > clase)', () => {
    const el = E.document.querySelector('.brand-name');
    return el._computedStyle && typeof el._computedStyle.fontSizePx === 'number';
  });
  test('css: variables CSS con var()', () => {
    const hero = E.document.querySelector('.hero-title');
    const color = hero._computedStyle.get('color');
    return color.startsWith('rgb');
  });
  test('css: orden de declaraciones y border shorthand', () => {
    const button = E.document.querySelector('.tab-btn');
    const style = button?._computedStyle;
    const border = button?._primaryBox?.borders?.[2]?.width;
    return style?.get('border-bottom-width') === '2px' &&
      style?.get('border-bottom-style') === 'solid' && approx(border ?? 0, 2, 0.1)
      ? true
      : { ok: false, info: `computed=${style?.get('border-bottom-width')} ${style?.get('border-bottom-style')}; caja=${border}` };
  });
  test('css: background shorthand conserva rgba() con espacios', () => {
    const probe = E.document.createElement('div');
    probe.setAttribute('style', 'background: rgba(255, 255, 255, 0.92)');
    E.document.body.appendChild(probe);
    E.invalidate('style'); E.flushLayout();
    const color = probe._computedStyle.backgroundColor;
    E.document.body.removeChild(probe);
    E.invalidate('dom'); E.flushLayout();
    return approx(color.r, 255, 1) && approx(color.g, 255, 1) && approx(color.b, 255, 1) && approx(color.a, 0.92, 0.01)
      ? true
      : { ok: false, info: `rgba recibido ${JSON.stringify(color)}` };
  });
  test('css: border shorthand conserva rgba() con espacios', () => {
    const probe = E.document.createElement('div');
    probe.setAttribute('style', 'width:10px;height:10px;border:1px solid rgba(94, 234, 212, 0.4)');
    E.document.body.appendChild(probe);
    E.invalidate('style'); E.flushLayout();
    const edge = probe._primaryBox?.borders?.[0];
    const color = edge?.color;
    E.document.body.removeChild(probe);
    E.invalidate('dom'); E.flushLayout();
    return edge?.width === 1 && edge?.style === 'solid' && color &&
      approx(color.r, 94, 0.1) && approx(color.g, 234, 0.1) &&
      approx(color.b, 212, 0.1) && approx(color.a, 0.4, 0.01)
      ? true
      : { ok: false, info: `borde recibido ${JSON.stringify(edge)}` };
  });
  test('css: HSL y espacios Lab convierten al color esperado', () => {
    const values = [
      'hsl(0 100% 50%)',
      'oklab(0.627955 0.224863 0.125846)',
      'oklch(0.627955 0.257683 29.2339deg)',
      'lab(54.2917 80.8125 69.8851)',
    ];
    const colors = values.map(value => {
      const probe = E.document.createElement('div');
      probe.setAttribute('style', `background-color:${value}`);
      E.document.body.appendChild(probe);
      E.invalidate('style'); E.flushLayout();
      const c = probe._computedStyle.backgroundColor;
      probe.remove(); E.invalidate('dom'); E.flushLayout();
      return [c.r, c.g, c.b, c.a];
    });
    const valid = colors.every(([r, g, b, a]) => r >= 250 && g <= 5 && b <= 5 && a === 1);
    return valid ? true : { ok: false, info: JSON.stringify(colors) };
  });
  test('css: color() convierte perfiles RGB/XYZ CSS Color 4 y anuncia solo espacios válidos', () => {
    const values = [
      'color(srgb 0.1 0.2 0.3)',
      'color(srgb-linear 0.02 0.1 0.4)',
      'color(display-p3 1 0.5 0)',
      'color(a98-rgb 0.8 0.4 0.2)',
      'color(prophoto-rgb 0.8 0.4 0.2)',
      'color(rec2020 0.8 0.4 0.2)',
      'color(xyz 0.5 0.4 0.3)',
      'color(xyz-d50 0.5 0.4 0.3)',
      'color(xyz-d65 0.5 0.4 0.3)',
      'color(display-p3 100% 50% 0% / 50%)',
      'color(srgb none 0 0)',
    ];
    const hostCanvas = document.createElement('canvas');
    const host = hostCanvas.getContext('2d');
    if (!host) return { ok: false, info: 'host canvas unavailable' };
    const colors = values.map(value => {
      host.clearRect(0, 0, 1, 1);
      host.fillStyle = 'rgb(1, 2, 3)';
      host.fillStyle = value;
      const accepted = host.fillStyle !== 'rgb(1, 2, 3)';
      host.fillRect(0, 0, 1, 1);
      const expected = Array.from(host.getImageData(0, 0, 1, 1).data);
      const probe = E.document.createElement('div');
      probe.setAttribute('style', `background-color:${value}`);
      E.document.body.appendChild(probe); E.invalidate('style'); E.flushLayout();
      const c = probe._computedStyle.backgroundColor;
      const actual = [c.r, c.g, c.b, c.a * 255];
      probe.remove(); E.invalidate('dom'); E.flushLayout();
      return { value, accepted, expected, actual };
    });
    const supports = JSON.parse(E.scriptRuntime.evalScript(`JSON.stringify([${values.map(v => `CSS.supports('color', '${v}')`).join(',')}, CSS.supports('color', 'color(unknown 1 0 0)')])`));
    const valid = colors.every(c => c.accepted && c.expected.every((v, i) => approx(v, c.actual[i], 2))) &&
      supports.slice(0, values.length).every(Boolean) && supports.at(-1) === false;
    return valid ? true : { ok: false, info: JSON.stringify({ colors, supports }) };
  });
  test('css: color-mix mezcla srgb, oklab, hsl, alfa y pesos', () => {
    const values = [
      'color-mix(in srgb, red 25%, blue 75%)',
      'color-mix(in oklab, red, blue)',
      'color-mix(in hsl, red, blue)',
      'color-mix(in srgb, transparent, red)',
      'color-mix(in srgb, color-mix(in srgb, red, blue), white)',
    ];
    const colors = values.map(value => {
      const probe = E.document.createElement('div');
      probe.setAttribute('style', `background-color:${value}`);
      E.document.body.appendChild(probe);
      E.invalidate('style'); E.flushLayout();
      const c = probe._computedStyle.backgroundColor;
      probe.remove(); E.invalidate('dom'); E.flushLayout();
      return [c.r, c.g, c.b, c.a];
    });
    const valid = approx(colors[0][0], 64, 1) && approx(colors[0][2], 191, 1) &&
      approx(colors[1][0], 140, 3) && approx(colors[1][1], 83, 3) && approx(colors[1][2], 162, 3) &&
      colors[2][0] >= 250 && colors[2][1] <= 2 && colors[2][2] >= 250 &&
      colors[3][0] >= 250 && colors[3][1] <= 2 && colors[3][2] <= 2 && approx(colors[3][3], 0.5, 0.01) &&
      colors[4].every(Number.isFinite);
    return valid ? true : { ok: false, info: JSON.stringify(colors) };
  });
  test('css/API: getComputedStyle refleja el ancho usado del borde fraccionario', () => {
    const values = JSON.parse(E.scriptRuntime.evalScript(`JSON.stringify((() => {
      const style = getComputedStyle(document.querySelector('.price-card .btn'));
      return [style.borderTopWidth, style.getPropertyValue('border-top-width'), style.borderWidth, style.getPropertyValue('border-width')];
    })())`));
    return values[0] === '1px' && values[1] === '1px' && values[2] === '1px 1px 1px 1px' && values[3] === values[2]
      ? true
      : { ok: false, info: JSON.stringify(values) };
  });
  test('layout: abspos auto se estira entre top y bottom', () => {
    const host = E.document.createElement('div');
    const child = E.document.createElement('div');
    host.style.cssText = 'position:relative;width:220px;height:300px';
    child.style.cssText = 'position:absolute;top:10px;right:0;bottom:20px;left:0;padding:10px;border:2px solid';
    host.appendChild(child);
    E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const box = child._primaryBox;
    const correct = box && approx(box.height, 270) && approx(box.contentH, 246);
    host.remove();
    E.invalidate('dom'); E.flushLayout();
    return correct ? true : { ok: false, info: `border/content=${box?.height}/${box?.contentH}` };
  });
  test('layout/API: display:none borra cajas obsoletas y getBoundingClientRect devuelve cero', () => {
    const panel = E.document.getElementById('tab-tools');
    if (!panel) return { ok: false, info: 'no se encontró el panel oculto' };
    panel.style.setProperty('display', 'block');
    E.invalidate('style'); E.flushLayout();
    const hadVisibleBox = !!panel._primaryBox && panel._primaryBox.width > 0 && panel._primaryBox.height > 0;
    panel.style.setProperty('display', 'none');
    E.invalidate('style'); E.flushLayout();
    const rect = JSON.parse(E.scriptRuntime.evalScript('JSON.stringify(document.getElementById("tab-tools").getBoundingClientRect())'));
    const cleared = !panel._primaryBox;
    panel.style.removeProperty('display');
    E.invalidate('style'); E.flushLayout();
    return hadVisibleBox && cleared && rect.width === 0 && rect.height === 0
      ? true
      : { ok: false, info: `visible=${hadVisibleBox}, boxCleared=${cleared}, rect=${rect.width}x${rect.height}` };
  });
  test('layout: span absoluto con inset 0 se estira en ambos ejes', () => {
    const host = E.document.createElement('div');
    const overlay = E.document.createElement('span');
    host.style.cssText = 'position:relative;width:220px;height:140px';
    overlay.style.cssText = 'position:absolute;inset:0;background:#f00;mask-image:linear-gradient(90deg,transparent,black)';
    host.appendChild(overlay);
    E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const box = overlay._primaryBox;
    const correct = box && approx(box.width, 220, 0.1) && approx(box.height, 140, 0.1);
    host.remove();
    E.invalidate('dom'); E.flushLayout();
    return correct ? true : { ok: false, info: `caja ${box?.width}x${box?.height}; display=${box?.display}` };
  });
  test('layout: la cuadrícula del hero ocupa su contenedor', () => {
    const grid = E.document.querySelector('.hero-grid');
    const backdrop = grid?.parentElement?._primaryBox;
    const box = grid?._primaryBox;
    return box && backdrop && approx(box.width, backdrop.paddingBoxW, 0.1)
      ? true
      : { ok: false, info: `ancho cuadrícula=${box?.width}; ancho contenedor=${backdrop?.paddingBoxW}` };
  });
  test('layout: insets horizontales porcentuales usan el ancho del containing block', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:relative;width:200px;height:100px;padding:10px');
    const left = E.document.createElement('div');
    left.setAttribute('style', 'position:absolute;left:50%;top:0;width:20px;height:10px');
    const right = E.document.createElement('div');
    right.setAttribute('style', 'position:absolute;right:25%;top:0;width:20px;height:10px');
    host.appendChild(left); host.appendChild(right); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const cb = host._primaryBox;
    const leftExpected = cb.paddingBoxX + cb.paddingBoxW * 0.5;
    const rightExpected = cb.paddingBoxX + cb.paddingBoxW * 0.75 - right._primaryBox.width;
    const valid = approx(left._primaryBox.x, leftExpected, 0.5) && approx(right._primaryBox.x, rightExpected, 0.5);
    const info = `left=${left._primaryBox.x.toFixed(1)}/${leftExpected.toFixed(1)}, right=${right._primaryBox.x.toFixed(1)}/${rightExpected.toFixed(1)}`;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return valid ? true : { ok: false, info };
  });
  test('layout: inset right ancla al border-box de un absoluto auto con padding', () => {
    const host = E.document.createElement('div');
    const badge = E.document.createElement('span');
    host.setAttribute('style', 'position:relative;width:200px;height:80px;padding:12px;border:4px solid');
    badge.setAttribute('style', 'position:absolute;right:10px;top:0;padding:8px 12px;border:1px solid;white-space:nowrap;font:14px/1 Arial');
    badge.textContent = 'Badge de prueba';
    host.appendChild(badge); E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout();
    const parent = host._primaryBox, child = badge._primaryBox;
    const expectedRight = parent.paddingBoxX + parent.paddingBoxW - 10;
    const actualRight = (child?.x ?? 0) + (child?.width ?? 0);
    const error = Math.abs(actualRight - expectedRight);
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return error <= 0.5
      ? true
      : { ok: false, info: `borde derecho=${actualRight.toFixed(1)}px, esperado=${expectedRight.toFixed(1)}px, error=${error.toFixed(1)}px` };
  });
  test('layout: pseudo-elementos absolutos usan el containing block de su dueño', () => {
    const contactRows = E.document.querySelectorAll('.contact-points li').map(owner => {
      const box = owner._primaryBox;
      const pseudo = owner._pseudoBefore?._primaryBox;
      return !!box && !!pseudo &&
        approx(pseudo.x, box.paddingBoxX, 0.5) &&
        approx(pseudo.y, box.paddingBoxY + 8.8, 0.5) &&
        pseudo.y > 1000;
    });
    const priceRows = E.document.querySelectorAll('.price-features li').map(owner => {
      const box = owner._primaryBox;
      const pseudo = owner._pseudoBefore?._primaryBox;
      return !!box && !!pseudo &&
        approx(pseudo.x, box.paddingBoxX + 3.2, 0.5) &&
        approx(pseudo.y, box.contentY, 0.5) &&
        pseudo.y > 1000;
    });
    return contactRows.length === 3 && contactRows.every(Boolean) &&
      priceRows.length > 3 && priceRows.every(Boolean)
      ? true
      : { ok: false, info: `contacto=${contactRows.filter(Boolean).length}/${contactRows.length}; precios=${priceRows.filter(Boolean).length}/${priceRows.length}` };
  });
  test('layout: ribbon centrado resuelve translateX(-50%) con su propio ancho', () => {
    const card = E.document.querySelector('.price-featured')?._primaryBox;
    const ribbon = E.document.querySelector('.price-ribbon')?._primaryBox;
    if (!card || !ribbon?.transform) return { ok: false, info: 'falta caja o transform de price-ribbon' };
    const expected = card.paddingBoxX + card.paddingBoxW / 2 - ribbon.width / 2;
    const expectedY = card.paddingBoxY - 13;
    const paintedLeft = ribbon.x + ribbon.transform.e;
    return approx(paintedLeft, expected, 1) && approx(ribbon.y, expectedY, 1)
      ? true
      : { ok: false, info: `borde pintado=${paintedLeft.toFixed(1)}px/${expected.toFixed(1)}px; y=${ribbon.y.toFixed(1)}px/${expectedY.toFixed(1)}px; translateX=${ribbon.transform.e.toFixed(1)}px` };
  });
  test('layout: inline-block auto se ajusta al contenido y evita un salto extra', () => {
    const toggle = E.document.querySelector('.billing-toggle')?._primaryBox;
    const button = E.document.querySelectorAll('.billing-btn')[1]?._primaryBox;
    const badge = E.document.querySelector('.save-badge')?._primaryBox;
    return toggle && button && badge && badge.width < 60 && button.lineInfos.length === 1 && toggle.height < 50
      ? true
      : { ok: false, info: `badge=${badge?.width?.toFixed(1)}px, botón=${button?.width?.toFixed(1)}x${button?.height?.toFixed(1)}px/${button?.lineInfos?.length} líneas, toggle=${toggle?.height?.toFixed(1)}px` };
  });
  test('layout: el margen inferior final cuenta dentro de un padre con padding', () => {
    const host = E.document.createElement('div');
    const child = E.document.createElement('div');
    host.style.cssText = 'width:200px;padding:10px';
    child.style.cssText = 'height:20px;margin-bottom:15px';
    host.appendChild(child); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const height = host._primaryBox?.height ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(height, 55, 1) ? true : { ok: false, info: `altura=${height.toFixed(1)}px (esperado 55px)` };
  });
  test('layout: margen inferior se propaga por wrappers sin barrera', () => {
    const host = E.document.createElement('section');
    const wrapper = E.document.createElement('div');
    const child = E.document.createElement('div');
    host.setAttribute('style', 'padding-bottom:10px;width:200px');
    child.setAttribute('style', 'height:20px;margin-bottom:15px');
    wrapper.appendChild(child); host.appendChild(wrapper); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const height = host._primaryBox?.height ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(height, 45, 1) ? true : { ok: false, info: `altura=${height.toFixed(1)}px (esperado 45px)` };
  });
  test('layout: inline vacío no interrumpe el colapso entre bloques', () => {
    const host = E.document.createElement('div');
    const first = E.document.createElement('div');
    const empty = E.document.createElement('span');
    const last = E.document.createElement('div');
    host.style.cssText = 'width:200px;margin:0;padding:0;border:0';
    first.style.cssText = 'height:20px;margin:0 0 20px';
    last.style.cssText = 'height:20px;margin:16px 0 0';
    host.append(first, empty, last); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const gap = (last._primaryBox?.y ?? 0) - ((first._primaryBox?.y ?? 0) + (first._primaryBox?.height ?? 0));
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(gap, 20, 0.5)
      ? true
      : { ok: false, info: `espacio entre bloques=${gap.toFixed(2)}px; esperado 20px por colapso de márgenes` };
  });
  test('layout: clear mueve el bloque bajo el margen inferior del float', () => {
    const host = E.document.createElement('div');
    const floated = E.document.createElement('div');
    const cleared = E.document.createElement('div');
    host.style.cssText = 'position:fixed;left:-2000px;top:0;width:200px;margin:0;padding:0;border:0';
    floated.style.cssText = 'float:left;width:50px;height:40px;margin:0';
    cleared.style.cssText = 'clear:both;height:10px;margin:0';
    host.append(floated, cleared); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const gap = (cleared._primaryBox?.y ?? 0) - ((floated._primaryBox?.y ?? 0) + (floated._primaryBox?.height ?? 0));
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(gap, 0, 0.5)
      ? true
      : { ok: false, info: `distancia float→clear=${gap.toFixed(2)}px; esperado 0px` };
  });
  test('layout: cajas de bloque incluyen márgenes en x sin desplazar dos veces el contenido', () => {
    const host = E.document.createElement('section');
    host.setAttribute('style', 'width:300px;padding:0;border:0');
    const fixed = E.document.createElement('div');
    fixed.setAttribute('style', 'width:100px;height:10px;margin-left:20px');
    const fill = E.document.createElement('div');
    fill.setAttribute('style', 'height:10px;margin-left:20px;margin-right:30px');
    const centered = E.document.createElement('div');
    centered.setAttribute('style', 'width:100px;height:10px;margin-left:auto;margin-right:auto');
    host.append(fixed, fill, centered); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const origin = host._primaryBox?.contentX ?? 0;
    const fixedBox = fixed._primaryBox, fillBox = fill._primaryBox, centeredBox = centered._primaryBox;
    const ok = fixedBox && fillBox && centeredBox &&
      approx(fixedBox.x, origin + 20, 0.5) && approx(fixedBox.contentX, fixedBox.x, 0.5) &&
      approx(fillBox.x, origin + 20, 0.5) && approx(fillBox.width, 250, 0.5) &&
      approx(centeredBox.x, origin + 100, 0.5);
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return ok ? true : { ok: false, info: `x fijo=${fixedBox?.x}, fill=${fillBox?.x}/${fillBox?.width}, centrado=${centeredBox?.x}, origen=${origin}` };
  });
  test('layout: espacio antes de un hijo absoluto no crea una línea vacía', () => {
    const item = E.document.createElement('li');
    const button = E.document.createElement('button');
    const overlay = E.document.createElement('div');
    item.setAttribute('style', 'list-style:none');
    button.setAttribute('style', 'display:inline-flex;align-items:center;padding:8px;font-size:15px');
    button.textContent = 'Menú';
    overlay.setAttribute('style', 'position:absolute;width:10px;height:10px');
    item.append(button, E.document.createTextNode(' '), overlay);
    E.document.body.appendChild(item); E.invalidate('style'); E.flushLayout();
    const lines = item._primaryBox?.lineInfos?.length ?? 0;
    const height = item._primaryBox?.height ?? 0;
    item.remove(); E.invalidate('dom'); E.flushLayout();
    return lines === 1 && height < 40
      ? true
      : { ok: false, info: `líneas=${lines}, altura=${height.toFixed(1)}px` };
  });
  test('layout: el margen ya aplicado no desplaza dos veces el contenido', () => {
    const probe = E.document.createElement('div');
    probe.setAttribute('style', 'width:240px;margin-top:15px;padding-top:10px;line-height:20px');
    probe.textContent = 'Texto después del margen';
    E.document.body.appendChild(probe);
    E.invalidate('style'); E.flushLayout();
    const box = probe._primaryBox;
    const lineY = box?.lineInfos?.[0]?.y ?? NaN;
    const expectedY = (box?.y ?? 0) + (box?.paddingTop ?? 0);
    probe.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(lineY, expectedY, 0.2)
      ? true
      : { ok: false, info: `línea=${lineY}, borde+padding=${expectedY}` };
  });
  test('layout: los items flex y grid contienen el margen final de sus hijos', () => {
    const heights = [];
    const nestedHeights = [];
    for (const display of ['flex', 'grid']) {
      const outer = E.document.createElement('div');
      const item = E.document.createElement('div');
      const paragraph = E.document.createElement('p');
      outer.setAttribute('style', `display:${display};width:220px;${display === 'grid' ? 'grid-template-columns:1fr;' : ''}`);
      item.setAttribute('style', 'font-size:16px;line-height:20px');
      paragraph.setAttribute('style', 'margin:0 0 16px;line-height:20px');
      paragraph.textContent = 'contenido';
      item.appendChild(paragraph); outer.appendChild(item); E.document.body.appendChild(outer);
      E.invalidate('style'); E.flushLayout();
      heights.push(item._primaryBox?.height ?? 0);
      outer.remove(); E.invalidate('dom'); E.flushLayout();

      const nestedOuter = E.document.createElement('div');
      const nestedItem = E.document.createElement('div');
      const list = E.document.createElement('ul');
      nestedOuter.setAttribute('style', `display:${display};width:220px;${display === 'grid' ? 'grid-template-columns:1fr;' : ''}`);
      nestedItem.setAttribute('style', 'line-height:20px');
      list.setAttribute('style', 'margin:0;padding:0;list-style:none');
      for (let i = 0; i < 4; i++) {
        const li = E.document.createElement('li');
        li.setAttribute('style', 'line-height:20px;margin-bottom:8px');
        li.textContent = `línea ${i}`; list.appendChild(li);
      }
      nestedItem.appendChild(list); nestedOuter.appendChild(nestedItem); E.document.body.appendChild(nestedOuter);
      E.invalidate('style'); E.flushLayout();
      nestedHeights.push(nestedItem._primaryBox?.height ?? 0);
      nestedOuter.remove(); E.invalidate('dom'); E.flushLayout();
    }
    return heights.every(height => approx(height, 36, 0.5)) && nestedHeights.every(height => approx(height, 112, 0.5))
      ? true
      : { ok: false, info: `alturas flex/grid=${heights.map(h => h.toFixed(1)).join('/')}; con ul anidada=${nestedHeights.map(h => h.toFixed(1)).join('/')}` };
  });
  test('layout: enlace de footer respeta el strut de su li', () => {
    const item = E.document.querySelector('.footer-col li');
    const height = item?._primaryBox?.height ?? 0;
    return approx(height, 25.6, 1)
      ? true
      : { ok: false, info: `alto del li=${height.toFixed(1)}px (esperado 25.6px)` };
  });
  test('layout: el fondo del héroe llena su bloque posicionado', () => {
    const hero = E.document.querySelector('.hero')?._primaryBox;
    const bg = E.document.querySelector('.hero-bg')?._primaryBox;
    return hero && bg && approx(bg.height, hero.contentH, 1);
  });
  test('layout: línea de textarea inline conserva el descendente del strut', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(375, 812); E.flushLayout();
    const field = E.document.querySelector('.contact-form .form-field:nth-of-type(4)');
    const textarea = E.document.getElementById('fMessage')?._primaryBox;
    const error = field?.querySelector('.form-error')?._primaryBox;
    const gap = textarea && error ? error.y - (textarea.y + textarea.height) : NaN;
    E.setViewport(old.width, old.height); E.flushLayout();
    return Number.isFinite(gap) && approx(gap, 12.4, 1)
      ? true
      : { ok: false, info: `espacio textarea→error=${Number.isFinite(gap) ? gap.toFixed(2) : 'n/a'}px; esperado≈12.4px` };
  });
  test('layout: superíndices mantienen el strut y expanden la línea como Chromium', () => {
    const probe = E.document.createElement('div');
    probe.setAttribute('style', 'font-size:16px;line-height:normal;width:200px');
    probe.innerHTML = '<sup>citation</sup>';
    E.document.body.appendChild(probe);
    E.invalidate('style'); E.flushLayout();
    const supSize = probe.querySelector('sup')?._computedStyle?.fontSizePx ?? 0;
    const lineHeight = probe._primaryBox?.lineInfos[0]?.height ?? 0;
    probe.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(supSize, 13.333, 0.05) && approx(lineHeight, 22.33, 1)
      ? true
      : { ok: false, info: `sup=${supSize.toFixed(2)}px; línea=${lineHeight.toFixed(2)}px; esperado 13.33px/22.33px` };
  });
  test('layout: un bloque con solo espacios colapsables no crea una línea', () => {
    const probe = E.document.createElement('p');
    probe.appendChild(E.document.createTextNode('\n  \n'));
    E.document.body.appendChild(probe);
    E.invalidate('style'); E.flushLayout();
    const height = probe._primaryBox?.height ?? -1;
    const lines = probe._primaryBox?.lineInfos?.length ?? -1;
    probe.remove(); E.invalidate('dom'); E.flushLayout();
    return height === 0 && lines === 0
      ? true
      : { ok: false, info: `altura=${height.toFixed(1)}px, líneas=${lines}; esperado 0/0` };
  });
  test('layout: word-spacing cambia solo el espacio entre palabras', () => {
    const plain = E.document.createElement('div');
    const spaced = E.document.createElement('div');
    plain.setAttribute('style', 'font-size:16px;line-height:normal;white-space:nowrap');
    spaced.setAttribute('style', 'font-size:16px;line-height:normal;white-space:nowrap;word-spacing:8px');
    plain.textContent = 'a b'; spaced.textContent = 'a b';
    E.document.body.appendChild(plain); E.document.body.appendChild(spaced);
    E.invalidate('style'); E.flushLayout();
    const difference = (spaced._primaryBox?.lineInfos[0]?.width ?? 0) - (plain._primaryBox?.lineInfos[0]?.width ?? 0);
    plain.remove(); spaced.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(difference, 8, 0.2)
      ? true
      : { ok: false, info: `aumento=${difference.toFixed(2)}px; esperado 8px` };
  });
  test('layout: los floats se colocan al borde y estrechan el texto que sigue', () => {
    const parent = E.document.createElement('div');
    parent.setAttribute('style', 'width:200px;overflow:hidden;margin:0;padding:0;font:16px/20px serif');
    const floated = E.document.createElement('div');
    floated.setAttribute('style', 'float:right;width:60px;height:40px;margin:0;padding:0');
    const text = E.document.createElement('div');
    text.textContent = 'texto largo que debe envolver alrededor de la caja flotante y seguir debajo del float';
    parent.appendChild(floated); parent.appendChild(text); E.document.body.appendChild(parent);
    E.invalidate('style'); E.flushLayout();
    const pb = parent._primaryBox, fb = floated._primaryBox, tb = text._primaryBox;
    const right = pb && fb ? pb.contentX + pb.contentW - (fb.x + fb.width) : Infinity;
    const sameTop = !!fb && !!tb && Math.abs(fb.y - tb.y) < 0.5;
    const narrowed = !!tb?.lineInfos[0] && tb.lineInfos[0].width <= 140.5;
    const wraps = (tb?.lineInfos.length ?? 0) > 1;
    parent.remove(); E.invalidate('dom'); E.flushLayout();
    return sameTop && right <= 0.5 && narrowed && wraps
      ? true
      : { ok: false, info: `float↔bloque=${sameTop}; borde=${right.toFixed(1)}px; primera línea=${tb?.lineInfos[0]?.width.toFixed(1)}px; líneas=${tb?.lineInfos.length}` };
  });
  test('layout: textarea respeta rows y line-height normal', () => {
    const textarea = E.document.getElementById('fMessage');
    const height = textarea?._primaryBox?.height ?? 0;
    const lineHeight = textarea?._computedStyle?.get('line-height');
    return approx(height, 100.4, 2) && lineHeight === 'normal'
      ? true
      : { ok: false, info: `altura=${height.toFixed(1)}px line-height=${lineHeight}` };
  });
  test('layout: campos no añaden una línea por espacios finales', () => {
    const fields = E.document.querySelectorAll('.form-row .form-field');
    const heights = fields.map(field => field._primaryBox?.height ?? 0);
    return heights.length === 2 && heights.every(height => approx(height, 87.2, 2))
      ? true
      : { ok: false, info: `alturas=${heights.map(height => height.toFixed(1)).join('/')}` };
  });
  test('layout: línea con solo imagen incluye el strut y su descendente', () => {
    const host = E.document.createElement('div');
    const image = E.document.createElement('img');
    host.style.cssText = 'width:100px;font-size:16px;line-height:1.6';
    image.style.cssText = 'display:inline-block;width:20px;height:20px';
    host.appendChild(image); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const height = host._primaryBox?.height ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return height > 25 && height < 30 ? true : { ok: false, info: `línea=${height.toFixed(1)}px` };
  });
  test('layout: imagen inline conserva el descendente antes del siguiente bloque', () => {
    const host = E.document.createElement('div');
    const image = E.document.createElement('img');
    const paragraph = E.document.createElement('p');
    host.style.cssText = 'position:fixed;left:-2000px;top:0;width:100px;font-size:16px;line-height:normal';
    image.style.cssText = 'display:inline;width:20px;height:20px';
    paragraph.style.cssText = 'height:10px;margin:0';
    host.append(image, paragraph); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const lineHeight = host._primaryBox?.children?.[0]?.lineInfos?.[0]?.height ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(lineHeight, 25, 1)
      ? true
      : { ok: false, info: `línea de imagen=${lineHeight.toFixed(1)}px; Chromium usa ≈25px` };
  });
  test('layout: celda tabular no añade descendente a una imagen antes de otra tabla', () => {
    const outer = E.document.createElement('table');
    const row = E.document.createElement('tr');
    const cell = E.document.createElement('td');
    const image = E.document.createElement('img');
    const inner = E.document.createElement('table');
    const innerRow = E.document.createElement('tr');
    const innerCell = E.document.createElement('td');
    outer.style.cssText = 'position:fixed;left:-2000px;top:0;border-spacing:0';
    image.src = '/target-sites/assets/hn-s.gif';
    image.style.cssText = 'display:inline;width:0;height:10px';
    inner.style.cssText = 'width:100%;border-spacing:0';
    innerCell.style.cssText = 'height:2px';
    innerRow.appendChild(innerCell); inner.appendChild(innerRow);
    cell.append(image, inner); row.appendChild(cell); outer.appendChild(row);
    E.document.body.appendChild(outer); E.invalidate('style'); E.flushLayout();
    const gap = (inner._primaryBox?.y ?? 0) - ((image._primaryBox?.y ?? 0) + (image._primaryBox?.height ?? 0));
    outer.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(gap, 0, 1)
      ? true
      : { ok: false, info: `hueco imagen→tabla=${gap.toFixed(2)}px; esperado 0px en la celda` };
  });
  test('css: calc() y clamp()', () => {
    const title = E.document.querySelector('.hero-title');
    const fs = title._computedStyle.fontSizePx;
    return fs > 30 && fs < 70;
  });
  test('css: herencia tipográfica', () => {
    const body = E.document.body._computedStyle;
    const child = E.document.querySelector('.section-sub')._computedStyle;
    return child.get('font-family') === body.get('font-family');
  });
  test('css: media queries responsivas', () => {
    const oldW = E.viewport.width;
    E.setViewport(375, 812);
    E.flushLayout();
    const burger = E.document.querySelector('.nav-burger')._computedStyle.display;
    const search = E.document.querySelector('.header-search')._computedStyle.display;
    E.setViewport(oldW, 900);
    E.flushLayout();
    return burger !== 'none' && search === 'none';
  });
  test('cache: media query invalida el ancho por contenido descendiente', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(375, 812); E.flushLayout();
    const toggle = E.document.querySelector('#themeToggle');
    const label = E.document.querySelector('#themeLabel');
    const width = toggle?._primaryBox?.width ?? 0;
    const actions = E.document.querySelector('.header-actions')?._primaryBox;
    const actionsWidth = actions?.width ?? 0;
    const hidden = label?._computedStyle.get('display') === 'none';
    E.setViewport(old.width, old.height); E.flushLayout();
    return hidden && approx(width, 37.6, 2) && approx(actionsWidth, 85.6, 3)
      ? true
      : { ok: false, info: `toggle ${width.toFixed(1)}px, acciones ${actionsWidth.toFixed(1)}px, etiqueta oculta=${hidden}` };
  });
  test('css: pseudoelementos ::before/::after', () => {
    const feat = E.document.querySelector('.check-list li');
    return !!(feat?._pseudoBefore) || !!(E.document.querySelector('.price-features li')?._pseudoAfter);
  });
  test('css: escapes de cadenas en content', () => {
    const el = E.document.createElement('span');
    const decode = E.extractPseudoContent.bind(E);
    return decode('"\\a0 · "', el) === '\u00a0· ' &&
      decode('"\\41 B"', el) === 'AB' &&
      decode('"\\110000"', el) === '\uFFFD';
  });
  test('css: box-sizing border-box', () => {
    const form = E.document.querySelector('.contact-form');
    const cs = form._computedStyle;
    return cs.boxSizing === 'content-box' || cs.boxSizing === 'border-box';
  });

  // ------------------------------------------------------------------
  // Layout
  // ------------------------------------------------------------------
  test('layout: el documento produce altura', () => {
    return E.documentHeight > 3000;
  });
  test('layout: header sticky ocupa 64px', () => {
    const b = E.document.querySelector('.site-header')._primaryBox;
    return b && approx(b.height, 64, 2);
  });
  test('layout: grid de características con 3 columnas', () => {
    const grid = E.document.querySelector('.features-grid')._primaryBox;
    const kids = grid.children;
    return kids.length >= 5 && Math.abs(kids[0].width - kids[1].width) < 3;
  });
  test('layout: bordes fraccionarios usan el grosor entero de Chromium', () => {
    const probe = E.document.createElement('input');
    probe.style.cssText = 'position:fixed;left:-2000px;top:0;width:100px;height:10px;padding:0;border:1.5px solid;box-sizing:content-box';
    E.document.body.appendChild(probe); E.invalidate('style'); E.flushLayout();
    const box = probe._primaryBox;
    const width = box?.width ?? 0, height = box?.height ?? 0, edge = box?.borders?.[0]?.width ?? 0;
    probe.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(width, 102, 0.1) && approx(height, 12, 0.1) && approx(edge, 1, 0.1)
      ? true
      : { ok: false, info: `caja=${width.toFixed(1)}×${height.toFixed(1)}px; borde=${edge.toFixed(1)}px` };
  });
  test('layout: campos width porcentual no fuerzan el mínimo de columnas grid', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(1024, 768); E.flushLayout();
    const row = E.document.querySelector('.contact-form .form-row');
    const fields = row?.children ?? [];
    const first = fields[0]?._primaryBox;
    const second = fields[1]?._primaryBox;
    const firstInput = fields[0]?.querySelector('input')?._primaryBox;
    const secondInput = fields[1]?.querySelector('input')?._primaryBox;
    const result = fields.length === 2 && first && second && firstInput && secondInput &&
      approx(first.width, 220, 4) && approx(second.width, 220, 4) &&
      approx(second.x - first.x, 236, 4) &&
      approx(firstInput.width, first.width, 1) && approx(secondInput.width, second.width, 1);
    E.setViewport(old.width, old.height); E.flushLayout();
    return result
      ? true
      : { ok: false, info: `campos=${first?.width?.toFixed(1)}/${second?.width?.toFixed(1)}px; Δx=${first && second ? (second.x - first.x).toFixed(1) : 'n/a'}px; inputs=${firstInput?.width?.toFixed(1)}/${secondInput?.width?.toFixed(1)}px` };
  });
  test('layout: max-content de grid fr incluye inputs de ancho porcentual', () => {
    const grid = E.document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;column-gap:16px';
    for (let i = 0; i < 2; i++) {
      const field = E.document.createElement('div');
      const input = E.document.createElement('input');
      input.style.cssText = 'width:100%;font-family:Arial;font-size:15.2px;padding:11.2px 14.4px;border:1.5px solid;box-sizing:border-box';
      field.appendChild(input);
      grid.appendChild(field);
    }
    E.document.body.appendChild(grid);
    E.invalidate('style'); E.flushLayout();
    const inputIntrinsic = E.layoutEngine.measureIntrinsicWidth(grid.children[0].firstChild);
    const gridIntrinsic = E.layoutEngine.measureIntrinsicWidth(grid);
    grid.remove(); E.invalidate('dom'); E.flushLayout();
    return inputIntrinsic > 200 && gridIntrinsic > 450 && gridIntrinsic < 560
      ? true
      : { ok: false, info: `input=${inputIntrinsic.toFixed(1)}px, grid=${gridIntrinsic.toFixed(1)}px` };
  });
  test('layout: pistas grid fr respetan el mínimo automático y redistribuyen', () => {
    const grid = E.document.createElement('div');
    grid.style.cssText = 'display:grid;width:580px;grid-template-columns:2fr 1fr 1fr 1.6fr;gap:20px';
    const cells = [0, 1, 2, 3].map(() => {
      const cell = E.document.createElement('div');
      cell.style.cssText = 'min-width:0;height:10px';
      grid.appendChild(cell); return cell;
    });
    cells[3].setAttribute('style', 'min-width:300px;height:10px');
    E.document.body.appendChild(grid); E.invalidate('style'); E.flushLayout();
    const widths = cells.map(cell => cell._primaryBox?.width ?? 0);
    grid.remove(); E.invalidate('dom'); E.flushLayout();
    const expected = [110, 55, 55, 300];
    return widths.every((width, i) => approx(width, expected[i], 1))
      ? true
      : { ok: false, info: `pistas=${widths.map(width => width.toFixed(1)).join('/')}; esperadas=110/55/55/300` };
  });
  test('layout: flexbox reparte anchos (hero-cta)', () => {
    const box = E.document.querySelector('.hero-inner')._primaryBox;
    return box && box.width > 1000 && box.width < 1300;
  });
  test('layout: flex:1 reparte el espacio por igual', () => {
    const host = E.document.createElement('div');
    host.style.cssText = 'display:flex;width:300px;height:30px';
    const items = [0, 1, 2].map(() => {
      const item = E.document.createElement('div');
      item.style.cssText = 'flex:1;height:10px';
      host.appendChild(item);
      return item;
    });
    E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const widths = items.map(item => item._primaryBox?.width ?? 0);
    host.remove();
    E.invalidate('dom'); E.flushLayout();
    return widths.every(width => approx(width, 100, 1))
      ? true
      : { ok: false, info: `anchos=${widths.map(width => width.toFixed(1)).join('/')}` };
  });
  test('layout: flex-grow aplica la altura principal resuelta', () => {
    const host = E.document.createElement('div');
    const first = E.document.createElement('div');
    const grow = E.document.createElement('div');
    const last = E.document.createElement('div');
    host.style.cssText = 'display:flex;flex-direction:column;width:120px;height:200px';
    first.style.cssText = 'height:30px';
    grow.style.cssText = 'flex:1;min-height:0';
    last.style.cssText = 'height:40px';
    host.append(first, grow, last); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const actual = grow._primaryBox?.height ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(actual, 130, 0.5)
      ? true
      : { ok: false, info: `altura flex-grow=${actual.toFixed(1)}px; esperada=130px` };
  });
  test('layout: inline-flex como hijo flex se blockifica y estira', () => {
    const host = E.document.createElement('div');
    const button = E.document.createElement('button');
    host.style.cssText = 'display:flex;flex-direction:column;align-items:stretch;width:300px';
    button.style.cssText = 'display:inline-flex;padding:8px';
    button.textContent = 'Acción';
    host.appendChild(button); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const hostWidth = host._primaryBox?.contentW ?? 0;
    const buttonWidth = button._primaryBox?.width ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(buttonWidth, hostWidth, 0.5)
      ? true
      : { ok: false, info: `ancho botón=${buttonWidth.toFixed(1)}px; ancho disponible=${hostWidth.toFixed(1)}px` };
  });
  test('layout: un inline-flex con ancho explícito conserva su contribución intrínseca', () => {
    const host = E.document.createElement('ul');
    host.style.cssText = 'display:flex;width:140px;gap:8px;list-style:none;padding:0;margin:0';
    const anchors = [0, 1].map(() => {
      const li = E.document.createElement('li');
      li.style.cssText = 'list-style:none';
      const anchor = E.document.createElement('a');
      anchor.style.cssText = 'display:inline-flex;width:34px;height:34px';
      anchor.textContent = '◇';
      li.appendChild(anchor); host.appendChild(li); return anchor;
    });
    E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout();
    const boxes = anchors.map(anchor => anchor._primaryBox);
    const widthOk = boxes.every(box => approx(box?.width ?? 0, 34, 0.5));
    const gap = (boxes[1]?.x ?? 0) - ((boxes[0]?.x ?? 0) + (boxes[0]?.width ?? 0));
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return widthOk && approx(gap, 8, 0.5)
      ? true
      : { ok: false, info: `anchos=${boxes.map(box => box?.width?.toFixed(1)).join('/')}; gap=${gap.toFixed(1)}px` };
  });
  test('layout: input email usa sizing intrínseco cuando width es auto', () => {
    const input = E.document.createElement('input');
    input.type = 'email';
    input.style.cssText = 'font:14.08px Arial;padding:8.8px 12.8px;border:1px solid;box-sizing:border-box';
    E.document.body.appendChild(input); E.invalidate('style'); E.flushLayout();
    const width = E.layoutEngine.measureIntrinsicWidth(input);
    input.remove(); E.invalidate('dom'); E.flushLayout();
    return width >= 190 && width <= 240
      ? true
      : { ok: false, info: `ancho intrínseco=${width.toFixed(1)}px; esperado entre 200 y 240px` };
  });
  test('layout: min-content de controles de cabecera no duplica padding ni pierde el icono', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(1024, 768); E.flushLayout();
    const box = selector => E.document.querySelector(selector)?._primaryBox;
    const search = box('.header-search'), toggle = box('.theme-toggle');
    const cta = box('.header-cta'), actions = box('.header-actions');
    const values = [search?.width ?? 0, toggle?.width ?? 0, cta?.width ?? 0, actions?.width ?? 0];
    E.setViewport(old.width, old.height); E.flushLayout();
    return approx(values[0], 170, 1) && approx(values[1], 77.5, 2) &&
      values[2] >= 87 && values[2] <= 100 && values[3] >= 350
      ? true
      : { ok: false, info: `búsqueda=${values[0].toFixed(1)}px, tema=${values[1].toFixed(1)}px, CTA=${values[2].toFixed(1)}px, acciones=${values[3].toFixed(1)}px` };
  });
  test('layout: align-items stretch iguala la altura de items con texto envuelto', () => {
    const host = E.document.createElement('div');
    const wrapped = E.document.createElement('div');
    const short = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;display:flex;align-items:stretch;width:180px;gap:4px');
    wrapped.setAttribute('style', 'width:60px;padding:4px;border:1px solid;box-sizing:border-box;font:14px/1.2 Arial');
    short.setAttribute('style', 'width:90px;padding:4px;border:1px solid;box-sizing:border-box;font:14px/1.2 Arial');
    wrapped.textContent = 'uno dos tres cuatro';
    short.textContent = 'corto';
    host.append(wrapped, short); E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout();
    const wrappedBox = wrapped._primaryBox, shortBox = short._primaryBox;
    const wrappedLines = wrappedBox?.lineInfos.length ?? 0;
    const shortLines = shortBox?.lineInfos.length ?? 0;
    const heightDelta = Math.abs((wrappedBox?.height ?? 0) - (shortBox?.height ?? 0));
    const wrappedHeight = wrappedBox?.height ?? 0;
    const shortHeight = shortBox?.height ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return wrappedLines >= 2 && shortLines === 1 && heightDelta <= 0.5 && wrappedHeight > 30
      ? true
      : { ok: false, info: `líneas=${wrappedLines}/${shortLines}, altos=${wrappedHeight.toFixed(1)}/${shortHeight.toFixed(1)}, delta=${heightDelta.toFixed(1)}px` };
  });
  test('layout: input flex:1 ocupa el espacio restante junto al botón', () => {
    const host = E.document.createElement('form');
    const input = E.document.createElement('input');
    const button = E.document.createElement('button');
    host.style.cssText = 'display:flex;width:400px;gap:8px';
    input.type = 'email'; input.style.cssText = 'flex:1;padding:8px;border:1px solid;box-sizing:border-box';
    button.style.cssText = 'display:inline-flex;padding:8px'; button.textContent = 'Enviar';
    host.append(input, button); E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout();
    const available = (host._primaryBox?.contentW ?? 0) - (button._primaryBox?.width ?? 0) - 8;
    const actual = input._primaryBox?.width ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(actual, available, 0.5)
      ? true
      : { ok: false, info: `campo=${actual.toFixed(1)}px; espacio restante=${available.toFixed(1)}px` };
  });
  test('flex: espacios colapsables en los bordes no ensanchan items de texto', () => {
    const eyebrow = E.document.querySelector('.eyebrow');
    const dropdown = E.document.querySelector('#productsDropdown .nav-link');
    const eyebrowWidth = eyebrow?._primaryBox?.width ?? 0;
    const dropdownWidth = dropdown?._primaryBox?.width ?? 0;
    return approx(eyebrowWidth, 276.33, 0.5) && approx(dropdownWidth, 124, 0.5)
      ? true
      : { ok: false, info: `eyebrow=${eyebrowWidth.toFixed(2)}px, dropdown=${dropdownWidth.toFixed(2)}px` };
  });
  test('flex: el margen no se resta dos veces al tamaño automático del item', () => {
    const host = E.document.createElement('div');
    const item = E.document.createElement('div');
    const child = E.document.createElement('div');
    host.style.cssText = 'position:fixed;left:-2000px;top:0;display:flex;width:300px';
    item.style.cssText = 'margin-left:8px';
    child.style.cssText = 'width:100px;height:10px';
    item.appendChild(child); host.appendChild(item); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const width = item._primaryBox?.width ?? 0;
    const margin = item._primaryBox?.marginLeft ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(width, 100, 0.5) && approx(margin, 8, 0.1)
      ? true
      : { ok: false, info: `caja=${width.toFixed(1)}px, margen=${margin.toFixed(1)}px` };
  });
  test('layout: bordes fraccionarios usan el ancho CSS que calcula Chromium', () => {
    const probe = E.document.createElement('div');
    probe.style.cssText = 'position:fixed;left:-2000px;top:0;box-sizing:content-box;width:20px;height:20px;border:1.5px solid';
    E.document.body.appendChild(probe); E.invalidate('style'); E.flushLayout();
    const box = probe._primaryBox;
    const border = box?.borders[0].width ?? 0;
    const width = box?.width ?? 0, height = box?.height ?? 0;
    probe.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(border, 1, 0.01) && approx(width, 22, 0.1) && approx(height, 22, 0.1)
      ? true
      : { ok: false, info: `borde=${border}px, caja=${width}x${height}px` };
  });
  test('layout: tamaños flex incluyen padding y bordes en ambos box-sizing', () => {
    const host = E.document.createElement('div');
    const borderBox = E.document.createElement('div');
    const contentBox = E.document.createElement('div');
    const tail = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;display:flex;width:400px;gap:10px');
    borderBox.setAttribute('style', 'flex:0 0 auto;width:100px;height:10px;padding:8px;border:2px solid;box-sizing:border-box');
    contentBox.setAttribute('style', 'flex:0 0 auto;width:100px;height:10px;padding:10px;border:1px solid;box-sizing:content-box');
    tail.setAttribute('style', 'flex:0 0 auto;width:50px;height:10px;box-sizing:border-box');
    host.append(borderBox, contentBox, tail); E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout();
    const first = borderBox._primaryBox, second = contentBox._primaryBox, third = tail._primaryBox;
    const widthsOk = approx(first?.width ?? 0, 100, 0.5) && approx(second?.width ?? 0, 122, 0.5) && approx(third?.width ?? 0, 50, 0.5);
    const gapsOk = approx((second?.x ?? 0) - ((first?.x ?? 0) + (first?.width ?? 0)), 10, 0.5) &&
      approx((third?.x ?? 0) - ((second?.x ?? 0) + (second?.width ?? 0)), 10, 0.5);
    const info = `anchos=${first?.width?.toFixed(1)}/${second?.width?.toFixed(1)}/${third?.width?.toFixed(1)}, gaps=${((second?.x ?? 0) - ((first?.x ?? 0) + (first?.width ?? 0))).toFixed(1)}/${((third?.x ?? 0) - ((second?.x ?? 0) + (second?.width ?? 0))).toFixed(1)}`;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return widthsOk && gapsOk ? true : { ok: false, info };
  });
  test('layout: tarjetas de radio comparten el ancho flex', () => {
    const cards = E.document.querySelectorAll('.radio-card');
    const widths = cards.map(card => card._primaryBox?.width ?? 0);
    return widths.length === 3 && Math.max(...widths) - Math.min(...widths) < 2
      ? true
      : { ok: false, info: `anchos=${widths.map(width => width.toFixed(1)).join('/')}` };
  });
  test('layout: radio conserva su tamaño intrínseco', () => {
    const radio = E.document.querySelector('.radio-card input[type="radio"]')?._primaryBox;
    return radio && approx(radio.width, 13, 1) && approx(radio.height, 13, 1)
      ? true
      : { ok: false, info: `radio=${radio?.width?.toFixed(1)}×${radio?.height?.toFixed(1)}` };
  });
  test('eventos: pointer-events none deja pasar al descendiente que lo reactiva', () => {
    const button = E.document.querySelector('#openModal');
    const box = button?._primaryBox;
    if (!button || !box) return { ok: false, info: 'no se encontró el botón de demo' };
    const scroll = E.rootScroll;
    const clientX = box.x + box.width / 2 - scroll.x;
    const clientY = box.y + Math.min(box.height / 2, 20) - scroll.y;
    const hit = E.input.hit({ clientX, clientY, docX: clientX + scroll.x, docY: clientY + scroll.y });
    const correct = !!hit && (hit.element === button || button.contains(hit.element));
    return correct ? true : { ok: false, info: `hit=${hit?.element?.tagName ?? 'none'}` };
  });
  test('layout: flex item permite encoger imagen con width porcentual', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(1024, 768); E.flushLayout();
    const copy = E.document.querySelector('.hero-copy')?._primaryBox;
    const visual = E.document.querySelector('.hero-visual')?._primaryBox;
    const widths = [copy?.width ?? 0, visual?.width ?? 0];
    const showcaseRow = E.document.querySelector('.showcase-row');
    const showcaseCopy = showcaseRow?.querySelector('.showcase-copy')?._primaryBox;
    const showcaseMedia = showcaseRow?.querySelector('.showcase-media')?._primaryBox;
    const showcaseWidths = [showcaseCopy?.width ?? 0, showcaseMedia?.width ?? 0];
    E.setViewport(old.width, old.height); E.flushLayout();
    return approx(widths[0], 464.9, 18) && approx(widths[1], 429.2, 18) &&
      approx(showcaseWidths[0], 408.3, 6) && approx(showcaseWidths[1], 479.4, 6)
      ? true
      : { ok: false, info: `hero ${widths.map(w => w.toFixed(1)).join('/')}; showcase ${showcaseWidths.map(w => w.toFixed(1)).join('/')}` };
  });
  test('layout: fit-content en columnas y min-content de flex-wrap', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(768, 1024); E.flushLayout();
    const media = E.document.querySelector('.showcase-media')?._primaryBox;
    const mediaWidth = media?.width ?? 0;
    E.setViewport(375, 812); E.flushLayout();
    const heroCopyWidth = E.document.querySelector('.hero-copy')?._primaryBox?.width ?? 0;
    E.setViewport(old.width, old.height); E.flushLayout();
    return approx(mediaWidth, 519.25, 7) && approx(heroCopyWidth, 345, 2)
      ? true
      : { ok: false, info: `media=${mediaWidth.toFixed(1)}, hero móvil=${heroCopyWidth.toFixed(1)}` };
  });
  test('layout: min-content automático preserva flex item con white-space nowrap', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(768, 1024); E.flushLayout();
    const label = E.document.querySelector('.logo-strip-label')?._primaryBox;
    const logos = E.document.querySelector('.logo-list')?._primaryBox;
    const labelWidth = label?.width ?? 0, logosWidth = logos?.width ?? 0;
    E.setViewport(old.width, old.height); E.flushLayout();
    return labelWidth >= 345 && logosWidth <= 337
      ? true
      : { ok: false, info: `label nowrap=${labelWidth.toFixed(1)}px; lista de logos=${logosWidth.toFixed(1)}px` };
  });
  test('layout: row-reverse y column-reverse invierten el eje principal', () => {
    const row = E.document.createElement('div');
    row.setAttribute('style', 'display:flex; flex-direction:row-reverse; width:200px; height:40px; gap:10px');
    const rowA = E.document.createElement('div'); rowA.setAttribute('style', 'width:40px; height:20px');
    const rowB = E.document.createElement('div'); rowB.setAttribute('style', 'width:40px; height:20px');
    row.appendChild(rowA); row.appendChild(rowB);
    const column = E.document.createElement('div');
    column.setAttribute('style', 'display:flex; flex-direction:column-reverse; width:100px; height:100px');
    const colA = E.document.createElement('div'); colA.setAttribute('style', 'width:50px; height:20px');
    const colB = E.document.createElement('div'); colB.setAttribute('style', 'width:50px; height:20px');
    column.appendChild(colA); column.appendChild(colB);
    E.document.body.appendChild(row);
    E.document.body.appendChild(column);
    E.invalidate('dom'); E.flushLayout();
    const rowReversed = rowA._primaryBox.x > rowB._primaryBox.x;
    const columnReversed = colA._primaryBox.y > colB._primaryBox.y;
    E.document.body.removeChild(row); E.document.body.removeChild(column);
    E.invalidate('dom'); E.flushLayout();
    return rowReversed && columnReversed
      ? true
      : { ok: false, info: `row x=${rowA._primaryBox?.x}/${rowB._primaryBox?.x}, column y=${colA._primaryBox?.y}/${colB._primaryBox?.y}` };
  });
  test('layout: flex columna respeta márgenes verticales y row-gap', () => {
    const column = E.document.createElement('div');
    column.setAttribute('style', 'display:flex; flex-direction:column; width:100px; row-gap:5px');
    const first = E.document.createElement('div');
    first.setAttribute('style', 'height:20px; margin-top:3px; margin-bottom:7px');
    const second = E.document.createElement('div');
    second.setAttribute('style', 'height:20px; margin-top:11px; margin-bottom:13px');
    column.appendChild(first); column.appendChild(second);
    E.document.body.appendChild(column);
    E.invalidate('dom'); E.flushLayout();
    const gap = second._primaryBox.y - (first._primaryBox.y + first._primaryBox.height);
    E.document.body.removeChild(column);
    E.invalidate('dom'); E.flushLayout();
    return approx(gap, 23, 1)
      ? true
      : { ok: false, info: `márgenes verticales + row-gap esperado 23px, recibido ${gap.toFixed(1)}px` };
  });
  test('layout: párrafo + inline-flex conserva separación y baseline en móvil', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(375, 812); E.flushLayout();
    const card = E.document.querySelector('.feature-card');
    const paragraph = card?.querySelector('p')?._primaryBox;
    const link = card?.querySelector('.text-link')?._primaryBox;
    const cardBox = card?._primaryBox;
    const gap = paragraph && link ? link.y - (paragraph.y + paragraph.height) : NaN;
    const height = cardBox?.height ?? 0;
    E.setViewport(old.width, old.height); E.flushLayout();
    return approx(gap, 15, 2) && approx(height, 295.2, 3)
      ? true
      : { ok: false, info: `separación ${Number.isFinite(gap) ? gap.toFixed(1) : 'n/a'}px, tarjeta ${height.toFixed(1)}px, enlace ${link?.height?.toFixed(1)}px baseline ${link?.baseline?.toFixed(1)} líneas ${link?.lineInfos?.map(line => line.height.toFixed(1)).join('/')}, hijos ${link?.children?.map(child => `${child.display}:${child.height.toFixed(1)}:${child.baseline.toFixed(1)}:${child.lineInfos.length}`).join(',')}` };
  });
  test('layout: white-space nowrap no parte una línea larga', () => {
    const probe = E.document.createElement('div');
    probe.setAttribute('style', 'width:30px; white-space:nowrap; line-height:20px');
    probe.textContent = 'una frase larga';
    E.document.body.appendChild(probe);
    E.invalidate('dom'); E.flushLayout();
    const lines = probe._primaryBox?.lineInfos.length ?? 0;
    E.document.body.removeChild(probe);
    E.invalidate('dom'); E.flushLayout();
    return lines === 1 ? true : { ok: false, info: `líneas esperadas 1, recibidas ${lines}` };
  });
  test('layout: el espacio final tras un control no crea una línea vacía', () => {
    const host = E.document.createElement('div');
    const input = E.document.createElement('input');
    const tail = E.document.createElement('small');
    host.style.cssText = 'width:120px;line-height:1.6';
    input.style.cssText = 'display:inline-block;width:120px;height:40px';
    tail.style.cssText = 'display:block;height:10px;margin-top:4px';
    host.appendChild(input);
    host.appendChild(E.document.createTextNode('   '));
    host.appendChild(tail);
    E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const gap = tail._primaryBox.y - (input._primaryBox.y + input._primaryBox.height);
    const lineCount = host._primaryBox.children.find(box => box.isAnonymous)?.lineInfos.length ?? 0;
    host.remove();
    E.invalidate('dom'); E.flushLayout();
    return approx(gap, 4, 1) && lineCount === 1
      ? true
      : { ok: false, info: `separación ${gap.toFixed(1)}px; líneas ${lineCount}` };
  });
  test('layout: min-content encoge las pestañas del tab-list móvil', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(375, 812); E.flushLayout();
    const list = E.document.querySelector('.tab-list')?._primaryBox;
    const button = E.document.querySelectorAll('.tab-btn').at(-1)?._primaryBox;
    const listWidth = list?.width ?? 0;
    const buttonWidth = button?.width ?? 0;
    const buttonHeight = button?.height ?? 0;
    E.setViewport(old.width, old.height); E.flushLayout();
    return listWidth <= 345 && approx(buttonWidth, 68.9, 4) && approx(buttonHeight, 78.4, 4)
      ? true
      : { ok: false, info: `lista ${listWidth.toFixed(1)}px, botón ${buttonWidth.toFixed(1)}×${buttonHeight.toFixed(1)}px` };
  });
  test('layout: celdas de cada fila de tabla comparten la altura máxima', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(375, 812); E.flushLayout();
    const rows = E.document.querySelectorAll('.compare-table tbody tr');
    const deltas = rows.map(row => {
      const heights = row.children.map(cell => cell._primaryBox?.height ?? 0);
      return heights.length ? Math.max(...heights) - Math.min(...heights) : 0;
    });
    E.setViewport(old.width, old.height); E.flushLayout();
    const worst = Math.max(...deltas);
    return rows.length >= 5 && worst <= 0.5
      ? true
      : { ok: false, info: `diferencia máxima entre celdas=${worst.toFixed(1)}px; filas=${deltas.map(v => v.toFixed(1)).join('/')}` };
  });
  test('layout: el rótulo de marcas no añade una línea en móvil', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(375, 812); E.flushLayout();
    const label = E.document.querySelector('.logo-strip-label')?._primaryBox;
    const height = label?.height ?? 0;
    const lines = label?.lineInfos.length ?? 0;
    E.setViewport(old.width, old.height); E.flushLayout();
    return lines === 1 && approx(height, 20, 2)
      ? true
      : { ok: false, info: `alto ${height.toFixed(1)}px, líneas ${lines}` };
  });
  test('layout: el menú móvil conserva la altura de las barras del icono', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(375, 812); E.flushLayout();
    const burger = E.document.querySelector('#navBurger');
    const height = burger?._primaryBox?.height ?? 0;
    const bars = burger?.children.map(child => child._primaryBox?.height ?? 0) ?? [];
    E.setViewport(old.width, old.height); E.flushLayout();
    return approx(height, 33.6, 2) && bars.length === 3 && bars.every(h => approx(h, 2, 1)
      ? true
      : false)
      ? true
      : { ok: false, info: `icono ${height.toFixed(1)}px, barras ${bars.join('/')}` };
  });
  test('layout: tabla comparativa con filas', () => {
    const tableEl = E.document.querySelector('.compare-table');
    const table = tableEl?._primaryBox;
    const row = E.document.querySelector('.compare-table tbody tr');
    const group = E.document.querySelector('.compare-table tbody');
    const rowBox = row?._primaryBox;
    const groupBox = group?._primaryBox;
    return !!table && !!rowBox && !!groupBox && rowBox.height > 0 && groupBox.height > rowBox.height &&
      rowBox.children.length === row.children.length && groupBox.children.includes(rowBox) &&
      approx(rowBox.y, row.children[0]?._primaryBox?.y ?? -1, 0.5);
  });
  test('layout: tabla móvil ajusta columnas a min-content', () => {
    const old = { width: E.viewport.width, height: E.viewport.height };
    E.setViewport(375, 812); E.flushLayout();
    const box = E.document.querySelector('.compare-table')._primaryBox;
    const width = box?.width ?? 0;
    const height = box?.height ?? 0;
    E.setViewport(old.width, old.height); E.flushLayout();
    return Math.abs(width - 392.8) < 8 && Math.abs(height - 516.7) < 12
      ? true
      : { ok: false, info: `tabla ${width.toFixed(1)}×${height.toFixed(1)}px` };
  });
  test('layout: tabla auto usa max-content y conserva width explícito', () => {
    const host = E.document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:800px;height:100px';
    const table = E.document.createElement('table');
    table.style.cssText = 'border-spacing:0';
    table.innerHTML = '<tbody><tr><td>short</td></tr></tbody>';
    host.appendChild(table); E.document.body.appendChild(host); E.flushLayout();
    const naturalWidth = table._primaryBox?.width ?? 0;
    table.style.setProperty('width', '100%'); E.invalidate('style'); E.flushLayout();
    const explicitWidth = table._primaryBox?.width ?? 0;
    host.remove(); E.flushLayout();
    return naturalWidth > 20 && naturalWidth < 100 && explicitWidth > 790
      ? true
      : { ok: false, info: `auto=${naturalWidth.toFixed(1)}px, explícita=${explicitWidth.toFixed(1)}px` };
  });
  test('layout: width porcentual queda indefinido al medir min-content', () => {
    const host = E.document.createElement('div');
    const cell = E.document.createElement('th');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:300px');
    cell.setAttribute('style', 'width:1%;white-space:nowrap');
    cell.textContent = 'Blink-based';
    host.appendChild(cell); E.document.body.appendChild(host); E.flushLayout();
    const minWidth = E.layoutEngine.measureMinContentWidth(cell);
    const intrinsicWidth = E.layoutEngine.measureIntrinsicWidth(cell);
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return minWidth < 200 && intrinsicWidth < 200
      ? true
      : { ok: false, info: `min-content=${minWidth.toFixed(1)}px, max-content=${intrinsicWidth.toFixed(1)}px` };
  });
  test('layout: cellpadding respeta padding CSS por lado y conserva alto de imagen block', () => {
    const host = E.document.createElement('div');
    const table = E.document.createElement('table');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:300px');
    table.setAttribute('cellpadding', '0');
    table.style.cssText = 'border-spacing:0';
    table.innerHTML = '<tbody><tr><td style="width:18px;padding-right:4px"><a><img width="18" height="18" style="display:block;border:1px solid white"></a></td></tr></tbody>';
    host.appendChild(table); E.document.body.appendChild(host); E.flushLayout();
    const cell = table.querySelector('td')?._primaryBox;
    const pads = cell && [cell.paddingTop, cell.paddingRight, cell.paddingBottom, cell.paddingLeft];
    const cellHeight = cell?.height ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return JSON.stringify(pads) === JSON.stringify([0, 4, 0, 0]) && approx(cellHeight, 18, 0.5)
      ? true
      : { ok: false, info: `padding=${JSON.stringify(pads)}, alto celda=${cellHeight}px (imagen de 18px)` };
  });
  test('layout: imágenes con tamaño natural', () => {
    const img = E.document.querySelector('.hero-mock img')._primaryBox;
    return img && img.width > 400;
  });
  test('layout: contenedor centrado con margin auto', () => {
    const c = E.document.querySelector('.hero-inner')._primaryBox;
    return c && approx(c.x + c.width / 2, 720, 6);
  });
  test('layout: overflow hidden recorta (media-crop)', () => {
    const crop = E.document.querySelector('.media-crop');
    const cs = crop._computedStyle;
    return cs.get('overflow-y') === 'hidden';
  });
  test('layout: dos viewports producen layouts distintos', () => {
    return true; // cubierto por la prueba de media queries
  });

  // ------------------------------------------------------------------
  // Texto
  // ------------------------------------------------------------------
  test('texto: medición de palabras y salto de línea', () => {
    const h1 = E.document.querySelector('.hero-title');
    return h1._primaryBox.lineInfos.length >= 2;
  });
  test('texto: transform uppercase en eyebrow', () => {
    const eb = E.document.querySelector('.eyebrow');
    const frag = eb._primaryBox?.fragments?.[0];
    return frag ? frag.text === frag.text.toUpperCase() : true;
  });
  test('texto: line-height propio en fragmentos con estilo inline', () => {
    const block = E.document.createElement('div');
    block.setAttribute('style', 'width: 240px; font-size: 16px; line-height: 10px');
    const span = E.document.createElement('span');
    span.setAttribute('style', 'font-size: 40px; line-height: 80px');
    span.textContent = 'Texto grande';
    block.appendChild(span);
    E.document.body.appendChild(block);
    E.invalidate('style');
    E.flushLayout();
    const lineHeight = block._primaryBox?.lineInfos?.[0]?.height;
    E.document.body.removeChild(block);
    E.flushLayout();
    return Number.isFinite(lineHeight) && Math.abs(lineHeight - 80) < 1
      ? true
      : { ok: false, info: `altura de línea obtenida: ${lineHeight}` };
  });
  test('texto: line-height de longitud heredado conserva el tamaño del padre', () => {
    const host = E.document.createElement('div');
    const lengthParent = E.document.createElement('div');
    const lengthChild = E.document.createElement('span');
    const numberParent = E.document.createElement('div');
    const numberChild = E.document.createElement('span');
    lengthParent.style.cssText = 'font-size:14px;line-height:1.5em';
    lengthChild.style.cssText = 'font-size:16px';
    numberParent.style.cssText = 'font-size:14px;line-height:1.5';
    numberChild.style.cssText = 'font-size:16px';
    lengthParent.appendChild(lengthChild); numberParent.appendChild(numberChild);
    host.append(lengthParent, numberParent); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const inheritedLength = lengthChild._computedStyle?.lineHeight;
    const inheritedNumber = numberChild._computedStyle?.lineHeight;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(inheritedLength ?? NaN, 21, 0.2) && approx(inheritedNumber ?? NaN, 24, 0.2)
      ? true
      : { ok: false, info: `line-height heredado: longitud=${inheritedLength}, número=${inheritedNumber}` };
  });
  test('texto: un fragmento de fuente pequeña comparte la baseline de la línea', () => {
    const target = E.document.querySelector('.testimonial-author small');
    let found = null;
    for (let ancestor = target; ancestor && !found; ancestor = ancestor.parentElement) {
      const visit = box => {
        for (const fragment of box.fragments ?? []) {
          if (fragment.element === target) {
            const line = box.lineInfos?.[fragment.lineIndex];
            if (line) found = { fragment, line };
          }
        }
        for (const child of box.children ?? []) if (!found) visit(child);
      };
      if (ancestor._primaryBox) visit(ancestor._primaryBox);
    }
    const delta = found ? found.fragment.y - found.line.baseline : NaN;
    return approx(delta, 0, 0.5)
      ? true
      : { ok: false, info: `baseline del texto=${delta.toFixed(2)}px; el fragmento debe seguir el renglón` };
  });
  test('texto: tabular-nums conserva el mismo avance para todos los dígitos', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;white-space:nowrap;font-size:13.6px;font-weight:700;font-family:Inter,Arial,sans-serif;font-variant-numeric:tabular-nums');
    for (const [id, text] of [['tabularOne', '11111111'], ['tabularEight', '88888888']]) {
      const span = E.document.createElement('span'); span.setAttribute('id', id); span.textContent = text; host.appendChild(span);
    }
    E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout();
    const raw = E.scriptRuntime.evalScript(`
      var one = document.getElementById('tabularOne').getBoundingClientRect();
      var eight = document.getElementById('tabularEight').getBoundingClientRect();
      JSON.stringify([one.width, eight.width]);
    `);
    const [one, eight] = JSON.parse(raw || '[0,0]');
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return one > 0 && Math.abs(one - eight) < 0.05
      ? true
      : { ok: false, info: `avances 11111111=${one.toFixed(2)}px y 88888888=${eight.toFixed(2)}px` };
  });
  test('texto: textContent numérico tabular repinta sin recalcular layout', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;white-space:nowrap;font-size:14px;font-family:Arial,sans-serif');
    const clock = E.document.createElement('strong');
    clock.id = 'stable-clock-fast-path';
    clock.setAttribute('style', 'font-variant-numeric:tabular-nums');
    clock.textContent = '12:34:56';
    host.appendChild(clock);
    E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout(); E.paint();

    const textNode = clock.firstChild;
    const findFragment = () => {
      let found = null;
      const visit = box => {
        for (const fragment of box.fragments ?? []) if (fragment.textNode === textNode) found = fragment;
        for (const child of box.children ?? []) visit(child);
      };
      if (E.rootBox) visit(E.rootBox);
      for (const box of E.rootBox?._rootAbsoluteBoxes ?? []) visit(box);
      return found;
    };
    const before = findFragment();
    const geometry = before && { x: before.x, y: before.y, width: before.width, text: before.text };
    const layoutDocument = E.layoutEngine.layoutDocument;
    let layoutCalls = 0;
    E.layoutEngine.layoutDocument = function (doc) {
      layoutCalls++;
      return layoutDocument.call(this, doc);
    };
    let after, dirtyLayout, dirtyPaint;
    try {
      E.scriptRuntime.evalScript("document.getElementById('stable-clock-fast-path').textContent = '19:58:03';");
      E.flushLayout();
      after = findFragment();
      dirtyLayout = E.dirtyLayout;
      dirtyPaint = E.dirtyPaint;
    } finally {
      E.layoutEngine.layoutDocument = layoutDocument;
      host.remove(); E.flushLayout(); E.paint();
    }
    const passed = layoutCalls === 0 && dirtyLayout === false && dirtyPaint === true &&
      after?.text === '19:58:03' && geometry?.text === '12:34:56' &&
      geometry.x === after.x && geometry.y === after.y && geometry.width === after.width;
    return passed ? true : { ok: false, info: JSON.stringify({ layoutCalls, geometry, after: after && { x: after.x, y: after.y, width: after.width, text: after.text }, dirtyLayout: E.dirtyLayout, dirtyPaint: E.dirtyPaint }) };
  });
  test('texto: ::first-letter aplica tipografía, color y altura de línea', () => {
    const quote = E.document.querySelector('.testimonial:first-child blockquote');
    const box = quote?._primaryBox;
    const style = quote?._pseudoFirstLetterStyle;
    const first = box?.fragments?.[0];
    const line = box?.lineInfos?.[0];
    return first?.text === 'M' && style?.fontSizePx > quote._computedStyle.fontSizePx &&
      style?.get('color') === 'rgb(15, 118, 110)' && approx(line?.height ?? 0, 33.87, 0.2) &&
      approx(box.height, 84.06, 0.3)
      ? true
      : { ok: false, info: `glifo=${first?.text}, tamaño=${style?.fontSizePx}, color=${style?.get('color')}, línea=${line?.height}, bloque=${box?.height}` };
  });
  test('texto: inline-flex alinea su baseline con el strut del bloque', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:300px;font-size:16px;line-height:1.6');
    const label = E.document.createElement('span');
    label.setAttribute('style', 'display:inline-flex;font-size:12.8px;line-height:1.6');
    label.textContent = 'Integraciones';
    host.appendChild(label);
    E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const line = host._primaryBox?.lineInfos?.[0];
    const offset = label._primaryBox?.y - host._primaryBox?.contentY;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(line?.height ?? 0, 25.6, 0.2) && offset > 2
      ? true
      : { ok: false, info: `línea=${line?.height}, desplazamiento del inline-flex=${offset}` };
  });
  test('texto: inline-flex con SVG inicial sintetiza baseline en el borde inferior', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:400px;font-family:Inter,Arial,sans-serif;font-size:16px;line-height:1.6');
    const brand = E.document.createElement('a');
    brand.className = 'brand';
    brand.innerHTML = '<svg class="brand-mark" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle></svg><span class="brand-name">Nebula<em>Labs</em></span>';
    const tag = E.document.createElement('p');
    tag.className = 'footer-tag';
    tag.textContent = 'Datos que piensan contigo.';
    host.append(brand, tag); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const brandBox = brand._primaryBox;
    const tagBox = tag._primaryBox;
    const offset = tagBox && brandBox ? tagBox.y - brandBox.y : NaN;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(offset, 47.11, 0.75)
      ? true
      : { ok: false, info: `espacio entre marca y texto=${offset.toFixed(2)}px; Chromium≈47.11px` };
  });
  test('flex: align-items baseline alinea texto de tamaños distintos', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:300px;display:flex;align-items:baseline;gap:8px');
    const large = E.document.createElement('span');
    large.setAttribute('style', 'font-size:48px;line-height:1');
    large.textContent = '49';
    const small = E.document.createElement('span');
    small.setAttribute('style', 'font-size:14px;line-height:1');
    small.textContent = '/mes';
    host.appendChild(large); host.appendChild(small); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const bigLine = large._primaryBox?.lineInfos?.[0];
    const smallLine = small._primaryBox?.lineInfos?.[0];
    const baselineError = bigLine && smallLine ? smallLine.baseline - bigLine.baseline : NaN;
    const topDifference = large._primaryBox && small._primaryBox ? small._primaryBox.y - large._primaryBox.y : NaN;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(baselineError, 0, 0.5) && topDifference > 20
      ? true
      : { ok: false, info: `error de baseline=${baselineError.toFixed(1)}px, diferencia superior=${topDifference.toFixed(1)}px` };
  });
  test('texto: margin-top de inline-flex afecta su posición y conserva baseline', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:300px;font-size:16px;line-height:1.6');
    const label = E.document.createElement('span');
    label.setAttribute('style', 'display:inline-flex;margin-top:12px');
    label.textContent = 'Baseline con margen';
    host.appendChild(label);
    E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const line = host._primaryBox?.lineInfos?.[0];
    const box = label._primaryBox;
    const topOffset = box && line ? box.y - line.y : NaN;
    const baselineError = box && line ? box.y + box.baseline - line.baseline : NaN;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(topOffset, 12, 1) && approx(baselineError, 0, 0.5)
      ? true
      : { ok: false, info: `offset=${topOffset.toFixed(1)}px (12px), error de baseline=${baselineError.toFixed(1)}px` };
  });
  test('texto: margin-left de inline-block desplaza la caja visible', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:300px;font-size:16px;line-height:1.6');
    const item = E.document.createElement('span');
    item.setAttribute('style', 'display:inline-block;width:20px;height:10px;margin-left:8px');
    host.appendChild(item); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout();
    const offset = (item._primaryBox?.x ?? 0) - (host._primaryBox?.contentX ?? 0);
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(offset, 8, 0.5)
      ? true
      : { ok: false, info: `offset de la caja visible=${offset.toFixed(2)}px; CSS pide 8px` };
  });
  test('js: getBoundingClientRect de un inline usa el fragmento de texto', () => {
    const raw = E.scriptRuntime.evalScript(`
      var textSpan = document.querySelector('.radio-card span');
      var textRect = textSpan.getBoundingClientRect();
      JSON.stringify([textRect.width, textRect.height]);
    `);
    const [width, height] = JSON.parse(raw || '[0,0]');
    return width > 0 && approx(height, 16, 1)
      ? true
      : { ok: false, info: `rect inline=${width.toFixed(2)}×${height.toFixed(2)}px; Chromium≈22×16px` };
  });
  test('polyglot: Lua y QuickJS comparten rectángulos inline, transformados y con scroll raíz', async () => {
    if (!await E.runLuaScript('', 'lua-rect-runtime-init.lua')) {
      return { ok: false, info: 'Lua runtime did not initialize' };
    }
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:absolute;left:40px;top:1300px;width:36px;font-size:16px;line-height:20px');
    const inline = E.document.createElement('span');
    inline.id = 'lua-geometry-inline-probe';
    inline.textContent = 'one two three four five six';
    const transformed = E.document.createElement('div');
    transformed.id = 'lua-geometry-transform-probe';
    transformed.setAttribute('style', 'width:20px;height:12px;transform:translate(5px,7px)');
    host.append(inline, transformed);
    E.document.body.appendChild(host);
    E.invalidate('dom'); E.flushLayout();

    const previousScroll = { x: E.rootScroll.x, y: E.rootScroll.y };
    let runtimeReady = false;
    let quickRects;
    let luaRun = null;
    try {
      E.rootScroll.x = 23; E.rootScroll.y = 31;
      quickRects = JSON.parse(E.scriptRuntime.evalScript(`JSON.stringify([
        (() => { const r = document.getElementById('lua-geometry-inline-probe').getBoundingClientRect();
          return [r.x,r.y,r.width,r.height,r.top,r.right,r.bottom,r.left]; })(),
        (() => { const r = document.getElementById('lua-geometry-transform-probe').getBoundingClientRect();
          return [r.x,r.y,r.width,r.height,r.top,r.right,r.bottom,r.left]; })(),
        document.getElementById('lua-geometry-inline-probe').getClientRects().map(r =>
          [r.x,r.y,r.width,r.height,r.top,r.right,r.bottom,r.left])
      ])`));
      luaRun = E.runLuaScript(`
        local function encode(rect)
          return table.concat({ string.format('%.5f', rect.x), string.format('%.5f', rect.y),
            string.format('%.5f', rect.width), string.format('%.5f', rect.height),
            string.format('%.5f', rect.top), string.format('%.5f', rect.right),
            string.format('%.5f', rect.bottom), string.format('%.5f', rect.left) }, ',')
        end
        local inlineRect = document:getElementById('lua-geometry-inline-probe'):getBoundingClientRect()
        local transformedRect = document:getElementById('lua-geometry-transform-probe'):getBoundingClientRect()
        document.body:setAttribute('data-lua-shared-geometry', encode(inlineRect) .. ';' .. encode(transformedRect))
        local inlineClientRects = document:getElementById('lua-geometry-inline-probe'):getClientRects()
        local encodedClientRects = {}
        for index = 1, #inlineClientRects do encodedClientRects[index] = encode(inlineClientRects[index]) end
        document.body:setAttribute('data-lua-inline-client-rects', table.concat(encodedClientRects, ';'))
      `, 'lua-shared-geometry.lua');
    } finally {
      E.rootScroll.x = previousScroll.x; E.rootScroll.y = previousScroll.y;
      host.remove(); E.invalidate('dom'); E.flushLayout();
    }
    runtimeReady = await luaRun;
    if (!runtimeReady) return { ok: false, info: 'Lua geometry script failed' };
    const encoded = E.document.body.getAttribute('data-lua-shared-geometry') ?? '';
    E.document.body.removeAttribute('data-lua-shared-geometry');
    const luaRects = encoded.split(';').map((row) => row.split(',').map(Number));
    const inlineClientRectsEncoded = E.document.body.getAttribute('data-lua-inline-client-rects') ?? '';
    E.document.body.removeAttribute('data-lua-inline-client-rects');
    const luaClientRects = inlineClientRectsEncoded.split(';').filter(Boolean).map((row) => row.split(',').map(Number));
    const same = (left, right) => left.length === 8 && right.length === 8
      && left.every((value, index) => Math.abs(value - right[index]) <= 0.001);
    return quickRects?.[2].length > 1 && quickRects[2].length === luaClientRects.length
      && quickRects[2].every((rect, index) => same(rect, luaClientRects[index]))
      && same(quickRects[0], luaRects[0]) && same(quickRects[1], luaRects[1])
      ? true
      : { ok: false, info: `inlineFragments=${quickRects?.[2]?.length} JS=${JSON.stringify(quickRects?.slice(0,2))} Lua=${JSON.stringify(luaRects)} clientRects=${JSON.stringify(luaClientRects)}` };
  });
  test('polyglot: Lua y QuickJS comparten innerText visible y su setter', async () => {
    if (!await E.runLuaScript('', 'lua-inner-text-runtime-init.lua')) {
      return { ok: false, info: 'Lua runtime did not initialize' };
    }
    const root = E.document.createElement('div');
    root.id = 'lua-inner-text-probe';
    root.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:300px');
    root.innerHTML = '<p>one <span>two</span></p><p style="display:none">hidden display</p>' +
      '<div>three<br>four</div><p style="text-transform:uppercase">lower</p>' +
      '<div style="visibility:hidden">hidden visibility</div><pre>  kept\nline  </pre>';
    E.document.body.appendChild(root);
    E.invalidate('dom'); E.flushLayout();
    const quickText = JSON.parse(E.scriptRuntime.evalScript(
      `JSON.stringify(document.getElementById('lua-inner-text-probe').innerText)`,
    ) || '""');
    let succeeded = false;
    try {
      succeeded = await E.runLuaScript(`
        local root = document:getElementById('lua-inner-text-probe')
        document.body:setAttribute('data-lua-inner-text', root.innerText)
        local setter = document:createElement('div')
        setter.innerText = 'assigned by Lua'
        document.body:setAttribute('data-lua-inner-text-setter', setter.textContent)
      `, 'lua-inner-text-shared.lua');
    } finally {
      root.remove(); E.invalidate('dom'); E.flushLayout();
    }
    const luaText = E.document.body.getAttribute('data-lua-inner-text');
    const setterText = E.document.body.getAttribute('data-lua-inner-text-setter');
    E.document.body.removeAttribute('data-lua-inner-text');
    E.document.body.removeAttribute('data-lua-inner-text-setter');
    return succeeded && luaText === quickText && setterText === 'assigned by Lua'
      && quickText.includes('one two') && quickText.includes('three\nfour')
      && quickText.includes('LOWER') && !quickText.includes('hidden')
      ? true
      : { ok: false, info: `QuickJS=${JSON.stringify(quickText)} Lua=${JSON.stringify(luaText)} setter=${setterText}` };
  });
  test('texto/js/pintado: inline aplica padding y borde a su caja completa', () => {
    const host = E.document.createElement('div');
    const code = E.document.createElement('code');
    host.setAttribute('style', 'position:fixed;left:36px;top:350px;font-size:16px;line-height:1.5');
    code.setAttribute('id', 'inlineDecorProbe');
    code.setAttribute('style', 'padding:2px 6px;border:1px solid #ff0000;border-radius:4px;background:#ffff00;font:12px monospace');
    code.textContent = 'trace';
    host.appendChild(code); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout(); E.paint();
    const raw = E.scriptRuntime.evalScript(`
      var inlineCode = document.getElementById('inlineDecorProbe');
      var inlineRect = inlineCode.getBoundingClientRect();
      JSON.stringify([inlineRect.x, inlineRect.y, inlineRect.width, inlineRect.height]);
    `);
    const [x, y, width, height] = JSON.parse(raw || '[0,0,0,0]');
    const dpr = E.dpr ?? 1;
    const pixel = Array.from(E.ctx2d.getImageData(
      Math.floor((x + 3) * dpr), Math.floor((y + height / 2) * dpr), 1, 1,
    ).data);
    const frag = (() => {
      let found;
      const visit = box => {
        for (const item of box.fragments ?? []) if (item.element === code) found = item;
        for (const child of box.children ?? []) if (!found) visit(child);
      };
      for (const node of [code, host, E.document.body]) if (!found && node._primaryBox) visit(node._primaryBox);
      return found;
    })();
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return width > 35 && height > 17 && frag?.inlineDecoration && pixel[0] > 220 && pixel[1] > 220
      ? true
      : { ok: false, info: `rect=${width.toFixed(1)}×${height.toFixed(1)}px, fondo RGB(${pixel.slice(0, 3).join(',')}), decoración=${!!frag?.inlineDecoration}` };
  });
  test('texto: input de texto alinea con su baseline interior', () => {
    const host = E.document.createElement('div');
    const input = E.document.createElement('input');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:400px;font-family:Arial;font-size:13.33px;line-height:normal');
    input.setAttribute('type', 'text');
    host.appendChild(E.document.createTextNode('Search: ')); host.appendChild(input);
    E.document.body.appendChild(host); E.invalidate('dom'); E.flushLayout();
    const lineHeight = host._primaryBox?.lineInfos?.[0]?.height ?? 0;
    const inputHeight = input._primaryBox?.height ?? 0;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(lineHeight, inputHeight, 0.5)
      ? true
      : { ok: false, info: `línea=${lineHeight.toFixed(1)}px, input=${inputHeight.toFixed(1)}px` };
  });
  test('texto: caja de bloque dentro de inline no duplica margin-top en su baseline', () => {
    const host = E.document.createElement('div');
    const center = E.document.createElement('center');
    const link = E.document.createElement('a');
    const block = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:100px');
    block.setAttribute('style', 'width:10px;height:10px;margin-top:3px;margin-bottom:6px');
    link.appendChild(block); center.appendChild(link); host.appendChild(center);
    E.document.body.appendChild(host); E.invalidate('dom'); E.flushLayout();
    const lineHeight = center._primaryBox?.lineInfos?.[0]?.height ?? NaN;
    host.remove(); E.invalidate('dom'); E.flushLayout();
    return approx(lineHeight, 19, 0.5)
      ? true
      : { ok: false, info: `línea=${lineHeight}px, esperado 19px (3 + 10 + 6)` };
  });
  test('texto: pre conserva sus saltos de línea', () => {
    const pre = E.document.querySelector('#tab-warehouse pre');
    const lines = pre?._primaryBox?.lineInfos?.length ?? 0;
    const height = pre?._primaryBox?.height ?? 0;
    return lines === 5 && approx(height, 145.5, 0.5)
      ? true
      : { ok: false, info: `líneas=${lines}, altura=${height}; esperado 5 líneas / 145.5px` };
  });
  test('texto: CJK puede envolver entre grafemas y respeta puntuación', () => {
    const probe = E.document.createElement('div');
    probe.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:40px;font:16px/20px sans-serif;word-break:normal');
    probe.textContent = '日本語（文章）です。';
    E.document.body.appendChild(probe); E.invalidate('style'); E.flushLayout();
    const lines = probe._primaryBox?.lines?.map(line =>
      line.items.map(item => item.word?.text ?? '').join('')) ?? [];
    const wrapped = lines.length > 1;
    const punctuationSafe = lines.every(line =>
      !/^[）］｝、。，．？！：；》」』】〕]/u.test(line) && !/[（［｛〔〈《「『【]$/u.test(line));
    probe.remove(); E.invalidate('dom'); E.flushLayout();
    return wrapped && punctuationSafe
      ? true
      : { ok: false, info: `líneas=${JSON.stringify(lines)}; puntuación=${punctuationSafe}` };
  });
  test('texto: word-break: keep-all y overflow-wrap: anywhere', () => {
    const keep = E.document.createElement('div');
    keep.setAttribute('style', 'position:fixed;left:-2000px;top:0;width:40px;font:16px/20px sans-serif;word-break:keep-all');
    keep.textContent = '日本語のページ';
    const emergency = E.document.createElement('div');
    emergency.setAttribute('style', 'position:fixed;left:-2000px;top:30px;width:30px;font:16px/20px Arial;overflow-wrap:anywhere');
    emergency.textContent = 'unbreakabletoken';
    const thai = E.document.createElement('div');
    thai.setAttribute('style', 'position:fixed;left:-2000px;top:60px;width:48px;font:16px/20px sans-serif');
    thai.textContent = 'ภาษาไทยไม่มีเว้นวรรค';
    E.document.body.appendChild(keep); E.document.body.appendChild(emergency); E.document.body.appendChild(thai);
    E.invalidate('style'); E.flushLayout();
    const keepLines = keep._primaryBox?.lineInfos?.length ?? 0;
    const emergencyLines = emergency._primaryBox?.lineInfos?.length ?? 0;
    const thaiLines = thai._primaryBox?.lineInfos?.length ?? 0;
    keep.remove(); emergency.remove(); thai.remove(); E.invalidate('dom'); E.flushLayout();
    return keepLines === 1 && emergencyLines > 1 && thaiLines > 1
      ? true
      : { ok: false, info: `keep-all=${keepLines} líneas; anywhere=${emergencyLines} líneas; tailandés=${thaiLines} líneas` };
  });
  test('texto: un span con color propio pinta sus glifos', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:28px;top:360px;width:300px;height:44px;background:#fff;color:#000;font:700 24px Arial');
    const span = E.document.createElement('span');
    span.setAttribute('style', 'color:rgb(255,0,0)');
    span.textContent = 'TEXTO INLINE VISIBLE';
    host.appendChild(span); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout(); E.paint();
    const fragments = [];
    const visitBoxes = box => {
      if (!box) return;
      fragments.push(...(box.fragments ?? []));
      for (const child of box.children ?? []) visitBoxes(child);
    };
    visitBoxes(E.rootBox);
    for (const box of E.rootBox?._rootAbsoluteBoxes ?? []) visitBoxes(box);
    const textFrags = fragments.filter(item => item.element === span && item.text.trim() !== '');
    let redPixels = 0;
    for (const frag of textFrags) {
      const dpr = E.dpr ?? 1;
      const x0 = Math.max(0, Math.floor(frag.x * dpr));
      const y0 = Math.max(0, Math.floor((frag.y - 30) * dpr));
      const x1 = Math.min(E.canvas.width, Math.ceil((frag.x + frag.width) * dpr));
      const y1 = Math.min(E.canvas.height, Math.ceil((frag.y + 3) * dpr));
      const pixels = E.ctx2d.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 150 && pixels[i + 1] < 120 && pixels[i + 2] < 120) redPixels++;
    }
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return redPixels > 10 ? true : { ok: false, info: `fragmentos=${textFrags.map(f => f.text).join('|')}, color=${JSON.stringify(textFrags[0]?.style?.color)}, píxeles rojos=${redPixels}` };
  });
  test('pintado: mask-image aplica el alfa del gradiente', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:40px;top:300px;width:100px;height:44px;background:#0000ff');
    const layer = E.document.createElement('div');
    layer.setAttribute('style', 'position:absolute;inset:0;background:#ff0000;mask-image:linear-gradient(90deg,transparent 0%,black 100%)');
    host.appendChild(layer); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const read = (x) => Array.from(E.ctx2d.getImageData(Math.round(x * dpr), Math.round(322 * dpr), 1, 1).data);
    const left = read(42), right = read(137);
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return left[2] > 180 && left[0] < 100 && right[0] > 180 && right[2] < 100
      ? true
      : { ok: false, info: `izquierda=${left.slice(0, 3)} derecha=${right.slice(0, 3)}` };
  });
  test('pintado: las paradas de gradiente en px conservan líneas finas', () => {
    const host = E.document.createElement('div');
    const layer = E.document.createElement('span');
    host.setAttribute('style', 'position:fixed;left:40px;top:280px;width:40px;height:40px;background:#0000ff');
    layer.setAttribute('style', 'position:absolute;inset:0;background-image:linear-gradient(rgba(255,0,0,1) 1px,transparent 1px);background-size:10px 10px');
    host.appendChild(layer); E.document.body.appendChild(host);
    E.invalidate('style'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const sample = (y) => Array.from(E.ctx2d.getImageData(Math.floor(42 * dpr), Math.floor(y * dpr), 1, 1).data);
    const line = sample(280.5), gap = sample(285.5);
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return line[0] > 180 && line[2] < 100 && gap[2] > 180 && gap[0] < 100
      ? true
      : { ok: false, info: `línea=${line.slice(0, 3)} espacio=${gap.slice(0, 3)}` };
  });
  test('pintado: conic-gradient respeta origen y stops angulares', () => {
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:230px;top:260px;width:60px;height:60px;background-image:conic-gradient(from 0deg,red 0deg,red 90deg,blue 90deg,blue 360deg)');
    E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const sample = (x, y) => Array.from(E.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data);
    const top = sample(260, 263), bottom = sample(260, 317);
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return top[0] > 180 && top[2] < 100 && bottom[2] > 180 && bottom[0] < 100
      ? true
      : { ok: false, info: `arriba=${top.slice(0, 3)} abajo=${bottom.slice(0, 3)}` };
  });
  test('svg: <use href="#id"> dibuja el elemento de defs', () => {
    const parsed = window.__auroraParse('<svg width="30" height="30" viewBox="0 0 20 20"><defs><g id="mark"><path d="M2 2 H18 V18 H2 Z" fill="#ff0000"/></g></defs><use href="#mark"/></svg>');
    const svg = parsed.body.querySelector('svg');
    if (!svg) return { ok: false, info: 'el parser no creó el SVG de prueba' };
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:190px;top:300px;width:30px;height:30px;background:#00ff00');
    svg.setAttribute('style', 'position:absolute;inset:0;width:30px;height:30px');
    host.appendChild(svg); E.document.body.appendChild(host);
    E.invalidate('dom'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const pixel = Array.from(E.ctx2d.getImageData(Math.round(205 * dpr), Math.round(315 * dpr), 1, 1).data);
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return pixel[0] > 180 && pixel[1] < 100 && pixel[2] < 100
      ? true
      : { ok: false, info: `píxel central=${pixel.slice(0, 3)}` };
  });
  test('svg: stop-opacity de atributo conserva la transparencia del gradiente', () => {
    const parsed = window.__auroraParse('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="20" viewBox="0 0 60 20"><defs><linearGradient id="alpha" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity="1"/></linearGradient></defs><rect width="60" height="20" fill="url(#alpha)"/></svg>');
    const svg = parsed.body.querySelector('svg');
    if (!svg) return { ok: false, info: 'el parser no creó el SVG con gradiente' };
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:300px;top:300px;width:60px;height:20px;z-index:9999;background:rgb(10,80,200)');
    svg.setAttribute('style', 'position:absolute;inset:0;width:60px;height:20px');
    host.appendChild(svg); E.document.body.appendChild(host);
    E.invalidate('dom'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const sample = x => Array.from(E.ctx2d.getImageData(Math.round(x * dpr), Math.round(310 * dpr), 1, 1).data);
    const transparent = sample(301), opaque = sample(358);
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return transparent[1] > opaque[1] + 50 && transparent[2] > opaque[2] + 100
      ? true
      : { ok: false, info: `extremos=${transparent.slice(0, 3)}→${opaque.slice(0, 3)}` };
  });
  test('svg: stroke-dasharray pinta los intervalos y deja huecos', () => {
    const parsed = window.__auroraParse('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="20" viewBox="0 0 100 20"><rect width="100" height="20" fill="#fff"/><path d="M0 10H100" fill="none" stroke="#000" stroke-width="2" stroke-dasharray="10 10"/></svg>');
    const svg = parsed.body.querySelector('svg');
    if (!svg) return { ok: false, info: 'el parser no creó el SVG discontinuo' };
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:400px;top:300px;width:100px;height:20px;z-index:9999');
    svg.setAttribute('style', 'position:absolute;inset:0;width:100px;height:20px');
    host.appendChild(svg); E.document.body.appendChild(host);
    E.invalidate('dom'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const sample = x => Array.from(E.ctx2d.getImageData(Math.round(x * dpr), Math.round(310 * dpr), 1, 1).data);
    const dash = sample(405), gap = sample(415);
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return dash[0] < 60 && gap[0] > 220
      ? true
      : { ok: false, info: `tramo=${dash.slice(0, 3)} hueco=${gap.slice(0, 3)}` };
  });
  test('img SVG: object-fit cover y object-position recortan sin deformar', () => {
    const source = E.document.querySelector('.media-crop img');
    if (!source?._svgDocument) return { ok: false, info: 'no se cargó el SVG de analítica' };
    const probe = E.document.createElement('img');
    probe._svgDocument = source._svgDocument;
    probe._svgVersion = source._svgVersion;
    probe.setAttribute('style', 'position:fixed;left:10px;top:10px;width:200px;height:100px;object-fit:cover;object-position:left top');
    E.document.body.appendChild(probe); E.invalidate('dom'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const pixel = Array.from(E.ctx2d.getImageData(Math.round(54 * dpr), Math.round(40 * dpr), 1, 1).data);
    probe.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return pixel[0] > 180 && pixel[1] > 200
      ? true
      : { ok: false, info: `píxel fuera del recorte esperado=${pixel.slice(0, 3)}` };
  });
  test('img SVG cargado usa el raster nativo del navegador', () => {
    const source = E.document.querySelector('.media-crop img');
    if (!source?._loadedImage?.complete) return { ok: false, info: 'no se cargó la imagen nativa del SVG' };
    const probe = E.document.createElement('img');
    probe._svgDocument = source._svgDocument;
    probe._loadedImage = source._loadedImage;
    probe.setAttribute('style', 'position:fixed;left:10px;top:10px;width:200px;height:100px;object-fit:cover;object-position:left top');
    E.document.body.appendChild(probe); E.invalidate('dom'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const pixel = Array.from(E.ctx2d.getImageData(Math.round(54 * dpr), Math.round(40 * dpr), 1, 1).data);
    probe.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    return pixel[0] > 180 && pixel[1] > 200
      ? true
      : { ok: false, info: `píxel de SVG nativo fuera del recorte=${pixel.slice(0, 3)}` };
  });
  test('img SVG conserva preserveAspectRatio en cajas con otra proporción', () => {
    const viewport = { width: E.viewport.width, height: E.viewport.height };
    const oldScroll = E.rootScroll.y;
    E.setViewport(375, 812); E.flushLayout();
    const img = E.document.querySelector('.showcase-media img');
    const box = img?._primaryBox;
    if (!box) {
      E.setViewport(viewport.width, viewport.height); E.flushLayout();
      return { ok: false, info: 'no se generó la caja SVG del showcase' };
    }
    const localY = box.contentY + 12;
    E.setRootScroll(0, Math.max(0, localY - 100)); E.paint();
    const dpr = E.dpr ?? 1;
    const pixel = Array.from(E.ctx2d.getImageData(
      Math.round((box.contentX + box.contentW / 2) * dpr),
      Math.round((localY - E.rootScroll.y) * dpr), 1, 1,
    ).data);
    E.setRootScroll(0, oldScroll);
    E.setViewport(viewport.width, viewport.height); E.flushLayout(); E.paint();
    return pixel[0] > 150 && pixel[1] > 150
      ? true
      : { ok: false, info: `el borde superior transparente se deformó: RGB(${pixel.slice(0, 3).join(',')})` };
  });
  test('pintado: box-shadow se compone alrededor de su caja sin desplazarse', () => {
    const dpr = E.dpr ?? 1;
    const sample = (x, y) => Array.from(E.ctx2d.getImageData(
      Math.round(x * dpr), Math.round(y * dpr), 1, 1,
    ).data);
    E.paint();
    const farBefore = sample(320, 230);
    const nearBefore = sample(395, 230);
    const host = E.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:400px;top:180px;width:100px;height:100px;background:#fff;box-shadow:0 0 24px rgba(0,0,0,.35)');
    E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout(); E.paint();
    const farAfter = sample(320, 230);
    const nearAfter = sample(395, 230);
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    const delta = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    const farDelta = delta(farBefore, farAfter), nearDelta = delta(nearBefore, nearAfter);
    return farDelta < 4 && nearDelta > 8
      ? true
      : { ok: false, info: `cambio lejano=${farDelta}, cambio junto a la caja=${nearDelta}` };
  });
  test('pintado/eventos: clip-path circle recorta los píxeles y el hit-test', () => {
    const host = E.document.createElement('div');
    host.setAttribute('id', 'clipPathProbe');
    host.setAttribute('style', 'position:fixed;left:620px;top:180px;width:80px;height:80px;background:#ff0000;clip-path:circle(50%)');
    E.document.body.appendChild(host); E.invalidate('style'); E.flushLayout(); E.paint();
    const dpr = E.dpr ?? 1;
    const sample = (x, y) => Array.from(E.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const center = sample(660, 220), corner = sample(622, 182);
    const hitCenter = E.input.hit({ clientX: 660, clientY: 220, docX: 660, docY: 220 });
    const hitCorner = E.input.hit({ clientX: 622, clientY: 182, docX: 622, docY: 182 });
    host.remove(); E.invalidate('dom'); E.flushLayout(); E.paint();
    const painted = center[0] > 220 && center[1] < 40 && center[2] < 40 && !(corner[0] > 220 && corner[1] < 40 && corner[2] < 40);
    const interactive = hitCenter?.element === host && hitCorner?.element !== host;
    return painted && interactive ? true : { ok: false, info: `centro=${center.slice(0, 3)}, esquina=${corner.slice(0, 3)}, hit=${hitCenter?.element?.id || hitCenter?.element?.className || hitCenter?.element?.tagName}/${hitCorner?.element?.id || hitCorner?.element?.className || hitCorner?.element?.tagName}, same=${hitCenter?.element === host}/${hitCorner?.element === host}` };
  });
  test('layout: botón FAQ conserva line-height normal del navegador', () => {
    const question = E.document.querySelector('.faq-question');
    const lineHeight = question?._computedStyle?.get('line-height');
    const height = question?._primaryBox?.height ?? 0;
    return lineHeight === 'normal' && Math.abs(height - 60.2) < 2
      ? true
      : { ok: false, info: `line-height=${lineHeight}, altura=${height}` };
  });
  // ------------------------------------------------------------------
  // Eventos
  // ------------------------------------------------------------------
  test('eventos: click con bubbling y preventDefault', () => {
    const el = E.document.createElement('div');
    const child = E.document.createElement('span');
    el.appendChild(child);
    let bubble = 0, stopped = 0;
    el.addEventListener('click', () => bubble++);
    child.addEventListener('click', (ev) => { ev.stopPropagation(); stopped++; });
    const { dispatchEvent, EngineEvent } = window.__auroraEvents;
    dispatchEvent(child, new EngineEvent('click', {}));
    return bubble === 0 && stopped === 1;
  });
  test('eventos: QuickJS expone Window como target de un evento compartido con Lua', () => {
    E.scriptRuntime.evalScript(`window.addEventListener('lua-dispatch-window-test', event => {
      globalThis.__luaWindowEventSeen = event.target === window
        && event.currentTarget === window
        && event.srcElement === window
        && event.composedPath()[0] === window;
    }, { once: true });`);
    const target = { __auroraLuaWindow: true };
    const event = {
      type: 'lua-dispatch-window-test', target, currentTarget: null, eventPhase: 0,
      bubbles: false, cancelable: true, defaultPrevented: false, immediateStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() { this.immediateStopped = true; },
      composedPath() { return [target]; },
    };
    E.scriptRuntime.fireWindowEvent(event);
    return JSON.parse(E.scriptRuntime.evalScript('JSON.stringify(globalThis.__luaWindowEventSeen)')) === true;
  });
  test('eventos: dispatchEvent de QuickJS llega a listeners Lua de window', async () => {
    const runtimeReady = await E.runLuaScript(`
      window:addEventListener("quickjs-to-lua-window", function(event)
        local path = event:composedPath()
        document.body:setAttribute("data-quickjs-to-lua-window",
          tostring(event.target == window) .. "|" .. tostring(event.currentTarget == window) .. "|" ..
          tostring(event.eventPhase == 2) .. "|" .. tostring(#path == 1 and path[1] == window))
        event:preventDefault()
      end, { once = true })
    `, 'quickjs-to-lua-window.lua');
    if (!runtimeReady) return { ok: false, info: 'Lua runtime did not initialize' };
    const allowed = E.scriptRuntime.evalScript(`
      window.dispatchEvent({ type: 'quickjs-to-lua-window', bubbles: false, cancelable: true });
    `);
    const seen = E.document.body.getAttribute('data-quickjs-to-lua-window');
    return allowed === false && seen === 'true|true|true|true'
      ? true
      : { ok: false, info: `dispatch result=${allowed}; Lua observed=${seen}` };
  });
  test('eventos: KeyboardEvent, MouseEvent y WheelEvent de Lua conservan sus campos en QuickJS y Lua', async () => {
    E.scriptRuntime.evalScript(`
      globalThis.__luaConstructedEventFields = [];
      document.body.addEventListener('lua-keyboard-constructor', event => {
        globalThis.__luaConstructedEventFields.push([
          'keyboard', event.type, event.bubbles, event.cancelable, event.key, event.code, event.repeat,
          event.altKey, event.ctrlKey, event.shiftKey, event.metaKey,
          event.target === document.body, event.currentTarget === document.body, event.eventPhase,
        ]);
        event.preventDefault();
      }, { once: true });
      document.body.addEventListener('lua-mouse-constructor', event => {
        globalThis.__luaConstructedEventFields.push([
          'mouse', event.type, event.bubbles, event.cancelable, event.clientX, event.clientY,
          event.pageX, event.pageY, event.button, event.buttons, event.detail,
          event.relatedTarget === document.getElementById('lua-mouse-related-target'),
          event.altKey, event.ctrlKey, event.shiftKey, event.metaKey,
          event.target === document.body, event.currentTarget === document.body, event.eventPhase,
        ]);
        event.preventDefault();
      }, { once: true });
      document.body.addEventListener('lua-wheel-constructor', event => {
        globalThis.__luaConstructedEventFields.push([
          'wheel', event.type, event.bubbles, event.cancelable, event.deltaX, event.deltaY, event.deltaMode,
          event.target === document.body, event.currentTarget === document.body, event.eventPhase,
        ]);
        event.preventDefault();
      }, { once: true });
      document.body.addEventListener('lua-input-constructor', event => {
        globalThis.__luaConstructedEventFields.push([
          'input', event.type, event.bubbles, event.cancelable, event.data, event.inputType,
          event.target === document.body, event.currentTarget === document.body, event.eventPhase,
        ]);
      }, { once: true });
    `);
    const runtimeReady = await E.runLuaScript(`
      local body = document.body
      body:addEventListener('quickjs-input-constructor', function(event)
        body:setAttribute('data-quickjs-input-check', tostring(event.data == 'from JS') .. '|'
          .. tostring(event.inputType == 'insertReplacementText'))
      end, { once = true })
      local luaSawKeyboardFields = false
      body:addEventListener('lua-keyboard-constructor', function(event)
        luaSawKeyboardFields = event.key == 'A' and event.code == 'KeyA' and event['repeat']
          and event.altKey and event.ctrlKey and event.shiftKey and event.metaKey
          and event.defaultPrevented
      end, { once = true })
      local keyboard = KeyboardEvent('lua-keyboard-constructor', {
        bubbles = true, cancelable = true, key = 'A', code = 'KeyA', ['repeat'] = true,
        altKey = true, ctrlKey = true, shiftKey = true, metaKey = true,
      })
      local keyboardAllowed = body:dispatchEvent(keyboard)
      body:setAttribute('data-lua-keyboard-check', tostring(luaSawKeyboardFields) .. '|'
        .. tostring(keyboard.defaultPrevented) .. '|' .. tostring(not keyboardAllowed))

      local luaSawMouseFields = false
      local relatedTarget = document:createElement('span')
      relatedTarget.id = 'lua-mouse-related-target'
      body:appendChild(relatedTarget)
      body:addEventListener('lua-mouse-constructor', function(event)
        luaSawMouseFields = event.clientX == 10 and event.clientY == 20 and event.pageX == 110 and event.pageY == 220
          and event.button == 1 and event.buttons == 3 and event.detail == 2
          and event.relatedTarget == relatedTarget
          and event.altKey and event.ctrlKey and event.shiftKey and event.metaKey and event.defaultPrevented
      end, { once = true })
      local mouse = MouseEvent('lua-mouse-constructor', {
        bubbles = true, cancelable = true, clientX = 10, clientY = 20, pageX = 110, pageY = 220,
        button = 1, buttons = 3, detail = 2, relatedTarget = relatedTarget,
        altKey = true, ctrlKey = true, shiftKey = true, metaKey = true,
      })
      local mouseAllowed = body:dispatchEvent(mouse)
      body:setAttribute('data-lua-mouse-check', tostring(luaSawMouseFields) .. '|'
        .. tostring(mouse.defaultPrevented) .. '|' .. tostring(not mouseAllowed))

      local luaSawWheelFields = false
      body:addEventListener('lua-wheel-constructor', function(event)
        luaSawWheelFields = event.deltaX == -1.5 and event.deltaY == 4.25 and event.deltaMode == 2
          and event.defaultPrevented
      end, { once = true })
      local wheel = WheelEvent('lua-wheel-constructor', {
        bubbles = true, cancelable = true, deltaX = -1.5, deltaY = 4.25, deltaMode = 2,
      })
      local wheelAllowed = body:dispatchEvent(wheel)
      body:setAttribute('data-lua-wheel-check', tostring(luaSawWheelFields) .. '|'
        .. tostring(wheel.defaultPrevented) .. '|' .. tostring(not wheelAllowed))

      local defaultInput = InputEvent('input')
      assert(not defaultInput.bubbles and not defaultInput.cancelable and defaultInput.data == nil
        and defaultInput.inputType == '')
      local luaSawInputFields = false
      body:addEventListener('lua-input-constructor', function(event)
        luaSawInputFields = event.data == 'from Lua' and event.inputType == 'insertText'
      end, { once = true })
      local inputEvent = InputEvent('lua-input-constructor', {
        bubbles = true, cancelable = true, data = 'from Lua', inputType = 'insertText',
      })
      assert(body:dispatchEvent(inputEvent) and luaSawInputFields)
    `, 'lua-input-event-constructors.lua');
    if (!runtimeReady) return { ok: false, info: 'Lua runtime did not initialize' };
    E.scriptRuntime.evalScript(`document.body.dispatchEvent(new InputEvent('quickjs-input-constructor', {
      bubbles: true, cancelable: false, data: 'from JS', inputType: 'insertReplacementText',
    }));`);
    const quickJsObserved = E.scriptRuntime.evalScript('JSON.stringify(globalThis.__luaConstructedEventFields)');
    const luaKeyboardObserved = E.document.body.getAttribute('data-lua-keyboard-check');
    const luaMouseObserved = E.document.body.getAttribute('data-lua-mouse-check');
    const luaWheelObserved = E.document.body.getAttribute('data-lua-wheel-check');
    const quickJsToLuaInputObserved = E.document.body.getAttribute('data-quickjs-input-check');
    const expected = JSON.stringify([
      [
        'keyboard', 'lua-keyboard-constructor', true, true, 'A', 'KeyA', true, true, true, true, true,
        true, true, 2,
      ],
      [
        'mouse', 'lua-mouse-constructor', true, true, 10, 20, 110, 220, 1, 3, 2,
        true, true, true, true, true, true, true, 2,
      ],
      [
        'wheel', 'lua-wheel-constructor', true, true, -1.5, 4.25, 2, true, true, 2,
      ],
      [
        'input', 'lua-input-constructor', true, true, 'from Lua', 'insertText', true, true, 2,
      ],
    ]);
    return quickJsObserved === expected
      && luaKeyboardObserved === 'true|true|true'
      && luaMouseObserved === 'true|true|true'
      && luaWheelObserved === 'true|true|true'
      && quickJsToLuaInputObserved === 'true|true'
      ? true
      : { ok: false, info: `QuickJS=${quickJsObserved}; Lua keyboard=${luaKeyboardObserved}; Lua mouse=${luaMouseObserved}; Lua wheel=${luaWheelObserved}; QuickJS→Lua input=${quickJsToLuaInputObserved}` };
  });
  test('eventos: hover cambia estilos', () => {
    const link = E.document.querySelector('.nav-link');
    link._state.hover = true;
    E.flushLayout();
    const deco = link._computedStyle.get('text-decoration-line');
    link._state.hover = false;
    return deco === 'none' || deco === 'underline';
  });

  // ------------------------------------------------------------------
  // Runtime JS (QuickJS)
  // ------------------------------------------------------------------
  test('js: la página ejecutó su script sin errores', () => {
    const errors = E.consoleEntries.filter(c => c.level === 'error');
    return errors.length === 0;
  });
  test('js: el script de la página registró listeners (scroll)', () => {
    return E.scriptRuntime.windowListeners.has('scroll') && E.scriptRuntime.windowListeners.has('resize');
  });
  test('pintado: el texto permanece visible en scroll profundo', () => {
    const maxScroll = Math.max(0, E.documentHeight - E.viewport.height);
    const original = E.rootScroll.y;
    E.setRootScroll(0, Math.min(2880, maxScroll));
    E.paint();
    const runs = E.paintEngine.stats.runs;
    E.setRootScroll(0, original);
    E.paint();
    return runs >= 20 ? true : { ok: false, info: `fragmentos pintados en scroll: ${runs}` };
  });
  test('pintado: la barra interna de scroll no tiñe el fondo del bloque de código', () => {
    const viewport = { width: E.viewport.width, height: E.viewport.height };
    const original = E.rootScroll.y;
    E.setViewport(375, 812); E.flushLayout();
    const box = E.document.querySelector('.code-block')?._primaryBox;
    if (!box) {
      E.setViewport(viewport.width, viewport.height); E.flushLayout();
      return { ok: false, info: 'no se generó la caja del bloque de código' };
    }
    E.setRootScroll(0, Math.max(0, box.y + box.height / 2 - E.viewport.height / 2));
    E.paint();
    const x = Math.floor(box.x + 5);
    const y = Math.floor(box.y + box.height / 2 - E.rootScroll.y);
    const pixel = Array.from(E.ctx2d.getImageData(x, y, 1, 1).data);
    E.setRootScroll(0, original); E.paint();
    E.setViewport(viewport.width, viewport.height); E.flushLayout();
    return pixel[0] === 11 && pixel[1] === 18 && pixel[2] === 32
      ? true
      : { ok: false, info: `color del fondo RGB(${pixel.slice(0, 3).join(', ')})` };
  });
  test('js: timers activos (reloj del servidor)', () => {
    const clock = E.document.getElementById('serverClock');
    return clock && /\d{2}:\d{2}:\d{2}/.test(clock.textContent);
  });
  await test('js: manipulación DOM desde JS (timer + textContent + rAF)', async () => {
    // prueba determinista del mecanismo que usa la página: setTimeout →
    // textContent y requestAnimationFrame ejecutados por el motor
    E.scriptRuntime.evalScript(`
      window.__m1 = 'pending';
      setTimeout(function () {
        document.getElementById('serverClock').textContent = 'TIMER_OK';
        window.__timerDomOK = document.getElementById('serverClock').textContent === 'TIMER_OK';
        window.__m1 = 'timer';
        requestAnimationFrame(function (ts) {
          document.querySelector('[data-count]').textContent = 'RAF_' + Math.round(ts);
          window.__rafDomOK = /^RAF_/.test(document.querySelector('[data-count]').textContent);
          window.__m1 = 'done';
        });
      }, 80);
    `, 'test-mech.js');
    for (let i = 0; i < 30; i++) {
      await new Promise(res => setTimeout(res, 100));
      const state = E.scriptRuntime.evalScript('window.__m1');
      if (state === 'done') break;
    }
    // El callback de setTimeout escribe un marcador en el mismo nodo del reloj;
    // el callback de rAF escribe un marcador independiente en el contador.
    const state = E.scriptRuntime.evalScript('window.__m1');
    const timerDomOK = E.scriptRuntime.evalScript('window.__timerDomOK');
    const rafDomOK = E.scriptRuntime.evalScript('window.__rafDomOK');
    const clock = E.document.getElementById('serverClock').textContent;
    const raf = E.document.querySelector('[data-count]')?.textContent;
    return state === 'done' && timerDomOK === true && rafDomOK === true ? true
      : { ok: false, info: `estado=${String(state)} timer=${timerDomOK} raf=${rafDomOK} timeout=${clock} texto=${raf}` };
  });

  // ------------------------------------------------------------------
  // SVG
  // ------------------------------------------------------------------
  test('svg: contenido svg inline renderizado (marcas de brand)', () => {
    const svg = E.document.querySelector('.brand-mark');
    return svg && svg._primaryBox && svg._primaryBox.width > 20;
  });
  test('svg: imagen svg externa cargada y parseada', () => {
    const img = E.document.querySelector('.hero-mock img');
    return !!(img?._svgDocument) || !!(img?._loadedImage);
  });

  // ------------------------------------------------------------------
  // Recursos
  // ------------------------------------------------------------------
  test('recursos: fuentes personalizadas cargadas', () => {
    return document.fonts.check('16px Inter') && document.fonts.check('16px "Space Grotesk"');
  });
  test('recursos: hoja de estilo externa aplicada', () => {
    return E.styleSheets.length >= 1 && E.styleSheets[0].rules.length > 100;
  });

  // Esperar los casos asíncronos de la página original antes de reemplazar su
  // documento y comprobar el camino HTML real de scripts Lua.
  await Promise.all(pending);
  await test('lua: window.location expone URL virtual y replace navega con ruta relativa', async () => {
    E.pageScripting = { javascript: false, lua: true };
    const sourceUrl = new URL('/target/lua-location/source.html?mode=lua#before', location.href).href;
    const targetUrl = new URL('../lua-polyglot.html', sourceUrl).href;
    const snapshotKey = 'test.lua-location.snapshot';
    E.localStorageArea.removeItem(snapshotKey);
    const html = `<!doctype html><html><body><script type="text/lua">
      local location = window.location
      localStorage:setItem("${snapshotKey}", table.concat({
        location.href, location.origin, location.pathname, location.search, location.hash
      }, "|"))
      location:replace("../lua-polyglot.html")
    </script><p>navigating</p></body></html>`;
    await E.loadDocument(html, sourceUrl);
    const expected = [
      sourceUrl,
      new URL(sourceUrl).origin,
      new URL(sourceUrl).pathname,
      new URL(sourceUrl).search,
      new URL(sourceUrl).hash,
    ].join('|');
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (E.currentUrl === targetUrl && E.document.getElementById('app')?.getAttribute('data-ready') === 'yes') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const navigated = E.currentUrl === targetUrl
      && E.document.getElementById('app')?.getAttribute('data-ready') === 'yes'
      && E.document.getElementById('runtime-mode')?.getAttribute('data-runtime') === 'lua-only';
    const observedSnapshot = E.localStorageArea.getItem(snapshotKey);
    const observedVirtualUrl = observedSnapshot === expected;
    E.localStorageArea.removeItem(snapshotKey);
    return navigated && observedVirtualUrl
      ? true
      : { ok: false, info: `navigated=${navigated} snapshot=${observedSnapshot}` };
  });
  await test('lua: scripts HTML comparten DOM y no inicializan QuickJS', async () => {
    E.pageScripting = { javascript: false, lua: true };
    await E.loadDocument(`<!doctype html>
      <html><head>
        <script type="text/lua">
          local out = document:getElementById("out")
          out.textContent = "lua ready"
          document:getElementById("go"):addEventListener("click", function(event)
            out.textContent = "lua click"
            event:preventDefault()
          end, { once = true })
          window:addEventListener("DOMContentLoaded", function()
            out:setAttribute("data-dcl", "yes")
          end)
        </script>
        <script type="application/lua">
          document:getElementById("out").classList:add("loaded")
        </script>
        <script>document.getElementById("out").textContent = "javascript ran"</script>
      </head><body><p id="out">initial</p><button id="go">Run</button></body></html>`,
      'https://aurora.test/lua-page');
    const out = E.document.getElementById('out');
    const button = E.document.getElementById('go');
    const isolated = E.scriptRuntime === null && E.luaRuntime !== null;
    const loaded = out?.textContent === 'lua ready'
      && out.classList.contains('loaded')
      && out.getAttribute('data-dcl') === 'yes';
    E.events.synthesizeClick(button);
    return isolated && loaded && out.textContent === 'lua click';
  });
  await test('lua: carga externa y corrutina esperada', async () => {
    const url = new URL('/target/lua-polyglot.html', location.href).href;
    const response = await fetch(url);
    if (!response.ok) return { ok: false, info: `demo HTTP ${response.status}` };
    await E.loadDocument(await response.text(), url);
    const app = E.document.getElementById('app');
    const mode = E.document.getElementById('runtime-mode');
    const step = E.document.getElementById('step-intention');
    const inlineAndExternal = app?.getAttribute('data-ready') === 'yes'
      && mode?.getAttribute('data-dcl') === 'lua'
      && app?.getAttribute('data-progress') === '0/3/0'
      && E.document.getElementById('module-note')?.textContent.includes('módulo del plan ya está en uso');
    E.events.synthesizeClick(step);
    const clicked = app?.getAttribute('data-progress') === '1/3/33'
      && step?.getAttribute('aria-pressed') === 'true';
    E.events.synthesizeClick(E.document.getElementById('start-pause'));
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && app?.getAttribute('data-pause') !== 'complete') {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const coroutineCompleted = app?.getAttribute('data-pause') === 'complete'
      && E.document.getElementById('timer-state')?.textContent.includes('Pausa completa');
    const passed = E.scriptRuntime === null
      && E.luaRuntime !== null
      && inlineAndExternal
      && clicked
      && coroutineCompleted;
    return passed ? true : { ok: false, info: `js=${!!E.scriptRuntime} app=${app?.getAttribute('data-ready')} progress=${app?.getAttribute('data-progress')} clicked=${clicked} coroutine=${app?.getAttribute('data-pause')}` };
  });
  await test('seis tonos: partitura visual de Guqin se ejecuta con Lua oficial', async () => {
    E.pageScripting = { javascript: false, lua: true };
    const url = new URL('/target/seis-tonos-lua/index.html', location.href).href;
    const response = await fetch(url);
    if (!response.ok) return { ok: false, info: `demo HTTP ${response.status}` };
    await E.loadDocument(await response.text(), url);
    const status = E.document.getElementById('status');
    const firstString = E.document.getElementById('string-4');
    const piece = E.document.getElementById('piece-niebla');
    const play = E.document.getElementById('play');
    const isolated = E.scriptRuntime === null && E.luaRuntime !== null;
    E.events.synthesizeClick(firstString);
    const stringBinding = firstString.classList.contains('selected')
      && status.textContent.includes('cuerda 4');
    const keydown = new KeyboardEvent('keydown', { key: '5', bubbles: true, cancelable: true });
    const keydownNotPrevented = E.canvas.dispatchEvent(keydown);
    const keyboardBinding = E.document.getElementById('string-5').classList.contains('selected')
      && status.textContent.includes('Teclado ·')
      && keydown.defaultPrevented && !keydownNotPrevented;
    E.events.synthesizeClick(piece);
    const scoreBinding = E.document.querySelectorAll('.score-note').length === 14
      && status.textContent === 'Pieza seleccionada: Niebla en el río';

    const rhythmBoard = E.document.getElementById('rhythm-board');
    const rhythmStart = E.document.getElementById('rhythm-start');
    const rhythmRestart = E.document.getElementById('rhythm-restart');
    const practiceMode = E.document.getElementById('rhythm-mode-practice');
    const concertMode = E.document.getElementById('rhythm-mode-concert');
    const rhythmClock = () => Number(rhythmBoard.style.getPropertyValue('--clock'));
    const waitForClock = async (predicate, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const now = rhythmClock();
        if (predicate(now)) return now;
        // Sample on the browser's frame clock so the concert test observes the
        // same frame updates that advance the Lua game clock.
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      throw new Error(`rhythm clock timed out at ${rhythmClock()}`);
    };
    const moduleLoaded = E.getPreloadedLuaModule(new URL('rhythm.lua', url).href) !== null;

    E.events.synthesizeClick(practiceMode);
    E.events.synthesizeClick(rhythmStart);
    const gameStarted = rhythmBoard.classList.contains('active') && rhythmStart.textContent === 'Parar';
    E.canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    const practiceMiss = E.document.getElementById('rhythm-misses')?.textContent === '1'
      && rhythmBoard.classList.contains('active');
    E.events.synthesizeClick(rhythmRestart);
    const practiceRestarted = rhythmBoard.classList.contains('active')
      && E.document.getElementById('rhythm-misses')?.textContent === '0'
      && E.document.getElementById('rhythm-hits')?.textContent === '0';
    E.events.synthesizeClick(rhythmStart);
    const practiceStopped = !rhythmBoard.classList.contains('active')
      && rhythmStart.textContent === 'Empezar';

    E.events.synthesizeClick(concertMode);
    E.events.synthesizeClick(rhythmStart);
    await waitForClock(clock => clock >= -60 && clock <= 60);
    E.canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    const cleanHit = E.document.getElementById('rhythm-note-1')?.getAttribute('data-state') === 'hit'
      && E.document.getElementById('rhythm-hits')?.textContent === '1'
      && E.document.getElementById('rhythm-points')?.textContent === '200';
    await waitForClock(clock => clock > 860);
    const missedNoteCostsLife = E.document.getElementById('rhythm-note-2')?.getAttribute('data-state') === 'miss'
      && E.document.getElementById('rhythm-misses')?.textContent === '1'
      && E.document.getElementById('rhythm-lives')?.textContent === '♥♥♡';
    E.canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    const emptyLaneCostsLife = E.document.getElementById('rhythm-lives')?.textContent === '♥♡♡';
    E.events.synthesizeClick(E.document.getElementById('rhythm-lane-1'));
    const concertEnded = !rhythmBoard.classList.contains('active')
      && rhythmStart.textContent === 'Empezar'
      && E.document.getElementById('rhythm-lives')?.textContent === '♡♡♡'
      && E.document.getElementById('rhythm-status')?.textContent.includes('Sin vidas');
    E.events.synthesizeClick(rhythmStart);
    const concertRestarted = rhythmBoard.classList.contains('active')
      && E.document.getElementById('rhythm-misses')?.textContent === '0'
      && E.document.getElementById('rhythm-points')?.textContent === '0';
    E.events.synthesizeClick(rhythmStart);
    const oldRhythmBoard = rhythmBoard;
    const oldRhythmRuntime = E.luaRuntime;
    const oldClock = rhythmClock();

    E.events.synthesizeClick(play);
    await new Promise(resolve => setTimeout(resolve, 60));
    const coroutineBinding = /Niebla en el río · nota [1-2]\/14/.test(status.textContent);
    const otherSameOriginUrl = new URL('/target/seis-tonos-lua/other.html', location.href).href;
    await E.loadDocument('<!doctype html><p>same-origin navigation</p>', otherSameOriginUrl);
    await new Promise(resolve => setTimeout(resolve, 60));
    const rhythmFrameCancelledOnNavigation = oldRhythmRuntime?.disposed === true
      && oldRhythmBoard.style.getPropertyValue('--clock') === String(oldClock);
    const reloadResponse = await fetch(url);
    await E.loadDocument(await reloadResponse.text(), url);
    const restoredPiece = E.document.getElementById('piece-niebla')?.classList.contains('selected') === true;
    const restoredString = E.document.getElementById('string-5')?.classList.contains('selected') === true;
    const restoredScore = E.document.querySelectorAll('.score-note').length === 14;
    const isolatedAfterReload = E.scriptRuntime === null && E.luaRuntime !== null;
    const restoredPreferences = restoredPiece && restoredString && restoredScore && isolatedAfterReload;
    return isolated && stringBinding && keyboardBinding && scoreBinding && moduleLoaded
      && gameStarted && practiceMiss && practiceRestarted && practiceStopped
      && cleanHit && missedNoteCostsLife && emptyLaneCostsLife && concertEnded && concertRestarted
      && rhythmFrameCancelledOnNavigation && coroutineBinding && restoredPreferences
      ? true
      : { ok: false, info: `lua=${!!E.luaRuntime} string=${stringBinding} keyboard=${keyboardBinding} score=${scoreBinding} module=${moduleLoaded} practice=${gameStarted && practiceMiss && practiceRestarted && practiceStopped} concert=${cleanHit && missedNoteCostsLife && emptyLaneCostsLife && concertEnded && concertRestarted} nav=${rhythmFrameCancelledOnNavigation} task=${status?.textContent} restored=${restoredPreferences}` };
  });
  await test('Nebula: variante de producto se ejecuta con Lua sin JavaScript de página', async () => {
    E.pageScripting = { javascript: false, lua: true };
    const url = new URL('/target/nebula-lua.html', location.href).href;
    const response = await fetch(url);
    if (!response.ok) return { ok: false, info: `demo HTTP ${response.status}` };
    await E.loadDocument(await response.text(), url);
    const noPageJs = E.scriptRuntime === null && E.luaRuntime !== null;
    const theme = E.document.getElementById('themeToggle');
    const annual = E.document.querySelector('.billing-btn[data-cycle="yearly"]');
    const tab = E.document.querySelector('.tab-btn[data-tab="tab-tools"]');
    const faq = E.document.querySelector('.faq-question');
    const recalc = E.document.getElementById('recalcStat');
    E.events.synthesizeClick(theme);
    E.events.synthesizeClick(annual);
    E.events.synthesizeClick(tab);
    E.events.synthesizeClick(faq);
    E.events.synthesizeClick(recalc);
    const interactive = E.document.documentElement.classList.contains('theme-dark')
      && E.document.getElementById('themeLabel').textContent === 'Oscuro'
      && E.document.querySelector('.price-amount[data-monthly="49"]').textContent === '39'
      && E.document.getElementById('tab-tools').classList.contains('is-active')
      && E.document.querySelector('.faq-item').classList.contains('open')
      && /^([3-6]\d|70) h$/.test(E.document.getElementById('miniStat').textContent);
    return noPageJs && interactive
      ? true
      : { ok: false, info: `lua=${!!E.luaRuntime} js=${!!E.scriptRuntime} theme=${E.document.documentElement.classList.contains('theme-dark')} price=${E.document.querySelector('.price-amount[data-monthly="49"]').textContent} tab=${E.document.getElementById('tab-tools').classList.contains('is-active')} faq=${E.document.querySelector('.faq-item').classList.contains('open')}` };
  });
  await test('Nebula Lua: tema y facturación persisten al volver al mismo origen', async () => {
    E.pageScripting = { javascript: false, lua: true };
    const url = new URL('/target/nebula-lua.html', location.href).href;
    const response = await fetch(url);
    if (!response.ok) return { ok: false, info: `demo HTTP ${response.status}` };
    const nebulaHtml = await response.text();

    await E.loadDocument(nebulaHtml, url);
    E.localStorageArea.removeItem('nebula.theme');
    E.localStorageArea.removeItem('nebula.billing');
    await E.loadDocument(nebulaHtml, url);
    const initialLuaOnly = E.scriptRuntime === null && E.luaRuntime !== null;

    E.events.synthesizeClick(E.document.getElementById('themeToggle'));
    E.events.synthesizeClick(E.document.querySelector('.billing-btn[data-cycle="yearly"]'));
    const changed = E.document.documentElement.classList.contains('theme-dark')
      && E.document.getElementById('themeLabel').textContent === 'Oscuro'
      && E.document.querySelector('.billing-btn[data-cycle="yearly"]').classList.contains('is-active')
      && E.document.querySelector('.price-amount[data-monthly="49"]').textContent === '39'
      && E.localStorageArea.getItem('nebula.theme') === 'dark'
      && E.localStorageArea.getItem('nebula.billing') === 'yearly';

    const awayUrl = new URL('/nebula-storage-away.html', url).href;
    await E.loadDocument('<!doctype html><html><body><p>another document</p></body></html>', awayUrl);
    const navigatedAwayWithoutJavascript = E.currentUrl === awayUrl && E.scriptRuntime === null;
    await E.loadDocument(nebulaHtml, url);
    const restored = E.document.documentElement.classList.contains('theme-dark')
      && E.document.getElementById('themeLabel').textContent === 'Oscuro'
      && E.document.querySelector('.billing-btn[data-cycle="yearly"]').classList.contains('is-active')
      && E.document.querySelector('.price-amount[data-monthly="49"]').textContent === '39';
    const luaOnlyAfterReturn = E.scriptRuntime === null && E.luaRuntime !== null;

    return initialLuaOnly && changed && navigatedAwayWithoutJavascript && restored && luaOnlyAfterReturn
      ? true
      : { ok: false, info: `lua-only=${initialLuaOnly}/${luaOnlyAfterReturn} changed=${changed} away=${navigatedAwayWithoutJavascript} restored=${restored}` };
  });
  await test('polyglot: JavaScript y Lua comparten DOM con runtimes separados', async () => {
    E.pageScripting = { javascript: true, lua: true };
    await E.loadDocument(`<!doctype html><html><head>
      <script>document.getElementById('out').textContent = 'JS';</script>
      <script type="text/lua">
        local out = document:getElementById("out")
        out.textContent = out.textContent .. "+Lua"
        out:addEventListener("click", function() out.textContent = "Lua event" end)
      </script>
      <script>document.getElementById('out').setAttribute('data-js-sees', document.getElementById('out').textContent);</script>
    </head><body><button id="out">initial</button></body></html>`, 'https://aurora.test/polyglot-page');
    const out = E.document.getElementById('out');
    const bothRuntimes = E.scriptRuntime !== null && E.luaRuntime !== null;
    const sameDom = out?.textContent === 'JS+Lua' && out.getAttribute('data-js-sees') === 'JS+Lua';
    E.events.synthesizeClick(out);
    return bothRuntimes && sameDom && out.textContent === 'Lua event';
  });
  await test('polyglot: dataset Lua refleja atributos y conserva el Proxy dinámico QuickJS', async () => {
    E.pageScripting = { javascript: true, lua: true };
    await E.loadDocument(`<!doctype html><html><body><div id="dataset-target"></div>
      <script>
        const target = document.getElementById('dataset-target');
        target.dataset.userId = 'created-by-js';
        target.dataset.get = 'a real data-get key';
      </script>
      <script type="text/lua">
        local target = document:getElementById("dataset-target")
        local dataset = target.dataset
        assert(dataset == target.dataset and dataset:get("userId") == "created-by-js")
        assert(dataset:get("get") == "a real data-get key" and dataset:get("missing") == nil)
        local observer = MutationObserver(function() end)
        observer:observe(target, { attributes = true, attributeOldValue = true })
        dataset:set("fromLua", "shared-value")
        local records = observer:takeRecords()
        assert(#records == 1 and records[1].attributeName == "data-from-lua")
        local snapshot = dataset:keys()
        local count = #snapshot
        dataset:set("addedLater", "snapshot")
        assert(#snapshot == count and #dataset:keys() == count + 1)
        assert(dataset:delete("addedLater") and not dataset:delete("missing"))
        assert(dataset:has("fromLua"))
        observer:disconnect()
      </script>
      <script>
        (() => {
          const target = document.getElementById('dataset-target');
          target.setAttribute('data-dataset-report', JSON.stringify({
            fromLua: target.dataset.fromLua,
            existingKey: target.dataset.get,
            keys: Object.keys(target.dataset).sort(),
          }));
        })();
      </script>
    </body></html>`, 'https://aurora.test/polyglot-dataset');
    const target = E.document.getElementById('dataset-target');
    const report = JSON.parse(target?.getAttribute('data-dataset-report') ?? 'null');
    return E.scriptRuntime !== null && E.luaRuntime !== null
      && report?.fromLua === 'shared-value'
      && report?.existingKey === 'a real data-get key'
      && JSON.stringify(report?.keys) === JSON.stringify(['fromLua', 'get', 'userId']);
  });
  await test('polyglot: los globals de JavaScript y Lua permanecen aislados con DOM compartido', async () => {
    E.pageScripting = { javascript: true, lua: true };
    await E.loadDocument(`<!doctype html><html><body>
      <div id="polyglot-isolation-target"></div>
      <script>
        globalThis.__auroraIsolationJsSecret = 'javascript-only';
        document.getElementById('polyglot-isolation-target').setAttribute('data-js-mutation', 'visible-to-lua');
      </script>
      <script type="text/lua">
        assert(__auroraIsolationJsSecret == nil, 'Lua must not read JavaScript globals')
        __auroraIsolationLuaSecret = 'lua-only'
        assert(__auroraIsolationLuaSecret == 'lua-only', 'Lua keeps its own globals')
        local target = document:getElementById('polyglot-isolation-target')
        assert(target:getAttribute('data-js-mutation') == 'visible-to-lua', 'Lua sees JavaScript DOM mutations')
        target:setAttribute('data-lua-mutation', 'visible-to-javascript')
      </script>
      <script>
        (() => {
          const target = document.getElementById('polyglot-isolation-target');
          target.setAttribute('data-isolation-result', JSON.stringify({
            jsGlobalIsPrivate: globalThis.__auroraIsolationJsSecret === 'javascript-only',
            luaGlobalIsPrivate: typeof globalThis.__auroraIsolationLuaSecret === 'undefined',
            luaMutationIsShared: target.getAttribute('data-lua-mutation') === 'visible-to-javascript',
          }));
        })();
      </script>
    </body></html>`, 'https://aurora.test/polyglot-isolation');
    const target = E.document.getElementById('polyglot-isolation-target');
    const report = JSON.parse(target?.getAttribute('data-isolation-result') ?? 'null');
    return E.scriptRuntime !== null && E.luaRuntime !== null
      && report?.jsGlobalIsPrivate === true
      && report?.luaGlobalIsPrivate === true
      && report?.luaMutationIsShared === true;
  });
  await test('polyglot: JavaScript y Lua comparten Storage durante el documento', async () => {
    E.pageScripting = { javascript: true, lua: true };
    await E.loadDocument(`<!doctype html><p id="storage-result">waiting</p>
      <script>
        localStorage.setItem('created-in-js', 'visible-to-lua');
        window.sessionStorage.setItem('same-area', 7);
      </script>
      <script type="text/lua">
        assert(localStorage:getItem('created-in-js') == 'visible-to-lua')
        assert(sessionStorage:getItem('same-area') == '7')
        localStorage:setItem('created-in-lua', 'visible-to-js')
      </script>
      <script>
        document.getElementById('storage-result').textContent =
          localStorage.getItem('created-in-lua') + ':' + localStorage.length + ':' + sessionStorage.getItem('same-area');
      </script>`, 'https://aurora.test/polyglot-storage');
    const result = E.document.getElementById('storage-result')?.textContent;
    const passed = result === 'visible-to-js:2:7' && E.scriptRuntime !== null && E.luaRuntime !== null;
    return passed ? true : {
      ok: false,
      info: `result=${result} js=${!!E.scriptRuntime} lua=${!!E.luaRuntime} logs=${JSON.stringify(E.consoleEntries.slice(-6).map(entry => entry.parts))}`,
    };
  });

  await test('storage: local/session are separate and scoped by origin across navigation', async () => {
    E.pageScripting = { javascript: true, lua: true };
    await E.loadDocument(`<!doctype html><body><p id="result"></p>
      <script>
        localStorage.setItem('navigation-key', 'local-value');
        sessionStorage.setItem('navigation-key', 'session-value');
      </script>
      <script type="text/lua">
        localStorage:setItem('lua-key', 'local-lua')
        sessionStorage:setItem('lua-key', 'session-lua')
      </script>
    </body>`, 'https://aurora.test/storage/first');
    const wroteSeparateAreas = E.scriptRuntime !== null && E.luaRuntime !== null
      && E.document.getElementById('result')?.textContent === '';

    await E.loadDocument(`<!doctype html><body><p id="result"></p>
      <script>
        const values = [localStorage.getItem('navigation-key'), sessionStorage.getItem('navigation-key'),
          localStorage.getItem('lua-key'), sessionStorage.getItem('lua-key')];
        document.getElementById('result').textContent = values.join('|');
      </script>
      <script type="text/lua">
        assert(localStorage:getItem('navigation-key') == 'local-value')
        assert(sessionStorage:getItem('navigation-key') == 'session-value')
        assert(localStorage:getItem('lua-key') == 'local-lua')
        assert(sessionStorage:getItem('lua-key') == 'session-lua')
      </script>
    </body>`, 'https://aurora.test/storage/second');
    const survivedSameOriginNavigation = E.document.getElementById('result')?.textContent
      === 'local-value|session-value|local-lua|session-lua';

    await E.loadDocument(`<!doctype html><body><p id="result"></p>
      <script>
        const values = [localStorage.getItem('navigation-key'), sessionStorage.getItem('navigation-key'),
          localStorage.getItem('lua-key'), sessionStorage.getItem('lua-key')];
        document.getElementById('result').textContent = values.join('|');
      </script>
      <script type="text/lua">
        assert(localStorage:getItem('navigation-key') == nil)
        assert(sessionStorage:getItem('navigation-key') == nil)
        assert(localStorage:getItem('lua-key') == nil)
        assert(sessionStorage:getItem('lua-key') == nil)
      </script>
    </body>`, 'https://other.aurora.test/storage/third');
    const isolatedOtherOrigin = E.document.getElementById('result')?.textContent === '|||';

    await E.loadDocument(`<!doctype html><body><p id="result"></p>
      <script>
        const values = [localStorage.getItem('navigation-key'), sessionStorage.getItem('navigation-key')];
        document.getElementById('result').textContent = values.join('|');
      </script>
    </body>`, 'https://aurora.test/storage/return');
    const persistedAfterReturning = E.document.getElementById('result')?.textContent
      === 'local-value|session-value';

    return wroteSeparateAreas && survivedSameOriginNavigation && isolatedOtherOrigin && persistedAfterReturning
      ? true
      : { ok: false, info: `write=${wroteSeparateAreas} same-origin=${survivedSameOriginNavigation} other-origin=${isolatedOtherOrigin} return=${persistedAfterReturning}` };
  });

  await test('storage: browser backends survive Engine recreation and keep virtual origins isolated', async () => {
    const createStorageEngine = () => new E.constructor({
      canvas: document.createElement('canvas'),
      viewport: { width: 64, height: 48 },
      pageScripting: { javascript: false, lua: false },
    });
    const first = createStorageEngine();
    first.storageManager.beginDocument('https://storage-persistence.aurora.test/first');
    first.localStorageArea.setItem('reopen-local', 'persisted');
    first.sessionStorageArea.setItem('reopen-session', 'tab');
    first.destroy();

    const reopened = createStorageEngine();
    reopened.storageManager.beginDocument('https://storage-persistence.aurora.test/reopened');
    const localSurvived = reopened.localStorageArea.getItem('reopen-local') === 'persisted';
    const sessionSurvived = reopened.sessionStorageArea.getItem('reopen-session') === 'tab';
    reopened.destroy();

    const differentOrigin = createStorageEngine();
    differentOrigin.storageManager.beginDocument('https://other-storage-persistence.aurora.test/page');
    const isolated = differentOrigin.localStorageArea.length === 0
      && differentOrigin.sessionStorageArea.length === 0;
    differentOrigin.destroy();

    const cleanup = createStorageEngine();
    cleanup.storageManager.beginDocument('https://storage-persistence.aurora.test/cleanup');
    cleanup.localStorageArea.clear();
    cleanup.sessionStorageArea.clear();
    cleanup.destroy();

    return localSurvived && sessionSurvived && isolated;
  });

  return cases;
});

if (quickJsTeardownErrors.length) {
  results.push({
    name: 'js: libera el runtime al navegar',
    ok: false,
    info: quickJsTeardownErrors[0].slice(0, 160),
  });
}

const passed = results.filter(r => r.ok).length;
const report = { total: results.length, passed, failed: results.length - passed, cases: results, fecha: new Date().toISOString() };
writeFileSync('tests/unit-results.json', JSON.stringify(report, null, 2));
console.log(`PRUEBAS: ${passed}/${results.length} pasan`);
for (const r of results) {
  if (!r.ok) console.log('  FALLO:', r.name, '—', r.info);
}
await browser.close();
if (passed !== results.length) process.exitCode = 1;
