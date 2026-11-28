// Tokenizer HTML5 — máquina de estados según la especificación de parsing de HTML
// (versión práctica: cubre data, tags, atributos, comentarios, doctype, RAWTEXT/RCDATA,
// y contenido extranjero SVG/MathML con CDATA).

export type TokenType = 'text' | 'start' | 'end' | 'comment' | 'doctype';

export interface Token {
  type: TokenType;
  name?: string;           // tagName en minúsculas (salvo contenido extranjero)
  selfClosing?: boolean;
  attrs?: Map<string, string>;
  data?: string;           // texto / contenido de comentario
  rawName?: string;        // nombre con mayúsculas originales (foreign content)
}

export const RAWTEXT_ELEMENTS = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
export const RCDATA_ELEMENTS = new Set(['textarea', 'title']);
export const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr', 'basefont', 'bgsound', 'frame', 'keygen',
]);

type State =
  | 'data' | 'tagOpen' | 'tagName' | 'beforeAttrName' | 'attrName' | 'afterAttrName'
  | 'beforeAttrValue' | 'attrValueDQ' | 'attrValueSQ' | 'attrValueUQ' | 'afterAttrValueQuoted'
  | 'selfClosingStart' | 'endTagOpen' | 'markupDeclarationOpen' | 'commentStart'
  | 'comment' | 'commentEnd' | 'doctype' | 'rawText' | 'rawTextEndTagOpen'
  | 'rawTextEndTagName' | 'rcdata' | 'rcdataEndTagOpen' | 'rcdataEndTagName'
  | 'cdata';

export interface TokenizerError { code: string; offset: number; }

export class HTMLTokenizer {
  private input: string;
  private pos = 0;
  private state: State = 'data';
  private current: Token | null = null;
  private attrNameBuf = '';
  private attrValueBuf = '';
  private pendingAttrName = '';
  private lastTagRawName = '';
  private rawTextTarget = '';
  private rcdataTarget = '';
  errors: TokenizerError[] = [];

  constructor(input: string) {
    this.input = input;
  }

