/**
 * Enqueue a callback on the host platform's microtask queue.
 *
 * Keep this as the shared entry point for engine-owned microtask work. Using
 * an already-resolved promise preserves the ordering and rejection behavior
 * used by Aurora's existing host microtasks.
 */
export function enqueuePlatformMicrotask(callback: () => void): void {
  void Promise.resolve().then(callback);
}
