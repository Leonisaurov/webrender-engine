// Host-only decoding/audio. The native element is never attached to the UI.
export interface MediaBackend {
  readonly media: HTMLMediaElement;
  readonly frame: HTMLVideoElement | null;
  load(url: string, signal: AbortSignal): Promise<void>;
  dispose(): void;
}
export type MediaBackendFactory = (kind: 'video' | 'audio') => MediaBackend;
export class BrowserMediaBackend implements MediaBackend {
  readonly media: HTMLMediaElement;
  private objectUrl = '';
  private disposed = false;
  constructor(kind: 'video' | 'audio') {
    this.media = document.createElement(kind);
    this.media.preload = 'auto';
  }
  get frame() { return this.media instanceof HTMLVideoElement && this.media.readyState >= 2 ? this.media : null; }
  async load(url: string, signal: AbortSignal) {
    // M1 is a bounded, credential-free, same-origin file backend, not streaming.
    if (new URL(url).origin !== location.origin || !/^https?:/.test(url)) throw new Error('Media origin not allowed');
    const res = await fetch(url, { signal, credentials: 'omit', redirect: 'error', mode: 'same-origin' });
    if (!res.ok || !res.body) throw new Error('Media HTTP ' + res.status);
    const limit = 32 * 1024 * 1024;
    const reader = res.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw new Error('Media exceeds 32 MiB');
        chunks.push(new Uint8Array(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (signal.aborted || this.disposed) throw new DOMException('Aborted', 'AbortError');
    this.objectUrl = URL.createObjectURL(new Blob(chunks, { type: res.headers.get('content-type') || '' }));
    this.media.src = this.objectUrl;
    this.media.load();
  }
  dispose() {
    this.disposed = true;
    this.media.pause();
    this.media.removeAttribute('src');
    this.media.load();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = '';
  }
}
