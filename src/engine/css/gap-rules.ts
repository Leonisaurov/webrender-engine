import { parseColor, parseLengthValue, splitWhitespaceTopLevel } from './values';

const ruleStyle = /^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i;

export function isGapRuleProperty(name: string): boolean {
  return name === 'rule-break' || name === 'rule-overlap' || /^(row|column)-rule(?:-(?:width|style|color|break))?$/.test(name);
}

function isWidth(value: string): boolean {
  if (/^(thin|medium|thick)$/i.test(value)) return true;
  if (value.includes('%')) return false;
  const parsed = parseLengthValue(value);
  if (!parsed) return false;
  return parsed.type === 'calc' || (parsed.type === 'length' && parsed.num >= 0) ||
    (parsed.type === 'number' && parsed.num === 0);
}

export const initialGapRule = { width: 'medium', style: 'none', color: 'currentColor' };

export function parseGapRule(value: string): typeof initialGapRule | null {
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

export function acceptsGapRuleValue(property: string, raw: string): boolean {
  const value = raw.trim();
  if (property === 'rule-overlap') return /^(row-over-column|column-over-row)$/i.test(value);
  if (property.endsWith('-break')) return /^(none|normal|intersection)$/i.test(value);
  if (property.endsWith('-width')) return isWidth(value);
  if (property.endsWith('-style')) return ruleStyle.test(value);
  if (property.endsWith('-color')) return parseColor(value) !== null;
  return parseGapRule(value) !== null;
}
