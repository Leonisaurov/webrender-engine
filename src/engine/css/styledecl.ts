// InlineStyleDeclaration — la interfaz `element.style` del DOM.
// Mapea propiedades camelCase ↔ kebab-case, soporta setProperty/custom props
// y provoca invalidación del render en el motor.

import { Element } from '../dom/nodes';
import { acceptsBackgroundValue, containsBackgroundVarFunction, expandBackgroundShorthand, serializeBackgroundShorthand, type BackgroundLonghand } from './background';
import { environmentSyntax } from './environment';
import { acceptsGapRuleValue, canonicalGapProperty, expandGapRuleShorthand, gapRuleShorthands,
  isGapRuleProperty, parseGap, serializeGapRuleShorthand } from './gap-rules';
import { isCssPosition, isCssTransformOrigin, isValidVarSubstitutionSyntax, splitTopLevel } from './values';

function camelToKebab(name: string): string {
  if (name.startsWith('--')) return name;
  return name.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
}
function kebabToCamel(name: string): string {
  return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

const gapLonghands = ['row-gap', 'column-gap'] as const;
const cssWide = /^(inherit|initial|unset|revert|revert-layer)$/i;
const importantSuffix = /\s*!\s*important\s*$/i;
const backgroundDeclarationProperties = new Set(['background', 'background-color', 'background-image', 'background-position',
  'background-size', 'background-repeat', 'background-attachment', 'background-origin', 'background-clip']);

export function isValidDeclarationValue(property: string, value: string): boolean {
  const environment = environmentSyntax(value);
  if (environment === 'invalid') return false;
  if (backgroundDeclarationProperties.has(property)) {
    if (environment === 'valid' || containsBackgroundVarFunction(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsBackgroundValue(property, value);
  }
  if (isGapRuleProperty(property)) {
    return environment === 'valid' || /\bvar\(/i.test(value) || cssWide.test(value.trim()) || acceptsGapRuleValue(property, value);
  }
  if (property === 'gap' || property === 'row-gap' || property === 'column-gap') {
    if (environment === 'valid' || /\bvar\(/i.test(value) || cssWide.test(value.trim())) return true;
    const gaps = parseGap(value);
    return gaps !== null && (property === 'gap' || gaps.length === 1);
  }
  const substituted = environment === 'valid' || /\bvar\(/i.test(value) ||
    /^(inherit|initial|unset|revert|revert-layer)$/i.test(value.trim());
  if (substituted) return true;
  if (property === 'perspective-origin') return isCssPosition(value);
  if (property === 'object-position') return isCssPosition(value);
  if (property === 'transform-origin') return isCssTransformOrigin(value);
  if (property === 'mask-position') {
    const layers = splitTopLevel(value, ',', true);
    return layers.length > 0 && layers.every(layer => layer.trim() !== '' && isCssPosition(layer));
  }
  if (property === 'background-position') {
    const layers = splitTopLevel(value, ',', true);
    return layers.length > 0 && layers.every(layer => layer.trim() !== '' && isCssPosition(layer, true));
  }
  return property !== 'overflow-anchor' ||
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
        const name = canonicalGapProperty(decl.slice(0, idx).trim().toLowerCase());
        const value = decl.slice(idx + 1).trim();
        const grammarValue = backgroundDeclarationProperties.has(name) || name === 'overflow-anchor' || isGapRuleProperty(name) ||
          name === 'gap' || name === 'row-gap' || name === 'column-gap'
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
    const norm = canonicalGapProperty(name.toLowerCase());
    if (value === null || value === undefined || value === '') this._deleteProperty(norm);
    else if (priority.trim() && priority.trim().toLowerCase() !== 'important' ||
             !isValidDeclarationValue(norm, backgroundDeclarationProperties.has(norm) ? String(value).replace(importantSuffix, '') : String(value))) return;
    else this._writeProperty(norm, `${String(value).replace(/\s*!important\s*$/i, '')}${priority.trim() ? ' !important' : ''}`);
    this._invalidate(previous);
  }
  removeProperty(name: string): string {
    const key = canonicalGapProperty(name.toLowerCase());
    const prev = backgroundDeclarationProperties.has(key) && key !== 'background'
      ? (this._props.get(key) ?? '').replace(importantSuffix, '')
      : this.getPropertyValue(key);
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
    name = canonicalGapProperty(name);
    if (name === 'background' && this._props.has('background')) {
      const directComponents = [...this._props.keys()].some(property => backgroundDeclarationProperties.has(property) && property !== 'background');
      if (directComponents) {
        const values = new Map<BackgroundLonghand, { value: string; important: boolean }>();
        for (const [property, source] of this._props) {
          const important = importantSuffix.test(source);
          const raw = source.replace(importantSuffix, '').trim();
          const declarations: Array<[BackgroundLonghand, string]> = property === 'background'
            ? expandBackgroundShorthand(raw) ?? []
            : backgroundDeclarationProperties.has(property) && property !== 'background' ? [[property as BackgroundLonghand, raw]] : [];
          for (const [longhand, value] of declarations) {
            const current = values.get(longhand);
            if (!current || important && !current.important || important === current.important) values.set(longhand, { value, important });
          }
        }
        if (values.size !== 8 || new Set([...values.values()].map(item => item.important)).size !== 1) return undefined;
        const serialized = serializeBackgroundShorthand(Object.fromEntries([...values.entries()].map(([key, item]) => [key, item.value])) as Record<BackgroundLonghand, string>);
        return serialized === null ? undefined : serialized + (values.values().next().value?.important ? ' !important' : '');
      }
    }
    if (backgroundDeclarationProperties.has(name) && !this._props.has(name) && name !== 'background') {
      let winner: { value: string; important: boolean } | undefined;
      for (const [property, source] of this._props) {
        if (property !== 'background') continue;
        const important = importantSuffix.test(source);
        const raw = source.replace(importantSuffix, '').trim();
        if (containsBackgroundVarFunction(raw)) continue;
        const component = expandBackgroundShorthand(raw)?.find(([longhand]) => longhand === name)?.[1];
        if (component === undefined) continue;
        if (!winner || important && !winner.important || important === winner.important) winner = { value: component, important };
      }
      if (winner) return winner.value + (winner.important ? ' !important' : '');
    }
    if (name === 'gap' && !this._props.has(name)) {
      const row = this._props.get('row-gap'), column = this._props.get('column-gap');
      if (!row || !column) return undefined;
      if (row === column) return row;
      const rowImportant = /!\s*important\s*$/i.test(row), columnImportant = /!\s*important\s*$/i.test(column);
      if (rowImportant !== columnImportant) return undefined;
      const first = row.replace(/\s*!\s*important\s*$/i, '');
      const second = column.replace(/\s*!\s*important\s*$/i, '');
      if (cssWide.test(first) || cssWide.test(second)) return undefined;
      return `${first} ${second}${rowImportant ? ' !important' : ''}`;
    }
    const raw = this._props.get(name);
    const ruleLonghands = gapRuleShorthands.get(name);
    if (raw !== undefined || !ruleLonghands) return raw;
    const entries = ruleLonghands.map(longhand => this._props.get(longhand));
    if (entries.some(entry => !entry)) return undefined;
    const priority = importantSuffix.test(entries[0]!);
    if (entries.some(entry => importantSuffix.test(entry!) !== priority)) return undefined;
    const shorthand = serializeGapRuleShorthand(name, longhand => this._props.get(longhand)!.replace(importantSuffix, ''));
    return shorthand ? shorthand + (priority ? ' !important' : '') : undefined;
  }

  private _writeProperty(name: string, value: string, fromCssText = false): void {
    const important = /!\s*important\s*$/i.test(value);
    if (fromCssText && backgroundDeclarationProperties.has(name) && this.getPropertyPriority(name) && !important) return;
    const backgroundLonghands = ['background-color', 'background-image', 'background-position', 'background-size',
      'background-repeat', 'background-attachment', 'background-origin', 'background-clip'];
    if (name === 'background') {
      if (fromCssText && !important && backgroundLonghands.some(longhand => importantSuffix.test(this._props.get(longhand) ?? ''))) {
        for (const longhand of backgroundLonghands) {
          const old = this._props.get(longhand);
          if (old !== undefined && !importantSuffix.test(old)) this._props.delete(longhand);
        }
      } else {
        for (const longhand of backgroundLonghands) {
          const old = this._props.get(longhand);
          if (old !== undefined && (important || !importantSuffix.test(old))) this._props.delete(longhand);
        }
      }
    }
    if (name === 'gap') {
      if (fromCssText && !important && /!\s*important\s*$/i.test(this._props.get('gap') ?? '')) return;
      const raw = value.replace(/\s*!\s*important\s*$/i, '').trim();
      const gaps = cssWide.test(raw) ? [raw.toLowerCase()] : parseGap(raw);
      if (gaps) {
        this._props.delete(name);
        const priority = important ? ' !important' : '';
        this._writeProperty('row-gap', gaps[0] + priority, fromCssText);
        this._writeProperty('column-gap', (gaps[1] ?? gaps[0]) + priority, fromCssText);
        return;
      }
      // Keep substitution-dependent shorthand values intact until cascade.
      if (!fromCssText) for (const longhand of gapLonghands) this._props.delete(longhand);
    }
    const ruleLonghands = gapRuleShorthands.get(name);
    if (ruleLonghands) {
      if (fromCssText && !important && importantSuffix.test(this._props.get(name) ?? '')) return;
      const raw = value.replace(importantSuffix, '').trim();
      const expanded = expandGapRuleShorthand(name, raw);
      if (expanded) {
        this._props.delete(name);
        const priority = important ? ' !important' : '';
        for (const [longhand, component] of expanded) this._writeProperty(longhand, component + priority, fromCssText);
        return;
      }
      // A shorthand containing var() or env() is expanded after substitution.
      for (const longhand of ruleLonghands) {
        if (!fromCssText || important || !importantSuffix.test(this._props.get(longhand) ?? '')) this._props.delete(longhand);
      }
    }
    if (isGapRuleProperty(name) || name === 'gap' || name === 'row-gap' || name === 'column-gap') {
      if (fromCssText && this.getPropertyPriority(name) && !important) return;
      value = value.trim().replace(/\s*!\s*important\s*$/i, ' !important');
      if (!value.includes('(')) value = value.toLowerCase();
      this._props.delete(name);
    }
    if (backgroundDeclarationProperties.has(name)) this._props.delete(name);
    this._props.set(name, value);
  }

  private _deleteProperty(name: string): void {
    const backgroundLonghands = ['background-color', 'background-image', 'background-position', 'background-size',
      'background-repeat', 'background-attachment', 'background-origin', 'background-clip'];
    if (backgroundDeclarationProperties.has(name)) {
      if (name === 'background') {
        this._props.delete(name);
        for (const longhand of backgroundLonghands) this._props.delete(longhand);
        return;
      }
      const prior = [...this._props.entries()];
      const next: Array<[string, string]> = [];
      for (const [property, source] of prior) {
        if (property === name) continue;
        const raw = source.replace(importantSuffix, '').trim();
        if (property !== 'background' || containsBackgroundVarFunction(raw)) {
          next.push([property, source]);
          continue;
        }
        const expanded = expandBackgroundShorthand(raw);
        if (!expanded?.some(([longhand]) => longhand === name)) {
          next.push([property, source]);
          continue;
        }
        const priority = importantSuffix.test(source) ? ' !important' : '';
        for (const [longhand, value] of expanded) if (longhand !== name) next.push([longhand, value + priority]);
      }
      this._props = new Map(next);
      return;
    }
    this._props.delete(name);
    const longhands = name === 'gap' ? gapLonghands : gapRuleShorthands.get(name);
    if (longhands) for (const longhand of longhands) this._props.delete(longhand);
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
