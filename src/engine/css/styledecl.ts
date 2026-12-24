// InlineStyleDeclaration — la interfaz `element.style` del DOM.
// Mapea propiedades camelCase ↔ kebab-case, soporta setProperty/custom props
// y provoca invalidación del render en el motor.

import { Element } from '../dom/nodes';
import { environmentSyntax } from './environment';
import { acceptsGapRuleValue, isGapRuleProperty } from './gap-rules';

function camelToKebab(name: string): string {
  if (name.startsWith('--')) return name;
  return name.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
}
function kebabToCamel(name: string): string {
  return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

const gapRuleBreakLonghands = ['column-rule-break', 'row-rule-break'] as const;

export function isValidDeclarationValue(property: string, value: string): boolean {
  const environment = environmentSyntax(value);
  if (environment === 'invalid') return false;
  if (isGapRuleProperty(property)) {
    return environment === 'valid' || /\bvar\(/i.test(value) ||
      /^(inherit|initial|unset|revert|revert-layer)$/i.test(value.trim()) || acceptsGapRuleValue(property, value);
  }
  return property !== 'overflow-anchor' || environment === 'valid' || /\bvar\(/i.test(value) ||
    /^(auto|none|inherit|initial|unset|revert|revert-layer)$/i.test(value.trim());
}

export class InlineStyleDeclaration {
  private _props: Map<string, string> = new Map(); // kebab-case → valor
  private _owner: Element | null;

  constructor(owner: Element | null = null) {
    this._owner = owner;
  }

  /** Analiza un cssText y lo convierte en declaraciones inline. */
  set cssText(text: string) {
    const previous = this.cssText;
    this._props.clear();
    for (const decl of splitDeclarations(text)) {
      const idx = decl.indexOf(':');
      if (idx > 0) {
        const name = decl.slice(0, idx).trim().toLowerCase();
        const value = decl.slice(idx + 1).trim();
        const grammarValue = name === 'overflow-anchor' || isGapRuleProperty(name)
          ? value.replace(/\s*!\s*important\s*$/i, '') : value;
        if (name && value && isValidDeclarationValue(name, grammarValue)) {
          this._writeProperty(name, value, true);
        }
      }
    }
    this._invalidate(previous);
  }
  get cssText(): string {
    let out = '';
    for (const [k, v] of this._props) out += `${k}: ${v}; `;
    return out.trim();
  }

  get length(): number { return this._props.size; }
  item(i: number): string { return [...this._props.keys()][i] ?? ''; }
  getPropertyValue(name: string): string {
    return (this._rawProperty(name.toLowerCase()) ?? '').replace(/\s*!\s*important\s*$/i, '');
  }
  getPropertyPriority(name: string): string {
    return /!\s*important\s*$/i.test(this._rawProperty(name.toLowerCase()) ?? '') ? 'important' : '';
  }
  setProperty(name: string, value: string | null, priority = ''): void {
    const previous = this.cssText;
    const norm = name.toLowerCase();
    if (value === null || value === undefined || value === '') this._deleteProperty(norm);
    else if (priority.trim() && priority.trim().toLowerCase() !== 'important' ||
             !isValidDeclarationValue(norm, String(value))) return;
    else this._writeProperty(norm, `${String(value).replace(/\s*!important\s*$/i, '')}${priority.trim() ? ' !important' : ''}`);
    this._invalidate(previous);
  }
  removeProperty(name: string): string {
    const key = name.toLowerCase();
    const prev = this.getPropertyValue(key);
    const previous = this.cssText;
    this._deleteProperty(key);
    this._invalidate(previous);
    return prev;
  }

  /** Acceso por propiedad camelCase genérica. */
  getProp(camelName: string): string {
    return this.getPropertyValue(camelToKebab(camelName));
  }
  setProp(camelName: string, value: string): void {
    this.setProperty(camelToKebab(camelName), value);
  }
  hasProp(camelName: string): boolean {
    return this._rawProperty(camelToKebab(camelName)) !== undefined;
  }

  cloneFor(owner: Element): InlineStyleDeclaration {
    const d = new InlineStyleDeclaration(owner);
    d._props = new Map(this._props);
    return d;
  }

  /** Devuelve pares [nombre, valor] para la cascada (orden de declaración). */
  entries(): Array<[string, string]> {
    return [...this._props.entries()];
  }

  private _rawProperty(name: string): string | undefined {
    if (name !== 'rule-break') return this._props.get(name);
    const column = this._props.get(gapRuleBreakLonghands[0]);
    return column === this._props.get(gapRuleBreakLonghands[1]) ? column : undefined;
  }

  private _writeProperty(name: string, value: string, fromCssText = false): void {
    if (name === 'rule-break') {
      for (const longhand of gapRuleBreakLonghands) this._writeProperty(longhand, value, fromCssText);
      return;
    }
    if (name === 'column-rule-break' || name === 'row-rule-break' || name === 'rule-overlap') {
      if (fromCssText && this.getPropertyPriority(name) && !/!\s*important\s*$/i.test(value)) return;
      value = value.trim().replace(/\s*!\s*important\s*$/i, ' !important');
      if (!value.includes('(')) value = value.toLowerCase();
    }
    this._props.set(name, value);
  }

  private _deleteProperty(name: string): void {
    if (name === 'rule-break') {
      for (const longhand of gapRuleBreakLonghands) this._props.delete(longhand);
    } else this._props.delete(name);
  }

  private _invalidate(previous: string): void {
    if (this._owner) this._owner._onStyleDeclarationChanged(previous);
  }
}

/** Divide un bloque de declaraciones por ';' respetando funciones, bloques y cadenas. */
export function splitDeclarations(text: string): string[] {
  const out: string[] = [];
  let parenDepth = 0, braceDepth = 0;
  let quote: string | null = null;
  let buf = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      buf += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '(') parenDepth++;
    if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    if (ch === '{') braceDepth++;
    if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    if (ch === ';' && parenDepth === 0 && braceDepth === 0) { out.push(buf); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim()) out.push(buf);
  return out;
}

export { camelToKebab, kebabToCamel };
