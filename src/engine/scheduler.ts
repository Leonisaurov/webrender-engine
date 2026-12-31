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
  /** Explicit queueMicrotask/Promise jobs require a task-atomic checkpoint.
   * Co-operative native observers keep the legacy bounded task-yield policy. */
  strictCheckpoint?: boolean;
}

interface QueuedPlatformMicrotask extends PlatformMicrotaskOptions {
  callback: () => void;
  generation: number;
}

export interface PlatformMicrotaskQueueOptions {
  maxCallbacksPerDrain?: number;
  maxDrainMs?: number;
  now?: () => number;
  /** A strict checkpoint cannot yield to a timer and silently reorder jobs.
   * Report exhaustion of its existing callback budget, discarding pending work. */
  onCheckpointError?: (error: Error) => void;
}

/**
 * A FIFO microtask queue owned by one Engine.
 *
 * Ordinary observer work yields to a timer after a bounded batch. An explicit
 * queueMicrotask taints its current FIFO checkpoint as strict: time slicing
 * continues via host microtasks (never a timer), preserving task order.
 * The same callback cap bounds the entire strict checkpoint; exhaustion is
 * reported and remaining entries discarded instead of silently reordered.
 * This deliberately fails closed rather than letting an infinite guest chain
 * starve input, paint or timers. Runtime owners and document generations make pending VM
 * callbacks inert and release their retained handles on disposal/navigation.
 */
export class PlatformMicrotaskQueue {
  private entries: QueuedPlatformMicrotask[] = [];
  private generation = 0;
  private scheduled = false;
  private scheduleTicket = 0;
  private draining = false;
  private disposed = false;
  private strictCheckpoint = false;
  private strictJobExecuted = false;
  private checkpointCallbacks = 0;
  private rejectingCheckpoint = false;
  private yieldTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly maxCallbacksPerDrain: number;
  private readonly maxDrainMs: number;
  private readonly now: () => number;
  private readonly onCheckpointError?: (error: Error) => void;

  constructor(options: PlatformMicrotaskQueueOptions = {}) {
    this.maxCallbacksPerDrain = Math.max(1, Math.trunc(options.maxCallbacksPerDrain ?? 1024));
    this.maxDrainMs = Math.max(0, options.maxDrainMs ?? 8);
    this.now = options.now ?? (() => globalThis.performance?.now?.() ?? Date.now());
    this.onCheckpointError = options.onCheckpointError;
  }

  get pendingCount(): number {
    return this.entries.length;
  }

  enqueue(callback: () => void, options: PlatformMicrotaskOptions = {}): boolean {
    if (this.disposed || this.rejectingCheckpoint) {
      this.discard({ callback, generation: this.generation, ...options });
      return false;
    }
    this.entries.push({ callback, generation: this.generation, ...options });
    if (options.strictCheckpoint) {
      this.strictCheckpoint = true;
      // An ordinary slice may already have scheduled a task wake-up. A new
      // strict job must not be parked behind that timer.
      if (this.yieldTimer !== null) this.invalidateWakeup();
    }
    if (!this.draining) this.schedule(false);
    return true;
  }

  /** Discard only the callbacks retained by one runtime. */
  cancelOwner(owner: object): void {
    if (this.entries.length === 0) {
      if (!this.draining) { this.invalidateWakeup(); this.resetCheckpoint(); }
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
    this.reconsiderStrictCheckpoint();
    if (this.entries.length === 0) {
      this.invalidateWakeup();
      if (!this.draining) this.resetCheckpoint();
    } else this.schedule(false);
  }

  /** Invalidate every queued callback from the previous document. */
  advanceGeneration(): void {
    this.generation++;
    this.invalidateWakeup();
    this.resetCheckpoint();
    this.discardAll();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.invalidateWakeup();
    this.resetCheckpoint();
    this.discardAll();
  }

  private schedule(yieldToTask: boolean): void {
    if (this.disposed || this.scheduled || this.draining || this.entries.length === 0) return;
    this.scheduled = true;
    const ticket = ++this.scheduleTicket;
    if (yieldToTask) {
      this.yieldTimer = setTimeout(() => {
        if (ticket !== this.scheduleTicket) return;
        this.yieldTimer = null;
        this.scheduled = false;
        this.drain();
      }, 0);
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
        if (this.strictCheckpoint && this.checkpointCallbacks >= this.maxCallbacksPerDrain) break;
        if (processed > 0 && this.now() - started >= this.maxDrainMs) break;
        const entry = this.entries.shift()!;
        processed++;
        this.checkpointCallbacks++;
        let isCurrent = entry.generation === this.generation;
        if (isCurrent && entry.isCurrent) {
          try {
            isCurrent = entry.isCurrent();
          } catch (error) {
            this.discard(entry);
            if (entry.strictCheckpoint) this.reconsiderStrictCheckpoint();
            void Promise.resolve().then(() => { throw error; });
            continue;
          }
        }
        if (!isCurrent) {
          this.discard(entry);
          if (entry.strictCheckpoint) this.reconsiderStrictCheckpoint();
          continue;
        }
        if (entry.strictCheckpoint) {
          this.strictCheckpoint = true;
          this.strictJobExecuted = true;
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
    if (this.entries.length === 0) {
      this.resetCheckpoint();
    } else if (this.strictCheckpoint) {
      if (this.checkpointCallbacks >= this.maxCallbacksPerDrain) this.rejectStrictCheckpoint();
      else this.schedule(false); // wall-clock slice, still the same host task
    } else {
      this.resetCheckpoint();
      this.schedule(true); // legacy ordinary observer fairness
    }
  }

  private reconsiderStrictCheckpoint(): void {
    // Cancelled/stale strict jobs that never executed must not turn an
    // otherwise ordinary observer chain into a strict budget failure.
    if (!this.strictJobExecuted && !this.entries.some(entry => entry.strictCheckpoint)) {
      this.strictCheckpoint = false;
    }
  }

  private resetCheckpoint(): void {
    this.strictCheckpoint = false;
    this.strictJobExecuted = false;
    this.checkpointCallbacks = 0;
  }

  private rejectStrictCheckpoint(): void {
    // Keep the same existing callback bound, but do not let a timer overtake
    // a half-drained JS-style checkpoint. There is no faithful continuation
    // beyond the resource limit, so make the failure observable and release
    // every still-pending native handle.
    this.rejectingCheckpoint = true;
    this.invalidateWakeup();
    try {
      this.discardAll();
      const error = new Error(`Platform microtask checkpoint exceeded ${this.maxCallbacksPerDrain} callbacks; remaining jobs discarded`);
      if (this.onCheckpointError) this.onCheckpointError(error);
      else void Promise.resolve().then(() => { throw error; });
    } finally {
      this.resetCheckpoint();
      this.rejectingCheckpoint = false;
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
      clearTimeout(this.yieldTimer);
      this.yieldTimer = null;
    }
  }

  private discard(entry: QueuedPlatformMicrotask): void {
    try { entry.onDiscard?.(); } catch { /* Cleanup must not block other entries. */ }
  }
}
