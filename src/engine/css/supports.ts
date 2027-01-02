import { INITIAL_VALUES, expandShorthand, isShorthand } from './cascade';
import { parseNth, parseNthSelectorArgument, parseSelectorList, SimpleSelector, Complex, NamespaceBindings } from './selector';
import { BUILTIN_COUNTER_STYLES, isCustomCounterStyleName } from './counter-styles';
import { parseImageSet } from './image-set';
import { parseBorderImageCrossFade } from './image-functions';
import { parseCssShapeFunction } from './shape-function';
import { acceptsPhysicalBorderValue, acceptsSizingValue, isCssPosition, isCssTransformOrigin, isPhysicalBorderProperty, isSizingProperty, isValidVarSubstitutionSyntax, normalizeAppearance, normalizeColorScheme, parseColor, parseGradient, parseLengthValue, parseTransform, parseTransformMatrix4, resolveLength, splitTopLevel, splitWhitespaceTopLevel } from './values';
import { tokenizeCss } from './tokenizer';
import { environmentSyntax } from './environment';
import { acceptsFontShorthand } from './font-shorthand';
import { isValidDeclarationValue } from './styledecl';
import { acceptsLayoutDeclaration, acceptsLayoutShorthand, isLayoutDeclarationProperty, layoutShorthandLonghands } from './layout-shorthands';
import { canonicalGapProperty, isGapRuleProperty } from './gap-rules';
import { acceptsBackgroundValue } from './background';
import { isValidLanguageRange, parseCssLanguageRanges } from './language';
import { acceptsFontStretchValue } from './resolved-font-values';
import { acceptsTextIndentValue } from './text-indent';
import { acceptsTextAlignment } from './text-alignment';

// CSS.supports() describes what Aurora can parse and render. The host browser
// is used only as a CSS grammar validator; its broader feature set is never
// treated as an Aurora capability.
const additionalProperties = new Set([
  'top', 'right', 'bottom', 'left', 'word-wrap', 'font-variant-numeric',
  'backdrop-filter', '-webkit-backdrop-filter', 'clip-path',
]);

let supportedProperties: Set<string> | null = null;

function hasSupportedProperty(name: string): boolean {
  // cascade.ts imports parser.ts, which imports this module. Build this set
  // lazily so INITIAL_VALUES has completed initialization in that cycle.
  supportedProperties ??= new Set([...Object.keys(INITIAL_VALUES), ...additionalProperties]);
  return supportedProperties.has(name);
}

const displayValues = new Set([
  'none', 'contents', 'block', 'inline', 'inline-block', 'flow-root',
  'flex', 'inline-flex', 'grid', 'inline-grid',
  'table', 'inline-table', 'table-row', 'table-cell', 'table-caption',
  'table-row-group', 'table-header-group', 'table-footer-group',
  'list-item',
]);

const selectorPseudoClasses = new Set([
  'root', 'hover', 'focus-within', 'modal', 'user-invalid', 'active',
  'focus', 'focus-visible', 'checked', 'disabled', 'enabled', 'valid',
  'invalid', 'required', 'optional', 'read-only', 'read-write',
  'placeholder-shown', 'empty', 'first-child', 'last-child', 'only-child',
  'first-of-type', 'last-of-type', 'only-of-type', 'nth-child',
  'nth-last-child', 'nth-of-type', 'nth-last-of-type', 'not', 'is',
  'where', 'has', 'link', 'any-link', 'target', 'scope',
  'lang', 'dir',
]);
const selectorPseudoElements = new Set(['before', 'after', 'marker', 'placeholder', 'selection', 'backdrop']);

function acceptsCssString(value: string): boolean {
  return /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/s.test(value);
}

function acceptsUrlImage(value: string): boolean {
  return /^url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s()][^)]*)\s*\)$/is.test(value.trim());
}

function splitNonEmptyCommaList(source: string): string[] | null {
  let depth = 0;
  let quote = '';
  let itemStart = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') { depth++; continue; }
    if (ch === ')' || ch === ']') { depth--; continue; }
    if (ch === ',' && depth === 0) {
      if (!source.slice(itemStart, i).trim()) return null;
      itemStart = i + 1;
    }
  }
  if (!source.slice(itemStart).trim()) return null;
  return splitTopLevel(source, ',');
}

const borderImageRepeatModes = new Set(['stretch', 'repeat', 'round', 'space']);
const cssNumberToken = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function isNonNegativeCssNumberToken(token: string): boolean {
  return cssNumberToken.test(token) && Number(token) >= 0;
}

function acceptsBorderImageSlice(source: string): boolean {
  const tokens = splitWhitespaceTopLevel(source.trim().toLowerCase());
  const fillCount = tokens.filter(token => token === 'fill').length;
  const slices = tokens.filter(token => token !== 'fill');
  return fillCount <= 1 && slices.length >= 1 && slices.length <= 4 &&
    tokens.length === slices.length + fillCount && slices.every(token => {
      return isNonNegativeCssNumberToken(token) || /^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%$/i.test(token);
    });
}

function acceptsBorderImageWidth(source: string): boolean {
  const tokens = splitWhitespaceTopLevel(source.trim().toLowerCase());
  return tokens.length >= 1 && tokens.length <= 4 && tokens.every(token => token === 'auto' ||
    isNonNegativeCssNumberToken(token) || isNonNegativeLengthOrPercentage(token));
}

function acceptsBorderImageOutset(source: string): boolean {
  const tokens = splitWhitespaceTopLevel(source.trim().toLowerCase());
  return tokens.length >= 1 && tokens.length <= 4 && tokens.every(token =>
    isNonNegativeCssNumberToken(token) ||
    !token.includes('%') && isNonNegativeLengthOrPercentage(token));
}

function acceptsBorderImageRepeat(source: string): boolean {
  const tokens = splitWhitespaceTopLevel(source.trim().toLowerCase());
  return tokens.length >= 1 && tokens.length <= 2 && tokens.every(token => borderImageRepeatModes.has(token));
}

function acceptsBorderImageSource(source: string): boolean {
  const value = source.trim();
  return value.toLowerCase() === 'none' || acceptsUrlImage(value) || parseGradient(value) !== null ||
    parseImageSet(value) !== null || parseBorderImageCrossFade(value) !== null;
}

