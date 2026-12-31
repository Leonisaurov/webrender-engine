import { AGDL, encode, identity, type Cmd, type Matrix, type Rect, type Segment } from './portable-display-list.ts';

export type Admission = { kind: 'portable'; bytes: Uint8Array } | { kind: 'legacy'; reason: string };
const unsupported = (reason: string): never => { throw new RangeError(reason); };
function opaqueColor(value: unknown): number {
  if (typeof value !== 'string') return unsupported('non-string color');
  let hex: string | undefined;
  if (/^#[0-9a-f]{6}$/i.test(value)) hex = value.slice(1);
  else if (/^#[0-9a-f]{3}$/i.test(value)) hex = value.slice(1).split('').map(x => x + x).join('');
  else {
    const match = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$|^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*1(?:\.0+)?\s*\)$/i.exec(value);
    if (match) {
      const channels = (match[1] !== undefined ? match.slice(1, 4) : match.slice(4, 7)).map(Number);
      if (channels.every(n => n <= 255)) hex = channels.map(n => n.toString(16).padStart(2, '0')).join('');
    }
  }
  if (!hex) return unsupported('color outside opaque RGB pilot');
  return (0xff000000 + Number.parseInt(hex, 16)) >>> 0;
}
/**
 * Test-only admission of the existing CanvasRecorder's normalized commands.
 * No JSON serialization, no guest-visible API and no partial fallback.
 * Any unrepresented field (including effects/resources) rejects the whole frame.
 */
export function tryEncodeRecorder(
  source: readonly Record<string, unknown>[], generation: number, width: number, height: number,
  scratch?: Uint8Array,
): Admission {
  try {
    if (source.length > AGDL.maxRecords) return unsupported('recorder command budget');
    const commands: Cmd[] = [], colors = new Map<number, number>();
    const colorRef = (raw: unknown) => {
      const argb = opaqueColor(raw);
      let id = colors.get(argb);
      if (id === undefined) {
        id = colors.size + 1;
        if (id > AGDL.maxResources) return unsupported('color resource budget');
        colors.set(argb, id); commands.push({ op: 'define', id, generation, argb });
      }
      return { id, generation };
    };
    const allow = (c: Record<string, unknown>, keys: string[]) => {
      for (const key of Object.keys(c)) if (c[key] !== undefined && !keys.includes(key)) {
        return unsupported('unrepresented field: ' + key);
      }
    };
    const matrix = (c: Record<string, unknown>) => c.transform === undefined ? identity : c.transform as Matrix;
    const rect = (c: Record<string, unknown>): Rect => [c.x, c.y, c.width, c.height] as Rect;
    const rule = (c: Record<string, unknown>): 'nonzero' | 'evenodd' => {
      if (c.fillRule === undefined || c.fillRule === 'nonzero') return 'nonzero';
      if (c.fillRule === 'evenodd') return 'evenodd';
      return unsupported('fill rule');
    };
    const drawing = (c: Record<string, unknown>) => {
      if ((c.alpha !== undefined && c.alpha !== 1) ||
          (c.compositeOperation !== undefined && c.compositeOperation !== 'source-over')) return unsupported('unsupported paint state');
    };
    for (const c of source) {
      switch (c.op) {
        case 'save': case 'restore':
          allow(c, ['op']); commands.push({ op: c.op }); break;
        case 'clear':
          allow(c, ['op', 'x', 'y', 'width', 'height', 'color', 'transform', 'mode']);
          if (c.color !== 'transparent' || (c.mode !== undefined && c.mode !== 'clear')) return unsupported('clear outside bounded transparent pilot');
          commands.push({ op: 'clear', rect: rect(c), matrix: matrix(c) }); break;
        case 'rect':
          allow(c, ['op', 'x', 'y', 'width', 'height', 'color', 'transform', 'alpha', 'compositeOperation']);
          drawing(c); commands.push({ op: 'rect', ...colorRef(c.color), rect: rect(c), matrix: matrix(c) }); break;
        case 'path':
          allow(c, ['op', 'mode', 'segments', 'fillRule', 'color', 'alpha', 'compositeOperation']);
          drawing(c); if (c.mode !== 'fill') return unsupported('only filled paths admitted');
          commands.push({ op: 'fill', ...colorRef(c.color), rule: rule(c), segments: c.segments as Segment[] }); break;
        case 'clip':
          allow(c, ['op', 'segments', 'fillRule']);
          commands.push({ op: 'clip', rule: rule(c), segments: c.segments as Segment[] }); break;
        default: return unsupported('unrepresented operation: ' + String(c.op));
      }
    }
    // Resource ownership ends with the frame; explicit release provides a testable lifetime.
    for (const id of colors.values()) commands.push({ op: 'release', id, generation });
    return { kind: 'portable', bytes: encode({ generation, width, height, commands }, scratch) };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { kind: 'legacy', reason: error.message };
  }
}
