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

// ------------------------------------------------------------------
// 11. WheelEvent: despacho compartido y scroll por defecto cancelable
// ------------------------------------------------------------------
{
  const wheel = await page.evaluate(async () => {
    const e = window.__ENGINE__;
    e.setRootScroll(0, 0);
    const probe = e.document.createElement('div');
    probe.id = 'wheel-event-probe';
    probe.setAttribute('style', 'position:fixed;left:120px;top:120px;width:160px;height:100px;overflow:auto;z-index:2147483647;background:#fff');
    const content = e.document.createElement('div');
    content.setAttribute('style', 'height:700px;width:400px');
    probe.appendChild(content);
    content.id = 'wheel-event-content';
    e.document.body.appendChild(probe);
    e.invalidate('style');
    e.flushLayout();
    const box = probe._primaryBox;
    const clientX = box.x + 24;
    const clientY = box.y + 24;
    const scroll = e.rootScroll;
    const hit = e.input.hit({ clientX, clientY, docX: clientX + scroll.x, docY: clientY + scroll.y });

    e.scriptRuntime.evalScript(`
      globalThis.__wheelTargetEvents = [];
      globalThis.__wheelWindowEvents = [];
      globalThis.__wheelWindowCaptureEvents = [];
      globalThis.__wheelPropagationOrder = [];
      const target = document.getElementById('wheel-event-content');
      target.addEventListener('wheel', event => {
        globalThis.__wheelPropagationOrder.push('target');
        globalThis.__wheelTargetEvents.push([
          event.deltaX, event.deltaY, event.deltaMode,
          event.target === target, event.currentTarget === target, event.eventPhase,
        ]);
        if (event.deltaY === 19) event.preventDefault();
        if (event.deltaY === 30) event.stopPropagation();
      });
      window.addEventListener('wheel', event => {
        globalThis.__wheelPropagationOrder.push('bubble');
        globalThis.__wheelWindowEvents.push([
          event.deltaX, event.deltaY, event.deltaMode,
          event.target === target, event.currentTarget === window, event.eventPhase,
        ]);
      });
      window.addEventListener('wheel', event => {
        globalThis.__wheelPropagationOrder.push('capture');
        const path = event.composedPath();
        globalThis.__wheelWindowCaptureEvents.push([
          event.target === target, event.currentTarget === window, event.eventPhase,
          path[0] === target, path[path.length - 1] === window,
        ]);
      }, true);
    `);
    const luaReady = await e.runLuaScript(`
      local probe = document:getElementById('wheel-event-probe')
      local target = document:getElementById('wheel-event-content')
      local targetCount, windowCount = 0, 0
      local windowCaptureCount = 0
      local propagationOrder = {}
      target:addEventListener('wheel', function(event)
        table.insert(propagationOrder, 'target')
        targetCount = targetCount + 1
        probe:setAttribute('data-lua-wheel-target', tostring(targetCount) .. '|'
          .. tostring(event.target == target) .. '|' .. tostring(event.currentTarget == target) .. '|'
          .. tostring(event.deltaX) .. '|' .. tostring(event.deltaY) .. '|' .. tostring(event.deltaMode))
        if event.deltaY == 20 then event:preventDefault() end
      end)
      window:addEventListener('wheel', function(event)
        windowCount = windowCount + 1
        table.insert(propagationOrder, 'bubble')
        probe:setAttribute('data-lua-wheel-window', tostring(windowCount) .. '|'
          .. tostring(event.target == target) .. '|' .. tostring(event.currentTarget == window) .. '|'
          .. tostring(event.deltaX) .. '|' .. tostring(event.deltaY) .. '|' .. tostring(event.deltaMode)
          .. '|' .. tostring(event.eventPhase))
        if windowCount == 1 then
          probe:setAttribute('data-lua-wheel-order', table.concat(propagationOrder, '|'))
        end
      end)
      window:addEventListener('wheel', function(event)
        windowCaptureCount = windowCaptureCount + 1
        table.insert(propagationOrder, 'capture')
        local path = event:composedPath()
        probe:setAttribute('data-lua-wheel-capture', tostring(windowCaptureCount) .. '|'
          .. tostring(event.target == target) .. '|' .. tostring(event.currentTarget == window) .. '|'
          .. tostring(event.eventPhase) .. '|' .. tostring(path[1] == target) .. '|'
          .. tostring(path[#path] == window))
      end, true)
    `, 'wheel-events.lua');

    const canvasRect = e.canvas.getBoundingClientRect();
    const dispatch = (deltaX, deltaY, deltaMode) => {
      const event = new WheelEvent('wheel', {
        bubbles: true, cancelable: true,
        clientX: canvasRect.left + clientX, clientY: canvasRect.top + clientY,
        deltaX, deltaY, deltaMode,
      });
      e.canvas.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const hostPrevented = [];
    hostPrevented.push(dispatch(1.5, 20, 0));
    const afterLuaCanceled = probe._scrollY ?? 0;
    hostPrevented.push(dispatch(0, 19, 0));
    const afterQuickJsCanceled = probe._scrollY ?? 0;
    hostPrevented.push(dispatch(0, 7, 0));
    const afterPixels = probe._scrollY ?? 0;
    e.setElementScroll(probe, 0, 0);
    hostPrevented.push(dispatch(0, 2, 1));
    const afterLines = probe._scrollY ?? 0;
    e.setElementScroll(probe, 0, 0);
    hostPrevented.push(dispatch(0, 1, 2));
    const afterPages = probe._scrollY ?? 0;
    e.setElementScroll(probe, 0, 0);
    hostPrevented.push(dispatch(0, 30, 0));
    const afterStoppedPropagation = probe._scrollY ?? 0;
    const targetEvents = JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(globalThis.__wheelTargetEvents)'));
    const windowEvents = JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(globalThis.__wheelWindowEvents)'));
    const windowCaptureEvents = JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(globalThis.__wheelWindowCaptureEvents)'));
    const propagationOrder = JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(globalThis.__wheelPropagationOrder)'));
    const luaTarget = probe.getAttribute('data-lua-wheel-target');
    const luaWindow = probe.getAttribute('data-lua-wheel-window');
    const luaWindowCapture = probe.getAttribute('data-lua-wheel-capture');
    const luaPropagationOrder = probe.getAttribute('data-lua-wheel-order');
    const hitProbe = hit?.element === content;
    probe.remove();
    e.invalidate('dom');
    e.setRootScroll(0, 0);
    return {
      luaReady, hitProbe, hostPrevented,
      afterLuaCanceled, afterQuickJsCanceled, afterPixels, afterLines, afterPages, afterStoppedPropagation,
      targetEvents, windowEvents, windowCaptureEvents, propagationOrder,
      luaTarget, luaWindow, luaWindowCapture, luaPropagationOrder,
    };
  });
  const targetEventsOkay = wheel.targetEvents?.length === 6 &&
    wheel.targetEvents[0].join('|') === '1.5|20|0|true|true|2' &&
    wheel.targetEvents[1].join('|') === '0|19|0|true|true|2' &&
    wheel.targetEvents[5].join('|') === '0|30|0|true|true|2';
  const windowEventsOkay = wheel.windowEvents?.length === 5 &&
    wheel.windowEvents[0].join('|') === '1.5|20|0|true|true|3' &&
    wheel.windowEvents[4].join('|') === '0|1|2|true|true|3';
  const windowCaptureEventsOkay = wheel.windowCaptureEvents?.length === 6 &&
    wheel.windowCaptureEvents.every((event) => event.join('|') === 'true|true|1|true|true');
  const windowPropagationOrderOkay = wheel.propagationOrder?.slice(0, 3).join('|') === 'capture|target|bubble' &&
    wheel.luaPropagationOrder === 'capture|target|bubble';
  check('wheel: evento compartido y scroll cancelable', wheel.luaReady && wheel.hitProbe &&
    wheel.hostPrevented.length === 6 && wheel.hostPrevented.every(Boolean) &&
    wheel.afterLuaCanceled === 0 && wheel.afterQuickJsCanceled === 0 &&
    wheel.afterPixels === 7 && wheel.afterLines === 66 && wheel.afterPages === 100 && wheel.afterStoppedPropagation === 30 &&
    targetEventsOkay && windowEventsOkay && windowCaptureEventsOkay && windowPropagationOrderOkay &&
    wheel.luaTarget?.startsWith('6|true|true|0|30|0') &&
    wheel.luaWindow?.startsWith('5|true|true|0|1|2|3') &&
    wheel.luaWindowCapture?.startsWith('6|true|true|1|true|true'), JSON.stringify(wheel));
}

// ------------------------------------------------------------------
// 12. InputEvent: edición de texto y cancelación de keydown
// ------------------------------------------------------------------
{
  const textInput = await page.evaluate(async () => {
    const e = window.__ENGINE__;
    const input = e.document.createElement('input');
    input.id = 'input-event-probe';
    input.value = 'abc';
    input._caret = 3;
    input.setAttribute('style', 'position:fixed;left:20px;top:20px;width:160px;height:24px;z-index:2147483647');
    const textarea = e.document.createElement('textarea');
    textarea.id = 'input-event-textarea-probe';
    textarea.setAttribute('minlength', '4');
    textarea.value = 'xy';
    textarea._caret = 1;
    const minLengthForm = e.document.createElement('form');
    minLengthForm.id = 'min-length-form-probe';
    const minLengthInput = e.document.createElement('input');
    minLengthInput.id = 'min-length-input-probe';
    minLengthInput.type = 'text';
    minLengthInput.setAttribute('minlength', '3');
    minLengthInput.setAttribute('value', 'abc');
    minLengthForm.appendChild(minLengthInput);
    e.document.body.append(input, textarea, minLengthForm);
    e.invalidate('style');
    e.flushLayout();
    e.requestFocus(input);

    e.scriptRuntime.evalScript(`
      globalThis.__inputEventSamples = [];
      const input = document.getElementById('input-event-probe');
      const textarea = document.getElementById('input-event-textarea-probe');
      globalThis.__inputBeforeSamples = [];
      globalThis.__inputEventOrder = [];
      for (const [name, target] of [['input', input], ['textarea', textarea]]) {
        target.addEventListener('beforeinput', event => {
          globalThis.__inputBeforeSamples.push([
            name, event.data, event.inputType, event.cancelable,
            event.target === target, event.currentTarget === target, event.eventPhase,
          ]);
          globalThis.__inputEventOrder.push('beforeinput:' + name + ':' + event.inputType);
          if (event.data === 'R') event.preventDefault();
        });
        target.addEventListener('input', event => globalThis.__inputEventSamples.push([
          name, event.data, event.inputType, event.cancelable,
          event.target === target, event.currentTarget === target, event.eventPhase,
        ]));
        target.addEventListener('input', event => {
          globalThis.__inputEventOrder.push('input:' + name + ':' + event.inputType);
        });
      }
      input.addEventListener('keydown', event => {
        if (event.key === 'Q') event.preventDefault();
      });
    `);
    const luaReady = await e.runLuaScript(`
      local input = document:getElementById('input-event-probe')
      local textarea = document:getElementById('input-event-textarea-probe')
      local inputCount, deletionCount = 0, 0
      input:addEventListener('beforeinput', function(event)
        if event.data == 'L' then
          event:preventDefault()
          input:setAttribute('data-lua-beforeinput-canceled', tostring(event.defaultPrevented))
        end
      end)
      input:addEventListener('input', function(event)
        inputCount = inputCount + 1
        if event.inputType:sub(1, 6) == 'delete' and event.data == nil then
          deletionCount = deletionCount + 1
        end
        input:setAttribute('data-lua-input-summary', tostring(inputCount) .. '|'
          .. event.inputType .. '|' .. tostring(event.data) .. '|' .. tostring(deletionCount))
      end)
      textarea:addEventListener('input', function(event)
        textarea:setAttribute('data-lua-textarea-summary', event.inputType .. '|'
          .. tostring(event.data == '\\n') .. '|' .. tostring(textarea.validity.tooShort))
      end)
    `, 'input-event-editing.lua');

    const dispatchKey = key => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      e.canvas.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const hostPrevented = [];
    hostPrevented.push(dispatchKey('Backspace'));
    const afterBackspace = input.value;
    input._caret = 1;
    hostPrevented.push(dispatchKey('Delete'));
    const afterDelete = input.value;
    input._caret = 1;
    hostPrevented.push(dispatchKey('Z'));
    const afterInsert = input.value;
    e.requestFocus(textarea);
    textarea._caret = 1;
    hostPrevented.push(dispatchKey('Enter'));
    const afterLineBreak = textarea.value;
    e.requestFocus(input);
    input._caret = 2;
    hostPrevented.push(dispatchKey('Q'));
    const afterCanceledKeydown = input.value;
    hostPrevented.push(dispatchKey('R'));
    const afterCanceledQuickJsBeforeInput = input.value;
    hostPrevented.push(dispatchKey('L'));
    const afterCanceledLuaBeforeInput = input.value;
    const tooShortBeforeEdit = JSON.parse(e.scriptRuntime.evalScript(
      'JSON.stringify([document.getElementById("min-length-input-probe").minLength,' +
      'document.getElementById("min-length-input-probe").validity.tooShort])'));
    const luaProgrammaticShortValue = await e.runLuaScript(`
      local input = document:getElementById('min-length-input-probe')
      input.value = 'ab'
      assert(input.minLength == 3 and not input.validity.tooShort,
        'script-set values below minlength do not set tooShort')
    `, 'minlength-programmatic-value.lua');
    const afterLuaShortValue = JSON.parse(e.scriptRuntime.evalScript(
      'JSON.stringify([document.getElementById("min-length-input-probe").value,' +
      'document.getElementById("min-length-input-probe").validity.tooShort])'));
    minLengthInput.value = 'abc';
    e.requestFocus(minLengthInput);
    minLengthInput._caret = 3;
    dispatchKey('Backspace');
    minLengthInput.setAttribute('maxlength', '1');
    const afterUserShortValue = JSON.parse(e.scriptRuntime.evalScript(
      'JSON.stringify([document.getElementById("min-length-input-probe").value,' +
      'document.getElementById("min-length-input-probe").validity.tooShort,' +
      'document.getElementById("min-length-input-probe").validity.tooLong])'));
    const luaUserShortValue = await e.runLuaScript(`
      local input = document:getElementById('min-length-input-probe')
      assert(input.value == 'ab' and input.validity.tooShort and input.validity.tooLong,
        'user-edited input exposes tooShort and tooLong to Lua')
    `, 'minlength-user-value.lua');
    const luaClearedUserShortValue = await e.runLuaScript(`
      local input = document:getElementById('min-length-input-probe')
      input.value = 'ab'
      assert(not input.validity.tooShort and not input.validity.tooLong,
        'a script assignment clears user-edited length validation state')
    `, 'minlength-script-reset.lua');
    const afterScriptShortValue = JSON.parse(e.scriptRuntime.evalScript(
      'JSON.stringify([document.getElementById("min-length-input-probe").validity.tooShort,' +
      'document.getElementById("min-length-input-probe").validity.tooLong])'));
    minLengthInput.value = 'abc';
    minLengthInput._caret = 3;
    dispatchKey('Backspace');
    e.scriptRuntime.evalScript('document.getElementById("min-length-form-probe").reset()');
    const afterFormReset = JSON.parse(e.scriptRuntime.evalScript(
      'JSON.stringify([document.getElementById("min-length-input-probe").value,' +
      'document.getElementById("min-length-input-probe").validity.tooShort,' +
      'document.getElementById("min-length-input-probe").validity.tooLong])'));
    const samples = JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(globalThis.__inputEventSamples)'));
    const beforeSamples = JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(globalThis.__inputBeforeSamples)'));
    const eventOrder = JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(globalThis.__inputEventOrder)'));
    const luaInputSummary = input.getAttribute('data-lua-input-summary');
    const luaTextareaSummary = textarea.getAttribute('data-lua-textarea-summary');
    const textareaTooShortAfterUserEdit = textarea.validity.tooShort;
    const luaBeforeInputCanceled = input.getAttribute('data-lua-beforeinput-canceled');
    e.requestFocus(null);
    input.remove();
    textarea.remove();
    minLengthForm.remove();
    e.invalidate('dom');
    return {
      luaReady, hostPrevented, afterBackspace, afterDelete, afterInsert,
      afterLineBreak, afterCanceledKeydown, afterCanceledQuickJsBeforeInput,
      afterCanceledLuaBeforeInput, samples, beforeSamples, eventOrder,
      luaInputSummary, luaTextareaSummary, luaBeforeInputCanceled,
      textareaTooShortAfterUserEdit,
      tooShortBeforeEdit, luaProgrammaticShortValue, afterLuaShortValue,
      afterUserShortValue, luaUserShortValue, luaClearedUserShortValue,
      afterScriptShortValue, afterFormReset,
    };
  });
  const metadataOkay = textInput.samples?.length === 4 &&
    textInput.samples[0].join('|') === 'input||deleteContentBackward|false|true|true|2' &&
    textInput.samples[1].join('|') === 'input||deleteContentForward|false|true|true|2' &&
    textInput.samples[2].join('|') === 'input|Z|insertText|false|true|true|2' &&
    textInput.samples[3].join('|') === 'textarea|\n|insertLineBreak|false|true|true|2';
  const beforeInputMetadataOkay = textInput.beforeSamples?.length === 6 &&
    textInput.beforeSamples[0].join('|') === 'input||deleteContentBackward|true|true|true|2' &&
    textInput.beforeSamples[1].join('|') === 'input||deleteContentForward|true|true|true|2' &&
    textInput.beforeSamples[2].join('|') === 'input|Z|insertText|true|true|true|2' &&
    textInput.beforeSamples[3].join('|') === 'textarea|\n|insertLineBreak|true|true|true|2' &&
    textInput.beforeSamples[4].join('|') === 'input|R|insertText|true|true|true|2' &&
    textInput.beforeSamples[5].join('|') === 'input|L|insertText|true|true|true|2';
  const eventOrderOkay = textInput.eventOrder?.join('|') === [
    'beforeinput:input:deleteContentBackward', 'input:input:deleteContentBackward',
    'beforeinput:input:deleteContentForward', 'input:input:deleteContentForward',
    'beforeinput:input:insertText', 'input:input:insertText',
    'beforeinput:textarea:insertLineBreak', 'input:textarea:insertLineBreak',
    'beforeinput:input:insertText', 'beforeinput:input:insertText',
  ].join('|');
  check('input: InputEvent, beforeinput cancelable y edición', textInput.luaReady &&
    textInput.hostPrevented.length === 7 && textInput.hostPrevented.every(Boolean) &&
    textInput.afterBackspace === 'ab' && textInput.afterDelete === 'a' && textInput.afterInsert === 'aZ' &&
    textInput.afterLineBreak === 'x\ny' && textInput.afterCanceledKeydown === 'aZ' &&
    textInput.afterCanceledQuickJsBeforeInput === 'aZ' && textInput.afterCanceledLuaBeforeInput === 'aZ' &&
    metadataOkay && beforeInputMetadataOkay && eventOrderOkay &&
    textInput.luaInputSummary === '3|insertText|Z|2' && textInput.luaTextareaSummary === 'insertLineBreak|true|true' &&
    textInput.textareaTooShortAfterUserEdit === true &&
    textInput.luaBeforeInputCanceled === 'true',
    JSON.stringify(textInput));
  check('validity: minlength distingue edición de usuario y valor de script',
    textInput.tooShortBeforeEdit?.join('|') === '3|false' && textInput.luaProgrammaticShortValue &&
    textInput.afterLuaShortValue?.join('|') === 'ab|false' &&
    textInput.afterUserShortValue?.join('|') === 'ab|true|true' && textInput.luaUserShortValue &&
    textInput.luaClearedUserShortValue && textInput.afterScriptShortValue?.join('|') === 'false|false' &&
    textInput.afterFormReset?.join('|') === 'abc|false|false', JSON.stringify(textInput));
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
