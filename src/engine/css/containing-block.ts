/** Whether a box establishes the containing block for its fixed descendants. */
export function establishesFixedContainingBlock(box: any): boolean {
  const style = box?.style;
  if (!style) return false;
  return style.get('transform') !== 'none' || style.get('translate') !== 'none' ||
    style.get('rotate') !== 'none' || style.get('scale') !== 'none' ||
    style.get('perspective') !== 'none' || style.get('filter') !== 'none' ||
    (style.get('backdrop-filter') || style.get('-webkit-backdrop-filter') || 'none') !== 'none' ||
    style.hasContainment('layout') || style.hasContainment('paint');
}
