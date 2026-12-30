// Interfaz del renderizador Aurora (Página A).
// Sin framework: DOM nativo + el motor de src/engine. El canvas es la
// superficie de pintura; los paneles son vistas del estado del motor.

import { RenderEngine } from '../engine/engine';
import { parseStylesheet } from '../engine/css/parser';
import { isValidDeclarationValue } from '../engine/css/styledecl';

interface ConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error';
  parts: any[];
  source: 'page' | 'engine';
  time: number;
}

const VIEWPORT_PRESETS = [
  { label: 'Escritorio 1440×900', w: 1440, h: 900 },
  { label: 'Escritorio 1280×800', w: 1280, h: 800 },
  { label: 'Laptop 1024×768', w: 1024, h: 768 },
  { label: 'Tablet 768×1024', w: 768, h: 1024 },
  { label: 'Móvil 375×812', w: 375, h: 812 },
  { label: 'Móvil 414×896', w: 414, h: 896 },
];

const $ = <T extends HTMLElement = HTMLElement>(selector: string): T =>
  document.querySelector(selector) as T;

const canvas = $<HTMLCanvasElement>('#document-canvas');
const isPlayground = document.body.dataset.auroraPlayground === 'true';
const statusEl = $('#status');
const consoleOutput = $('#console-output');
const consoleCount = $('#console-count');
const domTreeEl = $('#dom-tree');
const stylesOutput = $('#styles-output');
const loadingLayer = $('#loading-layer');
const inspectButton = $<HTMLButtonElement>('#inspect-button');
const stageCaption = $('#stage-caption');
const panel = $('.panel');
const viewportWidth = $<HTMLInputElement>('#viewport-width');
const viewportHeight = $<HTMLInputElement>('#viewport-height');
const viewportPreset = $<HTMLSelectElement>('#viewport-preset');
const documentUrl = $<HTMLInputElement>('#document-url');

const announce = (message: string) => { $('#aria-live').textContent = message; };
const fmtPx = (n: number) => `${Math.round(n * 10) / 10}px`;
const safeJson = (v: any) => {
  try { return JSON.stringify(v); } catch { return String(v); }
};

// ---------------------------------------------------------------------------
// Estado de la interfaz
// ---------------------------------------------------------------------------
let engine: RenderEngine | null = null;
let selectedUid: number | null = null;
let inspect = false;
const expanded = new Set<number>([1, 2, 3]);
const selectedPath = new Set<number>();
const entries: ConsoleEntry[] = [];
let currentTab: 'console' | 'elements' | 'styles' = 'console';

function setStatus(text: string) { statusEl.textContent = text; }

function setLoading(loading: boolean, message = 'Analizando documento…') {
  loadingLayer.hidden = !loading;
  const p = loadingLayer.querySelector('p');
  if (p) p.textContent = message;
}

// ---------------------------------------------------------------------------
// Consola
// ---------------------------------------------------------------------------
function appendPlaygroundError(container: HTMLElement, raw: string) {
  const lines = raw.split(/\r?\n/);
  const first = lines[0];
  const tag = first.match(/^\[([^\]]+)\]\s*/);
  const source = tag?.[1] ?? '';
  const body = tag ? first.slice(tag[0].length) : first;
  const location = body.match(/^(?:.*?playground\.html|lua):(\d+):\s*(.*)$/i);
  const isLua = !!location || /^lua(?::|$)/i.test(source) || /playground\.html/i.test(source);
  const heading = document.createElement('div');
  heading.className = 'play-console-error-head';
  const title = document.createElement('strong');
  title.textContent = isLua ? (/^lua:/.test(source) ? `[${source}]` : '[lua]') : 'Error del motor';
  heading.append(title);
  container.append(heading);
  const lineLink = (lineNumber: number) => {
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'play-console-line-link';
    jump.textContent = `lua:${lineNumber}`;
    jump.title = `Ir a la línea ${lineNumber} en el editor Lua`;
    jump.addEventListener('click', () => (window as any).__auroraFocusLuaLine?.(lineNumber));
    return jump;
  };
  const message = document.createElement('div');
  message.className = 'play-console-error-message';
  if (location && Number.isSafeInteger(Number(location[1])) && Number(location[1]) > 0) {
    message.append(lineLink(Number(location[1])), document.createTextNode(`: ${location[2]}`));
  } else {
    message.textContent = body;
  }
  container.append(message);
  // Native luaL_traceback lists the actual VM frames, unlike Error.stack.
  // These frames begin with a tab. Stop at any host JS stack or duplicated error.
  const traceIndex = lines.findIndex(line => line === 'stack traceback:');
  if (isLua && traceIndex >= 0) {
    const trace = document.createElement('div');
    trace.className = 'play-console-lua-trace';
    const label = document.createElement('div');
    label.className = 'play-console-trace-label';
    label.textContent = 'Stack trace · Lua';
    trace.append(label);
    for (let i = traceIndex + 1; i < lines.length && /^\s+/.test(lines[i]); i++) {
      const frame = lines[i].trim();
      if (!frame || /^at\s/.test(frame)) break;
      if (/<aurora-/.test(frame)) continue;
      const row = document.createElement('div');
      row.className = 'play-console-trace-frame';
      const cleaned = frame.replace(/(?:[^\s<>]*\/)?playground\.html(?=:\d+)/gi, 'lua');
      const frameLocation = cleaned.match(/^lua:(\d+)(.*)$/);
      if (frameLocation && Number(frameLocation[1]) > 0) {
        row.append(lineLink(Number(frameLocation[1])), document.createTextNode(frameLocation[2]));
      } else row.textContent = cleaned;
      trace.append(row);
    }
    if (trace.childElementCount > 1) container.append(trace);
  }
  // Retain the complete original diagnostic for engine debugging only.
  const details = document.createElement('details');
  details.className = 'play-console-error-details';
  const summary = document.createElement('summary');
  summary.textContent = 'Detalles técnicos';
  const stack = document.createElement('pre');
  stack.textContent = raw;
  details.append(summary, stack);
  container.append(details);
}

