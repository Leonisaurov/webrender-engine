// Host-only decoding/audio. The native element is never attached to the UI.
export interface MediaPlayback {
  src: string;
  currentTime: number; duration: number; playbackRate: number; defaultPlaybackRate: number; volume: number;
  paused: boolean; ended: boolean; seeking: boolean; readyState: number; networkState: number;
  muted: boolean; defaultMuted: boolean; loop: boolean; autoplay: boolean;
  buffered: TimeRanges; seekable: TimeRanges; played: TimeRanges;
  readonly error?: { code: number; message: string } | null;
  play(): Promise<void>; pause(): void; canPlayType(type: string): string;
  addEventListener(name: string, listener: EventListener): void;
  removeEventListener(name: string, listener: EventListener): void;
}
export interface MediaFrame {
  width: number; height: number;
  paint(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): void;
}
export interface MediaBackend {
  readonly media: MediaPlayback;
  readonly frame: MediaFrame | null;
  readonly width: number;
  readonly height: number;
  load(url: string, signal: AbortSignal): Promise<void>;
  /** Trusted host URL resolved only from a document-owned MediaSource registry. */
  attachStream?(url:string):void;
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
  get width() { return this.media instanceof HTMLVideoElement ? this.media.videoWidth : 0; }
  get height() { return this.media instanceof HTMLVideoElement ? this.media.videoHeight : 0; }
  get frame(): MediaFrame | null {
    const video = this.media;
    if (!(video instanceof HTMLVideoElement) || video.readyState < 2) return null;
    return { width: video.videoWidth, height: video.videoHeight, paint: (ctx,x,y,w,h) => ctx.drawImage(video,x,y,w,h) };
  }
  attachStream(url:string) {
    if(this.disposed)throw new DOMException('Disposed','AbortError');
    this.releaseSource();
    this.media.src=url;
    this.media.load();
  }
  async load(url: string, signal: AbortSignal) {
    // M1 is a bounded, credential-free, same-origin file backend, not streaming.
    if (new URL(url).origin !== location.origin || !/^https?:/.test(url)) throw new Error('Media origin not allowed');
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
    const res = await fetch(url, { signal:requestSignal, credentials: 'omit', redirect: 'error', mode: 'same-origin' });
    if (!res.ok || !res.body) throw new Error('Media HTTP ' + res.status);
    const limit = 32 * 1024 * 1024;
    if(Number(res.headers.get('content-length'))>limit) { await res.body.cancel(); throw new DOMException('Media exceeds 32 MiB','QuotaExceededError'); }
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
    this.releaseSource();
    this.objectUrl = URL.createObjectURL(new Blob(chunks, { type: res.headers.get('content-type') || '' }));
    // A successful HTTP transfer is not a successful media load. Wait for
    // the decoder to accept the container, so unsupported/corrupt sources
    // can fall through to the next <source>.
    try {
      await new Promise<void>((resolve, reject) => {
        const m = this.media;
        const cleanup = () => {
          clearTimeout(timer);
          m.removeEventListener('loadedmetadata', ready);
          m.removeEventListener('error', error);
          signal.removeEventListener('abort', abort);
        };
        const ready = () => { cleanup(); resolve(); };
        const error = () => { cleanup(); reject(new DOMException(m.error?.message || 'Invalid media', 'NotSupportedError')); };
        const abort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
        const timer = setTimeout(() => { cleanup(); reject(new DOMException('Metadata timeout', 'TimeoutError')); }, 15000);
        m.addEventListener('loadedmetadata', ready);
        m.addEventListener('error', error);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) { abort(); return; }
        m.src = this.objectUrl;
        m.load();
      });
    } catch (error) {
      this.releaseSource();
      throw error;
    }
  }
  dispose() {
    this.disposed = true;
    this.releaseSource();
  }
  private releaseSource() {
    this.media.pause();
    if(this.media.hasAttribute('src')) { this.media.removeAttribute('src'); this.media.load(); }
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = '';
  }
}