function acceptsBorderImageShorthand(source: string): boolean {
  const sections = splitTopLevel(source, '/');
  if (sections.length > 3) return false;
  const first = splitWhitespaceTopLevel(sections[0] ?? '');
  if (!first.length) return false;
  const isSourceToken = (token: string) => /^(?:none|url\(|image\(|(?:-webkit-)?image-set\(|(?:-webkit-)?cross-fade\(|(?:repeating-)?(?:linear|radial|conic)-gradient\()/i.test(token);
  const sourceTokens = first.filter(isSourceToken);
  if (sourceTokens.length > 1) return false;
  const sourceValue = sourceTokens[0] ?? 'none';
  const slice: string[] = [], repeat: string[] = [];
  for (const token of first) {
    if (isSourceToken(token)) continue;
    if (borderImageRepeatModes.has(token.toLowerCase())) repeat.push(token);
    else slice.push(token);
  }
  if (sourceValue !== 'none' && !acceptsBorderImageSource(sourceValue)) return false;
  if (slice.length && !acceptsBorderImageSlice(slice.join(' '))) return false;
  if (repeat.length > 2) return false;
  let width: string | undefined, outset: string | undefined;
  if (sections.length >= 2) {
    const tokens = splitWhitespaceTopLevel(sections[1] ?? '');
    const values = tokens.filter(token => !borderImageRepeatModes.has(token.toLowerCase()));
    repeat.push(...tokens.filter(token => borderImageRepeatModes.has(token.toLowerCase())));
    if (values.length) width = values.join(' ');
  }
  if (sections.length === 3) {
    const tokens = splitWhitespaceTopLevel(sections[2] ?? '');
    const values = tokens.filter(token => !borderImageRepeatModes.has(token.toLowerCase()));
    repeat.push(...tokens.filter(token => borderImageRepeatModes.has(token.toLowerCase())));
    if (values.length) outset = values.join(' ');
  }
  return repeat.length <= 2 && (!repeat.length || acceptsBorderImageRepeat(repeat.join(' '))) &&
    (width === undefined || acceptsBorderImageWidth(width)) &&
    (outset === undefined || acceptsBorderImageOutset(outset));
}

function acceptsGridTemplateAreas(source: string): boolean {
  const rows = splitWhitespaceTopLevel(source.trim());
  if (rows.length === 1 && rows[0].toLowerCase() === 'none') return true;
  if (!rows.length || rows.some(row => !acceptsCssString(row))) return false;
  const grid = rows.map(row => row.slice(1, -1).trim().split(/\s+/).filter(Boolean));
  const width = grid[0]?.length ?? 0;
  if (!width || grid.some(row => row.length !== width)) return false;
  const areas = new Map<string, Array<[number, number]>>();
  for (let r = 0; r < grid.length; r++) for (let c = 0; c < width; c++) {
    const name = grid[r][c];
    if (/^\.+$/.test(name)) continue;
    if (!/^[-_a-zA-Z][-_a-zA-Z0-9]*$/.test(name) ||
        /^(?:auto|default|inherit|initial|none|revert|revert-layer|span|unset)$/i.test(name)) return false;
    const cells = areas.get(name) ?? [];
    cells.push([r, c]); areas.set(name, cells);
  }
  for (const cells of areas.values()) {
    const rowsForArea = cells.map(cell => cell[0]), colsForArea = cells.map(cell => cell[1]);
    const height = Math.max(...rowsForArea) - Math.min(...rowsForArea) + 1;
    const areaWidth = Math.max(...colsForArea) - Math.min(...colsForArea) + 1;
    if (height * areaWidth !== cells.length) return false;
  }
  return true;
}

function acceptsGridArea(source: string): boolean {
  const parts = source.split('/').map(part => part.trim());
  if (parts.length === 1 && /^[-_a-zA-Z][-_a-zA-Z0-9]*$/.test(parts[0])) return true;
  if (parts.length > 4) return false;
  return parts.every(part => part === 'auto' || /^-?\d+$/.test(part) && Number(part) !== 0 ||
    /^span(?:\s+(?:\d+\s+)?[-_a-zA-Z][-_a-zA-Z0-9]*)?$/.test(part) ||
    /^[-_a-zA-Z][-_a-zA-Z0-9]*$/.test(part));
}

function acceptsGridLineName(source: string): boolean {
  const tokens = tokenizeCss(source.trim()).filter(token => token.type !== 'eof' && token.type !== 'whitespace');
  return tokens.length === 1 && tokens[0].type === 'ident' && acceptsDecodedGridLineName(tokens[0].value);
}

function acceptsDecodedGridLineName(value: string): boolean {
  return !/^(?:auto|default|inherit|initial|none|revert|revert-layer|span|unset)$/i.test(value);
}

function acceptsGridLine(source: string): boolean {
  const tokens = tokenizeCss(source.trim()).filter(token => token.type !== 'eof' && token.type !== 'whitespace');
  if (tokens.length === 1 && tokens[0].type === 'ident' && tokens[0].value.toLowerCase() === 'auto') return true;
  const integer = (index: number): number | null => tokens[index]?.type === 'number' &&
    /^[+-]?\d+$/.test(tokens[index].value) ? Number(tokens[index].value) : null;
  if (tokens.length === 1 && integer(0) !== null) return integer(0) !== 0;
  if (tokens[0]?.type === 'ident' && tokens[0].value.toLowerCase() === 'span') {
    const rest = tokens.slice(1);
    if (rest.length < 1 || rest.length > 2) return false;
    let integers = 0, names = 0;
    for (let index = 1; index < tokens.length; index++) {
      const value = integer(index);
      if (value !== null) {
        if (value <= 0 || ++integers > 1) return false;
      } else if (tokens[index].type === 'ident' && acceptsDecodedGridLineName(tokens[index].value)) {
        if (++names > 1) return false;
      } else return false;
    }
    return true;
  }
  if (tokens.length === 1 && tokens[0].type === 'ident') return acceptsDecodedGridLineName(tokens[0].value);
  if (tokens.length !== 2) return false;
  const firstInteger = integer(0), secondInteger = integer(1);
  return tokens[0].type === 'ident' && acceptsDecodedGridLineName(tokens[0].value) &&
      secondInteger !== null && secondInteger !== 0 ||
    firstInteger !== null && firstInteger !== 0 && tokens[1].type === 'ident' &&
      acceptsDecodedGridLineName(tokens[1].value);
}

function acceptsGridTrackBreadth(source: string, allowFlex: boolean): boolean {
  const value = source.trim().toLowerCase();
  if (/^(auto|min-content|max-content)$/.test(value)) return true;
  if (allowFlex && /^(?:\d+(?:\.\d*)?|\.\d+)fr$/.test(value)) return true;
  return isLengthOrPercentage(value);
}

function acceptsGridFixedTrack(source: string): boolean {
  const value = source.trim();
  if (value.startsWith('[') && value.endsWith(']')) {
    const names = value.slice(1, -1).trim().split(/\s+/).filter(Boolean);
    return names.length > 0 && names.every(acceptsGridLineName);
  }
  const minmax = value.match(/^minmax\((.*)\)$/i);
  if (minmax) {
    const comma = minmax[1].indexOf(',');
    if (comma < 0) return false;
    const min = minmax[1].slice(0, comma).trim();
    const max = minmax[1].slice(comma + 1).trim();
    return isLengthOrPercentage(min) && acceptsGridTrackBreadth(max, true) ||
      acceptsGridTrackBreadth(min, false) && isLengthOrPercentage(max);
  }
  return isLengthOrPercentage(value);
}

function acceptsGridTrackList(source: string): boolean {
  const value = source.trim();
  if (/^none$/i.test(value)) return true;
  if (/^subgrid\b/i.test(value)) {
    const tokens = splitWhitespaceTopLevel(value);
    if (tokens[0]?.toLowerCase() !== 'subgrid') return false;
    return tokens.slice(1).every(token => {
      const repeated = token.match(/^repeat\(\s*(\d+)\s*,\s*([\s\S]*)\)$/i);
      const nameList = repeated ? repeated[2].trim() : token;
      if (repeated && (!Number.isSafeInteger(Number(repeated[1])) || Number(repeated[1]) < 1)) return false;
      const groups = parseGridLineNameGroups(nameList);
      return !!groups?.length;
    });
  }
  const tokens = splitWhitespaceTopLevel(value);
  let tracks = 0;
  let autoRepeatCount = 0;
  for (const token of tokens) {
    if (token.startsWith('[') && token.endsWith(']')) {
      const names = token.slice(1, -1).trim().split(/\s+/).filter(Boolean);
      if (!names.length || !names.every(acceptsGridLineName)) return false;
      continue;
    }
    if (/^repeat\(/i.test(token) && token.endsWith(')')) {
      const inner = token.slice(token.indexOf('(') + 1, -1);
      const comma = inner.indexOf(',');
      if (comma < 1) return false;
      const count = inner.slice(0, comma).trim();
      if (!/^\d+$/.test(count) && !/^(auto-fill|auto-fit)$/i.test(count)) return false;
      if (/^\d+$/.test(count) && Number(count) < 1) return false;
      const repeated = inner.slice(comma + 1);
      if (!acceptsGridTrackList(repeated)) return false;
      if (/^(auto-fill|auto-fit)$/i.test(count)) {
        if (++autoRepeatCount > 1) return false;
        const repeatedTokens = splitWhitespaceTopLevel(repeated);
        if (repeatedTokens.some(token => /^repeat\(/i.test(token)) ||
            !repeatedTokens.some(token => !token.startsWith('[')) ||
            !repeatedTokens.every(acceptsGridFixedTrack)) return false;
      }
      tracks++;
      continue;
    }
    const minmax = token.match(/^minmax\((.*)\)$/i);
    if (minmax) {
      const comma = minmax[1].indexOf(',');
      if (comma < 0 || !acceptsGridTrackBreadth(minmax[1].slice(0, comma), false) ||
          !acceptsGridTrackBreadth(minmax[1].slice(comma + 1), true)) return false;
      tracks++;
      continue;
    }
    const fitContent = token.match(/^fit-content\((.*)\)$/i);
    if (fitContent) {
      if (!isNonNegativeLengthOrPercentage(fitContent[1])) return false;
      tracks++;
      continue;
    }
    if (!acceptsGridTrackBreadth(token, true)) return false;
    tracks++;
  }
  return tracks > 0;
}

function parseGridLineNameGroups(source: string): string[][] | null {
  const groups: string[][] = [];
  let rest = source.trim();
  while (rest) {
    const group = rest.match(/^\[([^\]]*)\]/);
    if (!group) return null;
    const names = group[1].trim().split(/\s+/).filter(Boolean);
    if (!names.length || !names.every(acceptsGridLineName)) return null;
    groups.push(names);
    rest = rest.slice(group[0].length).trim();
  }
  return groups;
}

function acceptsGridTrackSize(source: string): boolean {
  const values = splitWhitespaceTopLevel(source.trim());
  if (!values.length) return false;
  return values.every(value => acceptsGridTrackSizeValue(value));
}

function acceptsGridTrackSizeValue(value: string): boolean {
  const minmax = value.match(/^minmax\((.*)\)$/i);
  if (minmax) {
    const comma = minmax[1].indexOf(',');
    return comma >= 0 && acceptsGridTrackBreadth(minmax[1].slice(0, comma), false) &&
      acceptsGridTrackBreadth(minmax[1].slice(comma + 1), true);
  }
  const fitContent = value.match(/^fit-content\((.*)\)$/i);
  if (fitContent) return isNonNegativeLengthOrPercentage(fitContent[1]);
  return acceptsGridTrackBreadth(value, true);
}

function acceptsGridAutoFlow(source: string): boolean {
  const tokens = splitWhitespaceTopLevel(source.trim().toLowerCase());
  if (tokens.length < 1 || tokens.length > 2 || new Set(tokens).size !== tokens.length) return false;
  const directions = tokens.filter(token => token === 'row' || token === 'column');
  const dense = tokens.filter(token => token === 'dense');
  return directions.length === 1 && dense.length <= 1 && directions.length + dense.length === tokens.length;
}

function hostAcceptsDeclaration(property: string, value: string): boolean {
  try {
    return typeof globalThis.CSS?.supports === 'function' && globalThis.CSS.supports(property, value);
  } catch {
    return false;
  }
}

function balancedValue(value: string): boolean {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      if (--depth < 0) return false;
    }
  }
  return !quote && depth === 0;
}

function isIntrinsicSizeComponent(source: string): boolean {
  const tokens = splitWhitespaceTopLevel(source.trim());
  if (tokens[0]?.toLowerCase() === 'auto') {
    if (tokens.length !== 2) return false;
    tokens.shift();
  }
  if (tokens.length !== 1) return false;
  if (tokens[0].toLowerCase() === 'none') return true;
  const length = parseLengthValue(tokens[0]);
  return !!length && (length.type === 'length' || length.type === 'percent' ||
    length.type === 'calc' || length.type === 'number' && length.num === 0);
}

function isIntrinsicSizeShorthand(source: string): boolean {
  const tokens = splitWhitespaceTopLevel(source.trim());
  const components: string[] = [];
  for (let i = 0; i < tokens.length;) {
    if (tokens[i].toLowerCase() === 'auto') {
      if (!tokens[i + 1]) return false;
      components.push(`${tokens[i]} ${tokens[i + 1]}`);
      i += 2;
    } else {
      components.push(tokens[i++]);
    }
  }
  return components.length >= 1 && components.length <= 2 && components.every(isIntrinsicSizeComponent);
}

function isFilterLength(source: string, allowNegative = false): boolean {
  const value = parseLengthValue(source);
  if (!value) return false;
  if (value.type === 'number') return value.num === 0;
  if (value.type === 'length') return allowNegative || value.num >= 0;
  return value.type === 'calc';
}

function isLengthOrPercentage(source: string): boolean {
  const parsed = parseLengthValue(source);
  return !!parsed && (parsed.type === 'length' || parsed.type === 'percent' || parsed.type === 'calc' ||
    parsed.type === 'number' && parsed.num === 0);
}

function acceptsClipRoundRadius(source: string): boolean {
  const axes = splitTopLevel(source, '/');
  if (axes.length > 2) return false;
  return axes.every(axis => {
    const values = splitWhitespaceTopLevel(axis.trim());
    return values.length >= 1 && values.length <= 4 && values.every(isNonNegativeLengthOrPercentage);
  });
}

function acceptsClipBasicShape(source: string): boolean {
  const match = source.trim().match(/^(rect|xywh)\(([\s\S]*)\)(?:\s+(?:border|padding|content|margin|fill|stroke|view)-box)?$/i);
  if (!match) return false;
  const kind = match[1].toLowerCase();
  const body = match[2].trim();
  const roundAt = body.toLowerCase().indexOf(' round ');
  const coordinates = splitWhitespaceTopLevel((roundAt < 0 ? body : body.slice(0, roundAt)).trim());
  if (coordinates.length !== 4) return false;
  const validCoordinates = kind === 'rect'
    ? coordinates.every(token => token.toLowerCase() === 'auto' || isLengthOrPercentage(token))
    : coordinates.every(isLengthOrPercentage);
  if (!validCoordinates) return false;
  return roundAt < 0 || acceptsClipRoundRadius(body.slice(roundAt + 7).trim());
}

function acceptsClipShapeFunction(source: string): boolean {
  const match = source.trim().match(/^shape\(([\s\S]*)\)(?:\s+(?:border|padding|content|margin|fill|stroke|view)-box)?$/i);
  if (!match) return false;
  const size = 100;
  const context = { fontSize: 16, rootFontSize: 16, viewportW: 1280, viewportH: 800, containerW: size, containerH: size };
  return parseCssShapeFunction(match[1], size, size, context) !== null;
}

function isNonNegativeLengthOrPercentage(source: string): boolean {
  const parsed = parseLengthValue(source);
  if (!parsed) return false;
  if (parsed.type === 'length' || parsed.type === 'percent') return parsed.num >= 0;
  return parsed.type === 'calc' || parsed.type === 'number' && parsed.num === 0;
}

function acceptsScrollMarginValue(source: string): boolean {
  const value = source.trim();
  if (value === '0' || /^[+-]?0+(?:\.0+)?(?:px)?$/i.test(value)) return true;
  if (value.includes('%')) return false;
  const parsed = parseLengthValue(value);
  if (!parsed || parsed.type === 'keyword' || parsed.type === 'percent' || parsed.type === 'number') return false;
  if (parsed.type === 'calc') return true;
  return /[a-z]/i.test(value);
}

function acceptsScrollPaddingValue(source: string): boolean {
  const value = source.trim();
  if (value.toLowerCase() === 'auto') return true;
  const parsed = parseLengthValue(value);
  if (!parsed || parsed.type === 'keyword') return false;
  if (parsed.type === 'number') return parsed.num === 0;
  if (parsed.type === 'length' || parsed.type === 'percent') return parsed.num >= 0;
  return parsed.type === 'calc';
}

function acceptsFilter(value: string): boolean {
  if (value === 'none') return true;
  const functions = splitWhitespaceTopLevel(value);
  if (!functions.length) return false;
  for (const source of functions) {
    const fn = source.match(/^([a-z-]+)\(([\s\S]*)\)$/i);
    if (!fn) return false;
    const name = fn[1].toLowerCase();
    const args = fn[2].trim();
    if (name === 'url') {
      if (!acceptsUrlImage(source)) return false;
    } else if (name === 'blur') {
      if (!isFilterLength(args)) return false;
    } else if (/^(brightness|contrast|grayscale|invert|opacity|saturate|sepia)$/.test(name)) {
      if (!args) continue;
      const number = args.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(%)?$/);
      if (!number || Number(number[1]) < 0) return false;
    } else if (name === 'hue-rotate') {
      if (!/^(?:0|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:deg|grad|rad|turn))$/i.test(args)) return false;
    } else if (name === 'drop-shadow') {
      const tokens = splitWhitespaceTopLevel(args);
      const colors = tokens.filter(token => token.toLowerCase() === 'currentcolor' || parseColor(token) !== null);
      const lengths = tokens.filter(token => !colors.includes(token));
      if (colors.length > 1 || lengths.length < 2 || lengths.length > 3 ||
          !lengths.every((token, index) => isFilterLength(token, index < 2))) return false;
    } else {
      return false;
    }
  }
  return true;
}

function acceptsAspectRatio(value: string): boolean {
  const parts = splitWhitespaceTopLevel(value);
  const autoCount = parts.filter(part => part.toLowerCase() === 'auto').length;
  if (autoCount > 1) return false;
  const ratio = parts.filter(part => part.toLowerCase() !== 'auto').join(' ');
  if (!ratio) return autoCount === 1;
  const number = '[+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
  const match = ratio.match(new RegExp(`^(${number})(?:\\s*\\/\\s*(${number}))?$`, 'i'));
  return !!match && Number(match[1]) > 0 && Number(match[2] ?? 1) > 0 &&
    Number.isFinite(Number(match[1]) / Number(match[2] ?? 1));
}

function acceptsTextOverflow(value: string): boolean {
  const tokens = splitWhitespaceTopLevel(value);
  if (tokens.length < 1 || tokens.length > 2) return false;
  return tokens.every(token => /^(?:clip|ellipsis)$/i.test(token) ||
    /^(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')$/.test(token));
}

function acceptsOverflowClipMargin(value: string): boolean {
  const tokens = splitWhitespaceTopLevel(value.trim());
  if (tokens.length < 1 || tokens.length > 2) return false;
  let visualBox = false;
  let length = false;
  for (const token of tokens) {
    if (/^(border-box|padding-box|content-box)$/i.test(token)) {
      if (visualBox) return false;
      visualBox = true;
      continue;
    }
    if (length) return false;
    const parsed = parseLengthValue(token);
    if (!parsed || parsed.type === 'percent' || parsed.type === 'keyword') return false;
    if (parsed.type === 'number' && parsed.num !== 0) return false;
    length = true;
  }
  return true;
}

function acceptsCounterList(value: string, allowReversed = false): boolean {
  if (value === 'none') return true;
  const tokens = splitWhitespaceTopLevel(value);
  if (!tokens.length) return false;
  for (let index = 0; index < tokens.length;) {
    const rawName = tokens[index++];
    const reversed = allowReversed ? rawName.match(/^reversed\(\s*((?:--|[-_a-zA-Z])[-_a-zA-Z0-9]*)\s*\)$/i) : null;
    const name = reversed?.[1] ?? rawName;
    if (!/^(?:--|[-_a-zA-Z])[-_a-zA-Z0-9]*$/.test(name) ||
        /^(none|initial|inherit|unset|revert|revert-layer|default)$/i.test(name)) return false;
    if (index < tokens.length && /^[+-]?\d+$/.test(tokens[index])) index++;
  }
  return true;
}

function engineAcceptsValue(property: string, rawValue: string): boolean {
  const value = rawValue.trim().toLowerCase();
  if (!value || !balancedValue(value)) return false;
  if (/^(inherit|initial|unset)$/.test(value)) return true;
  if (/^(revert|revert-layer)$/.test(value)) return true;
  if (isSizingProperty(property)) return acceptsSizingValue(property, value);
  if (property === 'font') return /\bvar\(/i.test(rawValue)
    ? isValidVarSubstitutionSyntax(rawValue)
    : acceptsFontShorthand(rawValue);

  switch (property) {
    case 'overflow': case 'flex': case 'flex-flow': case 'columns':
      return /\bvar\(/i.test(rawValue) ? isValidVarSubstitutionSyntax(rawValue) : acceptsLayoutShorthand(property, rawValue);
    case 'overflow-x': case 'overflow-y': case 'flex-grow': case 'flex-shrink': case 'flex-basis':
    case 'flex-direction': case 'flex-wrap': case 'column-count': case 'column-width': case 'column-height': case 'column-wrap':
      return /\bvar\(/i.test(rawValue) ? isValidVarSubstitutionSyntax(rawValue) : acceptsLayoutDeclaration(property, rawValue);
    case 'aspect-ratio': return acceptsAspectRatio(value);
    case 'text-overflow': return acceptsTextOverflow(rawValue.trim());
    case 'text-align': case 'text-align-last': return acceptsTextAlignment(property, value);
    case 'text-decoration-style': return /^(solid|double|dotted|dashed|wavy)$/.test(value);
    case 'text-decoration-skip-ink': return /^(auto|none|all)$/.test(value);
    case 'text-decoration-line': {
      const lines = splitWhitespaceTopLevel(value);
      return lines.length === 1 && lines[0] === 'none' ||
        lines.length > 0 && new Set(lines).size === lines.length &&
        lines.every(line => /^(underline|overline|line-through)$/.test(line));
    }
    case 'text-decoration-color':
      return value === 'currentcolor' || value === 'transparent' || parseColor(value) !== null;
    case 'text-decoration-thickness':
      return /^(auto|from-font)$/.test(value) || isNonNegativeLengthOrPercentage(value);
    case 'text-underline-offset':
      return value === 'auto' || isLengthOrPercentage(value);
    case 'text-transform': {
      const tokens = splitWhitespaceTopLevel(value);
      if (tokens.length === 1 && /^(none|math-auto)$/.test(tokens[0])) return true;
      const caseModes = tokens.filter(token => /^(capitalize|uppercase|lowercase)$/.test(token));
      const extensions = tokens.filter(token => /^(full-width|full-size-kana)$/.test(token));
      return tokens.length > 0 && caseModes.length <= 1 && extensions.length <= 2 &&
        new Set(tokens).size === tokens.length && caseModes.length + extensions.length === tokens.length;
    }
    case 'overflow-clip-margin': return acceptsOverflowClipMargin(value);
    case 'overscroll-behavior-x':
    case 'overscroll-behavior-y': return /^(auto|contain|none)$/.test(value);
    case 'scroll-behavior': return /^(auto|smooth)$/.test(value);
    case 'scroll-snap-type': {
      const parts = splitWhitespaceTopLevel(value.toLowerCase());
      if (parts[0] === 'none') return parts.length === 1;
      return parts.length >= 1 && parts.length <= 2 &&
        /^(x|y|block|inline|both)$/.test(parts[0]) &&
        (parts.length === 1 || /^(mandatory|proximity)$/.test(parts[1]));
    }
    case 'scroll-snap-align': {
      const parts = splitWhitespaceTopLevel(value.toLowerCase());
      if (parts[0] === 'none') return parts.length === 1;
      return parts.length >= 1 && parts.length <= 2 && parts.every(part => /^(start|end|center)$/.test(part));
    }
    case 'scroll-snap-stop': return /^(normal|always)$/.test(value);
    case 'scroll-padding': case 'scroll-padding-block': case 'scroll-padding-inline':
      return splitWhitespaceTopLevel(value).length >= 1 && splitWhitespaceTopLevel(value).length <= (property === 'scroll-padding' ? 4 : 2) &&
        splitWhitespaceTopLevel(value).every(acceptsScrollPaddingValue);
    case 'scroll-margin': case 'scroll-margin-block': case 'scroll-margin-inline':
      return splitWhitespaceTopLevel(value).length >= 1 && splitWhitespaceTopLevel(value).length <= (property === 'scroll-margin' ? 4 : 2) &&
        splitWhitespaceTopLevel(value).every(acceptsScrollMarginValue);
    case 'scroll-padding-top': case 'scroll-padding-right': case 'scroll-padding-bottom': case 'scroll-padding-left':
    case 'scroll-padding-block-start': case 'scroll-padding-block-end':
    case 'scroll-padding-inline-start': case 'scroll-padding-inline-end':
      return acceptsScrollPaddingValue(value);
    case 'scroll-margin-top': case 'scroll-margin-right': case 'scroll-margin-bottom': case 'scroll-margin-left':
    case 'scroll-margin-block-start': case 'scroll-margin-block-end':
    case 'scroll-margin-inline-start': case 'scroll-margin-inline-end':
      return acceptsScrollMarginValue(value);
    case 'scrollbar-width': return /^(auto|thin|none)$/.test(value);
    case 'resize': return /^(none|both|horizontal|vertical|block|inline)$/.test(value);
    case 'color-scheme': return normalizeColorScheme(value) !== null;
    case 'appearance': return normalizeAppearance(value) !== null;
    case 'scrollbar-color': {
      if (value === 'auto') return true;
      const colors = splitWhitespaceTopLevel(rawValue.trim());
      return colors.length === 2 && colors.every(color =>
        color.toLowerCase() === 'currentcolor' || parseColor(color) !== null);
    }
    case 'image-rendering':
      return /^(auto|smooth|high-quality|crisp-edges|pixelated)$/.test(value);
    case 'font-kerning': return /^(auto|normal|none)$/.test(value);
    case 'font-stretch': {
      return acceptsFontStretchValue(value);
    }
    case 'font-variant-caps':
      return /^(normal|small-caps|all-small-caps|petite-caps|all-petite-caps|unicase|titling-caps)$/.test(value);
    case 'text-rendering':
      return /^(auto|optimizespeed|optimizelegibility|geometricprecision)$/.test(value);
    case 'text-wrap-mode': return /^(wrap|nowrap)$/.test(value);
    case 'text-wrap-style': return /^(auto|balance|stable|pretty|avoid-short-last-line)$/.test(value);
    case 'text-wrap': {
      const tokens = splitWhitespaceTopLevel(value);
      if (tokens.length < 1 || tokens.length > 2) return false;
      const modes = tokens.filter(token => /^(wrap|nowrap)$/.test(token));
      const styles = tokens.filter(token => /^(auto|balance|stable|pretty|avoid-short-last-line)$/.test(token));
      return modes.length <= 1 && styles.length <= 1 && modes.length + styles.length === tokens.length;
    }
    case 'list-style-type':
      return BUILTIN_COUNTER_STYLES.has(value) || isCustomCounterStyleName(rawValue.trim()) || acceptsCssString(rawValue.trim());
    case 'list-style-image': return value === 'none' || acceptsUrlImage(rawValue);
    case 'list-style-position': return /^(inside|outside)$/.test(value);
    case 'counter-reset': return acceptsCounterList(value, true);
    case 'counter-increment': case 'counter-set': return acceptsCounterList(value);
    case 'quotes': {
      if (value === 'auto' || value === 'none') return true;
      const pairs = splitWhitespaceTopLevel(rawValue.trim());
      return pairs.length >= 2 && pairs.length % 2 === 0 && pairs.every(acceptsCssString);
    }
    case 'list-style': {
      const tokens = splitWhitespaceTopLevel(rawValue.trim());
      if (!tokens.length || tokens.length > 3) return false;
      const positions = tokens.filter(token => /^(inside|outside)$/i.test(token));
      const types = tokens.filter(token => !/^(inside|outside)$/i.test(token) &&
        (BUILTIN_COUNTER_STYLES.has(token.toLowerCase()) || isCustomCounterStyleName(token) || acceptsCssString(token)));
      const imageTokens = tokens.filter(token => acceptsUrlImage(token));
      return types.length <= 1 && positions.length <= 1 && imageTokens.length <= 1 &&
        types.length + positions.length + imageTokens.length === tokens.length;
    }
    case 'column-count': return value === 'auto' || /^[1-9]\d*$/.test(value);
    case 'column-width': {
      if (value === 'auto') return true;
      const length = parseLengthValue(value);
      return !!length && (length.type === 'calc' || length.type === 'length' && length.num > 0);
    }
    case 'column-height': {
      if (value === 'auto') return true;
      const length = parseLengthValue(value);
      return !!length && !value.includes('%') && (length.type === 'calc' ||
        length.type === 'length' && length.num >= 0 || length.type === 'number' && length.num === 0);
    }
    case 'column-wrap': return /^(auto|nowrap|wrap)$/.test(value);
    case 'column-gap':
      return value === 'normal' || isNonNegativeLengthOrPercentage(value);
    case 'table-layout': return /^(auto|fixed)$/.test(value);
    case 'border-collapse': return /^(separate|collapse)$/.test(value);
    case 'empty-cells': return /^(show|hide)$/.test(value);
    case 'caption-side': return /^(top|bottom|block-start|block-end)$/.test(value);
    case 'border-spacing': {
      const parts = splitWhitespaceTopLevel(value);
      return parts.length >= 1 && parts.length <= 2 && parts.every(part =>
        part === '0' || isNonNegativeLengthOrPercentage(part) && !part.includes('%'));
    }
    case 'border-image-source': return acceptsBorderImageSource(rawValue);
    case 'border-image-slice': return acceptsBorderImageSlice(rawValue);
    case 'border-image-width': return acceptsBorderImageWidth(rawValue);
    case 'border-image-outset': return acceptsBorderImageOutset(rawValue);
    case 'border-image-repeat': return acceptsBorderImageRepeat(rawValue);
    case 'border-image': {
      const expanded = expandShorthand(property, rawValue);
      return acceptsBorderImageShorthand(rawValue) && expanded.length === 5 &&
        expanded.every(([name, component]) => engineAcceptsValue(name, component));
    }
    case 'column-span': return /^(none|all)$/.test(value);
    case 'column-fill': return /^(auto|balance)$/.test(value);
    case 'orphans': case 'widows': return /^[1-9]\d*$/.test(value);
    case 'break-before': case 'break-after':
      return /^(auto|avoid|always|all|column|page|left|right|recto|verso|avoid-column|avoid-page)$/.test(value);
    case 'break-inside': return /^(auto|avoid|avoid-column|avoid-page)$/.test(value);
    case 'grid-template-areas': return acceptsGridTemplateAreas(rawValue);
    case 'grid-area': return acceptsGridArea(rawValue);
    case 'grid-template': case 'grid': {
      const expanded = expandShorthand(property, rawValue);
      const required = property === 'grid'
        ? ['grid-template-rows', 'grid-template-columns', 'grid-template-areas', 'grid-auto-flow', 'grid-auto-rows', 'grid-auto-columns']
        : ['grid-template-rows', 'grid-template-columns', 'grid-template-areas'];
      return required.every(longhand => expanded.some(([name]) => name === longhand)) &&
        expanded.every(([name, component]) => engineAcceptsValue(name, component));
    }
    case 'grid-row': case 'grid-column': {
      const expanded = expandShorthand(property, rawValue);
      return expanded.length === 2 && expanded.every(([name, component]) =>
        /^(?:grid-row|grid-column)-(?:start|end)$/.test(name) && acceptsGridLine(component));
    }
    case 'grid-template-columns': case 'grid-template-rows': return acceptsGridTrackList(rawValue);
    case 'grid-auto-columns': case 'grid-auto-rows': return acceptsGridTrackSize(rawValue);
    case 'grid-auto-flow': return acceptsGridAutoFlow(rawValue);
    case 'grid-column-start': case 'grid-column-end': case 'grid-row-start': case 'grid-row-end':
      return acceptsGridLine(rawValue);
    case 'display': return displayValues.has(value);
    case 'translate': {
      if (value === 'none') return true;
      const parts = splitWhitespaceTopLevel(rawValue.trim());
      return parts.length >= 1 && parts.length <= 3 &&
        parts.slice(0, 2).every(isLengthOrPercentage) &&
        (parts.length < 3 || isLengthOrPercentage(parts[2]) && !parts[2].includes('%'));
    }
    case 'rotate': {
      if (value === 'none') return true;
      const parts = splitWhitespaceTopLevel(value);
      const angle = (raw: string) => parseTransformMatrix4(`rotate(${raw})`) !== null;
      if (parts.length === 1) return angle(parts[0]);
      if (parts.length === 2 && /^(x|y|z)$/.test(parts[0])) return angle(parts[1]);
      if (parts.length === 4) {
        const axis = parts.slice(0, 3).map(Number);
        return axis.every(Number.isFinite) && axis.some(component => component !== 0) && angle(parts[3]);
      }
      return false;
    }
    case 'scale': {
      if (value === 'none') return true;
      const parts = splitWhitespaceTopLevel(value);
      const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
      return parts.length >= 1 && parts.length <= 3 && parts.every(part => number.test(part));
    }
    case 'position': return /^(static|relative|absolute|fixed|sticky)$/.test(value);
    case 'white-space': {
      const tokens = splitWhitespaceTopLevel(value.toLowerCase());
      if (tokens.length === 1 && /^(normal|pre|pre-wrap|pre-line|break-spaces|nowrap)$/.test(tokens[0])) return true;
      const collapse = tokens.filter(token => /^(collapse|discard|preserve|preserve-breaks|preserve-spaces|break-spaces)$/.test(token));
      const wrapMode = tokens.filter(token => /^(wrap|nowrap)$/.test(token));
      const trim = tokens.filter(token => /^(none|discard-before|discard-after|discard-inner)$/.test(token));
      const hasNone = trim.includes('none');
      return tokens.length > 0 && collapse.length <= 1 && wrapMode.length <= 1 && trim.length <= 3 &&
        new Set(trim).size === trim.length && !(hasNone && trim.length > 1) &&
        collapse.length + wrapMode.length + trim.length === tokens.length;
    }
    case 'white-space-collapse': return /^(collapse|discard|preserve|preserve-breaks|preserve-spaces|break-spaces)$/.test(value);
    case 'white-space-trim': {
      const tokens = splitWhitespaceTopLevel(value);
      if (tokens.length === 1 && tokens[0] === 'none') return true;
      return tokens.length > 0 && new Set(tokens).size === tokens.length &&
        tokens.every(token => /^(discard-before|discard-after|discard-inner)$/.test(token));
    }
    case 'word-break': return /^(normal|break-all|keep-all|break-word)$/.test(value);
    case 'overflow-wrap':
    case 'word-wrap': return /^(normal|break-word|anywhere)$/.test(value);
    case 'line-break': return /^(auto|loose|normal|strict|anywhere|keep-all)$/.test(value);
    case 'text-justify': return /^(auto|none|inter-word|inter-character)$/.test(value);
    case 'text-indent': {
      return acceptsTextIndentValue(rawValue);
    }
    case 'writing-mode': return /^(horizontal-tb|vertical-rl|vertical-lr|sideways-rl|sideways-lr)$/.test(value);
    case 'text-orientation': return /^(mixed|upright|sideways)$/.test(value);
    case 'visibility': return /^(visible|hidden|collapse)$/.test(value);
    case 'transition-behavior': return /^(normal|allow-discrete)$/.test(value);
    case 'float': return /^(none|left|right|inline-start|inline-end)$/.test(value);
    case 'clear': return /^(none|left|right|both|inline-start|inline-end)$/.test(value);
    case 'shape-margin': return isNonNegativeLengthOrPercentage(value);
    case 'shape-image-threshold': return Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 1;
    case 'shape-outside': {
      if (value === 'none') return true;
      const boxNames = '(?:margin|border|padding|content)-box';
      const boxMatch = rawValue.trim().match(new RegExp(`(?:^|\\s)(${boxNames})$`, 'i'));
      const shape = boxMatch ? rawValue.trim().slice(0, boxMatch.index).trim() : rawValue.trim();
      if (!shape) return !!boxMatch;
      if (acceptsUrlImage(shape) || parseGradient(shape) !== null || parseImageSet(shape) !== null ||
          parseBorderImageCrossFade(shape) !== null) return true;
      if (/^(?:rect|xywh)\(/i.test(shape)) return acceptsClipBasicShape(shape);
      if (/^shape\(/i.test(shape)) return acceptsClipShapeFunction(shape);
      return /^(?:inset|circle|ellipse|polygon|path)\([\s\S]*\)$/i.test(shape);
    }
    case 'backdrop-filter':
    case '-webkit-backdrop-filter':
      return acceptsFilter(value);
    case 'filter':
      return acceptsFilter(value);
    case 'transform':
      return value === 'none' || parseTransformMatrix4(value) !== null;
    case 'perspective': {
      if (value === 'none') return true;
      const length = parseLengthValue(value);
      if (!length || length.type === 'percent' || length.type === 'number' || length.type === 'keyword' || /%/.test(value)) return false;
      if (length.type === 'calc' && parseTransformMatrix4(`translateZ(${value})`) === null) return false;
      const resolved = resolveLength(length, { fontSize: 16, rootFontSize: 16, viewportW: 1280, viewportH: 800 });
      return resolved !== null && resolved >= 0;
    }
    case 'transform-style': return /^(flat|preserve-3d)$/.test(value);
    case 'backface-visibility': return /^(visible|hidden)$/.test(value);
    case 'transform-box': return /^(content-box|border-box|fill-box|stroke-box|view-box)$/.test(value);
    case 'perspective-origin': return isCssPosition(value);
    case 'object-position': return isCssPosition(value);
    case 'transform-origin': return isCssTransformOrigin(value);
    case 'color':
    case 'background-color':
    case 'flood-color': case 'lighting-color':
    case 'border-top-color': case 'border-right-color':
    case 'border-bottom-color': case 'border-left-color':
    case 'outline-color':
      return value === 'currentcolor' || value === 'transparent' ||
        property === 'outline-color' && value === 'invert' || parseColor(value) !== null;
    case 'fill': case 'stroke':
      return /^(none|currentcolor|context-fill|context-stroke)$/.test(value) || parseColor(value) !== null || acceptsUrlImage(value);
    case 'stop-color': return value === 'currentcolor' || parseColor(value) !== null;
    case 'color-interpolation-filters': return /^(auto|srgb|linearrgb)$/.test(value);
    case 'fill-opacity': case 'stroke-opacity': case 'stop-opacity':
    case 'flood-opacity': {
      const percent = value.endsWith('%');
      const number = percent ? value.slice(0, -1) : value;
      return cssNumberToken.test(number) && Number.isFinite(Number(number));
    }
    case 'fill-rule': case 'clip-rule': return /^(nonzero|evenodd)$/.test(value);
    case 'paint-order': {
      if (value === 'normal') return true;
      const parts = splitWhitespaceTopLevel(value);
      return parts.length > 0 && parts.length <= 3 &&
        parts.every(part => /^(fill|stroke|markers)$/.test(part)) && new Set(parts).size === parts.length;
    }
    case 'marker': case 'marker-start': case 'marker-mid': case 'marker-end':
      return value === 'none' || acceptsUrlImage(rawValue);
    case 'stroke-width': return isNonNegativeLengthOrPercentage(value);
    case 'stroke-dashoffset': return isLengthOrPercentage(value);
    case 'stroke-dasharray': {
      if (value === 'none') return true;
      const parts = splitWhitespaceTopLevel(value.replace(/,/g, ' '));
      return parts.length > 0 && parts.every(isNonNegativeLengthOrPercentage);
    }
    case 'stroke-linecap': return /^(butt|round|square)$/.test(value);
    case 'stroke-linejoin': return /^(bevel|miter|round)$/.test(value);
    case 'stroke-miterlimit': return Number.isFinite(Number(value)) && Number(value) >= 1;
    case 'vector-effect': return /^(none|non-scaling-stroke|non-scaling-size|non-rotation|fixed-position)$/.test(value);
    case 'background-image': {
      if (value === 'none') return true;
      const layers = splitNonEmptyCommaList(value);
      return !!layers && layers.every(part =>
        acceptsUrlImage(part) || parseGradient(part.trim()) !== null || parseImageSet(part.trim()) !== null ||
        parseBorderImageCrossFade(part.trim()) !== null);
    }
    case 'mask-image': {
      const layers = splitNonEmptyCommaList(value);
      return !!layers && layers.every(layer => {
        const image = layer.trim();
        return image === 'none' || acceptsUrlImage(image) || parseGradient(image) !== null ||
          parseImageSet(image) !== null || parseBorderImageCrossFade(image) !== null;
      });
    }
    case 'clip-path': {
      if (value === 'none') return true;
      if (/^(?:border|padding|content|margin|fill|stroke|view)-box$/i.test(value)) return true;
      const url = rawValue.trim().match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*))\s*\)$/i);
      const reference = (url?.[1] ?? url?.[2] ?? url?.[3] ?? '').trim();
      if (url) return reference.startsWith('#') && reference.length > 1;
      const raw = rawValue.trim();
      if (/^(?:rect|xywh)\(/i.test(raw)) return acceptsClipBasicShape(raw);
      if (/^shape\(/i.test(raw)) return acceptsClipShapeFunction(raw);
      return /^(?:inset|circle|ellipse|polygon|path)\([\s\S]*\)(?:\s+(?:border|padding|content|margin|fill|stroke|view)-box)?$/i.test(raw);
    }
    case 'mask-mode': {
      const modes = splitNonEmptyCommaList(value);
      return !!modes && modes.every(mode => /^(alpha|luminance|match-source)$/.test(mode.trim()));
    }
    case 'mask-type': return /^(alpha|luminance)$/.test(value);
    case 'mask-composite': {
      const modes = splitNonEmptyCommaList(value);
      return !!modes && modes.every(mode => /^(add|subtract|intersect|exclude)$/.test(mode.trim()));
    }
    case 'mask-repeat': {
      const layers = splitNonEmptyCommaList(value);
      return !!layers && layers.every(layer => {
        const tokens = splitWhitespaceTopLevel(layer.trim());
        return tokens.length >= 1 && tokens.length <= 2 &&
          tokens.every(token => /^(repeat|repeat-x|repeat-y|no-repeat|space|round)$/.test(token));
      });
    }
    case 'mask-size': {
      const layers = splitNonEmptyCommaList(value);
      return !!layers && layers.every(layer => {
        const tokens = splitWhitespaceTopLevel(layer.trim());
        return tokens.length >= 1 && tokens.length <= 2 && tokens.every(token =>
          /^(auto|cover|contain)$/.test(token) || isLengthOrPercentage(token));
      });
    }
    case 'mask-position': {
      const layers = splitNonEmptyCommaList(value);
      return !!layers && layers.every(layer => isCssPosition(layer.trim()));
    }
    case 'background-position': {
      const layers = splitNonEmptyCommaList(value);
      return !!layers && layers.every(layer => isCssPosition(layer.trim(), true));
    }
    case 'background-attachment':
      return value.split(',').every(layer => /^(?:scroll|fixed|local)$/.test(layer.trim()));
    case 'background-blend-mode':
      return value.split(',').every(layer => /^(?:normal|multiply|screen|overlay|darken|lighten|color-dodge|color-burn|hard-light|soft-light|difference|exclusion|hue|saturation|color|luminosity)$/.test(layer.trim()));
    case 'mix-blend-mode':
      return /^(?:normal|multiply|screen|overlay|darken|lighten|color-dodge|color-burn|hard-light|soft-light|difference|exclusion|hue|saturation|color|luminosity|plus-lighter)$/.test(value);
    case 'isolation':
      return /^(?:auto|isolate)$/.test(value);
    case 'font-variant-numeric':
      return /^(normal|tabular-nums)$/.test(value);
    case 'container-type':
      return /^(normal|size|inline-size|scroll-state)$/i.test(value);
    case 'contain': {
      if (value === 'none' || value === 'content' || value === 'strict') return true;
      const parts = splitWhitespaceTopLevel(value);
      const allowed = new Set(['size', 'inline-size', 'layout', 'paint', 'style']);
      return parts.length > 0 && new Set(parts).size === parts.length &&
        parts.every(part => allowed.has(part)) && !(parts.includes('size') && parts.includes('inline-size'));
    }
    case 'content-visibility': return /^(visible|auto|hidden)$/.test(value);
    case 'container-name':
      return value === 'none' || value.split(',').every(name =>
        /^[_a-zA-Z][\w-]*$/.test(name.trim()) &&
        !/^(none|initial|inherit|unset|revert|revert-layer|default)$/.test(name.trim()));
    case 'container': {
      const parts = value.split('/').map(part => part.trim());
      if (parts.length > 2 || !parts[0]) return false;
      const nameOk = parts[0] === 'none' || /^[_a-zA-Z][\w-]*$/.test(parts[0]);
      const typeOk = parts.length === 1 || /^(normal|size|inline-size|scroll-state)$/i.test(parts[1]);
      return nameOk && typeOk && !(parts[0] === 'none' && parts[1] && parts[1] !== 'normal');
    }
    case 'contain-intrinsic-size':
      return isIntrinsicSizeShorthand(value);
    case 'contain-intrinsic-width': case 'contain-intrinsic-height':
    case 'contain-intrinsic-inline-size': case 'contain-intrinsic-block-size':
      return isIntrinsicSizeComponent(value);
    default:
      return true;
  }
}

export function supportsDeclaration(property: string, rawValue: string): boolean {
  const name = canonicalGapProperty(property.trim().toLowerCase());
  const value = rawValue.trim();
  if (!name || !value) return false;
  if (name === 'overflow-anchor' || /^(?:(row|column)-)?gap$/.test(name) || isGapRuleProperty(name)) {
    return balancedValue(value) && isValidDeclarationValue(name, value);
  }
  const env = environmentSyntax(value);
  if (env === 'invalid') return false;
  if (name.startsWith('--')) return balancedValue(value);
  if (!hasSupportedProperty(name) && !isShorthand(name)) return false;
  if (env === 'valid') return balancedValue(value);
  if (isLayoutDeclarationProperty(name)) {
    return /\bvar\(/i.test(value) ? isValidVarSubstitutionSyntax(value)
      : layoutShorthandLonghands(name) ? acceptsLayoutShorthand(name, value) : acceptsLayoutDeclaration(name, value);
  }
  if (name === 'text-decoration' || name === 'text-decoration-line' || name === 'text-decoration-style' ||
      name === 'text-decoration-color' || name === 'text-decoration-thickness') {
    return isValidDeclarationValue(name, value);
  }
  if (name === 'background' || name.startsWith('background-') &&
      ['background-color', 'background-image', 'background-position', 'background-size', 'background-repeat',
        'background-attachment', 'background-origin', 'background-clip'].includes(name)) {
    return acceptsBackgroundValue(name, value);
  }
  if (isPhysicalBorderProperty(name)) return balancedValue(value) && acceptsPhysicalBorderValue(name, value);
  if (['margin','padding','inset','margin-top','margin-right','margin-bottom','margin-left','padding-top','padding-right','padding-bottom','padding-left','top','right','bottom','left'].includes(name)) {
    return isValidDeclarationValue(name, value);
  }
  // A well-balanced var() value is deferred until computed-value time; do not
  // send it through a concrete length parser or the host browser's grammar.
  if (isSizingProperty(name) && /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
  if ((name === 'font-stretch' || name === 'text-indent' || name === 'text-align' || name === 'text-align-last') && /\bvar\(/i.test(value)) {
    return isValidVarSubstitutionSyntax(value);
  }
  // Keep engine-implemented grammars independent of the host browser's feature
  // version; these values are validated and rendered by this engine.
  const scrollSnapValue = name.startsWith('scroll-snap-') || name.startsWith('scroll-padding') || name.startsWith('scroll-margin');
  if (!scrollSnapValue && name !== 'text-overflow' && name !== 'scrollbar-width' && name !== 'scrollbar-color' &&
      name !== 'image-rendering' && name !== 'font-stretch' && name !== 'font-variant-caps' &&
      name !== 'text-rendering' && name !== 'text-wrap-mode' && name !== 'text-wrap-style' && name !== 'text-wrap' &&
      name !== 'text-align' && name !== 'text-align-last' && name !== 'text-justify' && name !== 'text-indent' &&
      name !== 'list-style-type' && name !== 'list-style-image' && name !== 'list-style' && name !== 'list-style-position' &&
      name !== 'border-image' && name !== 'border-image-source' && name !== 'border-image-slice' &&
      name !== 'border-image-width' && name !== 'border-image-outset' && name !== 'border-image-repeat' &&
      name !== 'counter-reset' && name !== 'counter-increment' && name !== 'counter-set' &&
      name !== 'marker' && name !== 'marker-start' && name !== 'marker-mid' && name !== 'marker-end' &&
      name !== 'background-position' && name !== 'object-position' && name !== 'mask-position' && name !== 'perspective-origin' &&
      name !== 'quotes' &&
      name !== 'contain' && name !== 'content-visibility' &&
      name !== 'shape-outside' &&
      name !== 'white-space' && name !== 'white-space-collapse' && name !== 'white-space-trim' &&
      name !== 'text-transform' &&
      name !== 'translate' && name !== 'rotate' && name !== 'scale' &&
      name !== 'background-image' && name !== 'mask-image' &&
      name !== 'appearance' &&
      name !== 'resize' &&
      !isSizingProperty(name) && !hostAcceptsDeclaration(name, value) &&
      name !== 'caption-side' &&
      !(name === 'outline-color' && value.toLowerCase() === 'invert')) return false;
  return engineAcceptsValue(name, value);
}

/** Validates declarations using only Aurora's implemented CSS grammar. */
export function supportsEngineDeclaration(property: string, rawValue: string): boolean {
  const name = canonicalGapProperty(property.trim().toLowerCase());
  const value = rawValue.trim();
  if (!name || !value) return false;
  const env = environmentSyntax(value);
  if (env === 'invalid') return false;
  if (name.startsWith('--')) return balancedValue(value);
  if (!hasSupportedProperty(name) && !isShorthand(name)) return false;
  if (env === 'valid') return balancedValue(value);
  if (isLayoutDeclarationProperty(name)) {
    return /\bvar\(/i.test(value) ? isValidVarSubstitutionSyntax(value)
      : layoutShorthandLonghands(name) ? acceptsLayoutShorthand(name, value) : acceptsLayoutDeclaration(name, value);
  }
  if (name === 'text-decoration' || name === 'text-decoration-line' || name === 'text-decoration-style' ||
      name === 'text-decoration-color' || name === 'text-decoration-thickness') {
    return isValidDeclarationValue(name, value);
  }
  if (name === 'background' || name.startsWith('background-') &&
      ['background-color', 'background-image', 'background-position', 'background-size', 'background-repeat',
        'background-attachment', 'background-origin', 'background-clip'].includes(name)) {
    return acceptsBackgroundValue(name, value);
  }
  if (isPhysicalBorderProperty(name)) return balancedValue(value) && acceptsPhysicalBorderValue(name, value);
  if (['margin','padding','inset','margin-top','margin-right','margin-bottom','margin-left','padding-top','padding-right','padding-bottom','padding-left','top','right','bottom','left'].includes(name)) {
    return isValidDeclarationValue(name, value);
  }
  if (isSizingProperty(name) && /\bvar\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
  if ((name === 'font-stretch' || name === 'text-indent' || name === 'text-align' || name === 'text-align-last') && /\bvar\(/i.test(value)) {
    return isValidVarSubstitutionSyntax(value);
  }
  return engineAcceptsValue(name, value);
}

function stripOuterParens(source: string): string | null {
  const value = source.trim();
  if (value[0] !== '(' || value[value.length - 1] !== ')') return null;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')' && --depth === 0 && i !== value.length - 1) {
      return null;
    }
  }
  return depth === 0 && !quote ? value.slice(1, -1).trim() : null;
}

function splitTopLevelOperator(source: string, operator: 'and' | 'or'): string[] | null {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') { depth++; continue; }
    if (ch === ')') { if (--depth < 0) return null; continue; }
    if (depth === 0 && source.slice(i, i + operator.length).toLowerCase() === operator &&
        (i === 0 || /\s/.test(source[i - 1])) &&
        (i + operator.length === source.length || /\s/.test(source[i + operator.length]))) {
      out.push(source.slice(start, i).trim());
      i += operator.length - 1;
      start = i + 1;
    }
  }
  if (depth !== 0 || quote) return null;
  if (start > 0) {
    out.push(source.slice(start).trim());
    return out.every(Boolean) ? out : null;
  }
  return null;
}

function topLevelColon(source: string): number {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      if (--depth < 0) return -1;
    } else if (ch === ':' && depth === 0) {
      return i;
    }
  }
  return -1;
}

function supportedSelectorList(source: string, namespaces?: NamespaceBindings): boolean {
  const selectors = parseSelectorList(source);
  if (!selectors) return false;
  return selectors.every(selector => supportedComplex(selector, namespaces));
}

function supportedComplex(selector: Complex, namespaces?: NamespaceBindings): boolean {
  for (const compound of selector.compounds) {
    for (const simple of compound.simples) {
      if ((simple.kind === 'type' || simple.kind === 'universal' || simple.kind === 'attr') &&
          simple.namespacePrefix !== undefined && simple.namespacePrefix !== null &&
          simple.namespacePrefix !== '' && simple.namespacePrefix !== '*' &&
          namespaces?.prefixes[simple.namespacePrefix] === undefined) return false;
      if (simple.kind === 'pseudoElement') {
        if (!selectorPseudoElements.has(simple.name) || simple.args !== null) return false;
      } else if (simple.kind === 'pseudoClass') {
        if (!selectorPseudoClasses.has(simple.name)) return false;
        const needsArgument = simple.name.startsWith('nth-') || ['not', 'is', 'where', 'has', 'lang', 'dir'].includes(simple.name);
        if (needsArgument !== (simple.args !== null)) return false;
        if (simple.args !== null) {
          if (simple.name.startsWith('nth-')) {
            const nth = parseNthSelectorArgument(simple.args);
            if (!nth || !parseNth(nth.formula)) return false;
            if (nth.selectors &&
                (!['nth-child', 'nth-last-child'].includes(simple.name) || !supportedSelectorList(nth.selectors, namespaces))) return false;
          } else if (simple.name === 'dir') {
            if (!/^(?:ltr|rtl)$/i.test(simple.args.trim())) return false;
          } else if (simple.name === 'lang') {
            const ranges = parseCssLanguageRanges(simple.args);
            if (!ranges?.length || !ranges.every(range => isValidLanguageRange(range.value))) return false;
          } else if (simple.name === 'has') {
            const branches = splitSelectorList(simple.args);
            if (!branches?.length || !branches.every(branch =>
              supportedSelectorList(/^[>+~]/.test(branch) ? ':scope' + branch : ':scope ' + branch, namespaces))) return false;
          } else if (!supportedSelectorList(simple.args, namespaces)) return false;
        }
      }
    }
  }
  return true;
}

function splitSelectorList(source: string): string[] | null {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      if (--depth < 0) return null;
    } else if (ch === ',' && depth === 0) {
      parts.push(source.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (depth !== 0 || quote) return null;
  parts.push(source.slice(start).trim());
  return parts.every(Boolean) ? parts : null;
}

function supportsInParens(source: string, namespaces?: NamespaceBindings): boolean {
  const query = source.trim();
  const directFunction = query.match(/^([a-z-]+)\(([\s\S]*)\)$/i);
  if (directFunction) {
    return directFunction[1].toLowerCase() === 'selector' &&
      supportedSelectorList(directFunction[2].trim(), namespaces);
  }
  const inner = stripOuterParens(query);
  if (inner === null) return false;
  const colon = topLevelColon(inner);
  if (colon > 0) {
    const property = inner.slice(0, colon).trim();
    const value = inner.slice(colon + 1).trim();
    return /^--[-\w]+$|^-?[a-z][\w-]*$/i.test(property) && supportsDeclaration(property, value);
  }
  const functionMatch = inner.match(/^([a-z-]+)\(([\s\S]*)\)$/i);
  if (functionMatch && functionMatch[1].toLowerCase() === 'selector') {
    return supportedSelectorList(functionMatch[2].trim(), namespaces);
  }
  if (functionMatch) return false;
  return supportsCondition(inner, namespaces);
}

/** Implements the CSS Supports boolean grammar without delegating its logic to
 * the host. Declaration and selector atoms are checked against Aurora's own
 * implemented capability set. */
export function supportsCondition(source: string, namespaces?: NamespaceBindings): boolean {
  const value = source.trim();
  if (!value || !balancedValue(value)) return false;
  const notMatch = value.match(/^not\s+([\s\S]+)$/i);
  if (notMatch) return !supportsInParens(notMatch[1], namespaces);
  const andParts = splitTopLevelOperator(value, 'and');
  const orParts = splitTopLevelOperator(value, 'or');
  if (andParts && orParts) return false;
  if (andParts) return andParts.every(part => supportsInParens(part, namespaces));
  if (orParts) return orParts.some(part => supportsInParens(part, namespaces));
  return supportsInParens(value, namespaces);
}