function appendConsole(entry: ConsoleEntry) {
  entries.push(entry);
  if (entries.length > 400) entries.shift();
  const empty = consoleOutput.querySelector('.empty');
  if (empty) empty.remove();
  const line = document.createElement('div');
  line.className = `console-line ${entry.level}`;
  const time = document.createElement('span');
  time.className = 'console-time';
  time.textContent = new Date(entry.time).toLocaleTimeString('es', { hour12: false });
  const source = document.createElement('span');
  source.className = 'console-source';
  source.textContent = entry.source === 'engine' ? '⚙' : '›';
  const message = document.createElement('span');
  const raw = entry.parts.map((p) => (typeof p === 'object' ? safeJson(p) : String(p))).join(' ');
  if (isPlayground && entry.level === 'error') {
    message.className = 'play-console-error';
    appendPlaygroundError(message, raw);
  } else message.textContent = raw;
  line.append(time, source, message);
  const scroller = consoleOutput;
  const follow = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 36;
  consoleOutput.appendChild(line);
  while (consoleOutput.childElementCount > 400) consoleOutput.firstElementChild?.remove();
  if (follow) scroller.scrollTop = scroller.scrollHeight;
  updateConsoleCount();
}

function updateConsoleCount() {
  consoleCount.textContent = `${entries.length} mensaje${entries.length === 1 ? '' : 's'}`;
}

const consoleForm = $<HTMLFormElement>('#console-command-form');
const consoleLanguage = $<HTMLSelectElement>('#console-language');
const consoleCommand = $<HTMLTextAreaElement>('#console-command');
const consoleRun = $<HTMLButtonElement>('#console-execute');
const consoleJsOptIn = $<HTMLInputElement>('#console-js-opt-in');
const consoleHistory: string[] = [];
let historyPosition = 0;
function updateConsolePolicy() {
  if (!engine) return;
  $('#console-js-opt-in-label').hidden = !isPlayground || engine.pageScripting.javascript;
  for (const option of consoleLanguage.options) {
    option.disabled = !engine.pageScripting[option.value as 'javascript' | 'lua'] && !(option.value === 'javascript' && isPlayground && consoleJsOptIn.checked);
  }
  if (consoleLanguage.selectedOptions[0]?.disabled) {
    consoleLanguage.value = [...consoleLanguage.options].find(option => !option.disabled)?.value ?? '';
  }
  $('#console-runtime-note').textContent = isPlayground && !engine.pageScripting.javascript
    ? (consoleJsOptIn.checked ? 'JS manual en el documento Aurora; los scripts de página siguen desactivados.' : 'Laboratorio Lua: JavaScript de página desactivado.')
    : 'Se ejecuta en el documento Aurora, no en el navegador anfitrión.';
}
consoleJsOptIn.addEventListener('change', updateConsolePolicy);
consoleForm.addEventListener('submit', async event => {
  event.preventDefault();
  const source = consoleCommand.value;
  if (!source.trim() || !engine || consoleRun.disabled) return;
  const language = consoleLanguage.value as 'javascript' | 'lua';
  consoleRun.disabled = true;
  appendConsole({level:'info', parts:[language === 'lua' ? 'Lua >' : 'JS >', source], source:'engine', time:Date.now()});
  consoleOutput.scrollTop = consoleOutput.scrollHeight;
  consoleHistory.push(source);
  if (consoleHistory.length > 100) consoleHistory.shift();
  historyPosition = consoleHistory.length;
  consoleCommand.value = '';
  try {
    await engine.evaluateConsole(language, source, isPlayground && consoleJsOptIn.checked);
    if (selectedUid !== null && currentTab === 'styles') {
      const element = findElementByUid(selectedUid);
      if (element) renderStyles(element);
    }
  } catch (error: any) {
    appendConsole({level:'error', parts:[error?.message ?? String(error)], source:'engine', time:Date.now()});
  } finally {
    consoleRun.disabled = false;
    consoleOutput.scrollTop = consoleOutput.scrollHeight;
    consoleCommand.focus();
  }
});
consoleCommand.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault(); consoleForm.requestSubmit();
  } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && event.altKey) {
    event.preventDefault();
    historyPosition = Math.max(0, Math.min(consoleHistory.length, historyPosition + (event.key === 'ArrowUp' ? -1 : 1)));
    consoleCommand.value = consoleHistory[historyPosition] ?? '';
  }
});

