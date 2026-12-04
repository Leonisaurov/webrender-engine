/** Built-in CSS counter styles implemented by list markers and counter(). */
import { tokenizeCss } from './tokenizer';

export const BUILTIN_COUNTER_STYLES = new Set([
  'none', 'disc', 'circle', 'square', 'decimal', 'decimal-leading-zero',
  'lower-roman', 'upper-roman', 'lower-alpha', 'upper-alpha',
  'lower-latin', 'upper-latin', 'lower-greek', 'disclosure-open', 'disclosure-closed',
  'arabic-indic', 'bengali', 'cambodian', 'devanagari', 'gujarati', 'gurmukhi',
  'kannada', 'khmer', 'lao', 'malayalam', 'mongolian', 'myanmar', 'oriya',
  'persian', 'telugu', 'thai', 'tibetan', 'cjk-decimal',
  'cjk-earthly-branch', 'cjk-heavenly-stem', 'armenian',
]);

const DECIMAL_ZERO: Record<string, number> = {
  'arabic-indic': 0x0660,
  bengali: 0x09e6,
  cambodian: 0x17e0,
  devanagari: 0x0966,
  gujarati: 0x0ae6,
  gurmukhi: 0x0a66,
  kannada: 0x0ce6,
  khmer: 0x17e0,
  lao: 0x0ed0,
  malayalam: 0x0d66,
  mongolian: 0x1810,
  myanmar: 0x1040,
  oriya: 0x0b66,
  persian: 0x06f0,
  telugu: 0x0c66,
  thai: 0x0e50,
  tibetan: 0x0f20,
};

const CJK_DIGITS = [...'〇一二三四五六七八九'];
const SYMBOLS: Record<string, string[]> = {
  'cjk-earthly-branch': [...'子丑寅卯辰巳午未申酉戌亥'],
  'cjk-heavenly-stem': [...'甲乙丙丁戊己庚辛壬癸'],
};
const ARMENIAN_ADDITIVE: Array<[number, string]> = [
  [9000, 'Ք'], [8000, 'Փ'], [7000, 'ՈՒ'], [6000, 'Ց'], [5000, 'Ր'],
  [4000, 'Տ'], [3000, 'Վ'], [2000, 'Ս'], [1000, 'Ռ'],
  [900, 'Ջ'], [800, 'Պ'], [700, 'Չ'], [600, 'Ո'], [500, 'Շ'], [400, 'Ն'], [300, 'Յ'], [200, 'Մ'], [100, 'Ճ'],
  [90, 'Ղ'], [80, 'Ձ'], [70, 'Հ'], [60, 'Կ'], [50, 'Ծ'], [40, 'Խ'], [30, 'Լ'], [20, 'Ի'], [10, 'Ժ'],
  [9, 'Թ'], [8, 'Ը'], [7, 'Է'], [6, 'Զ'], [5, 'Ե'], [4, 'Դ'], [3, 'Գ'], [2, 'Բ'], [1, 'Ա'],
];

/** Formats a built-in positional or cyclic counter style, or returns null. */
export function formatExtendedCounterStyle(type: string, value: number): string | null {
  if (!Number.isSafeInteger(value)) return null;
  if (type === 'armenian') {
    if (value < 1 || value > 9999) return null;
    let remaining = value, result = '';
    for (const [amount, symbol] of ARMENIAN_ADDITIVE) {
      const count = Math.floor(remaining / amount);
      if (count) { result += symbol.repeat(count); remaining -= amount * count; }
    }
    return remaining === 0 ? result : null;
  }
  if (type === 'cjk-decimal') {
    const sign = value < 0 ? '-' : '';
    return sign + String(Math.abs(value)).split('').map(digit => CJK_DIGITS[Number(digit)]).join('');
  }
  const zero = DECIMAL_ZERO[type];
  if (zero !== undefined) {
    const sign = value < 0 ? '-' : '';
    const digits = String(Math.abs(value)).split('').map(digit =>
      String.fromCodePoint(zero + Number(digit))).join('');
    return sign + digits;
  }
  const symbols = SYMBOLS[type];
  if (symbols) {
    if (value < 1) return null;
    return symbols[(value - 1) % symbols.length];
  }
  return null;
}

export type CounterStyleSystem = 'cyclic' | 'numeric' | 'alphabetic' | 'symbolic' | 'additive' | 'fixed';

