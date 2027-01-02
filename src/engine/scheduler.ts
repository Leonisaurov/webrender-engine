/**
 * Enqueue a callback on the host platform's microtask queue.
 *
 * This fallback is kept for platform-core users that are not owned by an
 * Engine. Engine-owned work should use PlatformMicrotaskQueue so independent
 * documents have independent queues and lifecycle guards.
 */
export function enqueuePlatformMicrotask(callback: () => void): void {
  void Promise.resolve().then(callback);
}

/** Host-owned task and animation scheduling used by one RenderEngine. */
export interface SchedulerBackend {
  now(): number;
  requestFrame(callback: (timestamp: number) => void): unknown;
  cancelFrame(handle: unknown): void;
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
}

/** Browser default; native platforms can inject a thread-confined adapter. */
export const webSchedulerBackend: SchedulerBackend = {
  now: () => globalThis.performance?.now?.() ?? Date.now(),
  requestFrame(callback) {
    if (typeof globalThis.requestAnimationFrame === 'function') return globalThis.requestAnimationFrame(callback);
    return globalThis.setTimeout(() => callback(globalThis.performance?.now?.() ?? Date.now()), 16);
  },
  cancelFrame(handle) {
    if (typeof globalThis.cancelAnimationFrame === 'function') globalThis.cancelAnimationFrame(handle as number);
    else globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: handle => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (callback, delayMs) => globalThis.setInterval(callback, delayMs),
  clearInterval: handle => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
};

export interface PlatformMicrotaskOptions {
  /** Runtime or Engine that owns the callback. cancelOwner() releases it. */
  owner?: object;
  /** Called when a callback is discarded before it can run. */
  onDiscard?: () => void;
  /** Additional lifetime check, for example the owning document generation. */
  isCurrent?: () => boolean;
}

interface QueuedPlatformMicrotask extends PlatformMicrotaskOptions {
  callback: () => void;
  generation: number;
}

export interface PlatformMicrotaskQueueOptions {
  maxCallbacksPerDrain?: number;
  maxDrainMs?: number;
  now?: () => number;
  /** Native hosts must use the same document-owned task scheduler when yielding. */
  scheduleTask?: (callback: () => void) => unknown;
  cancelTask?: (handle: unknown) => void;
}

/**
 * A FIFO microtask queue owned by one Engine.
 *
 * It drains on the host microtask queue, but yields to a timer after a bounded
 * batch so callbacks that continually enqueue more work cannot starve input,
 * paint, or timers. Runtime owners and document generations make pending VM
 * callbacks inert and release their retained handles on disposal/navigation.
 */
export class PlatformMicrotaskQueue {
  private entries: QueuedPlatformMicrotask[] = [];
  private generation = 0;
  private scheduled = false;
  private scheduleTicket = 0;
  private draining = false;
  private disposed = false;
  private yieldTimer: unknown | null = null;
  private readonly scheduleTask: (callback: () => void) => unknown;
  private readonly cancelTask: (handle: unknown) => void;
  private readonly maxCallbacksPerDrain: number;
  private readonly maxDrainMs: number;
  private readonly now: () => number;

  constructor(options: PlatformMicrotaskQueueOptions = {}) {
    this.maxCallbacksPerDrain = Math.max(1, Math.trunc(options.maxCallbacksPerDrain ?? 1024));
    this.maxDrainMs = Math.max(0, options.maxDrainMs ?? 8);
    this.now = options.now ?? (() => globalThis.performance?.now?.() ?? Date.now());
    this.scheduleTask = options.scheduleTask ?? (fn => setTimeout(fn, 0));
    this.cancelTask = options.cancelTask ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  get pendingCount(): number {
    return this.entries.length;
  }

  enqueue(callback: () => void, options: PlatformMicrotaskOptions = {}): boolean {
    if (this.disposed) {
      this.discard({ callback, generation: this.generation, ...options });
      return false;
    }
    this.entries.push({ callback, generation: this.generation, ...options });
    if (!this.draining) this.schedule(false);
    return true;
  }

  /** Discard only the callbacks retained by one runtime. */
  cancelOwner(owner: object): void {
    if (this.entries.length === 0) {
      if (!this.draining) this.invalidateWakeup();
      return;
    }
    const pending = this.entries;
    this.entries = [];
    const retained: QueuedPlatformMicrotask[] = [];
    for (const entry of pending) {
      if (entry.owner === owner) this.discard(entry);
      else retained.push(entry);
    }
    this.entries = [...retained, ...this.entries];
    if (this.entries.length === 0) this.invalidateWakeup();
    else this.schedule(false);
  }

  /** Invalidate every queued callback from the previous document. */
  advanceGeneration(): void {
    this.generation++;
    this.invalidateWakeup();
    this.discardAll();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.invalidateWakeup();
    this.discardAll();
  }

  private schedule(yieldToTask: boolean): void {
    if (this.disposed || this.scheduled || this.draining || this.entries.length === 0) return;
    this.scheduled = true;
    const ticket = ++this.scheduleTicket;
    if (yieldToTask) {
      this.yieldTimer = this.scheduleTask(() => {
        if (ticket !== this.scheduleTicket) return;
        this.yieldTimer = null;
        this.scheduled = false;
        this.drain();
      });
    } else {
      void Promise.resolve().then(() => {
        if (ticket !== this.scheduleTicket) return;
        this.scheduled = false;
        this.drain();
      });
    }
  }

  private drain(): void {
    if (this.disposed || this.draining) return;
    const started = this.now();
    let processed = 0;
    this.draining = true;
    try {
      while (this.entries.length > 0 && processed < this.maxCallbacksPerDrain) {
        if (processed > 0 && this.now() - started >= this.maxDrainMs) break;
        const entry = this.entries.shift()!;
        processed++;
        let isCurrent = entry.generation === this.generation;
        if (isCurrent && entry.isCurrent) {
          try {
            isCurrent = entry.isCurrent();
          } catch (error) {
            this.discard(entry);
            void Promise.resolve().then(() => { throw error; });
            continue;
          }
        }
        if (!isCurrent) {
          this.discard(entry);
          continue;
        }
        try {
          entry.callback();
        } catch (error) {
          // Keep draining later callbacks. Match the host microtask behavior by
          // surfacing an unhandled callback error on a separate microtask.
          void Promise.resolve().then(() => { throw error; });
        }
      }
    } finally {
      this.draining = false;
    }
    if (this.entries.length > 0) {
      // Always yield after reaching either drain limit; another host
      // microtask here could still starve rendering under a self-feeding queue.
      this.schedule(true);
    }
  }

  private discardAll(): void {
    const pending = this.entries;
    this.entries = [];
    for (const entry of pending) this.discard(entry);
  }

  private invalidateWakeup(): void {
    this.scheduleTicket++;
    this.scheduled = false;
    if (this.yieldTimer !== null) {
      this.cancelTask(this.yieldTimer);
      this.yieldTimer = null;
    }
  }

  private discard(entry: QueuedPlatformMicrotask): void {
    try { entry.onDiscard?.(); } catch { /* Cleanup must not block other entries. */ }
  }
}
