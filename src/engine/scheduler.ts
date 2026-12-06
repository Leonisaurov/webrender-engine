/**
 * Host-provided frame clock and timer primitives used by RenderEngine.
 * Handles stay opaque so non-browser hosts can use their native identifiers.
 */
export interface SchedulerBackend {
  now(): number;
  requestFrame(callback: (timestamp: number) => void): unknown;
  cancelFrame(handle: unknown): void;
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
}

/** Default implementation preserving the renderer's browser-host behavior. */
export const webSchedulerBackend: SchedulerBackend = {
  now: () => performance.now(),
  requestFrame: callback => requestAnimationFrame(callback),
  cancelFrame: handle => cancelAnimationFrame(handle as number),
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: handle => globalThis.clearTimeout(handle as number),
  setInterval: (callback, delayMs) => globalThis.setInterval(callback, delayMs),
  clearInterval: handle => globalThis.clearInterval(handle as number),
};