  /** Obtiene el siguiente token; null al terminar. */
  next(): Token | null {
    for (;;) {
      if (this.pos >= this.input.length) {
        // Fin de entrada: emitir token en curso
        if (this.current) {
          const t = this.current;
          this.current = null;
          return t;
        }
        return null;
      }
      const ch = this.input[this.pos];
      const st = this.state;
      switch (st) {
        case 'data': {
          if (ch === '<') { this.state = 'tagOpen'; this.pos++; continue; }
          // Consumir run de texto
          let start = this.pos;
          while (this.pos < this.input.length && this.input[this.pos] !== '<') this.pos++;
          return { type: 'text', data: this.input.slice(start, this.pos) };
        }
        case 'tagOpen': {
          if (ch === '!') { this.state = 'markupDeclarationOpen'; this.pos++; continue; }
          if (ch === '/') { this.state = 'endTagOpen'; this.pos++; continue; }
          if (/[a-zA-Z]/.test(ch)) {
            this.current = { type: 'start', name: '', attrs: new Map(), rawName: '' };
            this.state = 'tagName';
            continue; // no avanzar: tagName procesa este carácter
          }
          if (ch === '?') {
            this.errors.push({ code: 'unexpected-question-mark', offset: this.pos });
            this.current = { type: 'comment', data: '' };
            this.pos++; continue;
          }
          // '<' seguido de no-etiqueta → texto literal
          return { type: 'text', data: '<' };
        }
        case 'endTagOpen': {
          if (/[a-zA-Z]/.test(ch)) {
            this.current = { type: 'end', name: '', attrs: new Map(), rawName: '' };
            this.state = 'tagName';
            continue;
          }
          if (ch === '>') { this.state = 'data'; this.pos++; this.errors.push({ code: 'empty-end-tag', offset: this.pos }); continue; }
          this.errors.push({ code: 'unexpected-char-in-end-tag', offset: this.pos });
          this.current = { type: 'comment', data: '' };
          this.state = 'comment';
          continue;
        }
        case 'tagName': {
          if (ch === '/' || ch === '>' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
            this.finishTagName();
            if (ch === '>') { this.pos++; return this.emitCurrent(); }
            if (ch === '/') { this.state = 'selfClosingStart'; this.pos++; continue; }
            this.state = 'beforeAttrName'; this.pos++; continue;
          }
          this.current!.name += ch.toLowerCase();
          this.current!.rawName += ch;
          this.pos++;
          continue;
        }
        case 'selfClosingStart': {
          if (ch === '>') {
            this.current!.selfClosing = true;
            this.pos++;
            return this.emitCurrent();
          }
          this.errors.push({ code: 'unexpected-solidus', offset: this.pos });
          this.state = 'beforeAttrName';
          continue;
        }
        case 'beforeAttrName': {
          if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') { this.pos++; continue; }
          if (ch === '>') { this.pos++; return this.emitCurrent(); }
          if (ch === '/') { this.state = 'selfClosingStart'; this.pos++; continue; }
          if (ch === '=') {
            this.errors.push({ code: 'unexpected-equals-before-attr', offset: this.pos });
            this.attrNameBuf = '='; this.attrValueBuf = '';
            this.state = 'attrName'; this.pos++; continue;
          }
          this.attrNameBuf = ''; this.attrValueBuf = '';
          this.state = 'attrName';
          continue;
        }
        case 'attrName': {
          if (ch === '=' || ch === '>' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
            this.pendingAttrName = this.attrNameBuf;
            if (ch === '=') { this.state = 'beforeAttrValue'; this.pos++; continue; }
            // atributo sin valor
            this.commitAttr();
            if (ch === '>') { this.pos++; return this.emitCurrent(); }
            this.state = 'beforeAttrName'; this.pos++; continue;
          }
          this.attrNameBuf += ch;
          this.pos++;
          continue;
        }
        case 'afterAttrName': {
          if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') { this.pos++; continue; }
          if (ch === '>') { this.pos++; return this.emitCurrent(); }
          if (ch === '/') { this.state = 'selfClosingStart'; this.pos++; continue; }
          if (ch === '=') { this.state = 'beforeAttrValue'; this.pos++; continue; }
          this.attrNameBuf = ''; this.attrValueBuf = '';
          this.state = 'attrName';
          continue;
        }
        case 'beforeAttrValue': {
          if (ch === '"') { this.state = 'attrValueDQ'; this.pos++; continue; }
          if (ch === "'") { this.state = 'attrValueSQ'; this.pos++; continue; }
          if (ch === '>') { this.commitAttr(); this.pos++; return this.emitCurrent(); }
          this.state = 'attrValueUQ'; continue;
        }
        case 'attrValueDQ': {
          if (ch === '"') { this.commitAttr(); this.state = 'afterAttrValueQuoted'; this.pos++; continue; }
          this.attrValueBuf += ch; this.pos++; continue;
        }
        case 'attrValueSQ': {
          if (ch === "'") { this.commitAttr(); this.state = 'afterAttrValueQuoted'; this.pos++; continue; }
          this.attrValueBuf += ch; this.pos++; continue;
        }
        case 'attrValueUQ': {
          if (ch === '>') { this.commitAttr(); this.pos++; return this.emitCurrent(); }
          if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') { this.commitAttr(); this.state = 'beforeAttrName'; this.pos++; continue; }
          this.attrValueBuf += ch; this.pos++; continue;
        }
        case 'afterAttrValueQuoted': {
          if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') { this.state = 'beforeAttrName'; this.pos++; continue; }
          if (ch === '>') { this.pos++; return this.emitCurrent(); }
          if (ch === '/') { this.state = 'selfClosingStart'; this.pos++; continue; }
          this.errors.push({ code: 'missing-whitespace-between-attrs', offset: this.pos });
          this.attrNameBuf = ''; this.attrValueBuf = '';
          this.state = 'attrName';
          continue;
        }
        case 'markupDeclarationOpen': {
          if (this.input.startsWith('--', this.pos)) {
            this.current = { type: 'comment', data: '' };
            this.pos += 2;
            this.state = 'commentStart';
            continue;
          }
          if (this.input.startsWith('DOCTYPE', this.pos) || this.input.startsWith('doctype', this.pos)) {
            this.pos += 7;
            this.state = 'doctype';
            continue;
          }
          if (this.input.startsWith('[CDATA[', this.pos)) {
            this.pos += 7;
            this.state = 'cdata';
            continue;
          }
          this.errors.push({ code: 'bogus-comment', offset: this.pos });
          this.current = { type: 'comment', data: '' };
          this.state = 'comment';
          continue;
        }
        case 'commentStart': {
          if (ch === '>') { this.pos++; const t = this.current!; this.current = null; this.state = 'data'; return t; }
          if (ch === '-') { this.state = 'comment'; this.pos++; continue; }
          this.state = 'comment';
          continue;
        }
        case 'comment': {
          if (this.input.startsWith('-->', this.pos)) {
            this.pos += 3;
            const t = this.current!;
            this.current = null;
            this.state = 'data';
            return t;
          }
          this.current!.data += ch;
          this.pos++;
          continue;
        }
        case 'commentEnd': { this.state = 'comment'; continue; }
        case 'doctype': {
          // Consumir hasta '>'
          let start = this.pos;
          while (this.pos < this.input.length && this.input[this.pos] !== '>') this.pos++;
          const data = this.input.slice(start, this.pos);
          if (this.pos < this.input.length) this.pos++;
          this.state = 'data';
          return { type: 'doctype', data };
        }
        case 'cdata': {
          if (this.input.startsWith(']]>', this.pos)) {
            this.pos += 3;
            this.state = 'data';
            continue;
          }
          let start = this.pos;
          while (this.pos < this.input.length && !this.input.startsWith(']]>', this.pos)) this.pos++;
          return { type: 'text', data: this.input.slice(start, this.pos) };
        }
        case 'rawText': {
          const end = this.findRawTextEnd(this.rawTextTarget);
          const chunk = this.input.slice(this.pos, end < 0 ? this.input.length : end);
          this.pos = end < 0 ? this.input.length : end;
          this.state = 'data'; // el end tag se procesa por la ruta normal
          if (chunk) return { type: 'text', data: chunk };
          continue;
        }
        case 'rcdata': {
          const end = this.findRawTextEnd(this.rcdataTarget);
          const chunk = this.input.slice(this.pos, end < 0 ? this.input.length : end);
          this.pos = end < 0 ? this.input.length : end;
          this.state = 'data';
          if (chunk) return { type: 'text', data: chunk };
          continue;
        }

      }
    }
  }