// ---------------------------------------------------------------------------
// Árbol DOM
// ---------------------------------------------------------------------------
function selectElement(uid: number | null) {
  selectedUid = uid;
  selectedPath.clear();
  if (uid === null) {
    for (const row of domTreeEl.querySelectorAll<HTMLElement>('.tree-row.selected')) {
      row.classList.remove('selected'); row.removeAttribute('aria-current');
    }
    stylesOutput.innerHTML = '<div class="empty">Selecciona un elemento en la pestaña Elementos o con el modo Inspeccionar.</div>';
    return;
  }
  const el = findElementByUid(uid);
  if (!el) return;
  // Reveal the complete ancestor chain, including paths deeper than the
  // ordinary browsing cap. Preserve unrelated branches and the Styles tab.
  for (let node = el; node; node = node.parentElement) {
    selectedPath.add(node.uid);
    expanded.add(node.uid);
  }
  buildTree();
  engine!.highlightElement = el;
  engine!.requestPaint();
  renderStyles(el);
  setTab('styles');
  announce(`Seleccionado ${el.tagName.toLowerCase()}${el.id ? ` ${el.id}` : ''}`);
}

function findElementByUid(uid: number): any {
  const doc: any = engine?.document;
  if (!doc) return null;
  const root = doc.documentElement;
  if (root.uid === uid) return root;
  for (const d of root.descendants()) if (d.uid === uid) return d;
  return null;
}

