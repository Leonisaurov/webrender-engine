import { ComputedStyle } from '../css/cascade';
import { Element } from '../dom/nodes';

/**
 * Derive a layout-only used-value style for the same element.
 * Geometry/display/padding overrides do not change which declaration won
 * resource URL values. Preserve that stylesheet provenance so a later painter
 * lookup resolves the exact same resource as the document loader.
 */
export function deriveLayoutStyle(source: ComputedStyle, element: Element,
  longhands: Map<string, string>, customProps: Map<string, string> = source.customProps): ComputedStyle {
  const derived = new ComputedStyle(element, longhands, customProps);
  if (source.element === element) derived._resourceBases = new Map(source._resourceBases);
  return derived;
}
