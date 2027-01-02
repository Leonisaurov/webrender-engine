// InlineStyleDeclaration — la interfaz `element.style` del DOM.
// Mapea propiedades camelCase ↔ kebab-case, soporta setProperty/custom props
// y provoca invalidación del render en el motor.

import { Element } from '../dom/nodes';
import { acceptsBackgroundValue, containsBackgroundVarFunction, expandBackgroundShorthand, serializeBackgroundShorthand, type BackgroundLonghand } from './background';
import { environmentSyntax } from './environment';
import { acceptsFontShorthand, parseFontShorthand } from './font-shorthand';
import { acceptsGapRuleValue, canonicalGapProperty, expandGapRuleShorthand, gapRuleShorthands,
  isGapRuleProperty, parseGap, serializeGapRuleShorthand } from './gap-rules';
import { acceptsPhysicalBorderValue, acceptsPhysicalBoxValue, acceptsSizingValue, expandPhysicalBorderValue, isCssPosition, isCssTransformOrigin, isPhysicalBorderProperty, isSizingProperty, isValidVarSubstitutionSyntax, splitTopLevel, splitWhitespaceTopLevel } from './values';
import { acceptsFontStretchValue } from './resolved-font-values';
import { acceptsTextIndentValue, canonicalTextIndentValue } from './text-indent';
import { acceptsTextAlignment } from './text-alignment';
import { acceptsTextDecorationColor, acceptsTextDecorationLine, acceptsTextDecorationShorthand,
  acceptsTextDecorationStyle, acceptsTextDecorationThickness, parseTextDecorationShorthand } from './text-decoration';
import { acceptsLayoutDeclaration, acceptsLayoutShorthand, expandLayoutShorthand, layoutShorthandLonghands,
  serializeLayoutShorthand, isLayoutDeclarationProperty } from './layout-shorthands';
import {
  acceptsLogicalBoxValue, acceptsLogicalBorderValue, acceptsLogicalScrollValue,
  expandLogicalBoxShorthand, expandLogicalBorderShorthand, expandLogicalScrollShorthand,
  isLogicalBoxProperty, isLogicalBorderProperty, isLogicalScrollProperty,
  logicalBoxGroup, logicalBoxShorthands, logicalBorderGroup, logicalBorderShorthands,
  logicalScrollGroup, logicalScrollShorthands,
} from './logical-shorthands';

function camelToKebab(name: string): string {
  if (name.startsWith('--')) return name;
  return name.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
}
function kebabToCamel(name: string): string {
  return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}
function normalizePropertyName(name: string): string {
  const trimmed = name.trim();
  return canonicalGapProperty(trimmed.startsWith('--') ? trimmed : trimmed.toLowerCase());
}

const gapLonghands = ['row-gap', 'column-gap'] as const;
const cssWide = /^(inherit|initial|unset|revert|revert-layer)$/i;
const importantSuffix = /\s*!\s*important\s*$/i;
const physicalBoxProperties = new Set([
  'margin', 'padding', 'inset', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'top', 'right', 'bottom', 'left',
]);
const physicalDeclarationProperties = new Set([...physicalBoxProperties, ...[
  'border', 'border-width', 'border-style', 'border-color',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'background', 'background-color', 'background-image', 'background-position', 'background-size', 'background-repeat',
  'background-attachment', 'background-origin', 'background-clip',
], ...Object.keys(logicalBoxShorthands), ...Object.keys(logicalBorderShorthands), ...Object.keys(logicalScrollShorthands),
  ...Object.values(logicalBoxShorthands).flat(), ...Object.values(logicalBorderShorthands).flat(),
  ...Object.values(logicalScrollShorthands).flat()]);
const backgroundDeclarationProperties = new Set(['background', 'background-color', 'background-image', 'background-position',
  'background-size', 'background-repeat', 'background-attachment', 'background-origin', 'background-clip']);
const fontLonghands = ['font-style', 'font-weight', 'font-stretch', 'font-kerning', 'font-variant-caps',
  'font-variant-numeric', 'font-size', 'line-height', 'font-family'] as const;
