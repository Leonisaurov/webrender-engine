/**
 * Patrones de Lua (`string.find`, `match`, `gmatch`, `gsub`).
 *
 * Traducción de `lstrlib.c`: pila de capturas con niveles, retroceso,
 * clases `%a %d %s …`, conjuntos `[...]`, cuantificadores `* + - ?`, anclas,
 * `%bxy`, `%f[...]` y referencias hacia atrás `%1`.
 */

const MAX_CAPTURES = 32;
const CAP_UNFINISHED = -1;
const CAP_POSITION = -2;

export interface Capture {
  start: number;
  len: number;
}

export interface MatchResult {
  start: number;
  end: number;
  captures: Capture[];
}

export class Pattern {
  src: string;
  s: string;
  capture: Capture[] = [];
  level = 0;

  constructor(src: string, s: string) {
    this.src = src;
    this.s = s;
  }

  // ------------------------------------------------------------ clases

  private classEnd(pi: number): number {
    const p = this.src;
    switch (p[pi]) {
      case "%": {
        if (pi + 1 >= p.length) throw new Error("malformed pattern (ends with '%')");
        return pi + 2;
      }
      case "[": {
        let i = pi + 1;
        if (p[i] === "^") i++;
        do {
          if (i >= p.length) throw new Error("malformed pattern (missing ']')");
          if (p[i] === "%") i++;
          i++;
        } while (p[i] !== "]");
        return i + 1;
      }
      default:
        return pi + 1;
    }
  }