export interface CounterStyleDefinition {
  name: string;
  system: CounterStyleSystem;
  fixedStart: number;
  symbols: string[];
  additiveSymbols: Array<{ weight: number; symbol: string }>;
  negative: [string, string];
  prefix: string;
  suffix: string;
  ranges: Array<[number, number]> | null;
  pad: { length: number; symbol: string } | null;
  fallback: string;
}

type CounterStyleDescriptor = { prop: string; value: string; important?: boolean };

function splitCommaValues(source: string): string[] {
  const values: string[] = [];
  let start = 0, depth = 0, quote = '';
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') depth++;
    else if (character === ')') depth = Math.max(0, depth - 1);
    else if (character === ',' && depth === 0) {
      values.push(source.slice(start, index).trim());
      start = index + 1;
    }
  }
  values.push(source.slice(start).trim());
  return values;
}

function descriptorTokens(source: string) {
  return tokenizeCss(source).filter(token => token.type !== 'whitespace' && token.type !== 'eof');
}

function parseSymbol(source: string): string | null {
  const tokens = descriptorTokens(source);
  if (tokens.length !== 1) return null;
  const token = tokens[0];
  if (token.type === 'string' || token.type === 'ident') return token.value;
  return null;
}

function parseCounterStyleName(source: string): string | null {
  const tokens = descriptorTokens(source);
  if (tokens.length !== 1 || tokens[0].type !== 'ident') return null;
  const name = tokens[0].value;
  return isCustomCounterStyleName(name) ? name : null;
}

export function isCustomCounterStyleName(value: string): boolean {
  const tokens = descriptorTokens(value);
  if (tokens.length !== 1 || tokens[0].type !== 'ident') return false;
  const name = tokens[0].value;
  return !/^(?:none|inherit|initial|unset|revert|revert-layer|default)$/i.test(name) &&
    !BUILTIN_COUNTER_STYLES.has(name.toLowerCase());
}

