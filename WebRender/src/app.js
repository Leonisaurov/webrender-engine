import { RenderEngine } from './engine/engine.js';

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const bare = params.get('bare') === '1';
const initialWidth = Number(params.get('width')) || 1440;
const initialHeight = Number(params.get('height')) || 900;
const initialTarget = params.get('target') || '/target.html';

if (bare) document.body.classList.add('bare');

const canvas = $('#document-canvas');
const loadingLayer = $('#loading-layer');
const engineState = $('#engine-state');
const consoleOutput = $('#console-output');
const domTree = $('#dom-tree');
const selectionCard = $('#selection-card');
const styleContent = $('#style-content');
let selectedElement = null;
let treeRows = [];

const announce = (message) => { $('#accessible-announcer').textContent = message; };

function setLoading(loading, message = 'Analizando documento…') {
  loadingLayer.hidden = !loading;
  if (loading) loadingLayer.querySelector('p').textContent = message;
}

function setState(state, label) {
  engineState.className = `engine-state ${state}`;
  engineState.querySelector('span:last-child').textContent = label;
}

function appendConsole(entry) {
  const empty = consoleOutput.querySelector('.console-empty');
  if (empty) empty.remove();
  const line = document.createElement('div');
  line.className = `console-line ${entry.type}`;
  const time = document.createElement('span');
  time.className = 'console-time';
  time.textContent = entry.time;
  const level = document.createElement('span');
  level.className = 'console-level';
  level.textContent = entry.type;
  const message = document.createElement('span');
  message.className = 'console-message';
  message.textContent = entry.message;
  line.append(time, level, message);
  consoleOutput.appendChild(line);
  consoleOutput.scrollTop = consoleOutput.scrollHeight;
  $('#console-count').textContent = `${engine.logs.length} mensaje${engine.logs.length === 1 ? '' : 's'}`;
}

function describeElement(element) {
  if (!element) return 'Sin selección';
  let label = `<${element.localName}`;
  if (element.id) label += `#${element.id}`;
  if (element.className) label += `.${element.className.trim().split(/\s+/).join('.')}`;
  return `${label}>`;
}

function selectElement(element) {
  selectedElement = element;
  for (const row of treeRows) row.classList.toggle('selected', row._node === element);
  if (!element) {
    selectionCard.innerHTML = '<span class="muted">Selecciona un elemento en el lienzo o en el árbol.</span>';
    styleContent.innerHTML = '<p class="muted">Sin elemento seleccionado.</p>';
    return;
  }
  selectionCard.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = describeElement(element);
  const detail = document.createElement('p');
  const box = engine.layout.getBoundingClientRect(element);
  detail.textContent = `${Math.round(box.width)} × ${Math.round(box.height)} px · ${element.computedStyle?.display || 'sin estilo'} · ${element.computedStyle?.position || 'static'}`;
  selectionCard.append(title, detail);
  renderStyles(element);
  announce(`Seleccionado ${element.localName}${element.id ? ` ${element.id}` : ''}`);
}

function renderStyles(element) {
  styleContent.replaceChildren();
  const heading = document.createElement('h3');
  heading.textContent = describeElement(element);
  const note = document.createElement('p');
  note.textContent = 'Valores calculados por el motor. Las reglas declaradas se conservan por separado.';
  const table = document.createElement('table');
  table.className = 'style-table';
  const tbody = document.createElement('tbody');
  const style = element.computedStyle || {};
  const priority = ['display', 'position', 'width', 'height', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'background-color', 'background-image', 'color', 'font-family', 'font-size', 'font-weight', 'line-height', 'text-align', 'border-radius', 'box-shadow', 'opacity', 'transform', 'overflow', 'z-index', 'flex-direction', 'justify-content', 'align-items', 'grid-template-columns', 'gap'];
  const properties = [...new Set([...priority, ...Object.keys(style).filter((key) => !key.startsWith('_'))])];
  for (const property of properties) {
    if (style[property] === undefined) continue;
    const row = document.createElement('tr');
    const key = document.createElement('th');
    key.scope = 'row';
    key.textContent = property;
    const value = document.createElement('td');
    value.textContent = String(style[property]);
    row.append(key, value);
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  styleContent.append(heading, note, table);
}

function buildTree() {
  domTree.replaceChildren();
  treeRows = [];
  let count = 0;
  const visit = (node, depth) => {
    count++;
    if (count > 600 || depth > 12) return;
    if (node.nodeType === 1) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'tree-row';
      row.setAttribute('role', 'treeitem');
      row.style.paddingLeft = `${6 + depth * 12}px`;
      const tag = document.createElement('span');
      tag.className = 'tree-tag';
      tag.textContent = node.localName;
      row.appendChild(tag);
      if (node.id) {
        const id = document.createElement('span');
        id.className = 'tree-id';
        id.textContent = `#${node.id}`;
        row.appendChild(id);
      }
      if (node.className) {
        const className = document.createElement('span');
        className.className = 'tree-class';
        className.textContent = `.${node.className.trim().split(/\s+/).slice(0, 2).join('.')}`;
        row.appendChild(className);
      }
      row._node = node;
      row.addEventListener('click', () => selectElement(node));
      domTree.appendChild(row);
      treeRows.push(row);
    } else if (node.nodeType === 3 && node.data.trim()) {
      const row = document.createElement('div');
      row.className = 'tree-row';
      row.style.paddingLeft = `${6 + depth * 12}px`;
      const text = document.createElement('span');
      text.className = 'tree-text';
      text.textContent = `"${node.data.trim().slice(0, 42)}"`;
      row.appendChild(text);
      domTree.appendChild(row);
    }
    for (const child of node.childNodes || []) visit(child, depth + 1);
  };
  visit(engine.document, 0);
  $('#node-count').textContent = `${count} nodos`;
  if (selectedElement?.isConnected) selectElement(selectedElement);
  else selectElement(null);
}

