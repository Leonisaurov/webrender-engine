export interface SvgPathBounds { x: number; y: number; width: number; height: number }

const pathBoundsCache = new Map<string, SvgPathBounds | null>();

/** Exact axis-aligned bounds for SVG path segments, including curve extrema. */
export function svgPathBounds(data: string): SvgPathBounds | null {
  const cacheable = data.length <= 32_768;
  if (cacheable && pathBoundsCache.has(data)) return pathBoundsCache.get(data) ?? null;
  const tokens = data.match(/[a-zA-Z]|[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi) ?? [];
  let index = 0, command = '', previousCommand = '';
  let x = 0, y = 0, startX = 0, startY = 0;
  let cubicControl: [number, number] | null = null;
  let quadraticControl: [number, number] | null = null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const point = (px: number, py: number) => {
    if (!Number.isFinite(px + py)) return;
    minX = Math.min(minX, px); minY = Math.min(minY, py);
    maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
  };
  const next = () => Number(tokens[index++]);
  const hasNumber = () => index < tokens.length && !/^[a-z]/i.test(tokens[index]);
  const cubic = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    point(x0, y0); point(x3, y3);
    const extrema = (p0: number, p1: number, p2: number, p3: number): number[] => {
      const a = -p0 + 3 * p1 - 3 * p2 + p3;
      const b = 2 * (p0 - 2 * p1 + p2);
      const c = p1 - p0;
      if (Math.abs(a) < 1e-12) return Math.abs(b) < 1e-12 ? [] : [-c / b];
      const discriminant = b * b - 4 * a * c;
      if (discriminant < 0) return [];
      const root = Math.sqrt(discriminant);
      return [(-b + root) / (2 * a), (-b - root) / (2 * a)];
    };
    const roots = new Set([...extrema(x0, x1, x2, x3), ...extrema(y0, y1, y2, y3)]);
    for (const t of roots) if (t > 0 && t < 1) {
      const mt = 1 - t;
      point(mt ** 3 * x0 + 3 * mt ** 2 * t * x1 + 3 * mt * t ** 2 * x2 + t ** 3 * x3,
        mt ** 3 * y0 + 3 * mt ** 2 * t * y1 + 3 * mt * t ** 2 * y2 + t ** 3 * y3);
    }
  };
  const quadratic = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
    point(x0, y0); point(x2, y2);
    const denominatorX = x0 - 2 * x1 + x2, denominatorY = y0 - 2 * y1 + y2;
    const tx = Math.abs(denominatorX) < 1e-12 ? -1 : (x0 - x1) / denominatorX;
    const ty = Math.abs(denominatorY) < 1e-12 ? -1 : (y0 - y1) / denominatorY;
    for (const t of [tx, ty]) if (t > 0 && t < 1) {
      const mt = 1 - t;
      point(mt * mt * x0 + 2 * mt * t * x1 + t * t * x2,
        mt * mt * y0 + 2 * mt * t * y1 + t * t * y2);
    }
  };
  const arc = (x0: number, y0: number, rxRaw: number, ryRaw: number, rotation: number,
    largeArc: number, sweep: number, x1: number, y1: number) => {
    let rx = Math.abs(rxRaw), ry = Math.abs(ryRaw);
    if (rx < 1e-12 || ry < 1e-12 || Math.hypot(x1 - x0, y1 - y0) < 1e-12) {
      point(x0, y0); point(x1, y1); return;
    }
    const phi = rotation * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi);
    const dx = (x0 - x1) / 2, dy = (y0 - y1) / 2;
    const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
    const scale = xp * xp / (rx * rx) + yp * yp / (ry * ry);
    if (scale > 1) { const factor = Math.sqrt(scale); rx *= factor; ry *= factor; }
    const rx2 = rx * rx, ry2 = ry * ry, xp2 = xp * xp, yp2 = yp * yp;
    const numerator = Math.max(0, rx2 * ry2 - rx2 * yp2 - ry2 * xp2);
    const denominator = rx2 * yp2 + ry2 * xp2;
    const sign = largeArc === sweep ? -1 : 1;
    const coefficient = denominator < 1e-12 ? 0 : sign * Math.sqrt(numerator / denominator);
    const cxp = coefficient * rx * yp / ry, cyp = coefficient * -ry * xp / rx;
    const cx = cos * cxp - sin * cyp + (x0 + x1) / 2;
    const cy = sin * cxp + cos * cyp + (y0 + y1) / 2;
    const ux = (xp - cxp) / rx, uy = (yp - cyp) / ry;
    const vx = (-xp - cxp) / rx, vy = (-yp - cyp) / ry;
    const start = Math.atan2(uy, ux);
    let delta = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    if (!sweep && delta > 0) delta -= 2 * Math.PI;
    else if (sweep && delta < 0) delta += 2 * Math.PI;
    const withinArc = (angle: number) => {
      const full = 2 * Math.PI;
      const offset = sweep ? (angle - start + full) % full : (start - angle + full) % full;
      return offset <= Math.abs(delta) + 1e-10;
    };
    const at = (angle: number): [number, number] => [
      cx + rx * cos * Math.cos(angle) - ry * sin * Math.sin(angle),
      cy + rx * sin * Math.cos(angle) + ry * cos * Math.sin(angle),
    ];
    point(x0, y0); point(x1, y1);
    const xExtremum = Math.atan2(-ry * sin, rx * cos);
    const yExtremum = Math.atan2(ry * cos, rx * sin);
    for (const angle of [xExtremum, xExtremum + Math.PI, yExtremum, yExtremum + Math.PI]) {
      if (withinArc(angle)) { const [px, py] = at(angle); point(px, py); }
    }
  };

  while (index < tokens.length) {
    if (/^[a-z]$/i.test(tokens[index])) command = tokens[index++];
    const lower = command.toLowerCase();
    if (lower === 'z') {
      x = startX; y = startY; point(x, y); previousCommand = 'z';
      cubicControl = quadraticControl = null; command = '';
      continue;
    }
    if (!command) { index++; continue; }
    if (!hasNumber()) {
      if (index >= tokens.length) break;
      continue;
    }
    const relative = command === lower;
    switch (lower) {
      case 'm': case 'l': {
        const nx = next(), ny = next();
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
        point(x, y); cubicControl = quadraticControl = null;
        if (lower === 'm') { startX = x; startY = y; command = relative ? 'l' : 'L'; }
        previousCommand = lower;
        break;
      }
      case 'h': {
        const nx = next(); x = relative ? x + nx : nx; point(x, y);
        cubicControl = quadraticControl = null; previousCommand = 'h'; break;
      }
      case 'v': {
        const ny = next(); y = relative ? y + ny : ny; point(x, y);
        cubicControl = quadraticControl = null; previousCommand = 'v'; break;
      }
      case 'q': {
        const cx = next(), cy = next(), nx = next(), ny = next();
        const x0 = x, y0 = y, qx = relative ? x + cx : cx, qy = relative ? y + cy : cy;
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
        quadratic(x0, y0, qx, qy, x, y); quadraticControl = [qx, qy];
        cubicControl = null; previousCommand = 'q'; break;
      }
      case 'c': {
        const c1x = next(), c1y = next(), c2x = next(), c2y = next(), nx = next(), ny = next();
        const x0 = x, y0 = y, q1x = relative ? x + c1x : c1x, q1y = relative ? y + c1y : c1y;
        const q2x = relative ? x + c2x : c2x, q2y = relative ? y + c2y : c2y;
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
        cubic(x0, y0, q1x, q1y, q2x, q2y, x, y); cubicControl = [q2x, q2y];
        quadraticControl = null; previousCommand = 'c'; break;
      }
      case 's': {
        const c2x = next(), c2y = next(), nx = next(), ny = next();
        const x0 = x, y0 = y;
        const q1x = previousCommand === 'c' || previousCommand === 's' ? 2 * x - (cubicControl?.[0] ?? x) : x;
        const q1y = previousCommand === 'c' || previousCommand === 's' ? 2 * y - (cubicControl?.[1] ?? y) : y;
        const q2x = relative ? x + c2x : c2x, q2y = relative ? y + c2y : c2y;
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
        cubic(x0, y0, q1x, q1y, q2x, q2y, x, y); cubicControl = [q2x, q2y];
        quadraticControl = null; previousCommand = 's'; break;
      }
      case 't': {
        const nx = next(), ny = next(), x0 = x, y0 = y;
        const qx = previousCommand === 'q' || previousCommand === 't' ? 2 * x - (quadraticControl?.[0] ?? x) : x;
        const qy = previousCommand === 'q' || previousCommand === 't' ? 2 * y - (quadraticControl?.[1] ?? y) : y;
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
        quadratic(x0, y0, qx, qy, x, y); quadraticControl = [qx, qy];
        cubicControl = null; previousCommand = 't'; break;
      }
      case 'a': {
        const rx = next(), ry = next(), rotation = next(), largeArc = next(), sweep = next();
        const nx = next(), ny = next(), x0 = x, y0 = y;
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
        arc(x0, y0, rx, ry, rotation, largeArc, sweep, x, y);
        cubicControl = quadraticControl = null; previousCommand = 'a'; break;
      }
      default: index++; break;
    }
  }
  const result = Number.isFinite(minX + minY + maxX + maxY)
    ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    : null;
  if (cacheable) {
    pathBoundsCache.set(data, result);
    if (pathBoundsCache.size > 512) {
      const first = pathBoundsCache.keys().next().value;
      if (first !== undefined) pathBoundsCache.delete(first);
    }
  }
  return result;
}