/** Parse a CSS @counter-style rule. Invalid required descriptors discard the rule. */
export function parseCounterStyleRule(nameSource: string, descriptors: CounterStyleDescriptor[]): CounterStyleDefinition | null {
  const name = parseCounterStyleName(nameSource);
  if (!name) return null;
  const definition: CounterStyleDefinition = {
    name,
    system: 'symbolic',
    fixedStart: 1,
    symbols: [],
    additiveSymbols: [],
    negative: ['-', ''],
    prefix: '',
    suffix: '. ',
    ranges: null,
    pad: null,
    fallback: 'decimal',
  };
  let symbolsSeen = false, additiveSeen = false;
  for (const descriptor of descriptors) {
    if (descriptor.important) continue;
    const value = descriptor.value.trim();
    switch (descriptor.prop.toLowerCase()) {
      case 'system': {
        const match = value.match(/^(cyclic|numeric|alphabetic|symbolic|additive|fixed)(?:\s+([+-]?\d+))?$/i);
        if (!match || (match[2] !== undefined && !Number.isSafeInteger(Number(match[2])))) continue;
        const system = match[1].toLowerCase() as CounterStyleSystem;
        if (system === 'additive' && match[2] !== undefined) continue;
        definition.system = system;
        definition.fixedStart = match[2] === undefined ? 1 : Number(match[2]);
        break;
      }
      case 'symbols': {
        const tokens = descriptorTokens(value);
        const symbols = tokens.map(token => token.type === 'string' || token.type === 'ident' ? token.value : null);
        if (!symbols.length || symbols.some(symbol => symbol === null)) continue;
        definition.symbols = symbols as string[];
        symbolsSeen = true;
        break;
      }
      case 'additive-symbols': {
        const values = splitCommaValues(value);
        const symbols: Array<{ weight: number; symbol: string }> = [];
        let valid = values.length > 0;
        for (const part of values) {
          const tokens = descriptorTokens(part);
          if (tokens.length !== 2 || tokens[0].type !== 'number' || !Number.isSafeInteger(tokens[0].number) ||
              (tokens[0].number ?? -1) < 0 || !['string', 'ident'].includes(tokens[1].type)) {
            valid = false; break;
          }
          symbols.push({ weight: tokens[0].number!, symbol: tokens[1].value });
        }
        if (!valid || symbols.some((symbol, index) => index > 0 && symbols[index - 1].weight <= symbol.weight)) continue;
        definition.additiveSymbols = symbols;
        additiveSeen = true;
        break;
      }
      case 'negative': {
        const tokens = descriptorTokens(value);
        if (tokens.length < 1 || tokens.length > 2 || tokens.some(token => !['string', 'ident'].includes(token.type))) continue;
        definition.negative = [tokens[0].value, tokens[1]?.value ?? ''];
        break;
      }
      case 'prefix': case 'suffix': {
        const symbol = parseSymbol(value);
        if (symbol === null) continue;
        if (descriptor.prop.toLowerCase() === 'prefix') definition.prefix = symbol;
        else definition.suffix = symbol;
        break;
      }
      case 'range': {
        if (value.toLowerCase() === 'auto') { definition.ranges = null; break; }
        const ranges: Array<[number, number]> = [];
        let valid = true;
        for (const part of splitCommaValues(value)) {
          const tokens = descriptorTokens(part);
          if (tokens.length !== 2 || tokens.some(token => token.type !== 'number' || !Number.isSafeInteger(token.number))) {
            valid = false; break;
          }
          const lower = tokens[0].number!, upper = tokens[1].number!;
          if (lower > upper) { valid = false; break; }
          ranges.push([lower, upper]);
        }
        if (valid && ranges.length) definition.ranges = ranges;
        break;
      }
      case 'pad': {
        const tokens = descriptorTokens(value);
        if (tokens.length !== 2 || tokens[0].type !== 'number' || !Number.isSafeInteger(tokens[0].number) ||
            (tokens[0].number ?? -1) < 0 || !['string', 'ident'].includes(tokens[1].type)) continue;
        definition.pad = { length: tokens[0].number!, symbol: tokens[1].value };
        break;
      }
      case 'fallback': {
        const tokens = descriptorTokens(value);
        const fallback = tokens.length === 1 && tokens[0].type === 'ident' ? tokens[0].value : null;
        if (fallback && !/^(?:none|inherit|initial|unset|revert|revert-layer|default)$/i.test(fallback)) {
          definition.fallback = fallback;
        }
        break;
      }
    }
  }
  if ((definition.system === 'additive' ? !additiveSeen : !symbolsSeen) ||
      (definition.system === 'additive' && (!definition.additiveSymbols.length ||
        !definition.additiveSymbols.some(symbol => symbol.weight > 0))) ||
      ((definition.system === 'numeric' || definition.system === 'alphabetic') && definition.symbols.length < 2)) return null;
  return definition;
}

function automaticRangeContains(style: CounterStyleDefinition, value: number): boolean {
  switch (style.system) {
    case 'cyclic': case 'numeric': return true;
    case 'alphabetic': case 'symbolic': return value > 0;
    case 'fixed': return value >= style.fixedStart && value < style.fixedStart + style.symbols.length;
    case 'additive': return value >= 0 || style.additiveSymbols.some(symbol => symbol.weight === 0);
  }
}

function generateCounterCore(style: CounterStyleDefinition, value: number): string | null {
  const symbols = style.symbols;
  switch (style.system) {
    case 'cyclic': {
      const index = ((value - 1) % symbols.length + symbols.length) % symbols.length;
      return symbols[index];
    }
    case 'numeric': {
      if (value === 0) return symbols[0];
      let remaining = value, output = '';
      while (remaining > 0) {
        output = symbols[remaining % symbols.length] + output;
        remaining = Math.floor(remaining / symbols.length);
      }
      return output;
    }
    case 'alphabetic': {
      if (value < 1) return null;
      let remaining = value, output = '';
      while (remaining > 0) {
        remaining--;
        output = symbols[remaining % symbols.length] + output;
        remaining = Math.floor(remaining / symbols.length);
      }
      return output;
    }
    case 'symbolic': {
      if (value < 1) return null;
      const index = (value - 1) % symbols.length;
      const repeat = Math.floor((value - 1) / symbols.length) + 1;
      return symbols[index].repeat(Math.min(repeat, 10000));
    }
    case 'fixed': {
      const index = value - style.fixedStart;
      return index >= 0 && index < symbols.length ? symbols[index] : null;
    }
    case 'additive': {
      if (value === 0) {
        const zero = style.additiveSymbols.find(symbol => symbol.weight === 0);
        return zero?.symbol ?? null;
      }
      if (value < 0) return null;
      let remaining = value, output = '';
      for (const item of style.additiveSymbols) {
        if (item.weight === 0) continue;
        const count = Math.floor(remaining / item.weight);
        if (count > 0) {
          output += item.symbol.repeat(Math.min(count, 10000));
          remaining -= count * item.weight;
        }
      }
      return remaining === 0 ? output : null;
    }
  }
}