function buildTree() {
  const tree = engine?.serializeDom();
  domTreeEl.replaceChildren();
  if (!tree) {
    domTreeEl.innerHTML = '<div class="empty">Cargando documento…</div>';
    return;
  }
  let count = 0;
  const voidTags = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  const markupText = (value: string) => value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const visit = (node: any, depth: number) => {
    if (!node) return;
    count++;
    if ((count > 900 || depth > 14) && !selectedPath.has(node.uid)) return;
    if (node.type === 'text') {
      const row = document.createElement('div');
      row.className = 'tree-row';
      row.style.paddingLeft = `${6 + depth * 12}px`;
      const text = document.createElement('span');
      text.className = 'tree-text';
      text.textContent = markupText(String(node.text));
      row.classList.add('tree-text-row');
      row.appendChild(text);
      domTreeEl.appendChild(row);
      return;
    }
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'tree-row';
    row.dataset.uid = String(node.uid);
    if (node.uid === selectedUid) { row.classList.add('selected'); row.setAttribute('aria-current', 'true'); }
    row.style.paddingLeft = `${6 + depth * 12}px`;
    const hasKids = node.children?.length > 0;
    const textOnly = hasKids && node.children.every((child: any) => child.type === 'text');
    const expandable = hasKids && !textOnly;
    const tagName = String(node.tag).toLowerCase();
    const isVoid = voidTags.has(tagName);
    const caret = document.createElement('span');
    caret.className = 'tree-comment';
    caret.textContent = expandable ? (expanded.has(node.uid) ? '▾ ' : '▸ ') : '· ';
    caret.style.color = '#52525b';
    const tag = document.createElement('span');
    tag.className = 'tree-tag';
    tag.textContent = `<${tagName}`;
    const close = document.createElement('span');
    close.className = 'tree-tag';
    close.textContent = '>';
    row.append(caret, tag);
    if (node.id) {
      const id = document.createElement('span');
      id.className = 'tree-id';
      id.textContent = ' id="' + markupText(String(node.id)).replace(/"/g,'&quot;') + '"';
      row.appendChild(id);
    }
    if (node.classes?.length) {
      const cls = document.createElement('span');
      cls.className = 'tree-class';
      cls.textContent = ' class="' + markupText(node.classes.join(' ')).replace(/"/g,'&quot;') + '"';
      row.appendChild(cls);
    }
    for (const attr of node.attrs ?? []) {
      const attribute = document.createElement('span');
      attribute.className = 'tree-class';
      attribute.textContent = ' ' + attr.name + '="' + markupText(String(attr.value)).replace(/"/g,'&quot;') + '"';
      row.appendChild(attribute);
    }
    row.appendChild(close);
    const endTag = () => {
      const end = document.createElement('span');
      end.className = 'tree-tag';
      end.textContent = '</' + tagName + '>';
      return end;
    };
    // Text-only elements are markup on one row even when selected/revealed.
    // Avoid giant inline script/style rows; their full text remains available
    // in the tooltip, while normal h1/p text keeps actual content.
    if (textOnly && !isVoid) {
      const text = document.createElement('span');
      text.className = 'tree-text';
      const full = markupText(node.children.map((child: any) => child.text).join(''));
      text.textContent = full.length > 240 ? full.slice(0,240) + '…' : full;
      text.title = full;
      row.append(text, endTag());
    } else if (!isVoid && (!expandable || !expanded.has(node.uid))) {
      if (expandable) {
        const ellipsis = document.createElement('span'); ellipsis.className='tree-text'; ellipsis.textContent='…'; row.appendChild(ellipsis);
      }
      row.appendChild(endTag());
    }
    if (node.box) {
      const box = document.createElement('span');
      box.className = 'tree-box';
      box.textContent = `${node.box.w}×${node.box.h}`;
      row.appendChild(box);
    }
    row.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (expandable && target === caret) {
        if (expanded.has(node.uid)) expanded.delete(node.uid); else expanded.add(node.uid);
        buildTree();
        return;
      }
      if (expandable) expanded.add(node.uid);
      selectElement(node.uid);
    });
    domTreeEl.appendChild(row);
    if (expandable && expanded.has(node.uid)) {
      for (const child of node.children ?? []) visit(child, depth + 1);
      if (!isVoid) {
        const closing = document.createElement('div');
        closing.className = 'tree-row tree-closing';
        closing.dataset.closingUid = String(node.uid);
        closing.style.paddingLeft = `${22 + depth * 12}px`;
        closing.appendChild(endTag());
        domTreeEl.appendChild(closing);
      }
    }
  };
  visit(tree, 0);
}

// ---------------------------------------------------------------------------
// Panel de estilos
// ---------------------------------------------------------------------------
function renderStyles(el: any) {
  const info = engine!.getComputedStyleInfo(el);
  stylesOutput.replaceChildren();
  if (!info) {
    stylesOutput.innerHTML = '<div class="empty">Sin información de estilos.</div>';
    return;
  }
  const label = `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.classList?.value ? `.${el.classList.value.trim().split(/\s+/).join('.')}` : ''}>`;

  const head = document.createElement('div');
  head.className = 'style-card';
  const headTitle = document.createElement('h4');
  headTitle.textContent = label;
  head.appendChild(headTitle);
  const note = document.createElement('div');
  note.className = 'muted';
  note.style.fontSize = '11px';
  note.textContent = 'Valores calculados por el motor.';
  head.appendChild(note);
  stylesOutput.appendChild(head);

  if (info.box) {
    const card = document.createElement('div');
    card.className = 'style-card';
    const title = document.createElement('h4');
    title.textContent = 'Box model';
    const grid = document.createElement('div');
    grid.className = 'box-grid';
    const rows: Array<[string, string]> = [
      ['posición', `${info.box.x}, ${info.box.y}`],
      ['tamaño', `${Math.round(info.box.width)} × ${Math.round(info.box.height)}`],
      ['margin', info.box.margin.map(fmtPx).join(' ')],
      ['padding', info.box.padding.map(fmtPx).join(' ')],
      ['border', info.box.border.map(fmtPx).join(' ')],
    ];
    for (const [k, v] of rows) {
      const key = document.createElement('span');
      key.className = 'muted';
      key.textContent = k;
      const value = document.createElement('span');
      value.textContent = v;
      grid.append(key, value);
    }
    card.append(title, grid);
    stylesOutput.appendChild(card);
  }

  // Inline styles are directly editable in the live Aurora document. Computed
  // values remain read-only because they are outputs of the cascade.
  const inlineCard = document.createElement('div');
  inlineCard.className = 'style-card';
  const inlineTitle = document.createElement('h4');
  inlineTitle.textContent = 'element.style';
  inlineCard.appendChild(inlineTitle);
  const editStatus = document.createElement('div');
  editStatus.className = 'style-edit-status';
  editStatus.setAttribute('role', 'status');
  const refreshStyles = () => {
    const scrollTop = $('#tab-styles').scrollTop;
    renderStyles(el);
    $('#tab-styles').scrollTop = scrollTop;
  };
  const statusLabels: Record<string,string> = {
    winning:'Aplicada', overridden:'Sobrescrita por la cascada', partial:'Aplicada parcialmente (shorthand)',
    inherited:'Hereda el valor', initial:'Restablece el valor inicial', rollback:'Reanuda una capa/origen anterior',
    invalid:'No aplicada por la validación del motor', unknown:'Sin procedencia verificada',
  };
  const markStatus = (row: HTMLElement, status: string) => {
    row.dataset.cascadeStatus = status;
    row.title = statusLabels[status] ?? statusLabels.unknown;
    if (!['winning','overridden'].includes(status)) {
      const badge = document.createElement('span');
      badge.className = 'decl-status';
      badge.textContent = statusLabels[status] ?? statusLabels.unknown;
      row.appendChild(badge);
    }
  };
  const editField = (name: string, initial: string, status: string, save: (property: string, input: string) => boolean) => {
    const row = document.createElement('div');
    row.className = 'decl';
    const property = document.createElement('input');
    property.className = 'decl-prop decl-edit decl-property-edit';
    property.setAttribute('aria-label', 'Editar nombre de ' + name);
    property.value = name;
    property.spellcheck = false;
    const colon = document.createElement('span'); colon.className='decl-colon'; colon.textContent=':';
    const value = document.createElement('input');
    value.className = 'decl-value decl-edit';
    value.setAttribute('aria-label', 'Editar ' + name);
    value.value = initial;
    value.spellcheck = false;
    const commit = () => {
      if (property.value === name && value.value === initial) return;
      if (save(property.value.trim(), value.value)) refreshStyles();
      else {
        value.setAttribute('aria-invalid', 'true');
        editStatus.textContent = 'No se pudo aplicar esta declaración. Corrige el valor e inténtalo de nuevo.';
      }
    };
    for (const input of [property,value]) {
      input.addEventListener('change', commit);
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
        if (event.key === 'Escape') { property.value=name; value.value = initial; input.blur(); }
      });
    }
    row.append(property, colon, value);
    markStatus(row,status);
    return row;
  };
  const saveInline = (name: string, raw: string) => {
    if (findElementByUid(el.uid) !== el || !/^--[\w-]+$|^-?[a-zA-Z][\w-]*$/.test(name)) return false;
    const important = /!\s*important\s*$/i.test(raw);
    const value = raw.replace(/!\s*important\s*$/i, '').trim();
    if (value && !isValidDeclarationValue(name, value)) return false;
    if (value) el.style.setProperty(name, value, important ? 'important' : '');
    else el.style.removeProperty(name);
    return true;
  };
  for (const declaration of info.inline) {
    const {prop:name,value:initial,status} = declaration;
    inlineCard.appendChild(editField(name, initial, status, (property,value) => {
      if (!saveInline(property,value)) return false;
      if (property !== name) el.style.removeProperty(name);
      return true;
    }));
  }
  const add = document.createElement('form');
  add.className = 'decl decl-add';
  const newName = document.createElement('input');
  newName.placeholder = 'propiedad';
  newName.setAttribute('aria-label', 'Nueva propiedad CSS');
  const newValue = document.createElement('input');
  newValue.placeholder = 'valor';
  newValue.setAttribute('aria-label', 'Nuevo valor CSS');
  const addButton = document.createElement('button');
  addButton.type = 'submit';
  addButton.className = 'ghost';
  addButton.textContent = '+';
  addButton.setAttribute('aria-label', 'Añadir declaración');
  add.append(newName, newValue, addButton);
  add.addEventListener('submit', event => {
    event.preventDefault();
    if (newValue.value.trim() && saveInline(newName.value.trim(), newValue.value)) refreshStyles();
    else editStatus.textContent = 'Escribe una propiedad y un valor CSS válidos.';
  });
  inlineCard.append(add, editStatus);
  stylesOutput.appendChild(inlineCard);

  const rulesCard = document.createElement('div');
  rulesCard.className = 'style-card';
  const rulesTitle = document.createElement('h4');
  rulesTitle.textContent = 'Reglas aplicadas';
  rulesCard.appendChild(rulesTitle);
  if (!info.rules?.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = 'Ninguna regla coincide.';
    rulesCard.appendChild(empty);
  }
  for (const rule of info.rules ?? []) {
    const block = document.createElement('div');
    block.className = 'rule';
    const ruleHead = document.createElement('div');
    ruleHead.className = 'rule-head';
    const selector = document.createElement('span');
    selector.className = 'rule-selector';
    selector.textContent = rule.selectorText;
    const specificity = document.createElement('span');
    specificity.className = 'rule-specificity';
    specificity.textContent = rule.specificity.join(',');
    ruleHead.append(selector, specificity);
    block.appendChild(ruleHead);
    const sheet = document.createElement('div');
    sheet.className = 'rule-sheet';
    block.dataset.origin = rule.origin;
    sheet.textContent = rule.origin === 'ua' ? 'Hoja predeterminada de Aurora · edición temporal' : rule.sheetUrl || 'Estilo del documento';
    block.appendChild(sheet);
    for (const [declIndex, decl] of rule.declarations.entries()) {
      if (rule.editable) {
        block.appendChild(editField(decl.prop, decl.value + (decl.important ? ' !important' : ''), decl.status,
          (property,value) => findElementByUid(el.uid) === el && engine!.editInspectorRule(el, rule.ruleIndex, declIndex, value, property)));
        continue;
      }
      const line = document.createElement('div');
      line.className = 'decl';
      const prop = document.createElement('span');
      prop.className = 'decl-prop';
      prop.textContent = `${decl.prop}:`;
      const value = document.createElement('span');
      value.className = 'decl-value';
      value.textContent = decl.value + (decl.important ? ' !important' : '');
      line.append(prop, value);
      markStatus(line,decl.status);
      block.appendChild(line);
    }
    rulesCard.appendChild(block);
  }
  stylesOutput.appendChild(rulesCard);

  const computedCard = document.createElement('div');
  computedCard.className = 'style-card';
  const computedTitle = document.createElement('h4');
  computedTitle.textContent = 'Estilos computados';
  computedCard.appendChild(computedTitle);
  for (const [prop, value] of info.computed ?? []) {
    const row = document.createElement('div');
    row.className = 'computed-row';
    const p = document.createElement('span');
    p.className = 'computed-prop';
    p.textContent = `${prop}:`;
    const v = document.createElement('span');
    v.className = 'computed-value';
    v.textContent = String(value);
    row.append(p, v);
    computedCard.appendChild(row);
  }
  stylesOutput.appendChild(computedCard);
}

