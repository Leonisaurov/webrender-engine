import { ResolveContext, parseLengthValue, parseTransformMatrix4, resolveCssPosition, resolveLength, splitTopLevel, splitWhitespaceTopLevel } from './values';

export type CssShapeRule = 'nonzero' | 'evenodd';

/** Resolves the CSS Shapes `shape()` command list into SVG path data. */
export function parseCssShapeFunction(
  source: string, width: number, height: number, context: ResolveContext,
): { data: string; rule: CssShapeRule } | null {
  const parts = splitTopLevel(source.trim(), ',').map(part => part.trim());
  if (parts.length < 2 || parts.some(part => !part)) return null;
  let rule: CssShapeRule = 'nonzero';
  const first = parts[0];
  const startMatch = first.match(/^(?:(evenodd|nonzero)\s+)?from\s+([\s\S]+)$/i);
  if (!startMatch) return null;
  if (startMatch[1]) rule = startMatch[1].toLowerCase() as CssShapeRule;
  const resolveLengthValue = (raw: string, axis: 'x' | 'y', basis = axis === 'x' ? width : height): number | null => {
    const value = raw.trim();
    const node = parseLengthValue(value);
    if (!node || node.type === 'keyword') return null;
    if (node.type === 'number') return node.num === 0 ? 0 : null;
    return resolveLength(node, { ...context, containerW: axis === 'x' ? basis : width,
      containerH: axis === 'y' ? basis : height }, axis);
  };
  const resolvePair = (raw: string): { x: number; y: number } | null => {
    const pair = splitWhitespaceTopLevel(raw.trim());
    if (pair.length !== 2) return null;
    const x = resolveLengthValue(pair[0], 'x', width), y = resolveLengthValue(pair[1], 'y', height);
    return x === null || y === null ? null : { x, y };
  };
  const resolvePosition = (raw: string): { x: number; y: number } | null => resolveCssPosition(raw.trim(), width, height, context);
  const resolveEndpoint = (raw: string, start: { x: number; y: number }): { point: { x: number; y: number } } | null => {
    const match = raw.trim().match(/^(to|by)\s+([\s\S]+)$/i);
    if (!match) return null;
    if (match[1].toLowerCase() === 'to') {
      const point = resolvePosition(match[2]);
      return point ? { point } : null;
    }
    const delta = resolvePair(match[2]);
    return delta ? { point: { x: start.x + delta.x, y: start.y + delta.y } } : null;
  };
  const resolveControl = (raw: string, start: { x: number; y: number }, end: { x: number; y: number }): { x: number; y: number } | null => {
    const suffix = raw.trim().match(/^([\s\S]+?)(?:\s+from\s+(start|end|origin))?$/i);
    if (!suffix) return null;
    const base = suffix[2]?.toLowerCase() === 'end' ? end
      : suffix[2]?.toLowerCase() === 'origin' ? { x: 0, y: 0 } : start;
    if (suffix[2]) {
      const delta = resolvePair(suffix[1]);
      return delta ? { x: base.x + delta.x, y: base.y + delta.y } : null;
    }
    return resolvePosition(suffix[1]);
  };
  const fmt = (value: number): string => Number.isFinite(value) ? String(Number(value.toPrecision(12))) : '0';
  const pairText = (point: { x: number; y: number }): string => `${fmt(point.x)} ${fmt(point.y)}`;
  const start = resolvePair(startMatch[2]);
  if (!start) return null;
  const commands = [`M ${pairText(start)}`];
  let current = { ...start };
  let subpathStart = { ...start };
  let lastControl: { x: number; y: number } | null = null;
  let previousWasCurve = false;
  const axisValue = (raw: string, axis: 'x' | 'y'): number | null => {
    const keyword = raw.trim().toLowerCase();
    const sideA = axis === 'x' ? 'left' : 'top';
    const sideB = axis === 'x' ? 'right' : 'bottom';
    const startKeyword = axis === 'x' ? 'x-start' : 'y-start';
    const endKeyword = axis === 'x' ? 'x-end' : 'y-end';
    const basis = axis === 'x' ? width : height;
    if (keyword === sideA || keyword === startKeyword) return 0;
    if (keyword === 'center') return basis / 2;
    if (keyword === sideB || keyword === endKeyword) return basis;
    return resolveLengthValue(keyword, axis, basis);
  };
  const readArcAngle = (raw: string): number | null => {
    const value = raw.trim().toLowerCase();
    const unit = value.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(deg|grad|rad|turn)$/);
    if (!unit) {
      const matrix = parseTransformMatrix4(`rotate(${raw})`, width, height);
      return matrix ? Math.atan2(matrix[1], matrix[0]) * 180 / Math.PI : null;
    }
    const number = Number(unit[1]);
    return unit[2] === 'rad' ? number * 180 / Math.PI : unit[2] === 'turn' ? number * 360 : unit[2] === 'grad' ? number * 0.9 : number;
  };
  for (const command of parts.slice(1)) {
    const nameMatch = command.match(/^([a-z-]+)\b([\s\S]*)$/i);
    if (!nameMatch) return null;
    const name = nameMatch[1].toLowerCase();
    const body = nameMatch[2].trim();
    if (name === 'close') {
      if (body) return null;
      commands.push('Z'); current = { ...subpathStart }; lastControl = null; previousWasCurve = false;
      continue;
    }
    if (name === 'move' || name === 'line') {
      const endpoint = resolveEndpoint(body, current);
      if (!endpoint) return null;
      current = endpoint.point;
      if (name === 'move') { commands.push(`M ${pairText(current)}`); subpathStart = { ...current }; }
      else commands.push(`L ${pairText(current)}`);
      lastControl = null; previousWasCurve = false;
      continue;
    }
    if (name === 'hline' || name === 'vline') {
      const match = body.match(/^(to|by)\s+([\s\S]+)$/i);
      if (!match) return null;
      const axis = name === 'hline' ? 'x' : 'y';
      const value = axisValue(match[2], axis);
      if (value === null) return null;
      if (axis === 'x') current.x = match[1].toLowerCase() === 'by' ? current.x + value : value;
      else current.y = match[1].toLowerCase() === 'by' ? current.y + value : value;
      commands.push(`L ${pairText(current)}`); lastControl = null; previousWasCurve = false;
      continue;
    }
    if (name === 'curve') {
      const match = body.match(/^(to|by)\s+([\s\S]*?)\s+with\s+([\s\S]+)$/i);
      if (!match) return null;
      const endpoint = resolveEndpoint(`${match[1]} ${match[2]}`, current);
      const controls = splitTopLevel(match[3], '/').map(part => part.trim());
      if (!endpoint || controls.length < 1 || controls.length > 2 || controls.some(part => !part)) return null;
      const firstControl = resolveControl(controls[0], current, endpoint.point);
      if (!firstControl) return null;
      if (controls.length === 1) {
        commands.push(`Q ${pairText(firstControl)} ${pairText(endpoint.point)}`);
        lastControl = firstControl;
      } else {
        const secondControl = resolveControl(controls[1], current, endpoint.point);
        if (!secondControl) return null;
        commands.push(`C ${pairText(firstControl)} ${pairText(secondControl)} ${pairText(endpoint.point)}`);
        lastControl = secondControl;
      }
      current = endpoint.point; previousWasCurve = true;
      continue;
    }
    if (name === 'smooth') {
      const withAt = body.toLowerCase().lastIndexOf(' with ');
      const endpointSource = withAt < 0 ? body : body.slice(0, withAt).trim();
      const endpoint = resolveEndpoint(endpointSource, current);
      if (!endpoint) return null;
      if (withAt < 0) {
        const control = previousWasCurve && lastControl
          ? { x: 2 * current.x - lastControl.x, y: 2 * current.y - lastControl.y } : { ...current };
        commands.push(`Q ${pairText(control)} ${pairText(endpoint.point)}`);
        lastControl = control;
      } else {
        const secondControl = resolveControl(body.slice(withAt + 6), current, endpoint.point);
        if (!secondControl) return null;
        const firstControl = previousWasCurve && lastControl
          ? { x: 2 * current.x - lastControl.x, y: 2 * current.y - lastControl.y } : { ...current };
        commands.push(`C ${pairText(firstControl)} ${pairText(secondControl)} ${pairText(endpoint.point)}`);
        lastControl = secondControl;
      }
      current = endpoint.point; previousWasCurve = true;
      continue;
    }
    if (name === 'arc') {
      const ofAt = body.toLowerCase().indexOf(' of ');
      const endpointSource = ofAt < 0 ? body : body.slice(0, ofAt).trim();
      const endpoint = resolveEndpoint(endpointSource, current);
      if (!endpoint) return null;
      let rx = 0, ry = 0, rotation = 0, large = 0, sweep = 0;
      if (ofAt >= 0) {
        const options = splitWhitespaceTopLevel(body.slice(ofAt + 4).trim());
        const radiusTokens: string[] = [];
        let index = 0;
        while (index < options.length) {
          const token = options[index].toLowerCase();
          if (token === 'cw' || token === 'ccw') { sweep = token === 'cw' ? 1 : 0; index++; continue; }
          if (token === 'large' || token === 'small') { large = token === 'large' ? 1 : 0; index++; continue; }
          if (token === 'rotate' && index + 1 < options.length) {
            const angle = readArcAngle(options[index + 1]);
            if (angle === null) return null;
            rotation = angle; index += 2; continue;
          }
          if (radiusTokens.length >= 2) return null;
          radiusTokens.push(options[index]); index++;
        }
        if (!radiusTokens.length) return null;
        if (radiusTokens.length === 1) {
          const diagonal = Math.hypot(width, height) / Math.SQRT2;
          const radius = resolveLengthValue(radiusTokens[0], 'x', diagonal);
          if (radius === null) return null;
          rx = Math.abs(radius); ry = Math.abs(radius);
        } else {
          const horizontal = resolveLengthValue(radiusTokens[0], 'x', width);
          const vertical = resolveLengthValue(radiusTokens[1], 'y', height);
          if (horizontal === null || vertical === null) return null;
          rx = Math.abs(horizontal); ry = Math.abs(vertical);
        }
      }
      commands.push(`A ${fmt(rx)} ${fmt(ry)} ${fmt(rotation)} ${large} ${sweep} ${pairText(endpoint.point)}`);
      current = endpoint.point; lastControl = null; previousWasCurve = false;
      continue;
    }
    return null;
  }
  return { data: commands.join(' '), rule };
}