/** Produces a custom counter-style representation without prefix/suffix. */
export function formatCustomCounterStyle(
  name: string,
  value: number,
  styles: Map<string, CounterStyleDefinition>,
  fallback: (name: string, value: number, seen: Set<string>) => string,
  seen = new Set<string>(),
): string | null {
  const style = styles.get(name);
  if (!style || !Number.isSafeInteger(value) || seen.has(name)) return null;
  const nextSeen = new Set(seen); nextSeen.add(name);
  const rangesContain = style.ranges
    ? style.ranges.some(([lower, upper]) => value >= lower && value <= upper)
    : automaticRangeContains(style, value);
  const fallbackValue = () => fallback(style.fallback, value, nextSeen);
  if (!rangesContain) return fallbackValue();
  const negative = value < 0;
  let output = generateCounterCore(style, Math.abs(value));
  if (output === null) return fallbackValue();
  if (style.pad) {
    const count = [...output].length;
    if (count < style.pad.length) output = style.pad.symbol.repeat(Math.min(style.pad.length - count, 10000)) + output;
  }
  if (negative) output = style.negative[0] + output + style.negative[1];
  return output;
}

export function formatCustomCounterMarker(name: string, value: number, styles: Map<string, CounterStyleDefinition>): string | null {
  const style = styles.get(name);
  if (!style) return null;
  const representation = (counterStyle: string, counter: number, seen: Set<string>): string => {
    if (BUILTIN_COUNTER_STYLES.has(counterStyle.toLowerCase())) return formatBuiltInCounterStyle(counterStyle, counter);
    if (seen.has(counterStyle)) return String(counter);
    return formatCustomCounterStyle(counterStyle, counter, styles, (next, nextValue, nextSeen) => representation(next, nextValue, nextSeen), seen) ?? String(counter);
  };
  const core = formatCustomCounterStyle(name, value, styles,
    (fallbackName, fallbackValue, seen) => representation(fallbackName, fallbackValue, seen));
  if (core === null) return null;
  return `${style.prefix}${core}${style.suffix}`;
}

function formatBuiltInCounterStyle(type: string, value: number): string {
  const normalized = type.toLowerCase();
  const extended = formatExtendedCounterStyle(normalized, value);
  if (extended !== null) return extended;
  if (normalized === 'lower-alpha' || normalized === 'lower-latin') return alphabetic(value, 'abcdefghijklmnopqrstuvwxyz');
  if (normalized === 'upper-alpha' || normalized === 'upper-latin') return alphabetic(value, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  if (normalized === 'lower-greek') return alphabetic(value, 'αβγδεζηθικλμνξοπρστυφχψω');
  if (normalized === 'lower-roman' || normalized === 'upper-roman') return roman(value, normalized === 'lower-roman');
  if (normalized === 'decimal-leading-zero') return `${value < 0 ? '-' : ''}${String(Math.abs(value)).padStart(2, '0')}`;
  if (normalized === 'disc') return '•';
  if (normalized === 'circle') return '◦';
  if (normalized === 'square') return '▪';
  if (normalized === 'disclosure-open') return '▾';
  if (normalized === 'disclosure-closed') return '▸';
  if (normalized === 'none') return '';
  return String(value);
}

function alphabetic(value: number, symbols: string): string {
  if (value < 1) return String(value);
  let remaining = value, result = '';
  while (remaining > 0) { remaining--; result = symbols[remaining % symbols.length] + result; remaining = Math.floor(remaining / symbols.length); }
  return result;
}

function roman(value: number, lower: boolean): string {
  if (value < 1 || value > 3999) return String(value);
  const pairs: Array<[number, string]> = [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']];
  let remaining = value, result = '';
  for (const [amount, symbol] of pairs) while (remaining >= amount) { result += symbol; remaining -= amount; }
  return lower ? result.toLowerCase() : result;
}
