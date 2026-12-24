import { parseColor, parseLengthValue, splitTopLevel, splitWhitespaceTopLevel } from './values';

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

export function parseGapRules(value: string): Array<typeof initialGapRule> | null {
  const rules: Array<typeof initialGapRule> = [];
  for (const component of splitTopLevel(value, ',', true)) {
    const rule = parseGapRule(component);
    if (!rule) return null;
    rules.push(rule);
  }
  return rules;
}

export function acceptsGapRuleValue(property: string, raw: string): boolean {
  const value = raw.trim();
  if (property === 'rule-overlap') return /^(row-over-column|column-over-row)$/i.test(value);
  if (property.endsWith('-break')) return /^(none|normal|intersection)$/i.test(value);
  if (property.endsWith('-width')) return splitTopLevel(value, ',', true).every(isWidth);
  if (property.endsWith('-style')) return splitTopLevel(value, ',', true).every(style => ruleStyle.test(style));
  if (property.endsWith('-color')) return splitTopLevel(value, ',', true).every(color => parseColor(color) !== null);
  return parseGapRules(value) !== null;
}