  private emitCurrent(): Token {
    const t = this.current!;
    this.current = null;
    // Volver al estado data por defecto; RAWTEXT/RCDATA lo sobreescriben
    this.state = 'data';
    if (t.type === 'start') {
      if (RAWTEXT_ELEMENTS.has(t.name!)) {
        this.rawTextTarget = t.name!;
        this.state = 'rawText';
        return t;
      }
      if (RCDATA_ELEMENTS.has(t.name!)) {
        this.rcdataTarget = t.name!;
        this.state = 'rcdata';
        return t;
      }
    }
    return t;
  }

  private finishTagName() {
    if (this.current && this.current.name === '') {
      // nombre vacío no válido: tratar como texto
      this.errors.push({ code: 'invalid-tag-name', offset: this.pos });
    }
  }

  private commitAttr() {
    if (!this.current) return;
    if (!this.current.attrs) this.current.attrs = new Map();
    const name = this.pendingAttrName || this.attrNameBuf;
    const norm = name.toLowerCase();
    if (name === '') return;
    if (!this.current.attrs.has(norm)) {
      this.current.attrs.set(norm, this.attrValueBuf);
    } else {
      this.errors.push({ code: 'duplicate-attribute', offset: this.pos });
    }
    this.attrNameBuf = '';
    this.attrValueBuf = '';
    this.pendingAttrName = '';
    // El atributo se commitea también desde afterAttrName cuando llega '='; guardar nombre
    this.pendingAttrName = '';
  }

  /**
   * Busca el final del contenido RAWTEXT/RCDATA: la posición donde empieza
   * `</target` (o EOF). Solo considera ocurrencias delimitadas correctamente.
   */
  private findRawTextEnd(target: string): number {
    const lower = this.input.toLowerCase();
    let searchFrom = this.pos;
    for (;;) {
      const idx = lower.indexOf('</' + target, searchFrom);
      if (idx < 0) return -1;
      const after = idx + 2 + target.length;
      const c = this.input[after];
      if (c === '>' || c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '/' || c === undefined) {
        return idx;
      }
      searchFrom = idx + 1;
    }
  }
}
