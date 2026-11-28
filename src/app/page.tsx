'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

// ---------------------------------------------------------------------------
// Motor de renderizado propio — Página A: aplicación del renderizador.
// Toda la interpretación HTML/CSS/layout/paint corre en src/engine/*.
// ---------------------------------------------------------------------------

interface ConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error';
  parts: any[];
  source: 'page' | 'engine';
  time: number;
}

interface DomNodeView {
  uid: number;
  tag: string;
  id?: string;
  classes?: string[];
  children: DomNodeView[];
  box?: { x: number; y: number; w: number; h: number } | null;
}

const VIEWPORT_PRESETS = [
  { label: 'Escritorio 1440×900', w: 1440, h: 900 },
  { label: 'Escritorio 1280×800', w: 1280, h: 800 },
  { label: 'Laptop 1024×768', w: 1024, h: 768 },
  { label: 'Tablet 768×1024', w: 768, h: 1024 },
  { label: 'Móvil 375×812', w: 375, h: 812 },
  { label: 'Móvil 414×896', w: 414, h: 896 },
];

const LEVEL_COLORS: Record<string, string> = {
  log: 'text-zinc-300',
  info: 'text-sky-300',
  warn: 'text-amber-300',
  error: 'text-rose-400',
};

export default function RendererPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<any>(null);
  const consoleEndRef = useRef<HTMLDivElement>(null);

  const [viewport, setViewport] = useState({ w: 1440, h: 900 });
  const [urlInput, setUrlInput] = useState('/target/index.html');
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [tab, setTab] = useState<'console' | 'elements' | 'styles'>('console');
  const [domTree, setDomTree] = useState<DomNodeView | null>(null);
  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [stylesInfo, setStylesInfo] = useState<any>(null);
  const [status, setStatus] = useState('iniciando');
  const [fps, setFps] = useState(0);
  const [inspect, setInspect] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(new Set([1, 2, 3]));
  const [engineReady, setEngineReady] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  // ------------------------------------------------------------------
  // Crear el motor y cargar el documento por defecto
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!canvasRef.current || engineRef.current) return;
    let disposed = false;
    const boot = async () => {
      const { RenderEngine } = await import('@/engine/engine');
      if (disposed) return;
      const engine = new RenderEngine({
        canvas: canvasRef.current!,
        viewport: { width: viewport.w, height: viewport.h },
        dpr: Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1),
      });
      engineRef.current = engine;
      (window as any).__ENGINE__ = engine;
      // helpers para el entorno de pruebas
      import('@/engine/html/parser').then(m => {
        (window as any).__auroraParse = (html: string) => {
          const p = m.HTMLParser.parseDocument(html);
          return p.getDocument();
        };
      });
      Promise.all([import('@/engine/events/events')]).then(([ev]) => {
        (window as any).__auroraEvents = { dispatchEvent: ev.dispatchEvent, EngineEvent: ev.EngineEvent };
      });

      engine.on('console', (entry: ConsoleEntry) => {
        setEntries(prev => [...prev.slice(-400), entry]);
        setTimeout(() => consoleEndRef.current?.scrollIntoView({ block: 'end' }), 10);
      });
      engine.on('status-changed', (s: string) => setStatus(s));
      engine.on('ready', () => {
        setStatus('listo');
        setEngineReady(true);
        refreshDom();
      });
      engine.on('fps', (v: number) => setFps(v));
      engine.on('painted', () => {
        // refresco perezoso del árbol de elementos
      });
      engine.on('dom-changed', () => {
        setTimeout(refreshDom, 60);
      });
      engine.on('load-error', (msg: string) => {
        setStatus('error de carga');
        engine.log(msg, 'error', 'engine');
      });

      let docUrl = '/target/index.html';
      if (typeof window !== 'undefined' && window.location.search) {
        const docParam = new URLSearchParams(window.location.search).get('doc');
        if (docParam) docUrl = docParam;
      }
      await engine.loadUrl(docUrl);
    };
    boot();
    return () => {
      disposed = true;
      engineRef.current?.destroy?.();
      engineRef.current = null;
    };
     
  }, []);

  // ------------------------------------------------------------------
  // Cambiar viewport
  // ------------------------------------------------------------------
  const applyViewport = useCallback((w: number, h: number) => {
    setViewport({ w, h });
    const engine = engineRef.current;
    if (!engine) return;
    const canvas = canvasRef.current!;
    const dpr = engine.dpr ?? 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    engine.setViewport(w, h);
  }, []);

  const refreshDom = useCallback(() => {
    const engine = engineRef.current;
    if (!engine?.document) return;
    const tree = engine.serializeDom();
    setDomTree(tree);
    if (selectedUid !== null) {
      const el = findElementByUid(engine.document, selectedUid);
      if (el) {
        setStylesInfo(engine.getComputedStyleInfo(el));
      }
    }
  }, [selectedUid]);

  // ------------------------------------------------------------------
  // Carga de documentos
  // ------------------------------------------------------------------
  const loadUrl = () => {
    const engine = engineRef.current;
    if (!engine) return;
    setEntries([]);
    setEngineReady(false);
    engine.loadUrl(urlInput);
  };

  const reload = () => {
    const engine = engineRef.current;
    if (!engine) return;
    setEntries([]);
    engine.reloadDocument();
  };

  const loadFile = async (file: File) => {
    const engine = engineRef.current;
    if (!engine) return;
    const text = await file.text();
    setEntries([]);
    setEngineReady(false);
    await engine.loadDocument(text, `file://${file.name}`);
  };

  const pasteHtml = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        const engine = engineRef.current;
        setEntries([]);
        await engine?.loadDocument(text, 'clipboard://html');
      }
    } catch {
      engineRef.current?.log('No se pudo leer el portapapeles', 'warn', 'engine');
    }
  };

  // ------------------------------------------------------------------
  // Inspección
  // ------------------------------------------------------------------
  const toggleInspect = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = !inspect;
    setInspect(next);
    engine.inspectMode = next;
    if (!next) {
      engine.highlightElement = null;
      engine.requestPaint();
    }
  };

  // picker: click en el canvas con inspect → seleccionar el elemento
  useEffect(() => {
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    if (!canvas || !engine) return;
    const onClick = (e: MouseEvent) => {
      if (!engine.inspectMode) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = engine.dpr ?? 1;
      const clientX = (e.clientX - rect.left) * (canvas.width / rect.width / dpr);
      const clientY = (e.clientY - rect.top) * (canvas.height / rect.height / dpr);
      const hit = engine.input?.hit({
        clientX, clientY,
        docX: clientX + engine.rootScroll.x, docY: clientY + engine.rootScroll.y,
      });
      if (hit) {
        selectElement(hit.element.uid);
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    };
    canvas.addEventListener('click', onClick, true);
    return () => canvas.removeEventListener('click', onClick, true);
     
  }, [inspect, engineReady]);

  const findElementByUid = (doc: any, uid: number) => {
    for (const d of doc.documentElement.descendants()) {
      if (d.uid === uid) return d;
    }
    if (doc.documentElement.uid === uid) return doc.documentElement;
    return null;
  };

  const selectElement = (uid: number) => {
    const engine = engineRef.current;
    if (!engine?.document) return;
    setSelectedUid(uid);
    setExpanded(prev => new Set([...prev, uid]));
    const el = findElementByUid(engine.document, uid);
    if (el) {
      engine.highlightElement = el;
      engine.requestPaint();
      setStylesInfo(engine.getComputedStyleInfo(el));
      setTab('styles');
    }
  };

  const clearConsole = () => {
    if (engineRef.current) engineRef.current.consoleEntries = [];
    setEntries([]);
  };

  const stats = engineRef.current?.paintEngine?.stats;

  return (
    <div className="flex flex-col h-screen bg-zinc-950 text-zinc-200 overflow-hidden">
      {/* Barra superior */}
      <header className="flex items-center gap-2 px-3 py-2 border-b border-zinc-800 bg-zinc-900">
        <div className="flex items-center gap-2 mr-2">
          <div className="w-6 h-6 rounded-md bg-gradient-to-br from-teal-400 to-emerald-600 flex items-center justify-center text-[11px] font-bold text-zinc-950">A</div>
          <div className="leading-tight">
            <div className="text-sm font-semibold text-zinc-100">Aurora</div>
            <div className="text-[10px] text-zinc-500 -mt-0.5">motor de renderizado propio</div>
          </div>
        </div>
        <input
          className="flex-1 max-w-xl bg-zinc-800 border border-zinc-700 rounded-md px-3 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-teal-500"
          value={urlInput}
          onChange={e => setUrlInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') loadUrl(); }}
          placeholder="URL del documento (p. ej. /target/index.html)"
        />
        <button onClick={loadUrl} className="px-3 py-1.5 text-sm rounded-md bg-teal-600 hover:bg-teal-500 text-white">Cargar</button>
        <button onClick={reload} className="px-3 py-1.5 text-sm rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700">Recargar</button>
        <label className="px-3 py-1.5 text-sm rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 cursor-pointer">
          Archivo
          <input type="file" accept=".html,.htm,text/html" className="hidden" onChange={e => e.target.files?.[0] && loadFile(e.target.files[0])} />
        </label>
        <button onClick={pasteHtml} className="px-3 py-1.5 text-sm rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700">Pegar</button>
        <button
          onClick={toggleInspect}
          className={`px-3 py-1.5 text-sm rounded-md border ${inspect ? 'bg-violet-600 border-violet-500 text-white' : 'bg-zinc-800 border-zinc-700 hover:bg-zinc-700'}`}
        >
          Inspeccionar
        </button>
        <button
          onClick={() => {
            const engine = engineRef.current;
            if (!engine) return;
            const el = engine.document?.getElementById('__aurora_ref__');
            void el;
            window.open('/target/index.html', '_blank');
          }}
          className="px-3 py-1.5 text-sm rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700"
          title="Abre el documento en el navegador anfitrión para comparar (solo para pruebas)"
        >
          Referencia ↗
        </button>
      </header>

      {/* Barra de viewport */}
      <div className="flex items-center gap-3 px-3 py-1.5 border-b border-zinc-800 bg-zinc-900/60 text-xs">
        <span className="text-zinc-500">Viewport</span>
        <select
          className="bg-zinc-800 border border-zinc-700 rounded px-2 py-1"
          value={`${viewport.w}x${viewport.h}`}
          onChange={e => {
            const preset = VIEWPORT_PRESETS.find(p => `${p.w}x${p.h}` === e.target.value);
            if (preset) applyViewport(preset.w, preset.h);
          }}
        >
          {VIEWPORT_PRESETS.map(p => (
            <option key={p.label} value={`${p.w}x${p.h}`}>{p.label}</option>
          ))}
          {!VIEWPORT_PRESETS.some(p => `${p.w}x${p.h}` === `${viewport.w}x${viewport.h}`) && (
            <option value={`${viewport.w}x${viewport.h}`}>{viewport.w}×{viewport.h} (personalizado)</option>
          )}
        </select>
        <input
          type="number"
          className="w-16 bg-zinc-800 border border-zinc-700 rounded px-2 py-1"
          value={viewport.w}
          onChange={e => applyViewport(parseInt(e.target.value) || 320, viewport.h)}
        />
        <span className="text-zinc-600">×</span>
        <input
          type="number"
          className="w-16 bg-zinc-800 border border-zinc-700 rounded px-2 py-1"
          value={viewport.h}
          onChange={e => applyViewport(viewport.w, parseInt(e.target.value) || 240)}
        />
        <span className="ml-auto text-zinc-500">
          {status}{fps > 0 && ` · ${fps} fps`}{stats && ` · paint ${stats.timeMs.toFixed(1)}ms · ${stats.boxes} cajas · ${stats.runs} runs`}
        </span>
      </div>

      {/* Cuerpo: canvas + panel */}
      <div className="flex flex-1 min-h-0">
        {/* Área de render */}
        <div className={`flex-1 min-w-0 flex flex-col items-center overflow-auto bg-zinc-800 p-4 ${collapsed ? 'hidden' : ''}`}>
          <canvas
            ref={canvasRef}
            width={viewport.w * 2}
            height={viewport.h * 2}
            style={{ width: viewport.w, height: viewport.h }}
            className={`bg-white shadow-2xl ${inspect ? 'cursor-crosshair' : ''}`}
          />
          <div className="text-[10px] text-zinc-500 mt-2">
            renderizado por el motor Aurora · canvas {viewport.w}×{viewport.h} · dpr {engineRef.current?.dpr ?? 2}
          </div>
        </div>

        {/* Panel de herramientas */}
        <aside className="w-[380px] flex flex-col border-l border-zinc-800 bg-zinc-900 min-h-0">
          <div className="flex border-b border-zinc-800">
            {([
              ['console', 'Consola'],
              ['elements', 'Elementos'],
              ['styles', 'Estilos'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => { setTab(key); if (key === 'elements') refreshDom(); }}
                className={`flex-1 px-3 py-2 text-xs font-medium ${tab === key ? 'bg-zinc-800 text-teal-300 border-b-2 border-teal-500' : 'text-zinc-400 hover:text-zinc-200'}`}
              >
                {label}
              </button>
            ))}
            <button onClick={() => setCollapsed(true)} className="px-3 py-2 text-xs text-zinc-500 hover:text-zinc-300" title="Ocultar panel">▸</button>
          </div>

          {collapsed && (
            <button onClick={() => setCollapsed(false)} className="p-2 text-xs text-zinc-400 hover:text-zinc-200" title="Mostrar panel">◂ herramientas</button>
          )}

          {!collapsed && tab === 'console' && (
            <div className="flex-1 overflow-y-auto p-2 text-xs font-mono">
              <div className="flex justify-between items-center mb-1 sticky top-0 bg-zinc-900 z-10">
                <span className="text-zinc-600">{entries.length} mensajes</span>
                <button onClick={clearConsole} className="text-zinc-500 hover:text-zinc-300">limpiar</button>
              </div>
              {entries.length === 0 && <div className="text-zinc-600 italic p-2">Sin mensajes todavía.</div>}
              {entries.map((entry, i) => (
                <div key={i} className={`px-2 py-1 border-b border-zinc-800/50 whitespace-pre-wrap break-words ${LEVEL_COLORS[entry.level]}`}>
                  <span className="text-zinc-600 mr-1">
                    {entry.source === 'engine' ? '⚙' : '›'} {new Date(entry.time).toLocaleTimeString('es', { hour12: false })}
                  </span>
                  {entry.parts.map((p, j) => (
                    <span key={j} className="mr-1">{typeof p === 'object' ? safeJson(p) : String(p)}</span>
                  ))}
                </div>
              ))}
              <div ref={consoleEndRef} />
            </div>
          )}

          {!collapsed && tab === 'elements' && (
            <div className="flex-1 overflow-y-auto p-2 text-xs font-mono">
              {domTree ? (
                <DomTreeView
                  node={domTree}
                  expanded={expanded}
                  selectedUid={selectedUid}
                  onToggle={uid => setExpanded(prev => {
                    const next = new Set(prev);
                    if (next.has(uid)) next.delete(uid); else next.add(uid);
                    return next;
                  })}
                  onSelect={selectElement}
                />
              ) : (
                <div className="text-zinc-600 italic p-2">Cargando documento…</div>
              )}
            </div>
          )}

          {!collapsed && tab === 'styles' && (
            <div className="flex-1 overflow-y-auto p-2 text-xs">
              {selectedUid === null && <div className="text-zinc-600 italic p-2">Selecciona un elemento en la pestaña Elementos o con el modo Inspeccionar.</div>}
              {selectedUid !== null && stylesInfo && (
                <StylesView info={stylesInfo} />
              )}
              {selectedUid !== null && !stylesInfo && <div className="text-zinc-600 italic p-2">Sin información de estilos.</div>}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function safeJson(v: any): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

// ---------------------------------------------------------------------------
// Árbol de elementos
// ---------------------------------------------------------------------------
function DomTreeView({ node, expanded, selectedUid, onToggle, onSelect, depth = 0 }: {
  node: DomNodeView;
  expanded: Set<number>;
  selectedUid: number | null;
  onToggle: (uid: number) => void;
  onSelect: (uid: number) => void;
  depth?: number;
}) {
  const hasChildren = node.children.length > 0;
  const isOpen = expanded.has(node.uid);
  const tagLabel = `<${node.tag}${node.id ? ` id="${node.id}"` : ''}${node.classes?.length ? ` class="${node.classes.join(' ')}"` : ''}>`;
  return (
    <div>
      <div
        className={`flex items-center gap-1 px-1 rounded hover:bg-zinc-800 cursor-pointer ${selectedUid === node.uid ? 'bg-violet-900/40' : ''}`}
        style={{ paddingLeft: depth * 12 + 4 }}
        onClick={() => onSelect(node.uid)}
      >
        <button
          className="w-4 text-zinc-500 hover:text-zinc-300"
          onClick={e => { e.stopPropagation(); if (hasChildren) onToggle(node.uid); }}
        >
          {hasChildren ? (isOpen ? '▾' : '▸') : '·'}
        </button>
        <span className="text-teal-300">{tagLabel}</span>
        {node.box && <span className="text-zinc-600 text-[10px] ml-1">{node.box.w}×{node.box.h}</span>}
      </div>
      {isOpen && node.children.map(child => (
        <DomTreeView
          key={child.uid}
          node={child}
          expanded={expanded}
          selectedUid={selectedUid}
          onToggle={onToggle}
          onSelect={onSelect}
          depth={depth + 1}
        />
      ))}
      {isOpen && hasChildren && (
        <div className="text-teal-300/60" style={{ paddingLeft: depth * 12 + 16 }}>{`</${node.tag}>`}</div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vista de estilos computados
// ---------------------------------------------------------------------------
function StylesView({ info }: { info: any }) {
  const box = info.box;
  return (
    <div className="space-y-3">
      {box && (
        <div className="bg-zinc-800/60 rounded-md p-2">
          <div className="text-zinc-400 mb-1 font-semibold">Box model</div>
          <div className="grid grid-cols-2 gap-1 text-[11px] text-zinc-300">
            <span>posición: {box.x}, {box.y}</span>
            <span>tamaño: {Math.round(box.width)} × {Math.round(box.height)}</span>
            <span>margin: {box.margin.map(fmtPx).join(' ')}</span>
            <span>padding: {box.padding.map(fmtPx).join(' ')}</span>
            <span>border: {box.border.map(fmtPx).join(' ')}</span>
          </div>
        </div>
      )}
      <div>
        <div className="text-zinc-400 mb-1 font-semibold">Reglas aplicadas</div>
        {info.rules?.length === 0 && <div className="text-zinc-600 italic">Ninguna regla coincide.</div>}
        {info.rules?.map((r: any, i: number) => (
          <div key={i} className="bg-zinc-800/60 rounded-md p-2 mb-1">
            <div className="flex justify-between">
              <span className="text-teal-300">{r.selectorText}</span>
              <span className="text-zinc-500">{r.specificity.join(',')}</span>
            </div>
            {r.sheetUrl && <div className="text-[10px] text-zinc-600">{r.sheetUrl}</div>}
            <div className="mt-1 text-zinc-300">
              {r.declarations.map((d: any, j: number) => (
                <div key={j} className="flex gap-2">
                  <span className="text-violet-300">{d.prop}:</span>
                  <span className="text-amber-200/90">{d.value}{d.important ? ' !important' : ''}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div>
        <div className="text-zinc-400 mb-1 font-semibold">Estilos computados</div>
        <div className="text-zinc-300">
          {info.computed?.map(([prop, value]: [string, string]) => (
            <div key={prop} className="flex gap-2">
              <span className="text-violet-300">{prop}:</span>
              <span className="text-zinc-200 break-all">{value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function fmtPx(n: number): string {
  return `${Math.round(n * 10) / 10}px`;
}
