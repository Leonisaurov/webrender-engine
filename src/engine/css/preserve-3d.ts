/**
 * Whether an element can pass its preserve-3d context to its children.
 * CSS grouping properties force transform-style's used value to flat.
 */
export function hasPreserved3DContext(box: any): boolean {
  const style = box?.style;
  if (!style || style.get('transform-style') !== 'preserve-3d') return false;
  return (box.opacity ?? style.opacity ?? 1) >= 1 &&
    (style.get('filter') || 'none') === 'none' &&
    (style.get('backdrop-filter') || style.get('-webkit-backdrop-filter') || 'none') === 'none' &&
    (style.get('clip-path') || 'none') === 'none' &&
    (style.get('mask-image') || style.get('-webkit-mask-image') || 'none') === 'none' &&
    (style.get('mask-border-source') || 'none') === 'none' &&
    (style.get('mix-blend-mode') || 'normal') === 'normal' &&
    (style.get('isolation') || 'auto') !== 'isolate' &&
    (style.get('clip') || 'auto') === 'auto' &&
    style.get('content-visibility') !== 'hidden' &&
    (style.overflowX === 'visible' || style.overflowX === 'clip') &&
    (style.overflowY === 'visible' || style.overflowY === 'clip') &&
    !style.hasContainment('paint');
}

