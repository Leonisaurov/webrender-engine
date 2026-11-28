// Parser CSS — convierte texto de hoja de estilos en reglas estructuradas:
// reglas de estilo con selectores parseados, @media (condiciones evaluables),
// @keyframes, @font-face, @import. Maneja comentarios y errores de sintaxis.

import { tokenizeCss } from './tokenizer';
import { parseSelectorList, selectorSpecificity, complexToText, SelectorList } from './selector';
import { splitDeclarations } from './styledecl';

export interface Declaration {
  prop: string;         // nombre en kebab-case
  value: string;        // valor crudo
  important: boolean;
}

export type MediaFeature = { name: string; value: string };
export type MediaCondition =
  | { kind: 'and'; of: MediaCondition[] }
  | { kind: 'or'; of: MediaCondition[] }
  | { kind: 'not'; of: MediaCondition | null }
  | { kind: 'feature'; feature: MediaFeature }
  | { kind: 'mediaType'; type: string }
  | { kind: 'always' };

export interface KeyframesRule {
  name: string;
  /** offset (0-1) → declaraciones */
  frames: Array<{ offset: number; declarations: Declaration[] }>;
}

export interface FontFaceRule {
  family: string;
  src: string;
  weight: string;       // 'normal' | 'bold' | '100 900' (rango variable)
  style: string;
  display: string;
  sourceUrl?: string;   // URL resuelta
}

export interface StyleRule {
  selectorText: string;
  selectors: SelectorList;
  specificities: Array<[number, number, number]>;
  declarations: Declaration[];
  media: MediaCondition | null;
  order: number;               // orden global en la hoja
  sheetUrl: string | null;
  pseudoTarget?: string | null; // ::before / ::after si aplica (por selector)
}

export type CssRule = StyleRule | KeyframesRule | FontFaceRule | { type: 'import'; url: string; media: MediaCondition | null };

export interface StyleSheet {
  rules: CssRule[];
  url: string | null;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

export function parseStylesheet(cssText: string, url: string | null = null): StyleSheet {
  const rules: CssRule[] = [];
  let order = 0;
  const text = stripComments(cssText);

  function parseBlock(start: number): { content: string; end: number } {
    // Asume que text[start] === '{'
    let depth = 0;
    let i = start;
    for (; i < text.length; i++) {
      const ch = text[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return { content: text.slice(start + 1, i), end: i + 1 };
      }
    }
    return { content: text.slice(start + 1), end: text.length };
  }

  function parseDeclarations(block: string): Declaration[] {
    const decls: Declaration[] = [];
    for (const raw of splitDeclarations(block)) {
      const idx = raw.indexOf(':');
      if (idx <= 0) continue;
      let prop = raw.slice(0, idx).trim().toLowerCase();
      let value = raw.slice(idx + 1).trim();
      let important = false;
      const impMatch = value.match(/!\s*important\s*$/i);
      if (impMatch) {
        important = true;
        value = value.slice(0, impMatch.index).trim();
      }
      if (prop && value) decls.push({ prop, value, important });
    }
    return decls;
  }

  function parseMediaCondition(cond: string): MediaCondition {
    // normalizar whitespace: los @media reales suelen partirse en varias
    // líneas (`only screen\nand (min-width...)`) y el split por ' and '
    // literal fallaría con saltos de línea
    const s = cond.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!s) return { kind: 'always' };
    // Coma = OR
    const orParts = splitTop(s, ',');
    if (orParts.length > 1) {
      return { kind: 'or', of: orParts.map(parseMediaCondition) };
    }
    // not
    if (s.startsWith('not ') || s.startsWith('not(')) {
      const inner = s.slice(s.startsWith('not(') ? 3 : 4).trim();
      return { kind: 'not', of: parseMediaCondition(inner) };
    }
    // and
    const andParts = splitTop(s, ' and ');
    if (andParts.length > 1) {
      return { kind: 'and', of: andParts.map(parseMediaCondition) };
    }
    // feature (...)
    const featureMatch = s.match(/^\(([^:]+)(?::\s*(.+))?\)$/);
    if (featureMatch) {
      return {
        kind: 'feature',
        feature: { name: featureMatch[1].trim(), value: (featureMatch[2] ?? '').trim() },
      };
    }
    // tipo de medio
    if (/^(all|screen|print|speech)$/.test(s)) {
      return s === 'all' || s === 'screen' ? { kind: 'always' } : { kind: 'mediaType', type: s };
    }
    return { kind: 'always' };
  }

  function splitTop(text: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let buf = '';
    let i = 0;
    while (i < text.length) {
      if (text.startsWith(sep, i) && depth === 0) {
        out.push(buf); buf = ''; i += sep.length; continue;
      }
      const ch = text[i];
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      buf += ch;
      i++;
    }
    if (buf.trim()) out.push(buf);
    return out.map(s => s.trim()).filter(s => s);
  }