const textDecorationLonghands = ['text-decoration-line', 'text-decoration-style', 'text-decoration-color', 'text-decoration-thickness'] as const;

function serializeLogicalPair(values: Array<string | undefined>): string | undefined {
  if (values.length !== 2 || values.some(value => value === undefined)) return undefined;
  const important = values.map(value => importantSuffix.test(value!));
  if (important[0] !== important[1]) return undefined;
  const raw = values.map(value => value!.replace(importantSuffix, '').trim());
  if (cssWide.test(raw[0].toLowerCase()) || cssWide.test(raw[1].toLowerCase())) {
    if (raw[0].toLowerCase() !== raw[1].toLowerCase()) return undefined;
    return raw[0] + (important[0] ? ' !important' : '');
  }
  return `${raw[0]}${raw[0] === raw[1] ? '' : ` ${raw[1]}`}${important[0] ? ' !important' : ''}`;
}

function textDecorationComponents(source: string): Map<string, string> | null {
  const value = source.replace(importantSuffix, '').trim();
  if (cssWide.test(value)) return new Map(textDecorationLonghands.map(property => [property, value.toLowerCase()]));
  const parsed = parseTextDecorationShorthand(value);
  return parsed ? new Map([
    ['text-decoration-line', parsed.line], ['text-decoration-style', parsed.style],
    ['text-decoration-color', parsed.color], ['text-decoration-thickness', parsed.thickness],
  ]) : null;
}

function fontComponents(source: string): Map<string, string> | null {
  const value = source.replace(importantSuffix, '').trim();
  if (cssWide.test(value)) return new Map(fontLonghands.map(property => [property, value.toLowerCase()]));
  const parsed = parseFontShorthand(value);
  if (!parsed) return null;
  return new Map([
    ['font-style', parsed.style], ['font-weight', parsed.weight], ['font-stretch', parsed.stretch],
    ['font-kerning', 'auto'], ['font-variant-caps', parsed.variantCaps], ['font-variant-numeric', 'normal'],
    ['font-size', parsed.size], ['line-height', parsed.lineHeight], ['font-family', parsed.family],
  ]);
}

