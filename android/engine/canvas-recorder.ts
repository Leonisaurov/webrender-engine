interface CanvasGradientLike {
  kind: 'gradient';
  type: 'linear' | 'radial' | 'conic';
  args: number[];
  stops: Array<{ offset: number; color: string }>;
}

interface CanvasPatternLike {
  kind: 'pattern';
  imageId?: string;
  width: number;
  height: number;
  repetition: 'repeat' | 'repeat-x' | 'repeat-y' | 'no-repeat';
  transform: [number, number, number, number, number, number];
  __sourceSnapshot?: CanvasSnapshot;
  setTransform(value?: Record<string, number>): void;
}

type ColorLike = string | CanvasGradientLike | CanvasPatternLike | { stops?: Array<{ color: string }> } | null | undefined;

interface CanvasState {
  fillStyle: ColorLike;
  strokeStyle: ColorLike;
  font: string;
  textAlign: string;
  textBaseline: string;
  letterSpacing: number;
  fontStretch: string;
  lineWidth: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'miter' | 'round' | 'bevel';
  miterLimit: number;
  lineDash: number[];
  lineDashOffset: number;
  globalAlpha: number;
  globalCompositeOperation: string;
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: 'low' | 'medium' | 'high';
  filter: string;
  shadowBlur: number;
  shadowColor: string;
  shadowOffsetX: number;
  shadowOffsetY: number;
  clipActive: boolean;
  matrix: [number, number, number, number, number, number];
}

interface CanvasSnapshot {
  width: number;
  height: number;
  originClean: boolean;
  commands: Array<Record<string, unknown>>;
  serializedBytes: number;
  totalCommands: number;
}

export type PathSegment = [string, ...number[]];

function supportedCanvasFilter(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === 'none') return true;
  const tokens = trimmed.match(/[a-z-]+\([^)]*\)/gi) ?? [];
  if (tokens.length === 0 || tokens.length > 16 ||
      tokens.join('').replace(/\s/g, '') !== trimmed.replace(/\s/g, '')) return false;
  const amount = '(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:%)?';
  return tokens.every(token => {
    let match = /^blur\(\s*((?:\d+(?:\.\d*)?|\.\d+))(px)?\s*\)$/i.exec(token);
    if (match) {
      const size = Number(match[1]);
      return Number.isFinite(size) && size >= 0 && size <= 128 && (size === 0 || !!match[2]);
    }
    match = new RegExp(`^(?:grayscale|sepia|invert|opacity)\\(\\s*(${amount})\\s*\\)$`, 'i').exec(token);
    if (match) {
      const raw = match[1];
      const number = Number(raw.replace('%', '')) / (raw.endsWith('%') ? 100 : 1);
      return Number.isFinite(number) && number >= 0 && number <= 1;
    }
    match = new RegExp(`^(?:brightness|contrast|saturate)\\(\\s*(${amount})\\s*\\)$`, 'i').exec(token);
    if (match) {
      const raw = match[1];
      const number = Number(raw.replace('%', '')) / (raw.endsWith('%') ? 100 : 1);
      return Number.isFinite(number) && number >= 0 && number <= 80;
    }
    match = /^hue-rotate\(\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))(deg|rad|turn|grad)\s*\)$/i.exec(token);
    return !!match && Number.isFinite(Number(match[1]));
  });
}

const CANVAS_PIXEL_DATA_MAX_BYTES = 512 * 1024;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const MAX_PATH_HIT_TEST_POINTS = 16_384;

interface FlattenedPath { points: Array<[number, number]>; closed: boolean }

function flattenPath(segments: PathSegment[]): FlattenedPath[] {
  const curveCount = segments.reduce((count, segment) => count + (segment[0] === 'Q' || segment[0] === 'C' ? 1 : 0), 0);
  const fixedPointCount = segments.length - curveCount;
  const curveSteps = curveCount > 0
    ? Math.max(2, Math.floor((MAX_PATH_HIT_TEST_POINTS - fixedPointCount) / curveCount)) : 0;
  const paths: FlattenedPath[] = [];
  let path: FlattenedPath | null = null;
  let current: [number, number] | null = null;
  let start: [number, number] | null = null;
  const ensurePath = (point: [number, number]) => {
    if (!path) {
      path = { points: [point], closed: false };
      paths.push(path);
      start = point;
    }
  };
  for (const segment of segments) {
    switch (segment[0]) {
      case 'M': {
        const point: [number, number] = [segment[1], segment[2]];
        path = { points: [point], closed: false };
        paths.push(path);
        current = start = point;
        break;
      }
      case 'L': {
        const point: [number, number] = [segment[1], segment[2]];
        ensurePath(current ?? point);
        path!.points.push(point);
        current = point;
        break;
      }
      case 'Q': {
        const [cx, cy, x, y] = segment.slice(1) as number[];
        const origin = current ?? [cx, cy];
        ensurePath(origin);
        const steps = Math.min(16, curveSteps);
        for (let step = 1; step <= steps; step++) {
          const t = step / steps, u = 1 - t;
          path!.points.push([u * u * origin[0] + 2 * u * t * cx + t * t * x,
            u * u * origin[1] + 2 * u * t * cy + t * t * y]);
        }
        current = [x, y];
        break;
      }
      case 'C': {
        const [x1, y1, x2, y2, x, y] = segment.slice(1) as number[];
        const origin = current ?? [x1, y1];
        ensurePath(origin);
        const steps = Math.min(24, curveSteps);
        for (let step = 1; step <= steps; step++) {
          const t = step / steps, u = 1 - t;
          path!.points.push([u ** 3 * origin[0] + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x,
            u ** 3 * origin[1] + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y]);
        }
        current = [x, y];
        break;
      }
      case 'Z':
        if (path && path.points.length > 1) {
          path.closed = true;
          current = start;
        }
        break;
    }
  }
  return paths;
}

function pointSegmentDistanceSquared(point: [number, number], start: [number, number], end: [number, number]): number {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  const ratio = lengthSquared > 0
    ? Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared)) : 0;
  const x = start[0] + ratio * dx, y = start[1] + ratio * dy;
  return (point[0] - x) ** 2 + (point[1] - y) ** 2;
}

function pointInCanvasPath(point: [number, number], segments: PathSegment[], rule: string): boolean {
  let winding = 0, crossings = 0;
  for (const { points } of flattenPath(segments)) {
    if (points.length < 2) continue;
    for (let index = 0; index < points.length; index++) {
      const first = points[index], second = points[(index + 1) % points.length];
      if (pointSegmentDistanceSquared(point, first, second) < 1e-12) return true;
      if ((first[1] <= point[1] && second[1] > point[1]) || (second[1] <= point[1] && first[1] > point[1])) {
        const x = first[0] + (point[1] - first[1]) * (second[0] - first[0]) / (second[1] - first[1]);
        if (x > point[0]) {
          crossings++;
          winding += second[1] > first[1] ? 1 : -1;
        }
      }
    }
  }
  return rule === 'evenodd' ? crossings % 2 === 1 : winding !== 0;
}

function pointOnCanvasStroke(point: [number, number], segments: PathSegment[], radius: number): boolean {
  if (!Number.isFinite(radius) || radius <= 0) return false;
  const limit = radius * radius;
  for (const { points, closed } of flattenPath(segments)) {
    const edgeCount = Math.max(0, points.length - 1) + (closed && points.length > 1 ? 1 : 0);
    for (let index = 0; index < edgeCount; index++) {
      if (pointSegmentDistanceSquared(point, points[index], points[(index + 1) % points.length]) <= limit) return true;
    }
  }
  return false;
}

export function encodeCanvasPixelBytes(bytes: ArrayLike<number>): string {
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = Number(bytes[index]) & 255;
    const hasSecond = index + 1 < bytes.length;
    const hasThird = index + 2 < bytes.length;
    const second = hasSecond ? Number(bytes[index + 1]) & 255 : 0;
    const third = hasThird ? Number(bytes[index + 2]) & 255 : 0;
    encoded += BASE64_ALPHABET[first >> 2]
      + BASE64_ALPHABET[((first & 3) << 4) | (second >> 4)]
      + (hasSecond ? BASE64_ALPHABET[((second & 15) << 2) | (third >> 6)] : '=')
      + (hasThird ? BASE64_ALPHABET[third & 63] : '=');
  }
  return encoded;
}

function decodePixelBytes(encoded: string, expectedLength: number): Uint8ClampedArray {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length !== Math.ceil(expectedLength / 3) * 4) {
    throw new Error('Android pixel readback returned an invalid buffer');
  }
  const output = new Uint8ClampedArray(expectedLength);
  let offset = 0;
  for (let index = 0; index < encoded.length; index += 4) {
    const first = BASE64_ALPHABET.indexOf(encoded[index]);
    const second = BASE64_ALPHABET.indexOf(encoded[index + 1]);
    const third = encoded[index + 2] === '=' ? 0 : BASE64_ALPHABET.indexOf(encoded[index + 2]);
    const fourth = encoded[index + 3] === '=' ? 0 : BASE64_ALPHABET.indexOf(encoded[index + 3]);
    if (first < 0 || second < 0 || third < 0 || fourth < 0) throw new Error('Android pixel readback returned invalid base64');
    if (offset < expectedLength) output[offset++] = (first << 2) | (second >> 4);
    if (offset < expectedLength) output[offset++] = ((second & 15) << 4) | (third >> 2);
    if (offset < expectedLength) output[offset++] = ((third & 3) << 6) | fourth;
  }
  return output;
}

type HostListener = ((event: any) => void) | { handleEvent(event: any): void };

interface HostListenerRecord {
  listener: HostListener;
  capture: boolean;
  once: boolean;
  passive: boolean;
}