  function parseKeyframes(name: string, block: string): KeyframesRule {
    const frames: KeyframesRule['frames'] = [];
    let i = 0;
    while (i < block.length) {
      // Buscar prelude {
      const open = block.indexOf('{', i);
      if (open < 0) break;
      const prelude = block.slice(i, open).trim();
      const { content, end } = parseBlockAt(block, open);
      const offsets: number[] = [];
      for (const part of prelude.split(',')) {
        const p = part.trim().toLowerCase();
        if (p === 'from' || p === '0%') offsets.push(0);
        else if (p === 'to' || p === '100%') offsets.push(1);
        else if (p.endsWith('%')) offsets.push(parseFloat(p) / 100);
      }
      const decls = parseDeclarations(content);
      for (const off of offsets) frames.push({ offset: off, declarations: decls });
      i = end;
    }
    return { name, frames };
  }

  function parseBlockAt(text: string, open: number): { content: string; end: number } {
    let depth = 0;
    let i = open;
    for (; i < text.length; i++) {
      const ch = text[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return { content: text.slice(open + 1, i), end: i + 1 };
      }
    }
    return { content: text.slice(open + 1), end: text.length };
  }

  function parseFontFace(block: string): FontFaceRule | null {
    const decls = parseDeclarations(block);
    let family = '', src = '', weight = 'normal', style = 'normal', display = 'swap';
    for (const d of decls) {
      switch (d.prop) {
        case 'font-family': family = d.value.replace(/["']/g, '').trim(); break;
        case 'src': src = d.value; break;
        case 'font-weight': weight = d.value; break;
        case 'font-style': style = d.value; break;
        case 'font-display': display = d.value; break;
      }
    }
    if (!family || !src) return null;
    const ff: FontFaceRule = { family, src, weight, style, display };
    const urlMatch = src.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/);
    if (urlMatch) ff.sourceUrl = urlMatch[1];
    return ff;
  }

  let i = 0;
  while (i < text.length) {
    // Buscar '{' o ';'
    let open = -1, semi = -1;
    for (let j = i; j < text.length; j++) {
      if (text[j] === '{') { open = j; break; }
      if (text[j] === ';') { semi = j; break; }
      if (text[j] === '}') { break; } // brace sin apertura: error, saltar
    }
    if (semi >= 0 && (open < 0 || semi < open)) {
      i = semi + 1;
      continue;
    }
    if (open < 0) break;
    const prelude = text.slice(i, open).trim();
    const { content, end } = parseBlock(open);
    i = end;

    if (prelude.startsWith('@')) {
      const atName = prelude.slice(1).split(/\s+/)[0].toLowerCase();
      const atArgs = prelude.slice(1 + atName.length).trim();
      if (atName === 'media') {
        // Recursivo: parsear el bloque interno como hoja con condición de medio.
        // IMPORTANTE: renumerar el orden para que las reglas de @media conserven
        // su posición relativa dentro del documento (cascada correcta).
        const inner = parseStylesheet(content, url);
        const media = parseMediaCondition(atArgs);
        for (const r of inner.rules) {
          if ((r as StyleRule).selectorText !== undefined) {
            (r as StyleRule).media = (r as StyleRule).media ?? media;
            (r as StyleRule).order = order++;
            rules.push(r);
          }
        }
      } else if (atName === 'keyframes' || atName === '-webkit-keyframes') {
        const name = atArgs.trim();
        rules.push(parseKeyframes(name, content));
      } else if (atName === 'font-face') {
        const ff = parseFontFace(content);
        if (ff) rules.push(ff);
      } else if (atName === 'import') {
        const urlMatch = content.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)|['"]([^'"]+)['"]/);
        if (urlMatch) {
          rules.push({ type: 'import', url: urlMatch[1] ?? urlMatch[2], media: null });
        }
      } else if (atName === 'supports') {
        // No soportado: se ignora el contenido (documentado)
      } else if (atName === 'layer' || atName === 'container' || atName === 'scope') {
        // No soportado: ignorar
      }
      continue;
    }

    // Regla de estilo normal
    const selectors = parseSelectorList(prelude);
    if (!selectors) {
      continue;
    }
    const declarations = parseDeclarations(content);
    if (declarations.length === 0) continue;
    const rule: StyleRule = {
      selectorText: prelude,
      selectors,
      specificities: selectors.map(selectorSpecificity),
      declarations,
      media: null,
      order: order++,
      sheetUrl: url,
    };
    rules.push(rule);
  }

  return { rules, url };
}

/** Divide un valor en tokens "componentes" (para parsing de shorthands). */
export function splitComponents(value: string): string[] {
  const tokens = tokenizeCss(value).filter(t => t.type !== 'whitespace' && t.type !== 'eof');
  const out: string[] = [];
  let buf = '';
  let depth = 0;
  for (const t of tokens) {
    if (t.type === 'parenOpen') { depth++; buf += t.value; continue; }
    if (t.type === 'parenClose') { depth--; buf += t.value; continue; }
    if (t.type === 'delim' && t.value === '/' && depth === 0) {
      if (buf) { out.push(buf); buf = ''; }
      out.push('/');
      continue;
    }
    if (t.type === 'delim' && depth === 0) {
      if (buf) { out.push(buf); buf = ''; }
      out.push(t.value);
      continue;
    }
    if (t.type === 'whitespace' && depth === 0) {
      if (buf) { out.push(buf); buf = ''; }
      continue;
    }
    buf += t.value;
  }
  if (buf) out.push(buf);
  return out;
}

export { complexToText };