export function isValidDeclarationValue(property: string, value: string): boolean {
  const environment = environmentSyntax(value);
  if (environment === 'invalid') return false;
  if (isLayoutDeclarationProperty(property)) {
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return layoutShorthandLonghands(property)
      ? acceptsLayoutShorthand(property, value) : acceptsLayoutDeclaration(property, value);
  }
  if (backgroundDeclarationProperties.has(property)) {
    if (environment === 'valid' || containsBackgroundVarFunction(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsBackgroundValue(property, value);
  }
  if (property === 'font') {
    if (cssWide.test(value.trim())) return true;
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsFontShorthand(value);
  }
  if (property === 'font-stretch') {
    if (cssWide.test(value.trim())) return true;
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsFontStretchValue(value);
  }
  if (property === 'text-indent') {
    if (cssWide.test(value.trim())) return true;
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsTextIndentValue(value);
  }
  if (property === 'text-align' || property === 'text-align-last') {
    if (cssWide.test(value.trim())) return true;
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsTextAlignment(property, value);
  }
  if (property === 'text-decoration') {
    if (cssWide.test(value.trim())) return true;
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsTextDecorationShorthand(value);
  }
  if (property === 'text-decoration-line' || property === 'text-decoration-style' ||
      property === 'text-decoration-color' || property === 'text-decoration-thickness') {
    if (environment === 'valid' || /\bvar\(/i.test(value) || cssWide.test(value.trim())) return isValidVarSubstitutionSyntax(value);
    if (property === 'text-decoration-line') return acceptsTextDecorationLine(value);
    if (property === 'text-decoration-style') return acceptsTextDecorationStyle(value);
    if (property === 'text-decoration-color') return acceptsTextDecorationColor(value);
    return acceptsTextDecorationThickness(value);
  }
  if (isGapRuleProperty(property)) {
    return environment === 'valid' || /\bvar\(/i.test(value) || cssWide.test(value.trim()) || acceptsGapRuleValue(property, value);
  }
  if (property === 'gap' || property === 'row-gap' || property === 'column-gap') {
    if (environment === 'valid' || /\bvar\(/i.test(value) || cssWide.test(value.trim())) return true;
    const gaps = parseGap(value);
    return gaps !== null && (property === 'gap' || gaps.length === 1);
  }
  if (isLogicalBoxProperty(property)) {
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsLogicalBoxValue(property, value);
  }
  if (isLogicalBorderProperty(property)) {
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsLogicalBorderValue(property, value);
  }
  if (isLogicalScrollProperty(property)) {
    if (environment === 'valid' || /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
    return acceptsLogicalScrollValue(property, value);
  }
  if (isPhysicalBorderProperty(property)) return environment === 'valid' || acceptsPhysicalBorderValue(property, value);
  if (physicalBoxProperties.has(property)) return environment === 'valid' || acceptsPhysicalBoxValue(property, value);
  if (isSizingProperty(property) && /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
  const substituted = environment === 'valid' || /\bvar\(/i.test(value) ||
    /^(inherit|initial|unset|revert|revert-layer)$/i.test(value.trim());
  if (substituted) return true;
  if (isSizingProperty(property)) return acceptsSizingValue(property, value);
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
        const name = normalizePropertyName(decl.slice(0, idx));
        const value = decl.slice(idx + 1).trim();
        const grammarValue = name === 'font' || name === 'text-decoration' || name === 'text-indent' || name === 'text-align' || name === 'text-align-last' || isSizingProperty(name) || physicalDeclarationProperties.has(name) || name === 'overflow-anchor' || isGapRuleProperty(name) || isLayoutDeclarationProperty(name) ||
          name === 'gap' || name === 'row-gap' || name === 'column-gap'
          ? value.replace(importantSuffix, '') : value;
        if (name && (value || name.startsWith('--')) && isValidDeclarationValue(name, grammarValue)) {
          this._writeProperty(name, value, true);
        }
      }
    }
    this._invalidate(previous);
  }
  get cssText(): string {
    const entries = [...this._props.entries()];
    const emitted = new Set<string>();
    const out: string[] = [];
    for (let index = 0; index < entries.length; index++) {
      const [name, value] = entries[index];
      if (emitted.has(name)) continue;
      const shorthand = layoutShorthandLonghands(name) ? name : null;
      if (!shorthand) {
        const family = ['overflow','flex','flex-flow','columns'].find(candidate =>
          layoutShorthandLonghands(candidate)?.includes(name));
        if (family) {
          const longhands = layoutShorthandLonghands(family)!;
          const positions = longhands.map(longhand => entries.findIndex(([key]) => key === longhand));
          if (positions.every(position => position >= 0) && Math.min(...positions) === index &&
              Math.max(...positions) - Math.min(...positions) === longhands.length - 1) {
            const serialized = serializeLayoutShorthand(family, longhand => this._props.get(longhand));
            if (serialized !== undefined) {
              out.push(`${family}: ${serialized};`);
              longhands.forEach(longhand => emitted.add(longhand));
              index += longhands.length - 1;
              continue;
            }
          }
        }
      }
      if (!emitted.has(name)) out.push(`${name}: ${value};`);
    }
    return out.join(' ');
  }

  get length(): number { return splitDeclarations(this.cssText).length; }
  item(i: number): string { return splitDeclarations(this.cssText)[i]?.split(':', 1)[0].trim() ?? ''; }
  getPropertyValue(name: string): string {
    return (this._rawProperty(normalizePropertyName(name)) ?? '').replace(/\s*!\s*important\s*$/i, '');
  }
  getPropertyPriority(name: string): string {
    return /!\s*important\s*$/i.test(this._rawProperty(normalizePropertyName(name)) ?? '') ? 'important' : '';
  }
  setProperty(name: string, value: string | null, priority = ''): void {
    const previous = this.cssText;
    const norm = normalizePropertyName(name);
    if (value === null || value === undefined || value === '') this._deleteProperty(norm);
    else if (priority.trim() && priority.trim().toLowerCase() !== 'important' ||
             !isValidDeclarationValue(norm, norm === 'font' || isSizingProperty(norm) || backgroundDeclarationProperties.has(norm) ||
               isLayoutDeclarationProperty(norm)
               ? String(value).replace(importantSuffix, '') : String(value))) return;
    else this._writeProperty(norm, `${String(value).replace(/\s*!important\s*$/i, '')}${priority.trim() ? ' !important' : ''}`);
    this._invalidate(previous);
  }
  removeProperty(name: string): string {
    const key = normalizePropertyName(name);
    const prev = isPhysicalBorderProperty(key)
      ? (this._props.get(key) ?? '').replace(importantSuffix, '')
      : backgroundDeclarationProperties.has(key) && key !== 'background'
        ? (this._props.get(key) ?? '').replace(importantSuffix, '')
        : this.getPropertyValue(key);
    const previous = this.cssText;
    if ((textDecorationLonghands as readonly string[]).includes(key) && !this._props.has(key)) {
      const rawDecoration = this._props.get('text-decoration');
      const components = rawDecoration === undefined ? null : textDecorationComponents(rawDecoration);
      if (rawDecoration !== undefined && components) {
        const important = importantSuffix.test(rawDecoration);
        this._props.delete('text-decoration');
        for (const [property, value] of components) {
          if (property !== key) this._writeProperty(property, `${value}${important ? ' !important' : ''}`);
        }
        this._invalidate(previous);
        return components.get(key) ?? '';
      }
    }
    if (!this._props.has(key) && (fontLonghands as readonly string[]).includes(key)) {
      const rawFont = this._props.get('font');
      const components = rawFont === undefined ? null : fontComponents(rawFont);
      if (rawFont !== undefined && components) {
        const important = importantSuffix.test(rawFont);
        this._props.delete('font');
        for (const [property, value] of components) {
          if (property !== key) this._writeProperty(property, `${value}${important ? ' !important' : ''}`);
        }
        this._invalidate(previous);
        return components.get(key) ?? '';
      }
    }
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
    if ((textDecorationLonghands as readonly string[]).includes(name) && !this._props.has(name)) {
      let winner: { value: string; important: boolean } | undefined;
      for (const [property, source] of this._props) {
        if (property !== 'text-decoration') continue;
        const value = textDecorationComponents(source)?.get(name);
        if (value === undefined) continue;
        const important = importantSuffix.test(source);
        if (!winner || important && !winner.important || important === winner.important) winner = { value, important };
      }
      if (winner) return winner.value + (winner.important ? ' !important' : '');
    }
    if ((fontLonghands as readonly string[]).includes(name) && !this._props.has(name)) {
      let winner: { value: string; important: boolean } | undefined;
      for (const [property, source] of this._props) {
        if (property !== 'font') continue;
        const components = fontComponents(source);
        const value = components?.get(name);
        if (value === undefined) continue;
        const important = importantSuffix.test(source);
        if (!winner || important && !winner.important || important === winner.important) winner = { value, important };
      }
      if (winner) return winner.value + (winner.important ? ' !important' : '');
    }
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
    if (isPhysicalBorderProperty(name) && !this._props.has(name)) {
      const directLonghand = /^(border-(top|right|bottom|left)-(width|style|color))$/.test(name);
      if (directLonghand) return this._borderLonghandValue(name);
      if (name === 'border-width' || name === 'border-style' || name === 'border-color') {
        const kind = name.slice('border-'.length);
        const values = ['top', 'right', 'bottom', 'left'].map(side => this._borderLonghandValue(`border-${side}-${kind}`));
        return this._serializeBorderComponents(values);
      }
      if (/^border-(top|right|bottom|left)$/.test(name)) {
        const side = name.slice('border-'.length);
        return this._serializeBorderComponents([
          this._borderLonghandValue(`${name}-width`), this._borderLonghandValue(`${name}-style`), this._borderLonghandValue(`${name}-color`),
        ], true);
      }
    }
    if (logicalBorderShorthands[name] && !this._props.has(name)) {
      const longhands = logicalBorderShorthands[name];
      if (name === 'border-block' || name === 'border-inline') {
        const start = this._serializeBorderComponents(longhands.slice(0, 3).map(longhand => this._borderLonghandValue(longhand)), true);
        const end = this._serializeBorderComponents(longhands.slice(3, 6).map(longhand => this._borderLonghandValue(longhand)), true);
        if (start === undefined || end === undefined || start !== end) return undefined;
        return start;
      }
      if (/^border-(?:block|inline)-(?:start|end)$/.test(name)) {
        return this._serializeBorderComponents(longhands.map(longhand => this._borderLonghandValue(longhand)), true);
      }
      return serializeLogicalPair(longhands.map(longhand => this._borderLonghandValue(longhand)));
    }
    if (isLogicalBorderProperty(name) && !logicalBorderShorthands[name] && !this._props.has(name)) {
      return this._borderLonghandValue(name);
    }
    const boxGroups: Record<string, { shorthand: string; longhands: string[] }> = {
      'margin-top': { shorthand: 'margin', longhands: ['margin-top','margin-right','margin-bottom','margin-left'] },
      'margin-right': { shorthand: 'margin', longhands: ['margin-top','margin-right','margin-bottom','margin-left'] },
      'margin-bottom': { shorthand: 'margin', longhands: ['margin-top','margin-right','margin-bottom','margin-left'] },
      'margin-left': { shorthand: 'margin', longhands: ['margin-top','margin-right','margin-bottom','margin-left'] },
      'padding-top': { shorthand: 'padding', longhands: ['padding-top','padding-right','padding-bottom','padding-left'] },
      'padding-right': { shorthand: 'padding', longhands: ['padding-top','padding-right','padding-bottom','padding-left'] },
      'padding-bottom': { shorthand: 'padding', longhands: ['padding-top','padding-right','padding-bottom','padding-left'] },
      'padding-left': { shorthand: 'padding', longhands: ['padding-top','padding-right','padding-bottom','padding-left'] },
      top: { shorthand: 'inset', longhands: ['top','right','bottom','left'] },
      right: { shorthand: 'inset', longhands: ['top','right','bottom','left'] },
      bottom: { shorthand: 'inset', longhands: ['top','right','bottom','left'] },
      left: { shorthand: 'inset', longhands: ['top','right','bottom','left'] },
    };
    for (const [shorthand, longhands] of Object.entries(logicalBoxShorthands)) {
      for (const longhand of longhands) boxGroups[longhand] = { shorthand, longhands };
    }
    for (const [shorthand, longhands] of Object.entries(logicalScrollShorthands)) {
      for (const longhand of longhands) boxGroups[longhand] = { shorthand, longhands };
    }
    if (boxGroups[name] && !this._props.has(name)) return this._boxLonghandValue(name, boxGroups[name]);
    if ((name === 'margin' || name === 'padding' || name === 'inset' || logicalBoxShorthands[name] || logicalScrollShorthands[name]) && !this._props.has(name)) {
      const longhands = logicalBoxShorthands[name] ?? logicalScrollShorthands[name] ?? (name === 'margin' ? ['margin-top','margin-right','margin-bottom','margin-left']
        : name === 'padding' ? ['padding-top','padding-right','padding-bottom','padding-left'] : ['top','right','bottom','left']);
      const values = longhands.map(longhand => this._boxLonghandValue(longhand, { shorthand: name, longhands }));
      if (values.every(value => value !== undefined)) {
        if (longhands.length === 2) return serializeLogicalPair(values);
        const important = values.map(value => importantSuffix.test(value!));
        if (important.every(value => value === important[0])) {
          const raw = values.map(value => value!.replace(importantSuffix, ''));
          const compact = raw[0] === raw[2] && raw[1] === raw[3]
            ? raw[0] === raw[1] ? [raw[0]] : [raw[0], raw[1]]
            : raw[1] === raw[3] ? [raw[0], raw[1], raw[2]] : raw;
          return compact.join(' ') + (important[0] ? ' !important' : '');
        }
      }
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
    if (layoutShorthandLonghands(name) && !this._props.has(name)) {
      return serializeLayoutShorthand(name, longhand => this._props.get(longhand));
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

  private _boxLonghandValue(name: string, group: { shorthand: string; longhands: string[] }): string | undefined {
    let winner: { value: string; important: boolean } | undefined;
    for (const [property, source] of this._props) {
      const important = importantSuffix.test(source);
      let component: string | undefined;
      if (property === name) component = source.replace(importantSuffix, '').trim();
      else if (property === group.shorthand && !/\bvar\s*\(/i.test(source)) {
        const raw = source.replace(importantSuffix, '').trim();
        if (cssWide.test(raw)) component = raw;
        else {
          const parts = splitWhitespaceTopLevel(raw);
          if (group.longhands.length === 2 && parts.length >= 1 && parts.length <= 2) {
            component = parts[group.longhands.indexOf(name)] ?? parts[0];
          } else if (group.longhands.length === 4 && parts.length >= 1 && parts.length <= 4) {
            const expanded = parts.length === 1 ? [parts[0],parts[0],parts[0],parts[0]]
              : parts.length === 2 ? [parts[0],parts[1],parts[0],parts[1]]
              : parts.length === 3 ? [parts[0],parts[1],parts[2],parts[1]] : parts;
            component = expanded[group.longhands.indexOf(name)];
          }
        }
      }
      if (component === undefined) continue;
      if (!winner || important && !winner.important || important === winner.important) winner = { value: component, important };
    }
    return winner ? winner.value + (winner.important ? ' !important' : '') : undefined;
  }

  private _borderLonghandValue(name: string): string | undefined {
    let winner: { value: string; important: boolean } | undefined;
    for (const [property, source] of this._props) {
      const important = importantSuffix.test(source);
      const raw = source.replace(importantSuffix, '').trim();
      let component: string | undefined;
      if (property === name) component = raw;
      else if (isPhysicalBorderProperty(property) && property !== name && !/\bvar\s*\(/i.test(raw)) {
        component = expandPhysicalBorderValue(property, raw)?.find(([longhand]) => longhand === name)?.[1];
      } else if (logicalBorderShorthands[property] && !/\bvar\s*\(/i.test(raw)) {
        component = expandLogicalBorderShorthand(property, raw)?.find(([longhand]) => longhand === name)?.[1];
      }
      if (component === undefined) continue;
      if (!winner || important && !winner.important || important === winner.important) winner = { value: component, important };
    }
    return winner ? winner.value + (winner.important ? ' !important' : '') : undefined;
  }

  private _serializeBorderComponents(values: Array<string | undefined>, side = false): string | undefined {
    if (values.some(value => value === undefined)) return undefined;
    const important = values.map(value => importantSuffix.test(value!));
    if (important.some(value => value !== important[0])) return undefined;
    const raw = values.map(value => value!.replace(importantSuffix, '').trim());
    if (side) {
      const priority = important[0] ? ' !important' : '';
      return raw.join(' ') + priority;
    }
    const compact = raw[0] === raw[2] && raw[1] === raw[3]
      ? raw[0] === raw[1] ? [raw[0]] : [raw[0], raw[1]]
        : raw[1] === raw[3] ? [raw[0], raw[1], raw[2]] : raw;
    return compact.join(' ') + (important[0] ? ' !important' : '');
  }

  private _writeProperty(name: string, value: string, fromCssText = false): void {
    const important = /!\s*important\s*$/i.test(value);
    const logicalLonghands = logicalBoxShorthands[name] ?? logicalBorderShorthands[name] ?? logicalScrollShorthands[name];
    if (logicalLonghands) {
      if (fromCssText && !important && importantSuffix.test(this._props.get(name) ?? '')) return;
      for (const longhand of logicalLonghands) {
        const old = this._props.get(longhand);
        if (old !== undefined && (important || !importantSuffix.test(old))) this._props.delete(longhand);
      }
      this._props.delete(name);
      this._props.set(name, value);
      return;
    }
    const layoutLonghands = layoutShorthandLonghands(name);
    if (layoutLonghands) {
      if (fromCssText && !important && importantSuffix.test(this._props.get(name) ?? '')) return;
      const raw = value.replace(importantSuffix, '').trim();
      for (const longhand of layoutLonghands) {
        const old = this._props.get(longhand);
        if (old !== undefined && (important || !importantSuffix.test(old))) this._props.delete(longhand);
      }
      if (/\bvar\(/i.test(raw) || /\benv\(/i.test(raw)) {
        this._props.delete(name);
        this._props.set(name, `${raw}${important ? ' !important' : ''}`);
        return;
      }
      const expanded = expandLayoutShorthand(name, raw);
      if (!expanded) return;
      this._props.delete(name);
      for (const [longhand, component] of expanded) {
        this._writeProperty(longhand, `${component}${important ? ' !important' : ''}`, fromCssText);
      }
      return;
    }
    const layoutLonghand = isLayoutDeclarationProperty(name) && !layoutShorthandLonghands(name);
    if (layoutLonghand && fromCssText && !important && importantSuffix.test(this._props.get(name) ?? '')) return;
    if (layoutLonghand) this._props.delete(name);
    if (name === 'text-indent') {
      const raw = value.replace(importantSuffix, '').trim();
      const canonical = canonicalTextIndentValue(raw);
      if (canonical !== null) value = `${canonical}${important ? ' !important' : ''}`;
    }
    if (fromCssText && (isSizingProperty(name) || physicalDeclarationProperties.has(name) || backgroundDeclarationProperties.has(name)) && this.getPropertyPriority(name) && !important) return;
    const boxLonghands: Record<string, string[]> = {
      margin: ['margin-top','margin-right','margin-bottom','margin-left'],
      padding: ['padding-top','padding-right','padding-bottom','padding-left'],
      inset: ['top','right','bottom','left'],
      ...logicalBoxShorthands,
      ...logicalScrollShorthands,
    };
    const affected = boxLonghands[name];
    if (affected) {
      for (const longhand of affected) {
        const previous = this._props.get(longhand);
        if (previous === undefined) continue;
        const previousImportant = importantSuffix.test(previous);
        if (important || !previousImportant) this._props.delete(longhand);
      }
    }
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
    if (name === 'font') {
      if (fromCssText && !important && fontLonghands.some(longhand => importantSuffix.test(this._props.get(longhand) ?? ''))) {
        for (const longhand of fontLonghands) {
          const old = this._props.get(longhand);
          if (old !== undefined && !importantSuffix.test(old)) this._props.delete(longhand);
        }
      } else {
        for (const longhand of fontLonghands) {
          const old = this._props.get(longhand);
          if (old !== undefined && (important || !importantSuffix.test(old))) this._props.delete(longhand);
        }
      }
    }
    if (name === 'text-decoration') {
      if (fromCssText && !important && importantSuffix.test(this._props.get(name) ?? '')) return;
      if (fromCssText && !important && textDecorationLonghands.some(longhand => importantSuffix.test(this._props.get(longhand) ?? ''))) {
        for (const longhand of textDecorationLonghands) {
          const old = this._props.get(longhand);
          if (old !== undefined && !importantSuffix.test(old)) this._props.delete(longhand);
        }
      } else {
        for (const longhand of textDecorationLonghands) {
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
    // A later box shorthand must move after declarations whose physical
    // longhands it can override (Map.set alone retains the old insertion spot).
    if (physicalDeclarationProperties.has(name)) this._props.delete(name);
    this._props.set(name, value);
  }

  private _deleteProperty(name: string): void {
    const layoutLonghands = layoutShorthandLonghands(name);
    if (layoutLonghands) {
      this._props.delete(name);
      for (const longhand of layoutLonghands) this._props.delete(longhand);
      return;
    }
    if (isLayoutDeclarationProperty(name) && !layoutShorthandLonghands(name)) {
      const owner = ['overflow','flex','flex-flow','columns'].find(shorthand =>
        layoutShorthandLonghands(shorthand)?.includes(name));
      if (owner && this._props.has(owner)) this._props.delete(owner);
    }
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
    if (isLogicalBorderProperty(name)) {
      const longhands = logicalBorderShorthands[name];
      if (longhands) {
        this._props.delete(name);
        for (const longhand of longhands) this._props.delete(longhand);
        return;
      }
      const group = logicalBorderGroup(name);
      if (group && !/\bvar\s*\(/i.test(this._props.get(group.shorthand) ?? '')) {
        const values = group.longhands.map(longhand => this._borderLonghandValue(longhand));
        this._props.delete(group.shorthand);
        for (const longhand of group.longhands) this._props.delete(longhand);
        for (let index = 0; index < group.longhands.length; index++) {
          if (group.longhands[index] !== name && values[index] !== undefined) this._props.set(group.longhands[index], values[index]!);
        }
        return;
      }
      this._props.delete(name);
      return;
    }
    if (isPhysicalBorderProperty(name)) {
      if (name === 'border') {
        this._props.delete(name);
        return;
      }
      const targets = new Set<string>();
      if (name === 'border-width' || name === 'border-style' || name === 'border-color') {
        const kind = name.slice('border-'.length);
        for (const side of ['top', 'right', 'bottom', 'left']) targets.add(`border-${side}-${kind}`);
      } else if (/^border-(top|right|bottom|left)$/.test(name)) {
        for (const kind of ['width', 'style', 'color']) targets.add(`${name}-${kind}`);
      } else targets.add(name);
      const before = [...this._props.entries()];
      const next: Array<[string, string]> = [];
      for (const [property, source] of before) {
        if (property === name) continue;
        const raw = source.replace(importantSuffix, '').trim();
        if (!isPhysicalBorderProperty(property) || /\bvar\s*\(/i.test(raw)) {
          if (!targets.has(property)) next.push([property, source]);
          continue;
        }
        const expanded = expandPhysicalBorderValue(property, raw);
        if (!expanded?.some(([longhand]) => targets.has(longhand))) {
          next.push([property, source]);
          continue;
        }
        const priority = importantSuffix.test(source) ? ' !important' : '';
        for (const [longhand, component] of expanded) if (!targets.has(longhand)) next.push([longhand, component + priority]);
      }
      this._props = new Map(next);
      return;
    }
    const boxLonghands: Record<string, string[]> = {
      margin: ['margin-top','margin-right','margin-bottom','margin-left'],
      padding: ['padding-top','padding-right','padding-bottom','padding-left'],
      inset: ['top','right','bottom','left'],
      ...logicalBoxShorthands,
      ...logicalScrollShorthands,
    };
    if (boxLonghands[name]) {
      this._props.delete(name);
      for (const longhand of boxLonghands[name]) this._props.delete(longhand);
      return;
    }
    const logicalGroup = logicalBoxGroup(name) ?? logicalScrollGroup(name);
    const group = logicalGroup ?? (boxLonghands.margin.includes(name) ? { shorthand: 'margin', longhands: boxLonghands.margin }
      : boxLonghands.padding.includes(name) ? { shorthand: 'padding', longhands: boxLonghands.padding }
      : boxLonghands.inset.includes(name) ? { shorthand: 'inset', longhands: boxLonghands.inset } : undefined);
    if (group && !/\bvar\s*\(/i.test(this._props.get(group.shorthand) ?? '')) {
      const values = group.longhands.map(longhand => this._boxLonghandValue(longhand, group));
      if (values.some(value => value !== undefined)) {
        this._props.delete(group.shorthand);
        for (const longhand of group.longhands) this._props.delete(longhand);
        for (let index = 0; index < group.longhands.length; index++) {
          if (group.longhands[index] === name || values[index] === undefined) continue;
          this._props.set(group.longhands[index], values[index]!);
        }
        return;
      }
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
