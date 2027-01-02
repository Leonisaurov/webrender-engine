import {
  acceptsPhysicalBoxValue, calcDimension, isValidVarSubstitutionSyntax, parseLengthValue,
  parseColor, splitWhitespaceTopLevel,
} from './values';

export const logicalBoxShorthands: Record<string, string[]> = {
  'margin-block': ['margin-block-start','margin-block-end'],
  'margin-inline': ['margin-inline-start','margin-inline-end'],
  'padding-block': ['padding-block-start','padding-block-end'],
  'padding-inline': ['padding-inline-start','padding-inline-end'],
  'inset-block': ['inset-block-start','inset-block-end'],
  'inset-inline': ['inset-inline-start','inset-inline-end'],
};

export const logicalBorderShorthands: Record<string, string[]> = {
  'border-block': ['border-block-start-width','border-block-start-style','border-block-start-color',
    'border-block-end-width','border-block-end-style','border-block-end-color'],
  'border-inline': ['border-inline-start-width','border-inline-start-style','border-inline-start-color',
    'border-inline-end-width','border-inline-end-style','border-inline-end-color'],
  'border-block-start': ['border-block-start-width','border-block-start-style','border-block-start-color'],
  'border-block-end': ['border-block-end-width','border-block-end-style','border-block-end-color'],
  'border-inline-start': ['border-inline-start-width','border-inline-start-style','border-inline-start-color'],
  'border-inline-end': ['border-inline-end-width','border-inline-end-style','border-inline-end-color'],
  'border-block-width': ['border-block-start-width','border-block-end-width'],
  'border-block-style': ['border-block-start-style','border-block-end-style'],
  'border-block-color': ['border-block-start-color','border-block-end-color'],
  'border-inline-width': ['border-inline-start-width','border-inline-end-width'],
  'border-inline-style': ['border-inline-start-style','border-inline-end-style'],
  'border-inline-color': ['border-inline-start-color','border-inline-end-color'],
};

export const logicalScrollShorthands: Record<string, string[]> = {
  'scroll-margin-block': ['scroll-margin-block-start','scroll-margin-block-end'],
  'scroll-margin-inline': ['scroll-margin-inline-start','scroll-margin-inline-end'],
  'scroll-padding-block': ['scroll-padding-block-start','scroll-padding-block-end'],
  'scroll-padding-inline': ['scroll-padding-inline-start','scroll-padding-inline-end'],
};

const logicalBoxLonghands: Record<string, string> = Object.fromEntries(
  Object.entries(logicalBoxShorthands).flatMap(([shorthand, longhands]) => longhands.map(longhand => [longhand, shorthand])),
);
const logicalScrollLonghands: Record<string, string> = Object.fromEntries(
  Object.entries(logicalScrollShorthands).flatMap(([shorthand, longhands]) => longhands.map(longhand => [longhand, shorthand])),
);
const logicalBorderLonghands = new Set(Object.values(logicalBorderShorthands).flat());
const cssWide = /^(inherit|initial|unset|revert|revert-layer)$/i;
const borderStyles = new Set(['none','hidden','dotted','dashed','solid','double','groove','ridge','inset','outset']);

export function logicalBoxGroup(property: string): { shorthand: string; longhands: string[] } | null {
  const shorthand = logicalBoxShorthands[property] ? property : logicalBoxLonghands[property];
  return shorthand ? { shorthand, longhands: logicalBoxShorthands[shorthand] } : null;
}

export function isLogicalBoxProperty(property: string): boolean {
  return logicalBoxGroup(property) !== null;
}

