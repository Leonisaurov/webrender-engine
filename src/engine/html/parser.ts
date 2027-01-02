// Tree builder HTML — construcción del árbol DOM a partir de los tokens.
// Sigue la lógica de los "insertion modes" de la especificación en versión
// práctica: html/head/body implícitos, cierre automático (p, li, dt/dd,
// td/th/tr, opciones, headings), foster parenting mínimo y contenido
// extranjero SVG. Recupera documentos malformados de forma razonable.

import { HTMLTokenizer, Token, VOID_ELEMENTS } from './tokenizer';
import { decodeEntities, escapeHtml } from './entities';
import { hasMutationObservers, queueMutationRecord } from '../dom/mutation';
import {
  Document, DocumentFragment, DocumentType, DomNode, Element, Text, Comment,
  elementWithStyle, domHooks, measureUtf8BytesAtMost,
} from '../dom/nodes';

const BLOCK_CLOSERS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'section',
  'article', 'header', 'footer', 'nav', 'aside', 'table', 'blockquote', 'pre',
  'form', 'hr', 'dl', 'figure', 'figcaption', 'main', 'address', 'fieldset',
  'details', 'dialog', 'video', 'audio', 'canvas',
]);
const HEAD_ELEMENTS = new Set(['base', 'link', 'meta', 'title', 'style', 'script', 'noscript', 'template']);
const SPECIAL_TEXT_NO_ENTITIES = new Set(['script', 'style']);

export class ParseError { line = 0; message: string; constructor(m: string) { this.message = m; } }

interface OpenEntry {
  node: DomNode;
  tag: string;          // nombre de etiqueta (minúsculas)
  namespace: 'html' | 'svg' | 'math';
}

export class HTMLParser {
  private doc: Document;
  private stack: OpenEntry[] = [];
  private bodyStarted = false;
  private headDone = false;
  private parsingFragment = false;
  errors: string[] = [];
  scripts: Element[] = [];
  /** Contexto de fragmento: elemento bajo el que se parsea (para innerHTML) */
  private fragmentContext: Element | null = null;

  constructor(fragmentContext?: Element) {
    this.doc = new Document();
    this.fragmentContext = fragmentContext ?? null;
  }

  private docOut: Document | null = null;
  /** Parsea un documento completo. */
  static parseDocument(input: string): HTMLParser {
    const p = new HTMLParser();
    p.parse(input);
    p.docOut = p.doc;
    return p;
  }
  getDocument(): Document {
    return this.docOut ?? this.doc;
  }

  /** Parsea un fragmento (contenido de innerHTML / template). */
  static parseFragment(input: string, context?: Element): DocumentFragment {
    const frag = new DocumentFragment(context?.ownerDocument ?? null);
    const p = new HTMLParser(context);
    p.parse(input, frag as unknown as DomNode);
    return frag;
  }

  private parse(input: string, root?: DomNode) {
    const tok = new HTMLTokenizer(input);
    // Inicializar el árbol
    if (this.fragmentContext) {
      this.parsingFragment = true;
      this.stack.push({ node: this.fragmentContext, tag: '#fragment-root', namespace: 'html' });
    } else if (root) {
      this.parsingFragment = true;
      this.stack.push({ node: root, tag: '#fragment-root', namespace: 'html' });
    } else {
      this.doc = new Document();
      // Sin una declaración DOCTYPE, los navegadores usan el modo quirks.
      // Un DOCTYPE html válido cambia el modo al procesar su token.
      this.doc.compatMode = 'BackCompat';
      this.stack.push({ node: this.doc, tag: '#document', namespace: 'html' });
    }

    let token: Token | null;
    while ((token = tok.next()) !== null) {
      this.processToken(token);
    }
    // Cerrar lo que quede abierto
    while (this.stack.length > 1) this.stack.pop();
    if (!this.fragmentContext && !root) {
      this.finalizeDocument();
    }
  }

