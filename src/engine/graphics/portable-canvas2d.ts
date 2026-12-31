import { decode, type Segment } from './portable-display-list.ts';

/** Internal pilot: replay only on a fresh/reset, engine-owned canvas at DPR 1. */
export function replayPortableCanvas2D(
  ctx: CanvasRenderingContext2D, bytes: Uint8Array, generation: number,
): void {
  const frame = decode(bytes, generation, ctx.canvas.width, ctx.canvas.height);
  const colors = new Map<number, string>();
  const path = (segments: readonly Segment[]) => {
    ctx.beginPath();
    for (const s of segments) {
      switch (s[0]) {
        case 'M': ctx.moveTo(s[1], s[2]); break;
        case 'L': ctx.lineTo(s[1], s[2]); break;
        case 'Q': ctx.quadraticCurveTo(s[1], s[2], s[3], s[4]); break;
        case 'C': ctx.bezierCurveTo(s[1], s[2], s[3], s[4], s[5], s[6]); break;
        case 'Z': ctx.closePath(); break;
      }
    }
  };
  let depth = 0;
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none'; ctx.shadowColor = 'transparent';
    for (const c of frame.commands) {
      switch (c.op) {
        case 'define': colors.set(c.id, '#' + (c.argb & 0xffffff).toString(16).padStart(6, '0')); break;
        case 'release': colors.delete(c.id); break;
        case 'save': ctx.save(); ++depth; break;
        case 'restore': ctx.restore(); --depth; break;
        case 'clip': path(c.segments); ctx.clip(c.rule); break;
        case 'fill': ctx.fillStyle = colors.get(c.id)!; path(c.segments); ctx.fill(c.rule); break;
        case 'clear': case 'rect':
          ctx.save();
          try {
            ctx.setTransform(...c.matrix);
            if (c.op === 'clear') ctx.clearRect(...c.rect);
            else { ctx.fillStyle = colors.get(c.id)!; ctx.fillRect(...c.rect); }
          } finally { ctx.restore(); }
          break;
      }
    }
  } finally {
    while (depth > 0) { ctx.restore(); --depth; }
    ctx.restore();
  }
}