// ---------------------------------------------------------------------------
// Pestañas y panel
// ---------------------------------------------------------------------------
function setTab(tab: 'console' | 'elements' | 'styles') {
  currentTab = tab;
  for (const button of document.querySelectorAll<HTMLButtonElement>('.tabs button[data-tab]')) {
    const active = button.dataset.tab === tab;
    button.setAttribute('aria-selected', String(active));
  }
  $('#tab-console').hidden = tab !== 'console';
  $('#tab-elements').hidden = tab !== 'elements';
  $('#tab-styles').hidden = tab !== 'styles';
  if (tab === 'elements') {
    buildTree();
    requestAnimationFrame(() => {
      if (currentTab !== 'elements') return;
      const selected = domTreeEl.querySelector<HTMLElement>('.tree-row.selected');
      if (!selected) return;
      const scroller = $('#tab-elements');
      const a = selected.getBoundingClientRect(), b = scroller.getBoundingClientRect();
      if (a.top < b.top) scroller.scrollTop -= b.top - a.top;
      else if (a.bottom > b.bottom) scroller.scrollTop += a.bottom - b.bottom;
    });
  }
}

for (const button of document.querySelectorAll<HTMLButtonElement>('.tabs button[data-tab]')) {
  button.addEventListener('click', () => setTab(button.dataset.tab as any));
}