export function acceptsLogicalBoxValue(property: string, source: string): boolean {
  const value = source.trim();
  const group = logicalBoxGroup(property);
  if (!group || !value) return false;
  if (cssWide.test(value)) return true;
  if (/\bvar\s*\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
  const physicalFamily = group.shorthand.startsWith('margin') ? 'margin'
    : group.shorthand.startsWith('padding') ? 'padding' : 'inset';
  if (logicalBoxShorthands[property]) {
    const parts = splitWhitespaceTopLevel(value);
    return parts.length >= 1 && parts.length <= 2 && acceptsPhysicalBoxValue(physicalFamily, value);
  }
  const physicalLonghand = physicalFamily === 'inset' ? 'top' : `${physicalFamily}-top`;
  return acceptsPhysicalBoxValue(physicalLonghand, value);
}

export function expandLogicalBoxShorthand(property: string, source: string): Array<[string, string]> | null {
  const longhands = logicalBoxShorthands[property];
  if (!longhands) return null;
  const value = source.trim();
  if (cssWide.test(value)) return longhands.map(longhand => [longhand, value.toLowerCase()]);
  if (!acceptsLogicalBoxValue(property, value) || /\bvar\s*\(/i.test(value)) return null;
  const parts = splitWhitespaceTopLevel(value);
  return longhands.map((longhand, index) => [longhand, parts[index] ?? parts[0]]);
}

function acceptsBorderWidth(value: string): boolean {
  const token = value.trim().toLowerCase();
  if (token === 'thin' || token === 'medium' || token === 'thick') return true;
  const parsed = parseLengthValue(token);
  if (!parsed) return false;
  if (parsed.type === 'number') return parsed.num === 0;
  if (parsed.type === 'length') return parsed.num >= 0;
  return parsed.type === 'calc' && calcDimension(parsed.expr) === 'length';
}

function acceptsBorderStyle(value: string): boolean { return borderStyles.has(value.trim().toLowerCase()); }
function acceptsBorderColor(value: string): boolean {
  const token = value.trim().toLowerCase();
  return token === 'currentcolor' || parseColor(value.trim()) !== null;
}

function logicalBorderPartLonghands(property: string): { edges: string[]; kind: 'width'|'style'|'color' } | null {
  const match = property.match(/^border-(block|inline)-(start|end)-(width|style|color)$/);
  if (match) return { edges: [match[2]], kind: match[3] as 'width'|'style'|'color' };
  return null;
}

export function logicalBorderGroup(property: string): { shorthand: string; longhands: string[] } | null {
  const direct = logicalBorderShorthands[property];
  if (direct) return { shorthand: property, longhands: direct };
  for (const [shorthand, longhands] of Object.entries(logicalBorderShorthands)) {
    if (longhands.includes(property)) return { shorthand, longhands };
  }
  return null;
}

export function isLogicalBorderProperty(property: string): boolean {
  return logicalBorderGroup(property) !== null;
}

export function expandLogicalBorderShorthand(property: string, source: string): Array<[string, string]> | null {
  const longhands = logicalBorderShorthands[property];
  if (!longhands) return null;
  const value = source.trim();
  if (!value) return null;
  if (cssWide.test(value)) return longhands.map(longhand => [longhand, value.toLowerCase()]);
  if (/\bvar\s*\(/i.test(value)) return null;
  const component = property.match(/^border-(?:block|inline)(?:-(?:start|end))?-(width|style|color)$/)?.[1];
  const tokens = splitWhitespaceTopLevel(value);
  if (!tokens.length) return null;
  const validate = (kind: string, token: string) => kind === 'width' ? acceptsBorderWidth(token)
    : kind === 'style' ? acceptsBorderStyle(token) : acceptsBorderColor(token);
  if (component) {
    if (tokens.length > longhands.length || !tokens.every(token => validate(component, token))) return null;
    return longhands.map((longhand, index) => [longhand, tokens[index] ?? tokens[0]]);
  }
  let width = 'medium', style = 'none', color = 'currentColor';
  let sawWidth = false, sawStyle = false, sawColor = false;
  for (const token of tokens) {
    const kind = acceptsBorderWidth(token) ? 'width' : acceptsBorderStyle(token) ? 'style' : acceptsBorderColor(token) ? 'color' : null;
    if (!kind) return null;
    if (kind === 'width') { if (sawWidth) return null; sawWidth = true; width = token; }
    else if (kind === 'style') { if (sawStyle) return null; sawStyle = true; style = token; }
    else { if (sawColor) return null; sawColor = true; color = token; }
  }
  const values: Record<string,string> = { width, style, color };
  return longhands.map(longhand => {
    const kind = longhand.endsWith('-width') ? 'width' : longhand.endsWith('-style') ? 'style' : 'color';
    return [longhand, values[kind]];
  });
}

export function acceptsLogicalBorderValue(property: string, source: string): boolean {
  const group = logicalBorderGroup(property), value = source.trim();
  if (!group || !value) return false;
  if (cssWide.test(value)) return true;
  if (/\bvar\s*\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
  if (logicalBorderShorthands[property]) return expandLogicalBorderShorthand(property, value) !== null;
  const longhand = logicalBorderPartLonghands(property);
  if (!longhand) return false;
  const tokens = splitWhitespaceTopLevel(value);
  return tokens.length === 1 && (longhand.kind === 'width' ? acceptsBorderWidth(tokens[0])
    : longhand.kind === 'style' ? acceptsBorderStyle(tokens[0]) : acceptsBorderColor(tokens[0]));
}

function acceptsScrollComponent(property: string, value: string): boolean {
  const token = value.trim();
  if (property.startsWith('scroll-padding') && token.toLowerCase() === 'auto') return true;
  const parsed = parseLengthValue(token);
  if (!parsed) return false;
  if (property.startsWith('scroll-margin')) {
    if (parsed.type === 'length') return true;
    return parsed.type === 'calc' && calcDimension(parsed.expr) === 'length';
  }
  if (parsed.type === 'length' || parsed.type === 'percent') return parsed.num >= 0;
  if (parsed.type === 'number') return parsed.num === 0;
  return parsed.type === 'calc' && ['length','percentage','length-percentage'].includes(calcDimension(parsed.expr));
}

export function logicalScrollGroup(property: string): { shorthand: string; longhands: string[] } | null {
  const shorthand = logicalScrollShorthands[property] ? property : logicalScrollLonghands[property];
  return shorthand ? { shorthand, longhands: logicalScrollShorthands[shorthand] } : null;
}

export function isLogicalScrollProperty(property: string): boolean { return logicalScrollGroup(property) !== null; }

export function acceptsLogicalScrollValue(property: string, source: string): boolean {
  const group = logicalScrollGroup(property), value = source.trim();
  if (!group || !value) return false;
  if (cssWide.test(value)) return true;
  if (/\bvar\s*\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
  const parts = splitWhitespaceTopLevel(value);
  const max = logicalScrollShorthands[property] ? 2 : 1;
  return parts.length >= 1 && parts.length <= max && parts.every(part => acceptsScrollComponent(property, part));
}

export function expandLogicalScrollShorthand(property: string, source: string): Array<[string, string]> | null {
  const longhands = logicalScrollShorthands[property], value = source.trim();
  if (!longhands) return null;
  if (cssWide.test(value)) return longhands.map(longhand => [longhand, value.toLowerCase()]);
  if (!acceptsLogicalScrollValue(property, value) || /\bvar\s*\(/i.test(value)) return null;
  const parts = splitWhitespaceTopLevel(value);
  return longhands.map((longhand,index) => [longhand,parts[index] ?? parts[0]]);
}