  /** Only fresh nodes in a newly parsed, unexposed document may use this path.
   * The normal DOM mutation implementation invalidates computed style on the
   * entire sibling subtree; no such state exists before parseDocument returns.
   * Other contexts (including innerHTML and fragments) keep ordinary mutation
   * semantics, observer delivery and invalidation. */
  private insertParsedNode(parent: DomNode, node: DomNode, ref: DomNode | null = null): void {
    if (this.parsingFragment || parent._engine || node._engine || node.parentNode ||
        node.childNodes.length !== 0 || (parent !== this.doc && parent.ownerDocument !== this.doc) ||
        hasMutationObservers()) {
      parent.insertBefore(node, ref);
      return;
    }
    const index = ref && ref.parentNode === parent
      ? parent.childNodes.indexOf(ref) : parent.childNodes.length;
    const previousSibling = index > 0 ? parent.childNodes[index - 1] : null;
    const nextSibling = index < parent.childNodes.length ? parent.childNodes[index] : null;
    node.parentNode = parent;
    node.ownerDocument = this.doc;
    if (index === parent.childNodes.length) parent.childNodes.push(node);
    else parent.childNodes.splice(index, 0, node);
    parent._elChildren = null;
    queueMutationRecord({ type: 'childList', target: parent, addedNodes: [node], removedNodes: [], previousSibling, nextSibling });
    // Match the initial flags produced by ordinary insertion. Earlier parsed
    // siblings already have these values and cannot gain computed render state
    // before this synchronous, unexposed document is returned.
    if (node.nodeType === 1) (node as Element)._cascadeDirty = true;
    if (parent.nodeType === 1) (parent as Element)._cascadeDirty = true;
  }

  private get current(): DomNode {
    return this.stack[this.stack.length - 1].node;
  }

  private get inForeignContent(): boolean {
    return this.stack[this.stack.length - 1].namespace !== 'html';
  }

