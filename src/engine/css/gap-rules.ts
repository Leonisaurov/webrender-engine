import { CalcNode, ResolveContext, calcDimension, parseColor, parseLengthValue, resolveCalc, splitTopLevel, splitWhitespaceTopLevel } from './values';

const ruleStyle = /^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i;
const ruleComponents = ['width', 'style', 'color'] as const;
const columnRuleComponents = ruleComponents.map(component => `column-rule-${component}`);
const rowRuleComponents = ruleComponents.map(component => `row-rule-${component}`);
export const gapRuleShorthands = new Map<string, string[]>([
  ['column-rule', columnRuleComponents],
  ['row-rule', rowRuleComponents],
  ['rule', [...columnRuleComponents, ...rowRuleComponents]],
  ['rule-visibility-items', ['column-rule-visibility-items', 'row-rule-visibility-items']],
  ...(['width', 'style', 'color', 'break'] as const).map(component =>
    [`rule-${component}`, [`column-rule-${component}`, `row-rule-${component}`]] as [string, string[]]),
]);
const cssWide = /^(inherit|initial|unset|revert|revert-layer)$/i;

export const gapPropertyAliases = ['grid-gap', 'grid-row-gap', 'grid-column-gap'];

export function canonicalGapProperty(property: string): string {
  return gapPropertyAliases.includes(property) ? property.slice(5) : property;
}

export function parseGap(value: string): string[] | null {
  const tokens = splitWhitespaceTopLevel(value);
  if (!tokens.length || tokens.length > 2) return null;
  return tokens.every(token => {
    if (token.toLowerCase() === 'normal') return true;
    const length = parseLengthValue(token);
    if (length?.type === 'calc') return ['length', 'percentage', 'length-percentage'].includes(calcDimension(length.expr));
    if (length?.type === 'percent') return length.num >= 0;
    return isWidth(token) && !/^(thin|medium|thick)$/i.test(token);
  }) ? tokens : null;
}

export function isGapRuleProperty(name: string): boolean {
  return gapRuleShorthands.has(name) || name === 'rule-overlap' ||
    /^(row|column)-rule-(?:width|style|color|break|visibility-items)$/.test(name);
}

function isWidth(value: string): boolean {
  if (/^(thin|medium|thick)$/i.test(value)) return true;
  const parsed = parseLengthValue(value);
  if (!parsed) return false;
  return parsed.type === 'calc' ? calcDimension(parsed.expr) === 'length' :
    parsed.type === 'length' && parsed.num >= 0 && (parsed.num === 0 || /[a-z]$/i.test(value));
}

export const initialGapRule = { width: 'medium', style: 'none', color: 'currentcolor' };

type GapRuleRepeatCount = number | 'auto' | { expression: CalcNode; text: string };

interface GapRuleListPart<T> {
  count: GapRuleRepeatCount | null;
  values: T[];
}

function parseRepeatCount(value: string): GapRuleRepeatCount | null {
  if (value.toLowerCase() === 'auto') return 'auto';
  if (/^\+?\d+$/.test(value)) {
    const number = Number(value);
    return number > 0 ? Math.min(number, Number.MAX_SAFE_INTEGER) : null;
  }
  const length = parseLengthValue(value);
  if (length?.type !== 'calc' || calcDimension(length.expr) !== 'number') return null;
  return { expression: length.expr, text: value };
}

export function parseGapRuleList<T>(value: string, parse: (entry: string) => T | null): GapRuleListPart<T>[] | null {
  const parts: GapRuleListPart<T>[] = [];
  let hasAuto = false;
  for (const component of splitTopLevel(value, ',', true)) {
    const repeat = /^repeat\(([\s\S]*)\)$/i.exec(component);
    const args = repeat ? splitTopLevel(repeat[1], ',', true) : [component];
    const count = repeat ? parseRepeatCount(args.shift() ?? '') : null;
    if (repeat && (!args.length || count === null || (count === 'auto' && hasAuto))) return null;
    if (count === 'auto') hasAuto = true;
    const values: T[] = [];
    for (const arg of args) {
      const entry = parse(arg);
      if (entry === null) return null;
      values.push(entry);
    }
    parts.push({ count, values });
  }
  return parts;
}

export function serializeGapRuleList<T>(parts: GapRuleListPart<T>[], serialize: (value: T) => string,
  context?: ResolveContext): string {
  return parts.map(({ count, values }) => {
    const entries = values.map(serialize).join(', ');
    if (count === null) return entries;
    const repetitions = typeof count !== 'object' ? count : context
      ? Math.max(1, Math.min(Math.round(resolveCalc(count.expression, context, 'x')) || 0, Number.MAX_SAFE_INTEGER))
      : count.text;
    return `repeat(${repetitions}, ${entries})`;
  }).join(', ');
}