$('#collapse-button').addEventListener('click', () => {
  panel.classList.add('collapsed');
  const restore = document.createElement('button');
  restore.type = 'button';
  restore.className = 'panel-restore';
  restore.textContent = '◂ herramientas';
  restore.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:10;padding:6px 10px;border-radius:7px;border:1px solid #33333b;background:#17171b;color:#d4d4d8;font-size:12px';
  restore.addEventListener('click', () => {
    panel.classList.remove('collapsed');
    restore.remove();
  });
  document.body.appendChild(restore);
});

// ---------------------------------------------------------------------------
// Viewport
// ---------------------------------------------------------------------------
function renderPresetOptions(w: number, h: number) {
  viewportPreset.replaceChildren();
  for (const preset of VIEWPORT_PRESETS) {
    const option = document.createElement('option');
    option.value = `${preset.w}x${preset.h}`;
    option.textContent = preset.label;
    viewportPreset.appendChild(option);
  }
  const current = `${w}x${h}`;
  if (!VIEWPORT_PRESETS.some((p) => `${p.w}x${p.h}` === current)) {
    const option = document.createElement('option');
    option.value = current;
    option.textContent = `${w}×${h} (personalizado)`;
    viewportPreset.appendChild(option);
  }
  viewportPreset.value = current;
}

