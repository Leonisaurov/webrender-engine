import { parseLengthValue, resolveLength } from './values';

/** The layout values needed at the CSSOM resolved-value boundary. */
interface SizingBox {
  width: number;
  height: number;
  contentW: number;
  contentH: number;
  display: string;
  positioned: string;
  isAtomicInline: boolean;
}

interface SizingStyle {
  get(property: string): string;
  boxSizing: 'content-box' | 'border-box';
  fontSizePx: number;
  rootFontSizeRef?: number | null;
  viewportRef?: { width: number; height: number } | null;
  queryContainerSizes?: {
    width: number; height: number; inline: number; block: number;
  } | null;
}

const SIZING_PROPERTIES = new Set([
  'width', 'height', 'inline-size', 'block-size',
  'min-width', 'min-height', 'min-inline-size', 'min-block-size',
  'max-width', 'max-height', 'max-inline-size', 'max-block-size',
]);

function pixels(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  return `${Object.is(value, -0) ? '0' : String(value)}px`;
}

function usedPhysicalSize(property: 'width' | 'height', style: SizingStyle, box?: SizingBox | null): string | null {
  if (!box) return null;
  const display = style.get('display');
  if (display === 'none' || display === 'contents') return null;
  // A non-replaced, in-flow inline has no used width or height. Its computed
  // value is exposed instead. Atomic inline and positioned inline boxes do.
  if (box.display === 'inline' && !box.isAtomicInline && box.positioned === 'static') return null;
  const horizontal = property === 'width';
  const value = style.boxSizing === 'border-box'
    ? horizontal ? box.width : box.height
    : horizontal ? box.contentW : box.contentH;
  return pixels(value);
}

/**
 * Return the CSSOM resolved sizing value for the existing sizing property
 * family. Physical and logical preferred sizes use their corresponding used
 * size when a layout box makes that value applicable. Min/max properties
 * expose computed values;
 * absolute lengths and calculations are simplified to CSS pixels, while
 * percentages and intrinsic keywords remain unresolved.
 */
export function resolvedSizingCssomValue(
  style: SizingStyle,
  property: string,
  box?: SizingBox | null,
): string | null {
  const name = property.trim().toLowerCase();
  if (!SIZING_PROPERTIES.has(name)) return null;

  const verticalWriting = /^(?:vertical|sideways)-/.test(style.get('writing-mode'));
  const usedProperty = name === 'width' || name === 'height' ? name
    : name === 'inline-size' ? verticalWriting ? 'height' : 'width'
      : name === 'block-size' ? verticalWriting ? 'width' : 'height' : null;
  if (usedProperty) {
    const used = usedPhysicalSize(usedProperty, style, box);
    if (used !== null) return used;
  }

  const raw = style.get(name);
  const node = parseLengthValue(raw);
  if (!node || node.type === 'keyword' || node.type === 'percent') return raw;
  // resolveLength() treats a percentage inside calc() as zero when no basis
  // exists. Preserve every mixed percentage expression at computed-value time.
  if (node.type === 'calc' && raw.includes('%')) return raw;

  const viewport = style.viewportRef;
  const sizes = style.queryContainerSizes;
  const value = resolveLength(node, {
    fontSize: style.fontSizePx,
    rootFontSize: style.rootFontSizeRef ?? 16,
    viewportW: viewport?.width ?? 1280,
    viewportH: viewport?.height ?? 800,
    queryContainerW: sizes?.width,
    queryContainerH: sizes?.height,
    queryContainerI: sizes?.inline,
    queryContainerB: sizes?.block,
  });
  return value === null ? raw : pixels(value) ?? raw;
}