export function gapRuleLookup<T>(value: string, fallback: string, resolve: (value: string) => T): (index: number, count: number) => T {
  const parts = parseGapRuleList(value, resolve) ?? [{ count: null, values: [resolve(fallback)] }];
  if (parts.length === 1 && parts[0].values.length === 1) return () => parts[0].values[0];
  let fixedLength = 0;
  let hasAuto = false;
  const ranges = parts.map(part => {
    const start = fixedLength;
    const afterAuto = hasAuto;
    if (part.count === 'auto') hasAuto = true;
    else fixedLength += (typeof part.count === 'number' ? part.count : 1) * part.values.length;
    return { ...part, start, end: fixedLength, afterAuto };
  });
  return (index, gapCount) => {
    if (!hasAuto) index %= fixedLength;
    const autoLength = Math.max(0, gapCount - fixedLength);
    for (const range of ranges) {
      const offset = range.afterAuto ? autoLength : 0;
      const end = range.count === 'auto' ? range.end + autoLength : range.end + offset;
      if (index < end) return range.values[(index - range.start - offset) % range.values.length];
    }
    return parts[0].values[0];
  };
}

function parseGapRule(value: string): typeof initialGapRule | null {
  const tokens = splitWhitespaceTopLevel(value);
  if (!tokens.length || tokens.length > 3) return null;
  const components: Partial<typeof initialGapRule> = {};
  for (const token of tokens) {
    const type = ruleStyle.test(token) ? 'style' : isWidth(token) ? 'width' : parseColor(token) ? 'color' : null;
    if (!type || components[type]) return null;
    components[type] = type === 'color' ? token : token.toLowerCase();
  }
  return { ...initialGapRule, ...components };
}

export function parseGapRuleLonghand(property: string, value: string): GapRuleListPart<string>[] | null {
  const accepts = property.endsWith('-width') ? isWidth :
    property.endsWith('-style') ? (entry: string) => ruleStyle.test(entry) :
      (entry: string) => parseColor(entry) !== null;
  return parseGapRuleList(value, entry => accepts(entry) ? entry : null);
}

export function acceptsGapRuleValue(property: string, raw: string): boolean {
  const value = raw.trim();
  if (property === 'rule-overlap') return /^(row-over-column|column-over-row)$/i.test(value);
  if (property.endsWith('-break')) return /^(none|normal|intersection)$/i.test(value);
  if (property.endsWith('-visibility-items')) return /^(all|around|between|normal)$/i.test(value);
  if (/-(?:width|style|color)$/.test(property)) return parseGapRuleLonghand(property, value) !== null;
  return parseGapRuleList(value, parseGapRule) !== null;
}

export function expandGapRuleShorthand(property: string, value: string): Array<[string, string]> | null {
  const names = gapRuleShorthands.get(property);
  if (!names) return null;
  if (cssWide.test(value)) return names.map(name => [name, value.toLowerCase()]);
  if (names.length === 2) {
    if (!acceptsGapRuleValue(property, value)) return null;
    const normalized = property === 'rule-break' || property === 'rule-visibility-items' ? value.toLowerCase() : value;
    return names.map(name => [name, normalized]);
  }
  const pattern = parseGapRuleList(value, parseGapRule);
  if (!pattern) return null;
  const parts = ruleComponents.map(component => serializeGapRuleList(pattern, rule => rule[component]));
  return names.map((name, index) => [name, parts[index % parts.length]]);
}

export function serializeGapRuleShorthand(property: string, read: (name: string) => string): string {
  const names = gapRuleShorthands.get(property);
  if (!names) return '';
  if (property === 'rule') {
    const column = serializeGapRuleShorthand('column-rule', read);
    return column === serializeGapRuleShorthand('row-rule', read) ? column : '';
  }
  const values = names.map(read);
  if (values.some(value => !value)) return '';
  if (names.length === 2) return values[0] === values[1] ? values[0] : '';
  if (values.some(value => cssWide.test(value))) return values.every(value => value === values[0]) ? values[0] : '';
  const [width, style, color] = values.map(value => parseGapRuleList(value, entry => entry || null));
  if (!width || !style || !color || width.length !== style.length || width.length !== color.length) return '';
  const countKey = (count: GapRuleListPart<string>['count']) => typeof count === 'object' && count ? count.text : count;
  const aligned: GapRuleListPart<string>[] = [];
  for (const [index, part] of width.entries()) {
    const stylePart = style[index], colorPart = color[index];
    if (countKey(part.count) !== countKey(stylePart.count) || countKey(part.count) !== countKey(colorPart.count) ||
        part.values.length !== stylePart.values.length || part.values.length !== colorPart.values.length) return '';
    aligned.push({ count: part.count, values: part.values.map((w, item) => {
      const components = [w, stylePart.values[item], colorPart.values[item]];
      return components.filter((value, i) => value.toLowerCase() !== initialGapRule[ruleComponents[i]].toLowerCase())
        .join(' ') || initialGapRule.width;
    }) });
  }
  return serializeGapRuleList(aligned, value => value);
}
