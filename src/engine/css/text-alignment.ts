/** Shared grammar and computed-value rules for the existing text alignment properties. */
export type TextAlignmentProperty = 'text-align' | 'text-align-last';

const ALIGNMENTS: Record<TextAlignmentProperty, ReadonlySet<string>> = {
  'text-align': new Set(['start', 'end', 'left', 'right', 'center', 'justify', 'match-parent', 'justify-all']),
  'text-align-last': new Set(['auto', 'start', 'end', 'left', 'right', 'center', 'justify', 'match-parent']),
};

export function acceptsTextAlignment(property: string, value: string): boolean {
  return (property === 'text-align' || property === 'text-align-last') &&
    ALIGNMENTS[property].has(value.trim().toLowerCase());
}

/** Resolve match-parent after ordinary inheritance has selected the parent's computed value. */
export function resolveMatchParentAlignment(
  value: string,
  parentValue: string | undefined,
  parentDirection: string | undefined,
  isRoot: boolean,
): string {
  if (value.toLowerCase() !== 'match-parent') return value;
  if (isRoot || parentValue === undefined) return 'start';
  if (parentValue === 'start') return parentDirection === 'rtl' ? 'right' : 'left';
  if (parentValue === 'end') return parentDirection === 'rtl' ? 'left' : 'right';
  return parentValue;
}