/** Minimal Canvas 2D recording surface for the Android display-list bridge. */
export class CanvasRecorder {
  private static readonly MAX_COMMANDS = 10_000;
  private static readonly MAX_SERIALIZED_BYTES = 1_048_576;
  private static readonly MAX_PATH_SEGMENTS = 4_096;
  private static readonly MAX_LINE_DASH_SEGMENTS = 256;
  private static readonly MAX_LINE_DASH_LENGTH = 1_000_000;
  private static readonly MAX_TEXT_CHARACTERS = 16_384;
  private static readonly MAX_SAVE_DEPTH = 128;
  private static readonly MAX_NESTED_DEPTH = 12;
  readonly commands: Array<Record<string, unknown>> = [];
  readonly canvas: any;
  readonly context: any;
  /** Optional page-canvas invalidation callback; the main surface leaves this unset. */
  onChange: (() => void) | null = null;
  private readonly eventListeners = new Map<string, HostListenerRecord[]>();
  private state: CanvasState = {
    fillStyle: '#000000', strokeStyle: '#000000', font: '10px sans-serif',
    textAlign: 'left', textBaseline: 'alphabetic', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10,
    letterSpacing: 0, fontStretch: 'normal',
    lineDash: [], lineDashOffset: 0, globalAlpha: 1,
    globalCompositeOperation: 'source-over', imageSmoothingEnabled: true, imageSmoothingQuality: 'low',
    filter: 'none', shadowBlur: 0, shadowColor: 'rgba(0,0,0,0)', shadowOffsetX: 0, shadowOffsetY: 0,
    clipActive: false,
    matrix: [1, 0, 0, 1, 0, 0],
  };
  private readonly stack: CanvasState[] = [];
  private path: PathSegment[] = [];
  private serializedBytes = 2; // ASCII JSON array brackets.
  private totalCommands = 0;
  private mutationVersion = 0;
  private cachedSnapshotVersion = -1;
  private cachedSnapshot: CanvasSnapshot | null = null;
  private originClean = true;

