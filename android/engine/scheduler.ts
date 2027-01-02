import { SchedulerBackend } from '../../src/engine/scheduler';

export interface AndroidNativeScheduler {
  requestFrame(id: number): void;
  cancelFrame(id: number): void;
  scheduleTimer(id: number, delayMs: number, repeat: boolean): void;
  cancelTimer(id: number): void;
}

/** Bridges Aurora's scheduler contract to callbacks delivered by the Android host. */
export function createAndroidScheduler(native: AndroidNativeScheduler, now = () => Date.now()) {
  const frames = new Map<number, { callback: (timestamp: number) => void; requestedAt: string }>();
  const timers = new Map<number, { callback: () => void; repeat: boolean; requestedAt: string }>();
  let nextId = 1;

  const callbackLocation = (): string => new Error().stack?.split('\n').slice(2, 3).join('').trim().replace(/^at\s+/, '').slice(0, 128) ?? '<unknown call site>';
  const describeCallbackFailure = (kind: string, id: number, requestedAt: string, error: unknown): Error => {
    const detail = error instanceof Error
      ? `${error.name}: ${error.message}`
      : `${typeof error}: ${String(error)}`;
    const stack = error instanceof Error && error.stack ? `\n${error.stack.slice(0, 2048)}` : '';
    return new Error(`Android ${kind} callback ${id} threw ${detail} at ${requestedAt}${stack}`);
  };

  const allocateId = (): number => {
    for (let attempts = 0; attempts < 0x7fffffff; attempts++) {
      const id = nextId;
      nextId = nextId >= 0x7fffffff ? 1 : nextId + 1;
      if (!frames.has(id) && !timers.has(id)) return id;
    }
    throw new Error('Android scheduler has no free callback identifiers');
  };

  const cancelCallback = <T>(handle: unknown, callbacks: Map<number, T>, cancel: (id: number) => void) => {
    const id = Number(handle);
    if (!Number.isSafeInteger(id) || id <= 0 || !callbacks.has(id)) return;
    callbacks.delete(id);
    cancel(id);
  };

  const backend: SchedulerBackend = {
    now,
    requestFrame(callback) {
      if (frames.size >= 128) throw new Error('Android scheduler frame queue is full');
      const id = allocateId();
      const requestedAt = callbackLocation();
      frames.set(id, { callback, requestedAt });
      try {
        native.requestFrame(id);
      } catch (error) {
        frames.delete(id);
        throw describeCallbackFailure('native frame scheduling', id, requestedAt, error);
      }
      return id;
    },
    cancelFrame(handle) {
      cancelCallback(handle, frames, id => native.cancelFrame(id));
    },
    setTimeout(callback, delayMs) {
      if (timers.size >= 256) throw new Error('Android scheduler timer queue is full');
      const id = allocateId();
      const delay = Math.max(1, Math.min(86_400_000, Number.isFinite(delayMs) ? delayMs : 0));
      const requestedAt = callbackLocation();
      timers.set(id, { callback, repeat: false, requestedAt });
      try {
        native.scheduleTimer(id, delay, false);
      } catch (error) {
        timers.delete(id);
        throw describeCallbackFailure('native timer scheduling', id, requestedAt, error);
      }
      return id;
    },
    clearTimeout(handle) {
      cancelCallback(handle, timers, id => native.cancelTimer(id));
    },
    setInterval(callback, delayMs) {
      if (timers.size >= 256) throw new Error('Android scheduler timer queue is full');
      const id = allocateId();
      const delay = Math.max(4, Math.min(86_400_000, Number.isFinite(delayMs) ? delayMs : 0));
      const requestedAt = callbackLocation();
      timers.set(id, { callback, repeat: true, requestedAt });
      try {
        native.scheduleTimer(id, delay, true);
      } catch (error) {
        timers.delete(id);
        throw describeCallbackFailure('native timer scheduling', id, requestedAt, error);
      }
      return id;
    },
    clearInterval(handle) {
      cancelCallback(handle, timers, id => native.cancelTimer(id));
    },
  };

  return {
    backend,
    dispatchFrame(id: number, timestamp: number): boolean {
      const frame = frames.get(id);
      if (!frame) return false;
      frames.delete(id);
      try {
        frame.callback(Number.isFinite(timestamp) ? timestamp : now());
      } catch (error) {
        throw describeCallbackFailure('frame', id, frame.requestedAt, error);
      }
      return true;
    },
    dispatchTimer(id: number): boolean {
      const timer = timers.get(id);
      if (!timer) return false;
      if (!timer.repeat) timers.delete(id);
      try {
        timer.callback();
      } catch (error) {
        throw describeCallbackFailure('timer', id, timer.requestedAt, error);
      }
      return true;
    },
    qualificationDiagnostics() {
      return {
        guestFrameRegistrations: frames.size,
        guestTimerRegistrations: timers.size,
        frameIds: [...frames.keys()].slice(0, 128),
        timerIds: [...timers.keys()].slice(0, 256),
      };
    },
    dispose(): void {
      for (const id of frames.keys()) native.cancelFrame(id);
      for (const id of timers.keys()) native.cancelTimer(id);
      frames.clear();
      timers.clear();
    },
  };
}