  private matchClass(c: string, cl: string): boolean {
    const code = c.charCodeAt(0);
    let res: boolean;
    switch (cl.toLowerCase()) {
      case "a": res = (code >= 65 && code <= 90) || (code >= 97 && code <= 122); break;
      case "c": res = code < 32 || code === 127; break;
      case "d": res = code >= 48 && code <= 57; break;
      case "g": res = code > 32 && code < 127; break;
      case "l": res = code >= 97 && code <= 122; break;
      case "p": res = isPunct(code); break;
      case "s": res = code === 32 || (code >= 9 && code <= 13); break;
      case "u": res = code >= 65 && code <= 90; break;
      case "w": res = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122); break;
      case "x": res = (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102); break;
      default: return cl === c;
    }
    const lower = cl.toLowerCase();
    return cl === lower ? res : !res;
  }

  private matchBracketClass(c: string, pi: number, ec: number): boolean {
    const p = this.src;
    let i = pi + 1;
    let negate = false;
    if (p[i] === "^") {
      negate = true;
      i++;
    }
    while (i < ec) {
      if (p[i] === "%") {
        i++;
        if (this.matchClass(c, p[i])) return !negate;
        i++;
      } else if (p[i + 1] === "-" && i + 2 < ec) {
        i += 2;
        if (p[i - 2].charCodeAt(0) <= c.charCodeAt(0) && c.charCodeAt(0) <= p[i].charCodeAt(0)) {
          return !negate;
        }
        i++;
      } else {
        if (p[i] === c) return !negate;
        i++;
      }
    }
    return negate;
  }

  private singleMatch(si: number, pi: number, ep: number): boolean {
    if (si >= this.s.length) return false;
    const c = this.s[si];
    switch (this.src[pi]) {
      case ".": return true;
      case "%": return this.matchClass(c, this.src[pi + 1]);
      case "[": return this.matchBracketClass(c, pi, ep - 1);
      default: return this.src[pi] === c;
    }
  }

  private matchBalance(si: number, pi: number): number {
    if (pi + 1 >= this.src.length) throw new Error("missing arguments to '%b'");
    const open = this.src[pi];
    const close = this.src[pi + 1];
    if (si >= this.s.length || this.s[si] !== open) return -1;
    let count = 1;
    let i = si + 1;
    while (i < this.s.length) {
      if (this.s[i] === close) {
        if (--count === 0) return i + 1;
      } else if (this.s[i] === open) {
        count++;
      }
      i++;
    }
    return -1;
  }

  // --------------------------------------------------------- capturas

  private captureToClose(): number {
    for (let l = this.level - 1; l >= 0; l--) {
      if (this.capture[l].len === CAP_UNFINISHED) return l;
    }
    throw new Error("invalid pattern capture");
  }

  private startCapture(si: number, pi: number): number {
    if (this.level >= MAX_CAPTURES) throw new Error("too many captures");
    this.capture[this.level] = { start: si, len: CAP_UNFINISHED };
    this.level++;
    const res = this.match(si, pi);
    if (res < 0) this.level--;
    return res;
  }

  private endCapture(si: number, pi: number): number {
    const l = this.captureToClose();
    this.capture[l].len = si - this.capture[l].start;
    const res = this.match(si, pi);
    if (res < 0) this.capture[l].len = CAP_UNFINISHED;
    return res;
  }

  private matchCapture(si: number, l: number): number {
    const cap = this.capture[l];
    if (!cap || cap.len === CAP_UNFINISHED) throw new Error("invalid capture index");
    if (cap.len === CAP_POSITION) {
      // Una captura de posición solo vale como valor, no como patrón.
      throw new Error("invalid capture index");
    }
    const text = this.s.slice(cap.start, cap.start + cap.len);
    if (this.s.startsWith(text, si)) return si + cap.len;
    return -1;
  }

  // ------------------------------------------------------- expansiones

  private maxExpand(si: number, pi: number, ep: number): number {
    let count = 0;
    while (this.singleMatch(si + count, pi, ep)) count++;
    while (count >= 0) {
      const res = this.match(si + count, ep + 1);
      if (res >= 0) return res;
      count--;
    }
    return -1;
  }

  private minExpand(si: number, pi: number, ep: number): number {
    for (;;) {
      const res = this.match(si, ep + 1);
      if (res >= 0) return res;
      if (this.singleMatch(si, pi, ep)) si++;
      else return -1;
    }
  }

  // ------------------------------------------------------------- motor

  /** Coincidencia desde (si, pi); restaura el nivel de capturas al fallar. */
  match(si: number, pi: number): number {
    const savedLevel = this.level;
    const res = this.matchInner(si, pi);
    if (res < 0) this.level = savedLevel;
    return res;
  }

  private matchInner(si: number, pi: number): number {
    const p = this.src;
    for (;;) {
      if (pi >= p.length) return si;
      switch (p[pi]) {
        case "(": {
          if (p[pi + 1] === ")") {
            // Captura de posición.
            if (this.level >= MAX_CAPTURES) throw new Error("too many captures");
            this.capture[this.level] = { start: si, len: CAP_POSITION };
            this.level++;
            const res = this.match(si, pi + 2);
            if (res < 0) this.level--;
            return res;
          }
          return this.startCapture(si, pi + 1);
        }
        case ")":
          return this.endCapture(si, pi + 1);
        case "$":
          if (pi + 1 === p.length) return si === this.s.length ? si : -1;
          break;
        case "%": {
          const next = p[pi + 1];
          if (next === "b") {
            const res = this.matchBalance(si, pi + 2);
            if (res < 0) return -1;
            si = res;
            pi += 4;
            continue;
          }
          if (next === "f") {
            pi += 2;
            if (p[pi] !== "[") throw new Error("missing '[' after '%f' in pattern");
            const ep = this.classEnd(pi);
            const previous = si === 0 ? "\0" : this.s[si - 1];
            const current = si < this.s.length ? this.s[si] : "\0";
            if (!this.matchBracketClass(previous, pi, ep - 1) &&
              this.matchBracketClass(current, pi, ep - 1)) {
              pi = ep;
              continue;
            }
            return -1;
          }
          if (next >= "1" && next <= "9") {
            const res = this.matchCapture(si, next.charCodeAt(0) - 49);
            if (res < 0) return -1;
            si = res;
            pi += 2;
            continue;
          }
          break;
        }
        default:
          break;
      }

      const ep = this.classEnd(pi);
      const quant = p[ep];
      if (!this.singleMatch(si, pi, ep)) {
        if (quant === "*" || quant === "?" || quant === "-") {
          pi = ep + 1;
          continue;
        }
        return -1;
      }
      switch (quant) {
        case "?": {
          const res = this.match(si + 1, ep + 1);
          if (res >= 0) return res;
          pi = ep + 1;
          continue;
        }
        case "+":
          return this.maxExpand(si + 1, pi, ep);
        case "*":
          return this.maxExpand(si, pi, ep);
        case "-":
          return this.minExpand(si, pi, ep);
        default: {
          si++;
          pi = ep;
          continue;
        }
      }
    }
  }

  // ------------------------------------------------------------- API

  exec(init: number, anchor: boolean): MatchResult | null {
    let si = init;
    if (anchor) {
      this.level = 0;
      const end = this.match(si, 0);
      if (end < 0) return null;
      return { start: si, end, captures: this.capture.slice(0, this.level) };
    }
    while (si <= this.s.length) {
      this.level = 0;
      this.capture = [];
      const end = this.match(si, 0);
      if (end >= 0) {
        return { start: si, end, captures: this.capture.slice(0, this.level) };
      }
      si++;
    }
    return null;
  }
}

function isPunct(code: number): boolean {
  return (code >= 33 && code <= 47) || (code >= 58 && code <= 64) ||
    (code >= 91 && code <= 96) || (code >= 123 && code <= 126);
}

export function stripAnchor(pat: string): { anchor: boolean; body: string } {
  if (pat.startsWith("^")) return { anchor: true, body: pat.slice(1) };
  return { anchor: false, body: pat };
}

/** Índice base 0 de `init` (1 = primero), con signo relativo al final. */
export function normalizeInit(init: number, len: number): number {
  if (init > 0) return init - 1;
  if (init === 0) return 0;
  if (init < -len) return 0;
  return len + init;
}

export { CAP_POSITION };