  private processToken(t: Token) {
    switch (t.type) {
      case 'text': {
        const data = t.rawName ? (t.data ?? '') : decodeEntities(t.data ?? '');
        if (this.inForeignContent || SPECIAL_TEXT_NO_ENTITIES.has(this.stack[this.stack.length - 1].tag)) {
          this.insertText(t.data ?? ''); // rawtext sin decodificar
        } else {
          this.insertText(data);
        }
        break;
      }
      case 'comment': {
        this.insertNode(new Comment(t.data ?? ''));
        break;
      }
      case 'doctype': {
        if (!this.parsingFragment && !this.doc.doctype) {
          const raw = (t.data ?? '').trim();
          const name = raw.match(/^[^\s]+/)?.[0] ?? 'html';
          const doctype = new DocumentType(name);
          const root = this.doc.documentElement;
          this.insertParsedNode(this.doc, doctype, root);
          // Los DOCTYPE heredados o mal formados también caen en quirks.
          const quirksPublicId = /PUBLIC\s+["'][^"']*(?:HTML 3\.2 Final|HTML 4\.0 Transitional|HTML 4\.0 Frameset|W3 HTML Strict 3\.0)[^"']*["']/i.test(raw);
          this.doc.compatMode = name.toLowerCase() === 'html' && !quirksPublicId ? 'CSS1Compat' : 'BackCompat';
        }
        break;
      }
      case 'start': {
        this.insertStartElement(t);
        break;
      }
      case 'end': {
        this.processEndTag(t);
        break;
      }
    }
  }

  private insertText(data: string) {
    if (data === '') return;
    const cur = this.stack[this.stack.length - 1];
    // Foster parenting mínimo: texto directo en tabla (fuera de celdas)
    const tag = cur.tag;
    if (!this.fragmentContext && (tag === 'table' || tag === 'tbody' || tag === 'thead' || tag === 'tfoot' || tag === 'tr')) {
      if (data.trim() !== '') {
        const tableNode = this.stack.find(e => e.tag === 'table');
        if (tableNode && tableNode.node.parentNode) {
          const text = new Text(data);
          this.insertParsedNode(tableNode.node.parentNode, text, tableNode.node);
          return;
        }
      }
    }
    const last = cur.node.lastChild;
    if (last && last.nodeType === 3) {
      (last as Text).data += data;
    } else {
      this.insertParsedNode(cur.node, new Text(data));
    }
  }

  private insertNode(node: DomNode) {
    this.insertParsedNode(this.current, node);
    if (node.nodeType === 1) {
      (node as Element).ownerDocument = this.doc;
    }
  }

  private autoCloseBefore(tag: string): boolean {
    let did = false;
    const top = () => this.stack[this.stack.length - 1];
    // <p> cerrado por bloques
    if (BLOCK_CLOSERS.has(tag) && tag !== 'p') {
      while (top().tag === 'p') { this.stack.pop(); did = true; }
    }
    if (tag === 'li') {
      while (top().tag === 'li' || top().tag === 'p') { this.stack.pop(); did = true; }
    }
    if (tag === 'dt' || tag === 'dd') {
      while (top().tag === 'dt' || top().tag === 'dd' || top().tag === 'p') { this.stack.pop(); did = true; }
    }
    if (tag === 'option') {
      while (top().tag === 'option' || top().tag === 'p') { this.stack.pop(); did = true; }
    }
    if (tag === 'td' || tag === 'th') {
      while (top().tag === 'td' || top().tag === 'th') { this.stack.pop(); did = true; }
    }
    if (tag === 'tr') {
      while (top().tag === 'td' || top().tag === 'th' || top().tag === 'tr') { this.stack.pop(); did = true; }
    }
    if (tag === 'tbody' || tag === 'thead' || tag === 'tfoot') {
      while (top().tag === 'td' || top().tag === 'th' || top().tag === 'tr' ||
             top().tag === 'tbody' || top().tag === 'thead' || top().tag === 'tfoot') {
        this.stack.pop(); did = true;
      }
    }
    if (/^h[1-6]$/.test(tag)) {
      while (/^h[1-6]$/.test(top().tag)) { this.stack.pop(); did = true; }
    }
    if (tag === 'a') {
      while (top().tag === 'a') { this.stack.pop(); did = true; }
    }
    return did;
  }

  private insertStartElement(t: Token) {
    const tag = t.name!;
    if (this.inForeignContent) {
      this.insertForeignStart(t, tag);
      return;
    }

    // --- Gestión html/head/body ---
    if (!this.fragmentContext) {
      if (tag === 'html') {
        // Atributos del <html> explícito
        const htmlEl = this.ensureHtml(t);
        if (this.stack[this.stack.length - 1].tag === '#document') {
          this.stack.push({ node: htmlEl, tag: 'html', namespace: 'html' });
        }
        return;
      }
      if (HEAD_ELEMENTS.has(tag) && !this.bodyStarted && !this.headDone) {
        this.ensureHtml(null);
        if (!this.stack.some(e => e.tag === 'head')) {
          const head = elementWithStyle('head');
          this.doc.head = head;
          this.appendChildToHtml(head);
          this.stack.push({ node: head, tag: 'head', namespace: 'html' });
        }
        if (tag === 'head') return; // la etiqueta <head> explícita ya está en el stack
        this.insertRegularElement(t, tag);
        return;
      }
      if (tag === 'body') {
        this.ensureHtml(null);
        const existing = this.doc.body;
        if (existing && this.bodyStarted) {
          // <body> duplicado: fusionar atributos
          for (const [k, v] of t.attrs ?? []) {
            if (!existing.hasAttribute(k)) existing.setAttribute(k, v);
          }
          return;
        }
        if (!this.doc.body) {
          const body = elementWithStyle('body');
          this.doc.body = body;
          this.appendChildToHtml(body);
          this.stack.push({ node: body, tag: 'body', namespace: 'html' });
        }
        this.bodyStarted = true;
        this.headDone = true;
        return;
      }
    }

    // Cierre automático
    if (this.autoCloseBefore(tag)) {
      // nada más
    }

    // head → body implícito si aparece contenido de body
    if (!this.fragmentContext && !this.bodyStarted) {
      const top = this.stack[this.stack.length - 1].tag;
      const isHeadOnly = HEAD_ELEMENTS.has(tag);
      if (top === 'head' && !isHeadOnly) {
        this.stack.pop();
        this.headDone = true;
        this.openBodyImplicit();
      } else if ((top === 'html' || top === '#document') && !isHeadOnly && !HEAD_ELEMENTS.has(tag)) {
        this.openBodyImplicit();
      }
    }

    this.insertRegularElement(t, tag);
  }

  private openBodyImplicit() {
    if (!this.doc.body) {
      const body = elementWithStyle('body');
      this.doc.body = body;
      this.appendChildToHtml(body);
    }
    this.stack.push({ node: this.doc.body!, tag: 'body', namespace: 'html' });
    this.bodyStarted = true;
    this.headDone = true;
  }

  private htmlElement: Element | null = null;
  private ensureHtml(t: Token | null): Element {
    if (!this.htmlElement) {
      this.htmlElement = elementWithStyle('html');
      this.doc.documentElement = this.htmlElement;
      if (this.doc.childNodes.some(n => n.nodeType === 1)) {
        // ya existe (parse en dos fases no ocurre aquí)
      }
      this.insertParsedNode(this.doc, this.htmlElement);
    }
    if (t) for (const [k, v] of t.attrs ?? []) this.htmlElement.setAttribute(k, v);
    return this.htmlElement;
  }
  private appendChildToHtml(el: Element) {
    this.ensureHtml(null);
    this.insertParsedNode(this.htmlElement!, el);
  }

  private insertRegularElement(t: Token, tag: string) {
    // raíz de contenido extranjero: <svg> / <math> establecen el namespace
    const foreignRoot = tag === 'svg' || tag === 'math' ? (tag as 'svg' | 'math') : null;
    const el = elementWithStyle(tag, foreignRoot ?? 'html');
    if (foreignRoot) el.namespace = foreignRoot;
    for (const [k, v] of t.attrs ?? []) {
      if (foreignRoot === 'svg') setForeignAttribute(el, adjustSvgAttrName(k.toLowerCase()), decodeEntities(v));
      else if (foreignRoot) setForeignAttribute(el, k, decodeEntities(v));
      else el.setAttribute(k, decodeEntities(v));
    }
    applyPresentationalHints(el, tag);
    this.insertNode(el);
    if (tag === 'script') this.scripts.push(el);
    if (!VOID_ELEMENTS.has(tag) && !t.selfClosing) {
      this.stack.push({ node: el, tag, namespace: (foreignRoot ?? 'html') as 'html' | 'svg' | 'math' });
    }
  }

  private insertForeignStart(t: Token, rawTag: string) {
    const top = this.stack[this.stack.length - 1];
    // Volver a HTML si cerramos svg/math
    if (t.type === 'end') return;
    const isSelfClosing = !!t.selfClosing;
    // Ajuste de nombres SVG (HTML §13.2.6.2: los nombres se minúsculizan y
    // se corrigen con la tabla de ajuste — linearGradient, clipPath, viewBox…)
    const isSvg = top.namespace === 'svg';
    const name = isSvg ? adjustSvgTagName((t.rawName ?? rawTag ?? rawTag).toLowerCase()) : (t.rawName || rawTag);
    const el = elementWithStyle(name, isSvg ? 'svg' : 'math');
    if (isSvg) el.namespace = 'svg';
    for (const [k, v] of t.attrs ?? []) {
      const key = isSvg ? adjustSvgAttrName(k.toLowerCase()) : k;
      setForeignAttribute(el, key, decodeEntities(v));
    }
    this.insertNode(el);
    if (!isSelfClosing) {
      this.stack.push({ node: el, tag: name.toLowerCase(), namespace: el.namespace as 'svg' | 'math' });
    }
  }

  private processEndTag(t: Token) {
    const tag = t.name!;
    if (this.inForeignContent) {
      // Buscar el elemento correspondiente en el stack extranjero
      const idxFromTop = [...this.stack].reverse().findIndex(e => e.tag === tag);
      if (idxFromTop >= 0) {
        // Cerrar hasta él
        for (let i = 0; i <= idxFromTop; i++) this.stack.pop();
        // Si ahora el top es html, volvemos a contexto HTML
        if (this.stack[this.stack.length - 1].tag === 'html' || this.stack[this.stack.length - 1].tag === 'body') {
          // el namespace del stack entry es html, así que inForeignContent será false
        }
      }
      return;
    }
    if (!this.fragmentContext) {
      if (tag === 'body') { this.bodyStarted = true; return; }
      if (tag === 'head') {
        this.headDone = true;
        // cerrar el <head> abierto (y todo lo que quede dentro de él)
        for (let i = this.stack.length - 1; i >= 1; i--) {
          if (this.stack[i].tag === 'head') { this.stack.length = i; break; }
        }
        return;
      }
      if (tag === 'html') return;
    }
    // Buscar el elemento abierto correspondiente
    for (let i = this.stack.length - 1; i >= 1; i--) {
      if (this.stack[i].tag === tag) {
        this.stack.length = i; // cierra también los elementos anidados sin cerrar
        return;
      }
    }
    // End tag sin apertura: ignorar
    this.errors.push(`end tag inesperado </${tag}>`);
  }

  private finalizeDocument() {
    if (!this.doc.documentElement) {
      this.ensureHtml(null);
    }
    if (!this.doc.body) {
      this.openBodyImplicit();
      // el body implícito queda abierto en el stack pero ya cerramos todo;
      // sacarlo si quedó
      const top = this.stack[this.stack.length - 1];
      if (top && top.tag === 'body') this.stack.pop();
    }
  }
}

// ---------------------------------------------------------------------------
// Registro de hooks para innerHTML/outerHTML
// ---------------------------------------------------------------------------
domHooks.parseHtmlIntoElement = (el, html) => {
  const frag = HTMLParser.parseFragment(html, el);
  for (const child of [...frag.childNodes]) el.appendChild(child);
};
domHooks.serializeElementChildren = (el) => {
  let out = '';
  for (const child of el.childNodes) out += serializeNode(child);
  return out;
};
domHooks.serializeElement = (el) => {
  return serializeNode(el);
};
domHooks.serializeElementChildrenBounded = (el, maxVisitedNodes, maxBytes) =>
  serializeElementChildrenBounded(el, maxVisitedNodes, maxBytes);
domHooks.serializeElementBounded = (el, maxVisitedNodes, maxBytes) =>
  serializeNodesBounded([el], maxVisitedNodes, maxBytes);
domHooks.parseFragment = (html, ownerDoc) => {
  const frag = HTMLParser.parseFragment(html);
  frag.ownerDocument = ownerDoc;
  for (const d of frag.descendants()) d.ownerDocument = ownerDoc;
  return frag;
};

export function serializeNode(node: DomNode): string {
  switch (node.nodeType) {
    case 3: return escapeHtml((node as Text).data);
    case 8: return `<!--${(node as Comment).data}-->`;
    case 1: {
      const el = node as Element;
      let out = `<${el.tagName}`;
      for (const [k, v] of el._attrs) {
        out += ` ${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
      }
      if (VOID_ELEMENTS.has(el.tagName)) return out + '>';
      out += '>';
      for (const child of el.childNodes) out += serializeNode(child);
      return out + `</${el.tagName}>`;
    }
    default: return '';
  }
}


function measureEscapedHtmlBytesAtMost(value: string, maximumBytes: number, attribute: boolean): number | null {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code === 0x26) bytes += 5;
    else if (!attribute && (code === 0x3c || code === 0x3e)) bytes += 4;
    else if (attribute && code === 0x22) bytes += 6;
    else if (code <= 0x7f) bytes++;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; index++; }
      else bytes += 3;
    } else bytes += 3;
    if (bytes > maximumBytes) return null;
  }
  return bytes;
}

function serializeElementChildrenBounded(el: Element, maxVisitedNodes: number, maxBytes: number): string {
  return serializeNodesBounded(el.childNodes, maxVisitedNodes, maxBytes);
}

function serializeNodesBounded(nodes: DomNode[], maxVisitedNodes: number, maxBytes: number): string {
  const parts: string[] = [];
  let outputBytes = 0;
  let visitedNodes = 0;
  const append = (value: string): void => {
    const bytes = measureUtf8BytesAtMost(value, maxBytes - outputBytes);
    if (bytes === null) throw new Error(`DOM innerHTML exceeds the ${maxBytes}-byte output limit`);
    outputBytes += bytes;
    parts.push(value);
  };
  const appendEscaped = (value: string, attribute: boolean): void => {
    const bytes = measureEscapedHtmlBytesAtMost(value, maxBytes - outputBytes, attribute);
    if (bytes === null) throw new Error(`DOM innerHTML exceeds the ${maxBytes}-byte output limit`);
    const escaped = attribute
      ? value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
      : escapeHtml(value);
    outputBytes += bytes;
    parts.push(escaped);
  };

  const stack: Array<{ nodes: DomNode[]; index: number; closeTag?: string }> = [{ nodes, index: 0 }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.nodes.length) {
      stack.pop();
      if (frame.closeTag !== undefined) {
        append('</');
        append(frame.closeTag);
        append('>');
      }
      continue;
    }

    const node = frame.nodes[frame.index++];
    if (visitedNodes >= maxVisitedNodes) {
      throw new Error(`DOM traversal exceeds the ${maxVisitedNodes}-node limit`);
    }
    visitedNodes++;

    if (node.nodeType === 3) {
      appendEscaped((node as Text).data, false);
    } else if (node.nodeType === 8) {
      append('<!--');
      append((node as Comment).data);
      append('-->');
    } else if (node.nodeType === 1) {
      const child = node as Element;
      append('<');
      append(child.tagName);
      for (const [name, value] of child._attrs) {
        append(' ');
        append(name);
        append('="');
        appendEscaped(value, true);
        append('"');
      }
      append('>');
      if (!VOID_ELEMENTS.has(child.tagName)) {
        stack.push({ nodes: child.childNodes, index: 0, closeTag: child.tagName });
      }
    }
  }
  return parts.join('');
}

export { Document };

// ---------------------------------------------------------------------------
// Ajuste de nombres SVG (HTML Standard §13.2.6.2)
// ---------------------------------------------------------------------------
const SVG_TAG_ADJUST: Record<string, string> = {
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath',
  foreignobject: 'foreignObject',
  textpath: 'textPath',
  feblend: 'feBlend',
  fecolormatrix: 'feColorMatrix',
  fecomponenttransfer: 'feComponentTransfer',
  fecomposite: 'feComposite',
  feconvolvematrix: 'feConvolveMatrix',
  fediffuselighting: 'feDiffuseLighting',
  fedisplacementmap: 'feDisplacementMap',
  fedistantlight: 'feDistantLight',
  fedropshadow: 'feDropShadow',
  femerge: 'feMerge',
  femergenode: 'feMergeNode',
  femorphology: 'feMorphology',
  feoffset: 'feOffset',
  fepointlight: 'fePointLight',
  fespecularlighting: 'feSpecularLighting',
  fespotlight: 'feSpotLight',
  fetile: 'feTile',
  feturbulence: 'feTurbulence',
  animatemotion: 'animateMotion',
  animatetransform: 'animateTransform',
};

const SVG_ATTR_ADJUST: Record<string, string> = {
  attributename: 'attributeName', attributetype: 'attributeType',
  basefrequency: 'baseFrequency', baseprofile: 'baseProfile',
  calcmode: 'calcMode', clippathunits: 'clipPathUnits',
  contentscripttype: 'contentScriptType', contentstyletype: 'contentStyleType',
  diffuseconstant: 'diffuseConstant', edgemode: 'edgeMode',
  filterunits: 'filterUnits', glyphref: 'glyphRef',
  gradienttransform: 'gradientTransform', gradientunits: 'gradientUnits',
  kernelmatrix: 'kernelMatrix', kernelunitlength: 'kernelUnitLength',
  keypoints: 'keyPoints', keysplines: 'keySplines', keytimes: 'keyTimes',
  lengthadjust: 'lengthAdjust', limitingconeangle: 'limitingConeAngle',
  markerheight: 'markerHeight', markerunits: 'markerUnits', markerwidth: 'markerWidth',
  maskcontentunits: 'maskContentUnits', maskunits: 'maskUnits',
  numoctaves: 'numOctaves', pathlength: 'pathLength',
  patterncontentunits: 'patternContentUnits', patterntransform: 'patternTransform',
  patternunits: 'patternUnits', pointsatx: 'pointsAtX', pointsaty: 'pointsAtY', pointsatz: 'pointsAtZ',
  preservealpha: 'preserveAlpha', preserveaspectratio: 'preserveAspectRatio',
  primitiveunits: 'primitiveUnits', refx: 'refX', refy: 'refY',
  repeatcount: 'repeatCount', repeatdur: 'repeatDur',
  requiredextensions: 'requiredExtensions', requiredfeatures: 'requiredFeatures',
  specularconstant: 'specularConstant', specularexponent: 'specularExponent',
  spreadmethod: 'spreadMethod', startoffset: 'startOffset',
  stddeviation: 'stdDeviation', stitchtiles: 'stitchTiles',
  surfacescale: 'surfaceScale', systemlanguage: 'systemLanguage',
  tablevalues: 'tableValues', targetx: 'targetX', targety: 'targetY',
  textlength: 'textLength', viewbox: 'viewBox', viewtarget: 'viewTarget',
  xchannelselector: 'xChannelSelector', ychannelselector: 'yChannelSelector',
  zoomandpan: 'zoomAndPan',
};

function adjustSvgTagName(lower: string): string {
  return SVG_TAG_ADJUST[lower] ?? lower;
}
function setForeignAttribute(el: Element, name: string, value: string): void {
  const colon = name.indexOf(':');
  if (colon < 0) { el.setAttribute(name, value); return; }
  const prefix = name.slice(0, colon);
  const namespace = prefix === 'xlink' ? 'http://www.w3.org/1999/xlink'
    : prefix === 'xml' ? 'http://www.w3.org/XML/1998/namespace'
      : prefix === 'xmlns' ? 'http://www.w3.org/2000/xmlns/' : null;
  el.setAttributeNS(namespace, name, value);
}

function adjustSvgAttrName(lower: string): string {
  return SVG_ATTR_ADJUST[lower] ?? lower;
}

// ---------------------------------------------------------------------------
// Atributos de presentación (HTML §14.3.2, obsoletos pero universales en
// páginas reales: Hacker News, documentación antigua…). Se traducen a estilo
// inline en tiempo de parseo, como hacen los navegadores con sus "hints".
// ---------------------------------------------------------------------------
const PRES_ALIGNS = new Set(['left', 'center', 'right', 'justify']);
const NUM_RE = /^\d+$/;
const PCT_RE = /^\d+%$/;

function applyPresentationalHints(el: Element, tag: string): void {
  const a = (n: string) => el.getAttribute(n);
  const decls: string[] = [];
  const bg = a('bgcolor');
  if (bg) decls.push(`background-color:${bg}`);
  const valign = a('valign');
  if (valign) decls.push(`vertical-align:${valign}`);
  const w = a('width');
  if (w && NUM_RE.test(w)) decls.push(`width:${w}px`);
  else if (w && PCT_RE.test(w)) decls.push(`width:${w}`);
  const h = a('height');
  if (h && NUM_RE.test(h)) decls.push(`height:${h}px`);
  else if (h && PCT_RE.test(h)) decls.push(`height:${h}`);
  const align = a('align');
  if (align && PRES_ALIGNS.has(align)) {
    if (tag === 'img') {
      // alineación de imagen: float para left/right (histórico)
      if (align === 'left' || align === 'right') decls.push(`float:${align}`);
    } else if (tag === 'table') {
      // alineación horizontal de la caja de la tabla (margins auto)
      if (align === 'center') decls.push('margin-left:auto', 'margin-right:auto');
      else if (align === 'right') decls.push('margin-left:auto');
      else if (align === 'left') decls.push('margin-right:auto');
    } else {
      decls.push(`text-align:${align}`);
    }
  }
  const spacing = a('cellspacing');
  if (spacing && NUM_RE.test(spacing) && tag === 'table') decls.push(`border-spacing:${spacing}px`);
  // Se guardan como pistas de presentación (prioridad baja, por debajo del CSS
  // del autor). Antes se escribían en style="" y ganaban a las clases: una
  // imagen con width="560" ignoraba `img { width: 100%; height: auto }`.
  if (decls.length) {
    const hints = ((el as any)._presHints as Map<string, string> | undefined)
      ?? ((el as any)._presHints = new Map<string, string>());
    for (const decl of decls) {
      const idx = decl.indexOf(':');
      if (idx > 0) hints.set(decl.slice(0, idx).trim(), decl.slice(idx + 1).trim());
    }
  }
}