  constructor(width: number, height: number,
    private readonly nativePixelReadback?: (commandsJson: string, x: number, y: number, width: number, height: number,
      canvasWidth: number, canvasHeight: number) => string) {
    const recorder = this;
    let canvasWidth = width, canvasHeight = height;
    this.canvas = {
      get width() { return canvasWidth; },
      set width(value: number) {
        canvasWidth = Math.max(0, Math.floor(Number(value) || 0));
        recorder.resetCanvasState();
      },
      get height() { return canvasHeight; },
      set height(value: number) {
        canvasHeight = Math.max(0, Math.floor(Number(value) || 0));
        recorder.resetCanvasState();
      },
      style: {},
      getContext: (kind: string) => kind === '2d' ? this.context : null,
      addEventListener: (type: string, listener: HostListener | null, options?: boolean | Record<string, unknown>) =>
        this.addEventListener(type, listener, options),
      removeEventListener: (type: string, listener: HostListener | null, options?: boolean | Record<string, unknown>) =>
        this.removeEventListener(type, listener, options),
      dispatchEvent: (event: any) => this.dispatchEvent(event),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: this.canvas.width, height: this.canvas.height }),
      focus() {}, blur() {},
    };
    CanvasRecorder.recorders.set(this.canvas, this);
    this.context = this.makeContext();
    this.context.canvas = this.canvas;
  }

  toJSON(): string {
    const combined = this.serializeValidatedList();
    if (combined !== null) return combined;
    // Preserve the legacy projection for nonstandard command shapes.
    this.validateNestedLimits();
    const project = (commands: Array<Record<string, unknown>>): Array<Record<string, unknown>> =>
      commands.map((command) => {
        const source = (command as any).__sourceSnapshot as CanvasSnapshot | undefined;
        const result: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(command)) {
          if (key === '__sourceRecorder' || key === '__sourceSnapshot') continue;
          if (key === 'pattern' && value && typeof value === 'object') {
            const pattern = value as CanvasPatternLike;
            const { __sourceSnapshot, setTransform: _setTransform, kind: _kind, ...serializedPattern } = pattern as any;
            result.pattern = {
              ...serializedPattern,
              ...(__sourceSnapshot ? { commands: project(__sourceSnapshot.commands) } : {}),
            };
          } else result[key] = value;
        }
        if (source) result.commands = project(source.commands);
        return result;
      });
    const json = JSON.stringify(project(this.commands));
    if (CanvasRecorder.utf8ByteLength(json) > CanvasRecorder.MAX_SERIALIZED_BYTES) throw new Error('Android display list exceeds the 1 MiB serialization limit across layers');
    return json;
  }

  /** Reuse the validation serialization for actual command snapshots instead
   * of traversing/stringifying every flat nested command a second time.
   * Keep the original aggregate measure (including nested edge overhead),
   * path/depth/count caps and the final actual UTF-8 byte check. */
  private serializeValidatedList(): string | null {
    const path = new Set<object>();
    let totalCommands = 0;
    const owns = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);
    const ordinary = (object: object) => Object.getPrototypeOf(object) === Object.prototype && !owns(object,'toJSON') && !owns(object,'__proto__');
    const appendCommands = (base: string, children: string) => base.slice(0,-1) + (base.length===2?'':',') + '"commands":' + children + '}';
    const edgeBytes = CanvasRecorder.utf8ByteLength(',"commands":');
    const serialize = (node: { commands: Array<Record<string, unknown>> }, depth: number): { json: string; bytes: number } | null => {
      if (depth > CanvasRecorder.MAX_NESTED_DEPTH) throw new Error(`Android display-list nesting exceeds ${CanvasRecorder.MAX_NESTED_DEPTH} layers`);
      if (path.has(node)) throw new Error('Android display list contains a cyclic offscreen canvas');
      path.add(node);
      totalCommands += node.commands.length;
      if (totalCommands > CanvasRecorder.MAX_COMMANDS) throw new Error(`Android display list exceeds ${CanvasRecorder.MAX_COMMANDS} commands across layers`);
      const parts: string[] = [];
      let bytes = 2;
      for (const command of node.commands) {
        // Exotic shapes were never emitted by CanvasRecorder itself; leave
        // their legacy projection/validation behavior untouched.
        if (!ordinary(command)) return null;
        const source = (command as any).__sourceSnapshot as CanvasSnapshot | undefined;
        const pattern = command.pattern as CanvasPatternLike | undefined;
        if ((source && owns(command,'commands')) ||
            (pattern && (typeof pattern !== 'object' || !ordinary(pattern) || owns(pattern,'commands')))) return null;
        const { __sourceRecorder: _recorder, __sourceSnapshot: _snapshot, ...base } = command as any;
        let projectedPattern: Record<string,unknown> | undefined;
        if (pattern) {
          const { __sourceSnapshot: _patternSnapshot, setTransform: _setTransform, kind: _kind, ...fields } = pattern as any;
          projectedPattern = fields;
          // Match the original conservative validation: only sanitize a
          // nested pattern for the aggregate measured byte count.
          if (pattern.__sourceSnapshot) base.pattern = fields;
        }
        const baseJson = JSON.stringify(base);
        bytes += (parts.length ? 1 : 0) + CanvasRecorder.utf8ByteLength(baseJson);
        let sourceJson: string | null = null;
        let patternJson: string | null = null;
        if (source) {
          const nested = serialize(source,depth+1);
          if (nested === null) return null;
          bytes += edgeBytes + nested.bytes;
          sourceJson=nested.json;
        }
        if (pattern?.__sourceSnapshot) {
          const nested = serialize(pattern.__sourceSnapshot,depth+1);
          if (nested === null) return null;
          bytes += edgeBytes + nested.bytes;
          patternJson=appendCommands(JSON.stringify(projectedPattern),nested.json);
        } else if (projectedPattern) patternJson=JSON.stringify(projectedPattern);
        if (bytes > CanvasRecorder.MAX_SERIALIZED_BYTES) throw new Error('Android display list exceeds the 1 MiB serialization limit across layers');
        let output=baseJson;
        if (patternJson !== null) {
          // The legacy projection keeps the original key position. Only
          // wrapper fields are serialized again here, never nested payloads.
          const fields: string[] = [];
          for (const [key,value] of Object.entries(base)) {
            const encoded = key === 'pattern' ? patternJson : JSON.stringify(value);
            if (encoded !== undefined) fields.push(JSON.stringify(key)+':'+encoded);
          }
          output='{'+fields.join(',')+'}';
        }
        if (sourceJson !== null) output=appendCommands(output,sourceJson);
        parts.push(output);
      }
      path.delete(node);
      return {json:'['+parts.join(',')+']',bytes};
    };
    const result=serialize(this,0);
    if (result === null) return null;
    if (CanvasRecorder.utf8ByteLength(result.json)>CanvasRecorder.MAX_SERIALIZED_BYTES) throw new Error('Android display list exceeds the 1 MiB serialization limit across layers');
    return result.json;
  }

  private validateNestedLimits(): void {
    const path = new Set<object>();
    let totalCommands = 0;
    const measure = (node: { commands: Array<Record<string, unknown>> }, depth: number): number => {
      if (depth > CanvasRecorder.MAX_NESTED_DEPTH) {
        throw new Error(`Android display-list nesting exceeds ${CanvasRecorder.MAX_NESTED_DEPTH} layers`);
      }
      if (path.has(node)) throw new Error('Android display list contains a cyclic offscreen canvas');
      path.add(node);
      totalCommands += node.commands.length;
      if (totalCommands > CanvasRecorder.MAX_COMMANDS) {
        throw new Error(`Android display list exceeds ${CanvasRecorder.MAX_COMMANDS} commands across layers`);
      }
      let serializedBytes = 2;
      for (let index = 0; index < node.commands.length; index++) {
        const command = node.commands[index];
        const source = (command as any).__sourceSnapshot as CanvasSnapshot | undefined;
        const pattern = command.pattern as CanvasPatternLike | undefined;
        const { __sourceRecorder: _recorder, __sourceSnapshot: _snapshot, ...serializableCommand } = command as any;
        if (pattern?.__sourceSnapshot) {
          const { __sourceSnapshot: _patternSnapshot, setTransform: _setTransform, kind: _kind, ...serializablePattern } = pattern as any;
          serializableCommand.pattern = serializablePattern;
        }
        const commandJson = JSON.stringify(serializableCommand);
        serializedBytes += (index === 0 ? 0 : 1) + CanvasRecorder.utf8ByteLength(commandJson);
        if (source) serializedBytes += CanvasRecorder.utf8ByteLength(',"commands":') + measure(source, depth + 1);
        if (pattern?.__sourceSnapshot) serializedBytes += CanvasRecorder.utf8ByteLength(',"commands":') + measure(pattern.__sourceSnapshot, depth + 1);
        if (serializedBytes > CanvasRecorder.MAX_SERIALIZED_BYTES) {
          throw new Error('Android display list exceeds the 1 MiB serialization limit across layers');
        }
      }
      path.delete(node);
      return serializedBytes;
    };
    measure(this, 0);
  }

  private static readonly recorders = new WeakMap<object, CanvasRecorder>();

  /** Host-only alias of a bounded decoded image surface. Never exposed to page code. */
  static setDecodedImageSurface(image: object, surface: CanvasRecorder | null): void {
    if (!surface) { this.recorders.delete(image); return; }
    surface.originClean = false;
    this.recorders.set(image, surface);
  }

  /** Trusted renderer-only raster readback. Reuse the same bounded Java Canvas
   * rasterizer in tiles; never relax the page guest's single-read API limit.
   * Each request remains <=8192 pixels, the assembled image remains <=512 KiB,
   * and the JNI per-evaluation readback call budget still applies. */
  static readCompositorPixels(context: CanvasRenderingContext2D, width: number, height: number): Uint8ClampedArray {
    const recorder = CanvasRecorder.recorders.get(context.canvas);
    if (!recorder?.nativePixelReadback || !recorder.originClean) {
      throw new Error('Android compositor readback is unavailable for this surface');
    }
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 ||
        width > 4096 || height > 4096 || width * height * 4 > CANVAS_PIXEL_DATA_MAX_BYTES) {
      throw new RangeError('Android compositor readback exceeds its image budget');
    }
    const json = recorder.toJSON();
    const result = new Uint8ClampedArray(width * height * 4);
    const rowsPerTile = Math.max(1, Math.floor(8192 / width));
    for (let y = 0; y < height; y += rowsPerTile) {
      const rows = Math.min(rowsPerTile, height - y);
      const base64 = recorder.nativePixelReadback(json, 0, y, width, rows,
        recorder.canvas.width, recorder.canvas.height);
      result.set(decodePixelBytes(base64, width * rows * 4), y * width * 4);
    }
    return result;
  }


  /** The renderer's root owns a complete display list, unlike a page canvas.
   * A failed or repeated frame must never inherit the prior save stack/clip.
   * Only entry.ts opts its private root recorder into this transaction. */
  enableRootFrameTransactions(): void {
    Object.defineProperty(this.context, '__auroraPaintFrameBoundary', {
      configurable: false, enumerable: false, writable: false,
      value: (phase: 'begin' | 'end' | 'abort') => {
        if (phase === 'end') {
          if (this.stack.length !== 0) {
            throw new Error('Android paint frame has unbalanced Canvas save/restore: ' + this.stack.length);
          }
        } else {
          this.resetCanvasState();
        }
      },
    });
  }

  resetCommands(): void {
    this.discardCommands();
  }

  private discardCommands(): void {
    this.commands.length = 0;
    this.serializedBytes = 2;
    this.totalCommands = 0;
    this.mutationVersion++;
    this.cachedSnapshot = null;
    this.cachedSnapshotVersion = -1;
    this.onChange?.();
  }

  private resetCanvasState(): void {
    this.discardCommands();
    this.stack.length = 0;
    this.path = [];
    this.originClean = true;
    this.state = {
      fillStyle: '#000000', strokeStyle: '#000000', font: '10px sans-serif',
      textAlign: 'left', textBaseline: 'alphabetic', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10,
      letterSpacing: 0, fontStretch: 'normal',
      lineDash: [], lineDashOffset: 0, globalAlpha: 1,
      globalCompositeOperation: 'source-over', imageSmoothingEnabled: true, imageSmoothingQuality: 'low',
      filter: 'none', shadowBlur: 0, shadowColor: 'rgba(0,0,0,0)', shadowOffsetX: 0, shadowOffsetY: 0,
      clipActive: false,
      matrix: [1, 0, 0, 1, 0, 0],
    };
  }

  private snapshotForImage(): CanvasSnapshot {
    if (this.cachedSnapshot && this.cachedSnapshotVersion === this.mutationVersion) return this.cachedSnapshot;
    this.validateNestedLimits(); // Check bounds before retaining a snapshot.
    const commands = this.commands.map((command) => {
      const cloned = { ...command };
      const source = (command as any).__sourceSnapshot as CanvasSnapshot | undefined;
      delete (cloned as any).__sourceRecorder;
      if (source) (cloned as any).__sourceSnapshot = source;
      return cloned;
    });
    const snapshot: CanvasSnapshot = {
      width: Number(this.canvas.width), height: Number(this.canvas.height), originClean: this.originClean, commands,
      serializedBytes: this.serializedBytes, totalCommands: this.totalCommands,
    };
    this.cachedSnapshot = snapshot;
    this.cachedSnapshotVersion = this.mutationVersion;
    return snapshot;
  }

  /** Host-side event target used by Android to feed the engine's InputController. */
  dispatchHostEvent(type: string, init: Record<string, unknown> = {}): boolean {
    return this.dispatchEvent({ ...init, type });
  }

  private listenerOptions(options?: boolean | Record<string, unknown>) {
    if (typeof options === 'boolean') return { capture: options, once: false, passive: false };
    return {
      capture: Boolean(options?.capture),
      once: Boolean(options?.once),
      passive: Boolean(options?.passive),
    };
  }

  private addEventListener(type: string, listener: HostListener | null, options?: boolean | Record<string, unknown>) {
    if (!type || !listener) return;
    const records = this.eventListeners.get(type) ?? [];
    const { capture, once, passive } = this.listenerOptions(options);
    if (records.some(record => record.listener === listener && record.capture === capture)) return;
    records.push({ listener, capture, once, passive });
    this.eventListeners.set(type, records);
  }

  private removeEventListener(type: string, listener: HostListener | null, options?: boolean | Record<string, unknown>) {
    if (!type || !listener) return;
    const records = this.eventListeners.get(type);
    if (!records) return;
    const { capture } = this.listenerOptions(options);
    const remaining = records.filter(record => record.listener !== listener || record.capture !== capture);
    if (remaining.length) this.eventListeners.set(type, remaining);
    else this.eventListeners.delete(type);
  }

  private dispatchEvent(source: any): boolean {
    if (!source || typeof source.type !== 'string' || source.type.length === 0) {
      throw new TypeError('CanvasRecorder events require a non-empty type');
    }
    const event: any = {
      ...source,
      target: this.canvas,
      currentTarget: this.canvas,
      defaultPrevented: false,
      propagationStopped: false,
      immediateStopped: false,
      preventDefault() {
        if (this.cancelable !== false && !this._passiveListener) this.defaultPrevented = true;
      },
      stopPropagation() { this.propagationStopped = true; },
      stopImmediatePropagation() {
        this.propagationStopped = true;
        this.immediateStopped = true;
      },
    };
    const records = [...(this.eventListeners.get(event.type) ?? [])];
    for (const record of records) {
      if (!(this.eventListeners.get(event.type) ?? []).includes(record)) continue;
      event._passiveListener = record.passive;
      if (record.once) this.removeEventListener(event.type, record.listener, record.capture);
      if (typeof record.listener === 'function') record.listener.call(this.canvas, event);
      else record.listener.handleEvent(event);
      if (event.immediateStopped) break;
    }
    delete event._passiveListener;
    return !event.defaultPrevented;
  }

  private snapshot(): CanvasState {
    return { ...this.state, matrix: [...this.state.matrix] as CanvasState['matrix'], lineDash: [...this.state.lineDash] };
  }

  private color(value: ColorLike): string {
    if (typeof value === 'string') return value;
    return value?.stops?.[0]?.color ?? (value?.kind === 'gradient' || value?.kind === 'pattern' ? 'transparent' : '#000000');
  }

  private gradient(value: ColorLike): Record<string, unknown> | undefined {
    if (!value || typeof value === 'string' || (value as any).kind !== 'gradient') return undefined;
    const gradient = value as CanvasGradientLike;
    return {
      type: gradient.type,
      args: [...gradient.args],
      stops: [...gradient.stops].sort((left, right) => left.offset - right.offset)
        .map(stop => ({ offset: stop.offset, color: stop.color })),
    };
  }

  private pattern(value: ColorLike, includeContextTransform = false): Record<string, unknown> | undefined {
    if (!value || typeof value !== 'object' || (value as any).kind !== 'pattern') return undefined;
    const pattern = value as CanvasPatternLike;
    const { setTransform: _setTransform, kind: _kind, ...serialized } = pattern as any;
    const [a, b, c, d, e, f] = includeContextTransform ? this.state.matrix : [1, 0, 0, 1, 0, 0];
    const [pa, pb, pc, pd, pe, pf] = pattern.transform;
    return {
      ...serialized,
      transform: [a * pa + c * pb, b * pa + d * pb, a * pc + c * pd,
        b * pc + d * pd, a * pe + c * pf + e, b * pe + d * pf + f],
    };
  }

  private point(x: number, y: number): [number, number] {
    const [a, b, c, d, e, f] = this.state.matrix;
    return [a * x + c * y + e, b * x + d * y + f];
  }

  getPathSegments(): PathSegment[] {
    return this.path.map(segment => [...segment] as PathSegment);
  }

  get pathSegmentCount(): number { return this.path.length; }

  transformPathSegments(segments: PathSegment[]): PathSegment[] {
    return this.mapPathSegments(segments, this.state.matrix);
  }

  appendPathSegments(segments: PathSegment[], transform: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0]): void {
    for (const segment of this.mapPathSegments(segments, transform)) this.appendPathSegment(segment);
  }

  private mapPathSegments(segments: PathSegment[], transform: [number, number, number, number, number, number]): PathSegment[] {
    const [a, b, c, d, e, f] = transform;
    return segments.map(segment => {
      const result: PathSegment = [segment[0]];
      for (let index = 1; index < segment.length; index += 2) {
        const x = segment[index], y = segment[index + 1];
        result.push(a * x + c * y + e, b * x + d * y + f);
      }
      return result;
    });
  }

  private currentPathPoint(): [number, number] | null {
    let current: [number, number] | null = null;
    let subpathStart: [number, number] | null = null;
    for (const segment of this.path) {
      switch (segment[0]) {
        case 'M':
          subpathStart = [segment[1], segment[2]];
          current = subpathStart;
          break;
        case 'Z':
          if (subpathStart) current = subpathStart;
          break;
        case 'L':
        case 'Q':
          current = [segment[segment.length - 2], segment[segment.length - 1]];
          break;
        case 'C':
          current = [segment[5], segment[6]];
          break;
      }
    }
    return current;
  }

  private rawRect(x: number, y: number, width: number, height: number) {
    const left = Math.min(x, x + width), top = Math.min(y, y + height);
    return { x: left, y: top, width: Math.abs(width), height: Math.abs(height) };
  }

  private append(command: Record<string, unknown>) {
    const snapshot = (command as any).__sourceSnapshot as CanvasSnapshot | undefined;
    const pattern = (command as any).pattern as CanvasPatternLike | undefined;
    if ((command.op === 'image' && ((command as any).imageId || snapshot?.originClean === false))
        || (pattern && (pattern.imageId || pattern.__sourceSnapshot?.originClean === false))) {
      this.originClean = false;
    }
    if (['rect', 'text', 'line', 'path', 'image'].includes(String(command.op))) {
      const effects: Record<string, unknown> = {};
      if (this.state.filter !== 'none') effects.canvasFilter = this.state.filter;
      const hasShadow = this.state.shadowBlur > 0 || this.state.shadowOffsetX !== 0 || this.state.shadowOffsetY !== 0;
      if (hasShadow) {
        effects.shadowBlur = this.state.shadowBlur;
        effects.shadowColor = this.state.shadowColor;
        effects.shadowOffsetX = this.state.shadowOffsetX;
        effects.shadowOffsetY = this.state.shadowOffsetY;
      }
      command = {
        ...command,
        compositeOperation: this.state.globalCompositeOperation,
        ...effects,
      };
    }
    if (['rect', 'text', 'line', 'image', 'clear'].includes(String(command.op))) {
      command = { ...command, transform: [...this.state.matrix] };
    }
    const source = (command as any).__sourceSnapshot as CanvasSnapshot | undefined;
    const separatorCharacters = this.commands.length === 0 ? 0 : 1;
    const { __sourceRecorder: _recorder, __sourceSnapshot: _snapshot, ...serializableCommand } = command as any;
    const commandJson = JSON.stringify(serializableCommand);
    const commandBytes = CanvasRecorder.utf8ByteLength(commandJson);
    const nestedBytes = source
      ? CanvasRecorder.utf8ByteLength(',"commands":') + source.serializedBytes
      : 0;
    const nestedCommands = source?.totalCommands ?? 0;
    if (this.totalCommands + 1 + nestedCommands > CanvasRecorder.MAX_COMMANDS) {
      throw new Error(`Android display list exceeds ${CanvasRecorder.MAX_COMMANDS} commands across layers`);
    }
    if (this.serializedBytes + separatorCharacters + commandBytes + nestedBytes >
        CanvasRecorder.MAX_SERIALIZED_BYTES) {
      throw new Error('Android display list exceeds the 1 MiB serialization limit');
    }
    this.commands.push(command);
    this.serializedBytes += separatorCharacters + commandBytes + nestedBytes;
    this.totalCommands += 1 + nestedCommands;
    this.mutationVersion++;
    this.cachedSnapshot = null;
    this.cachedSnapshotVersion = -1;
    this.onChange?.();
  }

  private static utf8ByteLength(value: string): number {
    let bytes = 0;
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);
      if (code <= 0x7f) bytes++;
      else if (code <= 0x7ff) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length
          && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) {
        bytes += 4;
        index++;
      } else bytes += 3;
    }
    return bytes;
  }

  private appendPathSegment(segment: PathSegment) {
    if (this.path.length >= CanvasRecorder.MAX_PATH_SEGMENTS) {
      throw new Error(`Android Canvas path exceeds ${CanvasRecorder.MAX_PATH_SEGMENTS} segments`);
    }
    this.path.push(segment);
  }

  /**
   * A rectangle clip can extend beyond the native coordinate contract after
   * the usual canvas-space transform (notably CSS's one-axis overflow and
   * text-overflow sentinel rectangles). A clip outside the backing surface
   * is unobservable. Intersect only one finite convex four-edge polygon with
   * that surface, preserving winding; never clamp individual vertices or
   * admit unsupported curved paths to the Java parser.
   */
  private boundedClipSegments(segments: PathSegment[]): PathSegment[] {
    const limit = 1_000_000;
    const width = this.canvas.width, height = this.canvas.height;
    if (segments.length !== 5 || segments[0][0] !== 'M' ||
        segments.slice(1, 4).some(segment => segment[0] !== 'L') ||
        segments[4][0] !== 'Z' ||
        segments.slice(0, 4).some(segment => segment.length !== 3) ||
        !Number.isFinite(width) || !Number.isFinite(height) ||
        width < 0 || height < 0 || width > limit || height > limit) return segments;
    let polygon = segments.slice(0, 4).map(segment => [segment[1], segment[2]] as [number, number]);
    const coordinates = polygon.flat();
    if (!coordinates.every(Number.isFinite) ||
        !coordinates.some(value => Math.abs(value) > limit) ||
        coordinates.some(value => Math.abs(value) > 1_000_000_000)) return segments;
    // Convexity excludes bowties/concave paths whose winding cannot be
    // preserved by replacing this one polygon with its intersection.
    const turns = polygon.map((point, i) => {
      const next = polygon[(i + 1) % 4], third = polygon[(i + 2) % 4];
      return (next[0]-point[0])*(third[1]-next[1]) -
        (next[1]-point[1])*(third[0]-next[0]);
    });
    if (turns.every(turn => turn === 0)) return []; // zero-area clip
    if (!(turns.every(turn => turn > 0) || turns.every(turn => turn < 0))) return segments;
    const clip = (axis: 0 | 1, bound: number, keepGreater: boolean) => {
      const output: Array<[number, number]> = [];
      if (!polygon.length) return;
      const inside = (point: [number, number]) => keepGreater ? point[axis] >= bound : point[axis] <= bound;
      let prior = polygon[polygon.length - 1], priorInside = inside(prior);
      for (const point of polygon) {
        const pointInside = inside(point);
        if (pointInside !== priorInside) {
          const fraction = (bound-prior[axis])/(point[axis]-prior[axis]);
          const crossed: [number, number] = [prior[0] + (point[0]-prior[0])*fraction,
            prior[1] + (point[1]-prior[1])*fraction];
          crossed[axis] = bound;
          output.push(crossed);
        }
        if (pointInside) output.push(point);
        prior = point; priorInside = pointInside;
      }
      polygon = output;
    };
    clip(0, 0, true); clip(0, width, false);
    clip(1, 0, true); clip(1, height, false);
    // Empty intersection is an empty clip path, not a dropped clip command.
    if (polygon.length < 3) return [];
    if (polygon.length > 8 || polygon.some(point => point.some(value => !Number.isFinite(value) || Math.abs(value) > limit))) return segments;
    return [...polygon.map((point, index): PathSegment => [index === 0 ? 'M' : 'L', point[0], point[1]]), ['Z']];
  }

  private emitLine(x1: number, y1: number, x2: number, y2: number) {
    this.append({ op: 'line', x1, y1, x2, y2,
      color: this.color(this.state.strokeStyle), gradient: this.gradient(this.state.strokeStyle),
      width: this.state.lineWidth, alpha: this.state.globalAlpha,
      lineDash: [...this.state.lineDash], lineDashOffset: this.serializedLineDashOffset(),
      miterLimit: this.state.miterLimit });
  }

  private serializedLineDashOffset(): number {
    const intervals = this.state.lineDash;
    if (!Number.isFinite(this.state.lineDashOffset) || intervals.length === 0) return 0;
    const period = intervals.reduce((sum, value) => sum + value, 0);
    return period > 0 ? this.state.lineDashOffset % period : 0;
  }

  private makeContext(): any {
    const recorder = this;
    const pathFromArgument = (value: any): PathSegment[] | null => value?.__auroraCanvasPath === true
      && typeof value.getSegments === 'function' ? value.getSegments() : null;
    const visiblePath = (path: PathSegment[] | null): PathSegment[] => path
      ? recorder.transformPathSegments(path) : recorder.getPathSegments();
    const strokeTransformScale = () => {
      const [a, b, c, d] = recorder.state.matrix;
      return (Math.hypot(a, b) + Math.hypot(c, d)) / 2;
    };
    const makeGradient = (type: CanvasGradientLike['type'], args: number[]) => {
      if (!args.every(Number.isFinite)) throw new TypeError('Canvas gradient coordinates must be finite');
      return {
        kind: 'gradient' as const,
        type,
        args,
        stops: [] as Array<{ offset: number; color: string }>,
        addColorStop(offset: number, color: string) {
          if (!Number.isFinite(offset) || offset < 0 || offset > 1) throw new RangeError('Gradient stop offset must be between 0 and 1');
          if (typeof color !== 'string' || !color.trim()) throw new TypeError('Gradient stop color must be a CSS color');
          if (this.stops.length >= 256) throw new Error('Android Canvas gradients are limited to 256 color stops');
          this.stops.push({ offset, color });
        },
      };
    };
    const appendText = (text: string, x: number, y: number, stroke: boolean, maxWidth?: number) => {
      if (![x, y].every(Number.isFinite)) return;
      const renderedText = String(text);
      if (renderedText.length > CanvasRecorder.MAX_TEXT_CHARACTERS) {
        throw new Error(`Android Canvas text exceeds ${CanvasRecorder.MAX_TEXT_CHARACTERS} characters`);
      }
      const size = Number(recorder.state.font.match(/(?:^|\s)([0-9]+(?:\.[0-9]+)?)px(?:\s|\/|$)/)?.[1] ?? 10);
      const family = recorder.state.font.replace(/.*?\d+(?:\.\d+)?px\s*(?:\/\s*[^ ]+\s*)?/, '').replace(/["']/g, '').split(',')[0].trim() || 'sans-serif';
      const weightMatch = recorder.state.font.match(/(?:^|\s)([1-9]00|bold|bolder)(?:\s|$)/i);
      const styleMatch = recorder.state.font.match(/(?:^|\s)(italic|oblique)(?:\s|$)/i);
      const fontWeight = weightMatch?.[1] ? (Number(weightMatch[1]) || 700) : 400;
      const colorStyle = stroke ? recorder.state.strokeStyle : recorder.state.fillStyle;
      const command: Record<string, unknown> = {
        op: 'text', x, y, text: renderedText,
        color: recorder.color(colorStyle), gradient: recorder.gradient(colorStyle), pattern: recorder.pattern(colorStyle),
        fontSize: size, fontFamily: family, fontWeight, fontStyle: styleMatch?.[1] ?? 'normal',
        align: recorder.state.textAlign, baseline: recorder.state.textBaseline,
        letterSpacing: recorder.state.letterSpacing, fontStretch: recorder.state.fontStretch,
        alpha: recorder.state.globalAlpha, textStroke: stroke,
      };
      if (stroke) {
        command.strokeWidth = recorder.state.lineWidth;
        command.miterLimit = recorder.state.miterLimit;
      }
      if (Number.isFinite(maxWidth) && Number(maxWidth) > 0) command.maxWidth = Number(maxWidth);
      recorder.append(command);
    };
    const context: any = {
      globalCompositeOperation: 'source-over', imageSmoothingEnabled: true,
      filter: 'none', shadowBlur: 0, shadowColor: 'rgba(0,0,0,0)', shadowOffsetX: 0, shadowOffsetY: 0,
      getContextAttributes() {
        return { alpha: true, desynchronized: false, colorSpace: 'srgb', willReadFrequently: false };
      },
      reset() { recorder.resetCanvasState(); },
      save() {
        if (recorder.stack.length >= CanvasRecorder.MAX_SAVE_DEPTH) {
          throw new Error(`Android Canvas save stack exceeds ${CanvasRecorder.MAX_SAVE_DEPTH} levels`);
        }
        recorder.append({ op: 'save' });
        recorder.stack.push(recorder.snapshot());
      },
      restore() {
        const state = recorder.stack[recorder.stack.length - 1];
        if (state) {
          recorder.append({ op: 'restore' });
          recorder.stack.pop();
          recorder.state = state;
        }
      },
      beginPath() { recorder.path = []; },
      closePath() { if (recorder.path.length) recorder.appendPathSegment(['Z']); },
      moveTo(x: number, y: number) { recorder.appendPathSegment(['M', ...recorder.point(x, y)]); },
      lineTo(x: number, y: number) {
        if (recorder.path.length === 0) recorder.appendPathSegment(['M', ...recorder.point(x, y)]);
        else recorder.appendPathSegment(['L', ...recorder.point(x, y)]);
      },
      rect(x: number, y: number, w: number, h: number) {
        recorder.appendPathSegment(['M', ...recorder.point(x, y)]);
        recorder.appendPathSegment(['L', ...recorder.point(x + w, y)]);
        recorder.appendPathSegment(['L', ...recorder.point(x + w, y + h)]);
        recorder.appendPathSegment(['L', ...recorder.point(x, y + h)]);
        recorder.appendPathSegment(['Z']);
      },
      roundRect(x: number, y: number, w: number, h: number, rawRadii: any = 0) {
        if (![x, y, w, h].every(Number.isFinite)) return;
        const inputs = Array.isArray(rawRadii) ? rawRadii : [rawRadii];
        if (inputs.length < 1 || inputs.length > 4) throw new RangeError('Canvas roundRect requires between one and four corner radii');
        const radius = (value: any): [number, number] => {
          const pair = typeof value === 'number' ? [value, value]
            : value && typeof value === 'object' ? [Number(value.x), Number(value.y)] : [];
          if (pair.length !== 2 || pair.some(item => !Number.isFinite(item))) throw new TypeError('Canvas roundRect radii must be finite numbers or point-like values');
          if (pair.some(item => item < 0)) throw new RangeError('Canvas roundRect radii cannot be negative');
          return [pair[0], pair[1]];
        };
        let corners = inputs.length === 1 ? [radius(inputs[0]), radius(inputs[0]), radius(inputs[0]), radius(inputs[0])]
          : inputs.length === 2 ? [radius(inputs[0]), radius(inputs[1]), radius(inputs[0]), radius(inputs[1])]
            : inputs.length === 3 ? [radius(inputs[0]), radius(inputs[1]), radius(inputs[2]), radius(inputs[1])]
              : inputs.map(radius);
        if (w < 0) { x += w; w = -w; corners = [corners[1], corners[0], corners[3], corners[2]]; }
        if (h < 0) { y += h; h = -h; corners = [corners[3], corners[2], corners[1], corners[0]]; }
        if (w === 0 || h === 0) return;
        const [topLeft, topRight, bottomRight, bottomLeft] = corners;
        const scale = Math.min(1,
          topLeft[0] + topRight[0] ? w / (topLeft[0] + topRight[0]) : 1,
          bottomLeft[0] + bottomRight[0] ? w / (bottomLeft[0] + bottomRight[0]) : 1,
          topLeft[1] + bottomLeft[1] ? h / (topLeft[1] + bottomLeft[1]) : 1,
          topRight[1] + bottomRight[1] ? h / (topRight[1] + bottomRight[1]) : 1);
        const [[tlx0, tly0], [trx0, try0], [brx0, bry0], [blx0, bly0]] = corners;
        const tlx = tlx0 * scale, tly = tly0 * scale;
        const trx = trx0 * scale, try_ = try0 * scale;
        const brx = brx0 * scale, bry = bry0 * scale;
        const blx = blx0 * scale, bly = bly0 * scale;
        recorder.appendPathSegment(['M', ...recorder.point(x + tlx, y)]);
        recorder.appendPathSegment(['L', ...recorder.point(x + w - trx, y)]);
        if (trx && try_) recorder.appendArc(x + w - trx, y + try_, trx, try_, 0, -Math.PI / 2, 0, false);
        else recorder.appendPathSegment(['L', ...recorder.point(x + w, y)]);
        recorder.appendPathSegment(['L', ...recorder.point(x + w, y + h - bry)]);
        if (brx && bry) recorder.appendArc(x + w - brx, y + h - bry, brx, bry, 0, 0, Math.PI / 2, false);
        else recorder.appendPathSegment(['L', ...recorder.point(x + w, y + h)]);
        recorder.appendPathSegment(['L', ...recorder.point(x + blx, y + h)]);
        if (blx && bly) recorder.appendArc(x + blx, y + h - bly, blx, bly, 0, Math.PI / 2, Math.PI, false);
        else recorder.appendPathSegment(['L', ...recorder.point(x, y + h)]);
        recorder.appendPathSegment(['L', ...recorder.point(x, y + tly)]);
        if (tlx && tly) recorder.appendArc(x + tlx, y + tly, tlx, tly, 0, Math.PI, Math.PI * 1.5, false);
        recorder.appendPathSegment(['Z']);
      },
      arc(x: number, y: number, radius: number, startAngle = 0, endAngle = Math.PI * 2, anticlockwise = false) {
        recorder.appendArc(x, y, radius, radius, 0, startAngle, endAngle, anticlockwise);
      },
      ellipse(x: number, y: number, rx: number, ry: number, rotation = 0,
        startAngle = 0, endAngle = Math.PI * 2, anticlockwise = false) {
        recorder.appendArc(x, y, rx, ry, rotation, startAngle, endAngle, anticlockwise);
      },
      arcTo(x1: number, y1: number, x2: number, y2: number, radius: number) {
        if (![x1, y1, x2, y2, radius].every(Number.isFinite)) return;
        if (radius < 0) throw new RangeError('Canvas arcTo radius cannot be negative');
        const [p1x, p1y] = recorder.point(x1, y1), [p2x, p2y] = recorder.point(x2, y2);
        const current = recorder.currentPathPoint();
        if (!current) { recorder.appendPathSegment(['M', p1x, p1y]); return; }
        const [a, b, c, d, e, f] = recorder.state.matrix;
        const determinant = a * d - b * c;
        if (Math.abs(determinant) < 1e-12) { recorder.appendPathSegment(['L', p1x, p1y]); return; }
        const localCurrentX = (d * (current[0] - e) - c * (current[1] - f)) / determinant;
        const localCurrentY = (-b * (current[0] - e) + a * (current[1] - f)) / determinant;
        const dx1 = localCurrentX - x1, dy1 = localCurrentY - y1;
        const dx2 = x2 - x1, dy2 = y2 - y1;
        const len1 = Math.hypot(dx1, dy1), len2 = Math.hypot(dx2, dy2);
        if (radius === 0 || len1 < 1e-8 || len2 < 1e-8) {
          recorder.appendPathSegment(['L', p1x, p1y]); return;
        }
        const u1x = dx1 / len1, u1y = dy1 / len1, u2x = dx2 / len2, u2y = dy2 / len2;
        const dot = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y));
        const angle = Math.acos(dot), cross = u1x * u2y - u1y * u2x;
        if (angle < 1e-7 || Math.abs(Math.PI - angle) < 1e-7 || Math.abs(cross) < 1e-8) {
          recorder.appendPathSegment(['L', p1x, p1y]); return;
        }
        const tangentDistance = radius / Math.tan(angle / 2);
        const t1x = x1 + u1x * tangentDistance, t1y = y1 + u1y * tangentDistance;
        const t2x = x1 + u2x * tangentDistance, t2y = y1 + u2y * tangentDistance;
        const bisectorLength = Math.hypot(u1x + u2x, u1y + u2y);
        const centerDistance = radius / Math.sin(angle / 2);
        const cx = x1 + (u1x + u2x) / bisectorLength * centerDistance;
        const cy = y1 + (u1y + u2y) / bisectorLength * centerDistance;
        recorder.appendPathSegment(['L', ...recorder.point(t1x, t1y)]);
        let startAngle = Math.atan2(t1y - cy, t1x - cx);
        let endAngle = Math.atan2(t2y - cy, t2x - cx);
        if (cross < 0) { while (endAngle < startAngle) endAngle += Math.PI * 2; }
        else { while (endAngle > startAngle) endAngle -= Math.PI * 2; }
        recorder.appendArc(cx, cy, radius, radius, 0, startAngle, endAngle, cross > 0, false);
      },
      quadraticCurveTo(cpx: number, cpy: number, x: number, y: number) {
        recorder.appendPathSegment(['Q', ...recorder.point(cpx, cpy), ...recorder.point(x, y)]);
      },
      bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number) {
        recorder.appendPathSegment(['C', ...recorder.point(cp1x, cp1y), ...recorder.point(cp2x, cp2y), ...recorder.point(x, y)]);
      },
      clip(pathOrRule: any = 'nonzero', rawRule?: string) {
        const path = pathFromArgument(pathOrRule);
        const rule = path ? rawRule : pathOrRule;
        const segments = recorder.boundedClipSegments(visiblePath(path));
        recorder.append({ op: 'clip', segments,
          fillRule: rule === 'evenodd' ? 'evenodd' : 'nonzero' });
        recorder.state.clipActive = true;
      },
      fill(pathOrRule: any = 'nonzero', rawRule?: string) {
        const path = pathFromArgument(pathOrRule);
        const rule = path ? rawRule : pathOrRule;
        const segments = visiblePath(path);
        if (!segments.length) return;
        recorder.append({ op: 'path', mode: 'fill', segments,
          fillRule: rule === 'evenodd' ? 'evenodd' : 'nonzero',
          color: recorder.color(recorder.state.fillStyle), gradient: recorder.gradient(recorder.state.fillStyle),
          pattern: recorder.pattern(recorder.state.fillStyle, true), alpha: recorder.state.globalAlpha });
      },
      stroke(pathArgument?: any) {
        const segments = visiblePath(pathFromArgument(pathArgument));
        if (!segments.length) return;
        const scale = strokeTransformScale();
        if (!Number.isFinite(scale) || scale <= 0) return;
        recorder.append({ op: 'path', mode: 'stroke', segments,
          color: recorder.color(recorder.state.strokeStyle), gradient: recorder.gradient(recorder.state.strokeStyle),
          pattern: recorder.pattern(recorder.state.strokeStyle, true), alpha: recorder.state.globalAlpha,
          width: recorder.state.lineWidth * scale, lineCap: recorder.state.lineCap, lineJoin: recorder.state.lineJoin,
          lineDash: recorder.state.lineDash.map(value => value * scale),
          lineDashOffset: recorder.serializedLineDashOffset() * scale,
          miterLimit: recorder.state.miterLimit });
      },
      isPointInPath(pathOrX: any, xOrY?: number, yOrRule?: number | string, rawRule?: string) {
        const path = pathFromArgument(pathOrX);
        const x = path ? Number(xOrY) : Number(pathOrX);
        const y = path ? Number(yOrRule) : Number(xOrY);
        const rule = path ? rawRule : yOrRule;
        if (![x, y].every(Number.isFinite)) return false;
        // Canvas hit-test coordinates are already in canvas space and do not
        // receive the current transform. The path itself is transformed above.
        return pointInCanvasPath([x, y], visiblePath(path), rule === 'evenodd' ? 'evenodd' : 'nonzero');
      },
      isPointInStroke(pathOrX: any, xOrY?: number, rawY?: number) {
        const path = pathFromArgument(pathOrX);
        const x = path ? Number(xOrY) : Number(pathOrX);
        const y = path ? Number(rawY) : Number(xOrY);
        if (![x, y].every(Number.isFinite)) return false;
        return pointOnCanvasStroke([x, y], visiblePath(path), recorder.state.lineWidth * strokeTransformScale() / 2);
      },
      fillRect(x: number, y: number, w: number, h: number) {
        recorder.append({ op: 'rect', ...recorder.rawRect(x, y, w, h), color: recorder.color(recorder.state.fillStyle),
          gradient: recorder.gradient(recorder.state.fillStyle), pattern: recorder.pattern(recorder.state.fillStyle), alpha: recorder.state.globalAlpha });
      },
      clearRect(x: number, y: number, w: number, h: number) {
        const [a, b, c, d, e, f] = recorder.state.matrix;
        const coversCanvas = a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0 &&
          !recorder.state.clipActive && recorder.stack.length === 0 && Math.min(x, x + w) <= 0 && Math.min(y, y + h) <= 0 &&
          Math.max(x, x + w) >= Number(recorder.canvas.width) &&
          Math.max(y, y + h) >= Number(recorder.canvas.height);
        if (coversCanvas) recorder.discardCommands();
        recorder.append({ op: 'clear', ...recorder.rawRect(x, y, w, h), color: 'transparent' });
      },
      strokeRect(x: number, y: number, w: number, h: number) {
        recorder.emitLine(x, y, x + w, y); recorder.emitLine(x + w, y, x + w, y + h);
        recorder.emitLine(x + w, y + h, x, y + h); recorder.emitLine(x, y + h, x, y);
      },
      fillText(text: string, x: number, y: number, maxWidth?: number) { appendText(text, x, y, false, maxWidth); },
      strokeText(text: string, x: number, y: number, maxWidth?: number) { appendText(text, x, y, true, maxWidth); },
      translate(x: number, y: number) { const [a, b, c, d, e, f] = recorder.state.matrix; recorder.state.matrix = [a, b, c, d, e + a * x + c * y, f + b * x + d * y]; },
      scale(x: number, y: number) { const [a, b, c, d, e, f] = recorder.state.matrix; recorder.state.matrix = [a * x, b * x, c * y, d * y, e, f]; },
      rotate(angle: number) { this.transform(Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0); },
      transform(a: number, b: number, c: number, d: number, e: number, f: number) {
        const [oa, ob, oc, od, oe, of] = recorder.state.matrix;
        recorder.state.matrix = [oa * a + oc * b, ob * a + od * b, oa * c + oc * d, ob * c + od * d, oa * e + oc * f + oe, ob * e + od * f + of];
      },
      setTransform(a: number | { a: number; b: number; c: number; d: number; e: number; f: number }, b?: number, c?: number, d?: number, e?: number, f?: number) {
        if (typeof a === 'object') recorder.state.matrix = [a.a, a.b, a.c, a.d, a.e, a.f];
        else recorder.state.matrix = [a, b ?? 0, c ?? 0, d ?? 1, e ?? 0, f ?? 0];
      },
      resetTransform() { recorder.state.matrix = [1, 0, 0, 1, 0, 0]; },
      getTransform() { const [a, b, c, d, e, f] = recorder.state.matrix; return { a, b, c, d, e, f }; },
      setLineDash(segments: ArrayLike<number>) {
        if (segments == null || typeof segments.length !== 'number') {
          throw new TypeError('Canvas line dash must be a sequence of numbers');
        }
        const values = Array.from(segments, value => Number(value));
        if (values.length > CanvasRecorder.MAX_LINE_DASH_SEGMENTS) {
          throw new RangeError(`Android Canvas supports at most ${CanvasRecorder.MAX_LINE_DASH_SEGMENTS} line dash entries`);
        }
        if (values.some(value => !Number.isFinite(value) || value < 0 || value > CanvasRecorder.MAX_LINE_DASH_LENGTH)) {
          throw new RangeError(`Canvas line dash entries must be finite, nonnegative, and at most ${CanvasRecorder.MAX_LINE_DASH_LENGTH}`);
        }
        const normalized = values.length % 2 === 1 ? values.concat(values) : values;
        if (normalized.length > CanvasRecorder.MAX_LINE_DASH_SEGMENTS) {
          throw new RangeError(`Android Canvas supports at most ${CanvasRecorder.MAX_LINE_DASH_SEGMENTS} normalized line dash entries`);
        }
        const total = normalized.reduce((sum, value) => sum + value, 0);
        if (!Number.isFinite(total)) {
          throw new RangeError('Canvas line dash total must be finite');
        }
        recorder.state.lineDash = total === 0 ? [] : normalized;
      },
      getLineDash() { return [...recorder.state.lineDash]; },
      createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
        return makeGradient('linear', [...recorder.point(x0, y0), ...recorder.point(x1, y1)]);
      },
      createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
        if (r0 < 0 || r1 < 0) throw new RangeError('Canvas radial gradient radii cannot be negative');
        const [a, b, c, d] = recorder.state.matrix;
        const scale = (Math.hypot(a, b) + Math.hypot(c, d)) / 2;
        return makeGradient('radial', [...recorder.point(x0, y0), r0 * scale,
          ...recorder.point(x1, y1), r1 * scale]);
      },
      createConicGradient(angle: number, x: number, y: number) {
        const [a, b] = recorder.state.matrix;
        return makeGradient('conic', [angle + Math.atan2(b, a), ...recorder.point(x, y)]);
      },
      createPattern(source: any, repetition: string = 'repeat') {
        const sourceRecorder = source && typeof source === 'object'
          ? CanvasRecorder.recorders.get(source) : undefined;
        const imageId = source && typeof source.__auroraAndroidImageId === 'string'
          ? source.__auroraAndroidImageId : undefined;
        const width = Number(sourceRecorder ? sourceRecorder.canvas.width : source?.naturalWidth || source?.width);
        const height = Number(sourceRecorder ? sourceRecorder.canvas.height : source?.naturalHeight || source?.height);
        if ((!sourceRecorder && !imageId) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
        const repeat = repetition == null ? 'repeat' : String(repetition);
        if (!['repeat', 'repeat-x', 'repeat-y', 'no-repeat'].includes(repeat)) {
          throw new TypeError('Canvas pattern repetition must be repeat, repeat-x, repeat-y, or no-repeat');
        }
        const pattern: CanvasPatternLike = {
          kind: 'pattern', imageId, width, height,
          repetition: repeat as CanvasPatternLike['repetition'],
          transform: [1, 0, 0, 1, 0, 0],
          ...(sourceRecorder ? { __sourceSnapshot: sourceRecorder.snapshotForImage() } : {}),
          setTransform(value: Record<string, number> = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) {
            if (!value || typeof value !== 'object') throw new TypeError('CanvasPattern.setTransform expects a matrix');
            const matrix = [value.a ?? 1, value.b ?? 0, value.c ?? 0, value.d ?? 1, value.e ?? 0, value.f ?? 0];
            if (!matrix.every(Number.isFinite)) throw new TypeError('CanvasPattern transform values must be finite');
            pattern.transform = matrix as CanvasPatternLike['transform'];
          },
        };
        return pattern;
      },
      createImageData(widthOrData: number | { width: number; height: number }, rawHeight?: number) {
        const width = typeof widthOrData === 'number' ? Number(widthOrData) : Number(widthOrData?.width);
        const height = typeof widthOrData === 'number' ? Number(rawHeight) : Number(widthOrData?.height);
        if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 ||
            width > 4096 || height > 4096 || width * height * 4 > CANVAS_PIXEL_DATA_MAX_BYTES) {
          throw new RangeError('Android Canvas ImageData dimensions exceed the 512 KiB limit');
        }
        return { width, height, colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4) };
      },
      putImageData(imageData: any, rawX: number, rawY: number,
        rawDirtyX?: number, rawDirtyY?: number, rawDirtyWidth?: number, rawDirtyHeight?: number) {
        if (!imageData || !Number.isInteger(imageData.width) || !Number.isInteger(imageData.height) ||
            imageData.width <= 0 || imageData.height <= 0 || imageData.width > 4096 || imageData.height > 4096) {
          throw new TypeError('putImageData requires a valid ImageData object');
        }
        const width = Number(imageData.width), height = Number(imageData.height);
        const byteLength = width * height * 4;
        if (byteLength > CANVAS_PIXEL_DATA_MAX_BYTES) throw new RangeError('Android Canvas pixel data exceeds the 512 KiB limit');
        let pixels = imageData.__pixelBase64;
        if (typeof pixels !== 'string') {
          const data = imageData.data;
          if (!data || data.length !== byteLength) throw new TypeError('ImageData bytes do not match its dimensions');
          pixels = encodeCanvasPixelBytes(data);
        } else if (!/^[A-Za-z0-9+/]*={0,2}$/.test(pixels) || pixels.length !== Math.ceil(byteLength / 3) * 4) {
          throw new TypeError('ImageData base64 payload is invalid');
        }
        const x = Number(rawX), y = Number(rawY);
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError('putImageData coordinates must be finite');
        let dirtyX = 0, dirtyY = 0, dirtyWidth = width, dirtyHeight = height;
        if (arguments.length >= 7) {
          dirtyX = Number(rawDirtyX); dirtyY = Number(rawDirtyY);
          dirtyWidth = Number(rawDirtyWidth); dirtyHeight = Number(rawDirtyHeight);
          if (![dirtyX, dirtyY, dirtyWidth, dirtyHeight].every(Number.isFinite)) {
            throw new TypeError('putImageData dirty rectangle must be finite');
          }
          if (dirtyWidth < 0) { dirtyX += dirtyWidth; dirtyWidth = -dirtyWidth; }
          if (dirtyHeight < 0) { dirtyY += dirtyHeight; dirtyHeight = -dirtyHeight; }
        }
        const left = Math.max(0, Math.floor(dirtyX));
        const top = Math.max(0, Math.floor(dirtyY));
        const right = Math.min(width, Math.ceil(dirtyX + dirtyWidth));
        const bottom = Math.min(height, Math.ceil(dirtyY + dirtyHeight));
        if (right <= left || bottom <= top) return;
        recorder.append({ op: 'pixelData', x: Math.trunc(x) + left, y: Math.trunc(y) + top,
          dataWidth: width, dataHeight: height, sourceX: left, sourceY: top,
          sourceWidth: right - left, sourceHeight: bottom - top, pixels });
      },
      drawImage(source: any, ...args: number[]) {
        const sourceRecorder = source && typeof source === 'object'
          ? CanvasRecorder.recorders.get(source) : undefined;
        const imageId = source && typeof source.__auroraAndroidImageId === 'string'
          ? source.__auroraAndroidImageId : null;
        if (!sourceRecorder && !imageId) return;
        if (sourceRecorder === recorder) throw new Error('Android Canvas cannot draw itself as an offscreen image');
        if (imageId || sourceRecorder?.originClean === false) recorder.originClean = false;
        const swidth = Number(source.naturalWidth || source.width), sheight = Number(source.naturalHeight || source.height);
        let sx = 0, sy = 0, sw = swidth, sh = sheight, dx: number, dy: number, dw: number, dh: number;
        if (args.length === 2) {
          [dx, dy] = args;
          dw = sw; dh = sh;
        } else if (args.length === 4) {
          [dx, dy, dw, dh] = args;
        } else if (args.length === 8) {
          [sx, sy, sw, sh, dx, dy, dw, dh] = args;
        } else {
          throw new TypeError('Android Canvas drawImage supports 3, 5, or 9 arguments including the source');
        }
        if (![sx, sy, sw, sh, dx, dy, dw, dh].every(Number.isFinite) || sw === 0 || sh === 0 || dw === 0 || dh === 0) return;
        if (sw < 0) { sx += sw; sw = -sw; }
        if (sh < 0) { sy += sh; sh = -sh; }
        if (dw < 0) { dx += dw; dw = -dw; }
        if (dh < 0) { dy += dh; dh = -dh; }
        const target = recorder.rawRect(dx, dy, dw, dh);
        const command = { op: 'image', ...target,
          sourceX: sx, sourceY: sy, sourceWidth: sw, sourceHeight: sh,
          canvasWidth: swidth, canvasHeight: sheight,
          alpha: recorder.state.globalAlpha,
          imageSmoothingEnabled: recorder.state.imageSmoothingEnabled,
          imageSmoothingQuality: recorder.state.imageSmoothingQuality };
        if (sourceRecorder) recorder.append({ ...command, __sourceSnapshot: sourceRecorder.snapshotForImage() });
        else recorder.append({ ...command, imageId });
      },
      getImageData(rawX: number, rawY: number, rawWidth: number, rawHeight: number) {
        let x = Math.trunc(Number(rawX)), y = Math.trunc(Number(rawY));
        let width = Math.trunc(Number(rawWidth)), height = Math.trunc(Number(rawHeight));
        if (![x, y, width, height].every(Number.isFinite) || width === 0 || height === 0) {
          const error: any = new Error('getImageData requires finite coordinates and non-zero dimensions');
          error.name = 'IndexSizeError';
          throw error;
        }
        if (width < 0) { x += width; width = -width; }
        if (height < 0) { y += height; height = -height; }
        if (width > 4096 || height > 4096 || width * height > 8192) {
          throw new RangeError('Android Canvas readback is limited to 8192 pixels');
        }
        if (!recorder.originClean) {
          const error: any = new Error('Canvas pixel readback is blocked because the surface contains an external image');
          error.name = 'SecurityError';
          throw error;
        }
        if (!recorder.nativePixelReadback) throw new Error('Android Canvas pixel readback bridge is unavailable');
        const base64 = recorder.nativePixelReadback(recorder.toJSON(), x, y, width, height,
          recorder.canvas.width, recorder.canvas.height);
        return { width, height, colorSpace: 'srgb', data: decodePixelBytes(base64, width * height * 4) };
      },
      measureText(text: string) { return { width: Array.from(text).length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2 }; },
      getImageSmoothingQuality() { return recorder.state.imageSmoothingQuality; },
    };
    for (const property of ['fillStyle', 'strokeStyle', 'font', 'textAlign', 'textBaseline', 'letterSpacing', 'fontStretch', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'globalAlpha', 'globalCompositeOperation', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'filter', 'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY'] as const) {
      Object.defineProperty(context, property, {
        enumerable: true,
        get() {
          if (property === 'letterSpacing') return `${recorder.state.letterSpacing}px`;
          return recorder.state[property];
        },
        set(value) {
          if (property === 'letterSpacing') {
            const raw = String(value).trim().toLowerCase();
            if (raw === 'normal') {
              recorder.state.letterSpacing = 0;
              return;
            }
            const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(?:px)?$/.exec(raw);
            if (match) {
              const pixels = Number(match[1]);
              if (Number.isFinite(pixels) && Math.abs(pixels) <= 1_000_000) recorder.state.letterSpacing = pixels;
            }
            return;
          }
          if (property === 'fontStretch') {
            const stretch = String(value).trim().toLowerCase();
            if (['ultra-condensed', 'extra-condensed', 'condensed', 'semi-condensed', 'normal',
              'semi-expanded', 'expanded', 'extra-expanded', 'ultra-expanded'].includes(stretch)) {
              recorder.state.fontStretch = stretch;
              return;
            }
            const percentage = /^(\d+(?:\.\d+)?)%$/.exec(stretch);
            if (percentage && Number.isFinite(Number(percentage[1]))) recorder.state.fontStretch = stretch;
            return;
          }
          if (property === 'miterLimit') {
            const limit = Number(value);
            if (Number.isFinite(limit) && limit > 0 && limit <= 1_000_000) recorder.state.miterLimit = limit;
            return;
          }
          if (property === 'globalCompositeOperation') {
            const operation = String(value);
            if (['source-over', 'source-in', 'source-out', 'source-atop', 'destination-over',
              'destination-in', 'destination-out', 'destination-atop', 'copy', 'xor', 'multiply',
              'screen', 'overlay', 'darken', 'lighten', 'lighter'].includes(operation)) {
              recorder.state.globalCompositeOperation = operation;
            }
            return;
          }
          if (property === 'imageSmoothingEnabled') {
            recorder.state.imageSmoothingEnabled = Boolean(value);
            return;
          }
          if (property === 'imageSmoothingQuality') {
            const quality = String(value);
            if (quality === 'low' || quality === 'medium' || quality === 'high') {
              recorder.state.imageSmoothingQuality = quality;
            }
            return;
          }
          if (property === 'filter') {
            const filter = String(value).trim();
            if (filter.length <= 512 && supportedCanvasFilter(filter)) recorder.state.filter = filter;
            return;
          }
          if (property === 'shadowColor') {
            const color = String(value).trim();
            if (color.length <= 128) recorder.state.shadowColor = color;
            return;
          }
          if (property === 'shadowBlur') {
            const blur = Number(value);
            if (Number.isFinite(blur) && blur >= 0 && blur <= 128) recorder.state.shadowBlur = blur;
            return;
          }
          if (property === 'shadowOffsetX' || property === 'shadowOffsetY') {
            const offset = Number(value);
            if (Number.isFinite(offset) && Math.abs(offset) <= 16_384) (recorder.state as any)[property] = offset;
            return;
          }
          (recorder.state as any)[property] = value;
        },
      });
    }
    return context;
  }

  private appendArc(x: number, y: number, rx: number, ry: number, rotation: number,
    startAngle: number, endAngle: number, anticlockwise: boolean, connect = true) {
    if (![x, y, rx, ry, rotation, startAngle, endAngle].every(Number.isFinite) || rx < 0 || ry < 0) return;
    const tau = Math.PI * 2;
    let sweep = endAngle - startAngle;
    if (!anticlockwise) {
      if (sweep >= tau) sweep = tau;
      else while (sweep < 0) sweep += tau;
    } else {
      if (sweep <= -tau) sweep = -tau;
      else while (sweep > 0) sweep -= tau;
    }
    if (sweep === 0) return;
    const segmentCount = Math.max(1, Math.min(8, Math.ceil(Math.abs(sweep) / (Math.PI / 2))));
    const cosRotation = Math.cos(rotation), sinRotation = Math.sin(rotation);
    const localPointAt = (angle: number): [number, number] => {
      const localX = rx * Math.cos(angle), localY = ry * Math.sin(angle);
      return [x + localX * cosRotation - localY * sinRotation,
        y + localX * sinRotation + localY * cosRotation];
    };
    const pointAt = (angle: number): [number, number] => this.point(...localPointAt(angle));
    const tangentAt = (angle: number): [number, number] => {
      const dx = -rx * Math.sin(angle), dy = ry * Math.cos(angle);
      return [dx * cosRotation - dy * sinRotation, dx * sinRotation + dy * cosRotation];
    };
    const first = pointAt(startAngle);
    if (this.path.length === 0) this.appendPathSegment(['M', ...first]);
    else if (connect) this.appendPathSegment(['L', ...first]);
    for (let index = 0; index < segmentCount; index++) {
      const from = startAngle + sweep * index / segmentCount;
      const to = startAngle + sweep * (index + 1) / segmentCount;
      const delta = to - from;
      const controlScale = (4 / 3) * Math.tan(delta / 4);
      const localStart = localPointAt(from), localEnd = localPointAt(to);
      const end = pointAt(to);
      const startTangent = tangentAt(from), endTangent = tangentAt(to);
      const control1 = this.point(localStart[0] + controlScale * startTangent[0],
        localStart[1] + controlScale * startTangent[1]);
      const control2 = this.point(localEnd[0] - controlScale * endTangent[0],
        localEnd[1] - controlScale * endTangent[1]);
      this.appendPathSegment(['C', ...control1, ...control2, ...end]);
    }
  }
}