function playgroundViewportSpace() {
  const stage = $('#stage');
  const cs = getComputedStyle(stage);
  const horizontal = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const vertical = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const caption = getComputedStyle(stageCaption);
  const captionSpace = Math.max(16, stageCaption.offsetHeight) + parseFloat(caption.marginTop) + parseFloat(caption.marginBottom);
  return {width: Math.max(1, Math.floor(stage.clientWidth - horizontal - 1)), height: Math.max(1, Math.floor(stage.clientHeight - vertical - captionSpace - 1))};
}
function fitPlaygroundDisplay() {
  if (!isPlayground || !engine) return;
  const space = playgroundViewportSpace(), {width,height} = engine.viewport;
  const scale = Math.min(1, space.width / width, space.height / height);
  canvas.style.width = `${Math.max(1, Math.floor(width * scale))}px`;
  canvas.style.height = `${Math.max(1, Math.floor(height * scale))}px`;
  stageCaption.textContent = `Aurora · viewport ${width}×${height} · zoom ${Math.round(scale*100)}% · dpr ${engine.dpr}`;
}
function applyViewport(w: number, h: number) {
  const width = Math.max(200, Math.round(w));
  const height = Math.max(200, Math.round(h));
  viewportWidth.value = String(width);
  viewportHeight.value = String(height);
  renderPresetOptions(width, height);
  if (!engine) return;
  const dpr = engine.dpr ?? 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  engine.setViewport(width, height);
  updateCaption();
  fitPlaygroundDisplay();
}

function updateCaption() {
  const w = engine?.viewport.width ?? 0;
  const h = engine?.viewport.height ?? 0;
  if (isPlayground) { fitPlaygroundDisplay(); return; }
  stageCaption.textContent = `renderizado por el motor Aurora · canvas ${w}×${h} · dpr ${engine?.dpr ?? 1}`;
}

viewportPreset.addEventListener('change', () => {
  const preset = VIEWPORT_PRESETS.find((p) => `${p.w}x${p.h}` === viewportPreset.value);
  if (preset) applyViewport(preset.w, preset.h);
});
viewportWidth.addEventListener('change', () => applyViewport(parseInt(viewportWidth.value, 10) || 1024, engine?.viewport.height ?? 900));
viewportHeight.addEventListener('change', () => applyViewport(engine?.viewport.width ?? 1440, parseInt(viewportHeight.value, 10) || 700));

// ---------------------------------------------------------------------------
// Carga de documentos
// ---------------------------------------------------------------------------
function loadUrl() {
  if (!engine) return;
  entries.length = 0;
  consoleOutput.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.textContent = 'Sin mensajes todavía.';
  consoleOutput.appendChild(empty);
  updateConsoleCount();
  setLoading(true, 'Cargando documento…');
  engine.loadUrl(documentUrl.value.trim() || '/target/index.html');
}

$<HTMLFormElement>('#load-form').addEventListener('submit', (event) => {
  event.preventDefault();
  loadUrl();
});

$('#reload-button').addEventListener('click', () => {
  if (!engine) return;
  entries.length = 0;
  consoleOutput.replaceChildren();
  updateConsoleCount();
  setLoading(true, 'Recargando documento…');
  engine.reloadDocument();
});

$<HTMLInputElement>('#file-input').addEventListener('change', async (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file || !engine) return;
  const text = await file.text();
  entries.length = 0;
  consoleOutput.replaceChildren();
  updateConsoleCount();
  await engine.loadDocument(text, `file://${file.name}`);
});

$('#paste-button').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text && engine) {
      entries.length = 0;
      consoleOutput.replaceChildren();
      updateConsoleCount();
      await engine.loadDocument(text, 'clipboard://html');
    }
  } catch {
    engine?.log('No se pudo leer el portapapeles', 'warn', 'engine');
  }
});

$('#clear-console').addEventListener('click', () => {
  entries.length = 0;
  consoleOutput.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.textContent = 'Consola limpia.';
  consoleOutput.appendChild(empty);
  updateConsoleCount();
});

// ---------------------------------------------------------------------------
// Modo inspección
// ---------------------------------------------------------------------------
inspectButton.addEventListener('click', () => {
  if (!engine) return;
  inspect = !inspect;
  engine.inspectMode = inspect;
  inspectButton.setAttribute('aria-pressed', String(inspect));
  canvas.classList.toggle('inspect', inspect);
  if (!inspect) {
    engine.highlightElement = null;
    engine.requestPaint();
  }
});