const engine = new RenderEngine(canvas, {
  width: initialWidth,
  height: initialHeight,
  url: initialTarget,
  onLog: appendConsole,
  onReady: (instance, error) => {
    setLoading(false);
    if (error) {
      setState('error', 'Error de carga');
      $('#document-status').textContent = `Error: ${error.message}`;
      announce('El documento no pudo cargarse.');
      return;
    }
    setState('ready', 'Motor listo');
    $('#document-status').textContent = `${instance.document.title || instance.documentURL} · QuickJS activo`;
    $('#document-url').value = instance.documentURL.startsWith(location.origin) ? new URL(instance.documentURL).pathname + new URL(instance.documentURL).search : instance.documentURL;
    buildTree();
    announce('Documento renderizado por el motor propio.');
  },
  onSelection: selectElement,
});

window.__webrender = engine;
engine.loadPromise = engine.load(initialTarget).catch((error) => { console.error(error); });
setLoading(true, 'Cargando documento y recursos…');

function applyViewport(width, height) {
  engine.resize(width, height, engine.dpr);
  $('#viewport-width').value = engine.viewport.width;
  $('#viewport-height').value = engine.viewport.height;
  $('#render-size').textContent = `${engine.viewport.width} × ${engine.viewport.height}`;
  document.querySelectorAll('.preset').forEach((button) => button.classList.toggle('active', Number(button.dataset.width) === engine.viewport.width && Number(button.dataset.height) === engine.viewport.height));
}

$('#load-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const url = $('#document-url').value.trim();
  if (!url) return;
  setLoading(true, 'Cargando documento…');
  setState('', 'Cargando');
  engine.load(url).catch(() => {});
});

$('#reload-button').addEventListener('click', () => {
  setLoading(true, 'Recargando documento…');
  engine.reload().catch(() => {});
});

$('#file-input').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 4 * 1024 * 1024) { announce('El archivo supera el límite de 4 MiB.'); return; }
  const objectURL = URL.createObjectURL(file);
  setLoading(true, `Abriendo ${file.name}…`);
  try { await engine.load(objectURL, location.href); }
  catch { /* El error ya está en la consola del motor. */ }
  finally { URL.revokeObjectURL(objectURL); }
});

document.querySelectorAll('.preset').forEach((button) => {
  button.addEventListener('click', () => applyViewport(Number(button.dataset.width), Number(button.dataset.height)));
});
$('#apply-viewport').addEventListener('click', () => applyViewport(Number($('#viewport-width').value), Number($('#viewport-height').value)));

$('#screenshot-button').addEventListener('click', () => {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `webrender-${engine.viewport.width}x${engine.viewport.height}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
});

$('#clear-console').addEventListener('click', () => {
  engine.logs.length = 0;
  consoleOutput.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'console-empty';
  empty.textContent = 'Consola limpia. Los nuevos mensajes aparecerán aquí.';
  consoleOutput.appendChild(empty);
  $('#console-count').textContent = '0 mensajes';
});

const inspectorTabs = [...document.querySelectorAll('[data-inspector]')];
function activateInspector(name) {
  inspectorTabs.forEach((tab) => {
    const selected = tab.dataset.inspector === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(`inspector-${tab.dataset.inspector}`).hidden = !selected;
  });
}
inspectorTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activateInspector(tab.dataset.inspector));
  tab.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const next = inspectorTabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + inspectorTabs.length) % inspectorTabs.length];
      activateInspector(next.dataset.inspector);
      next.focus();
    }
  });
});

function updateFrameMeta() {
  $('#render-time').textContent = engine.lastRenderDuration != null ? `${engine.lastRenderDuration.toFixed(1)} ms` : '—';
  $('#scroll-position').textContent = `${Math.round(engine.scrollX || 0)}, ${Math.round(engine.scrollY || 0)}`;
  requestAnimationFrame(updateFrameMeta);
}
requestAnimationFrame(updateFrameMeta);
applyViewport(initialWidth, initialHeight);

window.addEventListener('beforeunload', () => engine.dispose());