export class CanvasPath2D {
  readonly __auroraCanvasPath = true;
  private readonly recorder = new CanvasRecorder(0, 0);

  constructor(source?: string | CanvasPath2D,
    parseSvgPath?: (context: any, data: string) => boolean) {
    if (source instanceof CanvasPath2D) {
      this.recorder.appendPathSegments(source.getSegments());
    } else if (typeof source === 'string') {
      if (!parseSvgPath || !parseSvgPath(this.recorder.context, source)) {
        const error: any = new Error('Invalid SVG path data for Path2D');
        error.name = 'SyntaxError';
        throw error;
      }
    }
  }

  static fromSegments(segments: PathSegment[]): CanvasPath2D {
    const path = new CanvasPath2D();
    path.recorder.appendPathSegments(segments);
    return path;
  }

  getSegments(): PathSegment[] { return this.recorder.getPathSegments(); }
  get segmentCount(): number { return this.recorder.pathSegmentCount; }
  addPath(path: CanvasPath2D, transform?: Record<string, number>): void {
    if (!(path instanceof CanvasPath2D)) throw new TypeError('Path2D.addPath requires a Path2D');
    const source: any = transform ?? {};
    const matrix: [number, number, number, number, number, number] = [
      Number(source.a ?? source.m11 ?? 1), Number(source.b ?? source.m12 ?? 0),
      Number(source.c ?? source.m21 ?? 0), Number(source.d ?? source.m22 ?? 1),
      Number(source.e ?? source.m41 ?? 0), Number(source.f ?? source.m42 ?? 0),
    ];
    if (matrix.some(value => !Number.isFinite(value))) throw new TypeError('Path2D transform must be finite');
    this.recorder.appendPathSegments(path.getSegments(), matrix);
  }
  closePath(): void { this.recorder.context.closePath(); }
  moveTo(x: number, y: number): void { this.recorder.context.moveTo(x, y); }
  lineTo(x: number, y: number): void { this.recorder.context.lineTo(x, y); }
  rect(x: number, y: number, width: number, height: number): void { this.recorder.context.rect(x, y, width, height); }
  roundRect(x: number, y: number, width: number, height: number, radii?: any): void {
    this.recorder.context.roundRect(x, y, width, height, radii);
  }
  arc(x: number, y: number, radius: number, startAngle?: number, endAngle?: number, anticlockwise?: boolean): void {
    this.recorder.context.arc(x, y, radius, startAngle, endAngle, anticlockwise);
  }
  ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation?: number,
    startAngle?: number, endAngle?: number, anticlockwise?: boolean): void {
    this.recorder.context.ellipse(x, y, radiusX, radiusY, rotation, startAngle, endAngle, anticlockwise);
  }
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    this.recorder.context.arcTo(x1, y1, x2, y2, radius);
  }
  quadraticCurveTo(controlX: number, controlY: number, x: number, y: number): void {
    this.recorder.context.quadraticCurveTo(controlX, controlY, x, y);
  }
  bezierCurveTo(control1X: number, control1Y: number, control2X: number, control2Y: number, x: number, y: number): void {
    this.recorder.context.bezierCurveTo(control1X, control1Y, control2X, control2Y, x, y);
  }
}