canvas.addEventListener('click', (event) => {
  if (!engine || !engine.inspectMode) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = engine.dpr ?? 1;
  const clientX = (event.clientX - rect.left) * (canvas.width / rect.width / dpr);
  const clientY = (event.clientY - rect.top) * (canvas.height / rect.height / dpr);
  const hit = engine.input?.hit({
    clientX,
    clientY,
    docX: clientX + engine.rootScroll.x,
    docY: clientY + engine.rootScroll.y,
  } as any);
  if (hit) {
    selectElement(hit.element.uid);
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);

// ---------------------------------------------------------------------------
// Arranque del motor
// ---------------------------------------------------------------------------
async function boot() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  // ?vw=&vh= fijan el viewport del documento, útil para pruebas y enlaces.
  const params = new URLSearchParams(window.location.search);
  const paramW = parseInt(params.get('vw') ?? '', 10);
  const paramH = parseInt(params.get('vh') ?? '', 10);
  const fit = isPlayground ? playgroundViewportSpace() : null;
  const initialWidth = Number.isFinite(paramW) ? paramW : fit ? Math.max(200, Math.min(1440, fit.width)) : Math.min(1440, Math.max(320, window.innerWidth - 440));
  const initialHeight = Number.isFinite(paramH) ? paramH : fit ? Math.max(200, Math.min(900, fit.height)) : Math.min(900, Math.max(400, window.innerHeight - 130));
  // Expuesto para pruebas y automatización (CDP).
  (window as any).__auroraSetViewport = (w: number, h: number) => applyViewport(w, h);
  engine = new RenderEngine({
    canvas,
    viewport: { width: initialWidth, height: initialHeight },
    dpr,
    pageScripting: isPlayground ? { javascript: false, lua: true } : undefined,
  });
  (window as any).__ENGINE__ = engine;

  const parserModule = await import('../engine/html/parser');
  (window as any).__auroraParse = (html: string) => parserModule.HTMLParser.parseDocument(html).getDocument();
  (window as any).__auroraParseCSS = parseStylesheet;
  const eventsModule = await import('../engine/events/events');
  (window as any).__auroraEvents = { dispatchEvent: eventsModule.dispatchEvent, EngineEvent: eventsModule.EngineEvent };

  engine.on('console', (entry: ConsoleEntry) => appendConsole(entry));
  engine.on('status-changed', (s: string) => setStatus(s));
  engine.on('ready', () => {
    consoleJsOptIn.checked = false;
    updateConsolePolicy();
    setStatus('listo');
    setLoading(false);
    buildTree();
    updateCaption();
    announce('Documento renderizado por el motor propio.');
  });
  engine.on('fps', (v: number) => {
    const stats = engine?.paintEngine?.stats;
    setStatus(`listo · ${v} fps${stats ? ` · paint ${stats.timeMs.toFixed(1)}ms · ${stats.boxes} cajas · ${stats.runs} runs` : ''}`);
  });
  engine.on('dom-changed', () => {
    if (currentTab === 'elements') setTimeout(buildTree, 60);
  });
  engine.on('load-error', (msg: string) => {
    setLoading(false);
    setStatus('error de carga');
    engine?.log(msg, 'error', 'engine');
  });

  const docParam = new URLSearchParams(window.location.search).get('doc');
  const docUrl = isPlayground ? 'about:blank' : docParam || '/target/index.html';
  documentUrl.value = docUrl;
  $('#reference-link').setAttribute('href', docUrl);

  renderPresetOptions(initialWidth, initialHeight);
  applyViewport(initialWidth, initialHeight);
  updateConsoleCount();
  updateConsolePolicy();
  updateConsoleLoop();
  if (isPlayground) {
    (window as any).__auroraFitPlayground = () => {const space=playgroundViewportSpace();applyViewport(space.width,space.height);};
    const observer=new ResizeObserver(fitPlaygroundDisplay);
    observer.observe($('#stage'));
    window.addEventListener('beforeunload', () => observer.disconnect(), {once:true});
    (window as any).__auroraRunPlayground = async (source: string) => {
      entries.length = 0;
      consoleOutput.replaceChildren();
      updateConsoleCount();
      selectElement(null);
      setLoading(true, 'Ejecutando HTML, CSS y Lua…');
      try {
        await engine!.loadDocument(source, new URL('playground.html', window.location.href).href);
      } catch (error: any) {
        engine!.log(error?.message ?? String(error), 'error', 'engine');
        setStatus('error de ejecución');
      } finally { setLoading(false); }
    };
    setLoading(false);
    window.dispatchEvent(new Event('aurora-playground-ready'));
    return;
  }
  setLoading(true, 'Cargando documento y recursos…');
  await engine.loadUrl(docUrl);
}

let frames = 0;
let lastFpsTime = 0;
function updateConsoleLoop() {
  requestAnimationFrame((t) => {
    frames++;
    if (!lastFpsTime) lastFpsTime = t;
    if (t - lastFpsTime >= 1000) {
      const fps = Math.round((frames * 1000) / (t - lastFpsTime));
      frames = 0;
      lastFpsTime = t;
      const stats = engine?.paintEngine?.stats;
      if (engine?.ready) {
        setStatus(`listo · ${fps} fps${stats ? ` · paint ${stats.timeMs.toFixed(1)}ms · ${stats.boxes} cajas · ${stats.runs} runs` : ''}`);
      }
      if (currentTab === 'elements') buildTree();
    }
    updateConsoleLoop();
  });
}

window.addEventListener('beforeunload', () => engine?.destroy());

boot().catch((err) => {
  console.error(err);
  setLoading(false);
  setStatus('error de arranque');
});
