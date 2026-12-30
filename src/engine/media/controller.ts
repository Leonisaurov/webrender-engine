import type { Element } from '../dom/nodes';
import { dispatchEvent, EngineEvent } from '../events/events';
import type { RenderEngine } from '../engine';
import { MediaStreamRegistry } from './streams';
import { AudioRegistry } from './audio';
import { TextTrackRegistry } from './text-tracks';
import { BrowserMediaBackend, type MediaBackend, type MediaBackendFactory } from './backend';
const events = ['loadstart','loadedmetadata','resize','loadeddata','durationchange','canplay','canplaythrough','play','playing','pause','waiting','seeking','seeked','timeupdate','ended','volumechange','ratechange','progress','stalled','suspend','abort','emptied','error'];
export class MediaSession {
  backend: MediaBackend;
  private abort = new AbortController();
  private listeners: [string, EventListener][] = [];
  private pending: Promise<void> | null = null;
  private dead = false;
  private lastTime = -1;
  private playEpoch = 0;
  currentSrc = '';
  failed = false;
  loading = false;
  error: { code: number; message: string } | null = null;
  constructor(readonly node: Element, readonly engine: RenderEngine, factory: MediaBackendFactory, readonly signature: string) {
    this.backend = factory(node.tagName as 'audio' | 'video');
    for (const name of events) {
      const listener = () => {
        if (this.dead || !node.isConnected || node.ownerDocument !== this.engine.document) return;
        if (name === 'error' && this.loading) return; // selection handles candidate failures
        if (name === 'loadedmetadata' || name==='resize') this.engine.invalidate('layout');
        else this.engine.requestPaint();
        if (name === 'error') { this.failed = true; this.error = { code: this.media.error?.code ?? 3, message: this.media.error?.message || 'Media decode failed' }; }
        dispatchEvent(node, new EngineEvent(name, { bubbles: false, cancelable: false }));
      };
      this.backend.media.addEventListener(name, listener);
      this.listeners.push([name, listener]);
    }
    this.media.defaultMuted = node.hasAttribute('muted');
    this.media.muted = node.hasAttribute('muted');
    this.media.loop = node.hasAttribute('loop');
    this.media.autoplay = node.hasAttribute('autoplay');
    if (node.getAttribute('preload') !== 'none' || this.media.autoplay) queueMicrotask(() => { if (!this.dead) void this.load().catch(() => {}); });
  }
  get media() { return this.backend.media; }
  get frame() { return this.backend.frame; }
  get width() { return this.backend.width; }
  get height() { return this.backend.height; }
  get networkState() { return this.failed ? 3 : this.loading ? 2 : this.media.networkState; }
  load() {
    if (this.pending) return this.pending;
    const src = this.node.getAttribute('src');
    const choices = src !== null ? [{ src, type: '', node: null }] : this.node.children.filter(n => n.tagName === 'source').map(n => ({ src: n.getAttribute('src') || '', type: n.getAttribute('type') || '', node: n }));
    this.loading = true;
    this.pending = (async () => {
      for (const choice of choices) {
        if (this.dead) throw new DOMException('Disposed', 'AbortError');
        if (!choice.src || (choice.type && !this.media.canPlayType(choice.type))) {
          if (choice.node) dispatchEvent(choice.node, new EngineEvent('error', { bubbles: false, cancelable: false }));
          continue;
        }
        try {
          const stream=this.engine.media.streams.resolve(choice.src);
          if(stream){
            if(!this.backend.attachStream)throw new DOMException('Streaming backend unavailable','NotSupportedError');
            this.currentSrc=choice.src;
            this.backend.attachStream(stream);
            return;
          }
          this.currentSrc = this.engine.resources.resolveUrl(choice.src, this.engine.baseUrl);
          if (new URL(this.currentSrc).origin !== new URL(this.engine.baseUrl, location.href).origin) throw new Error("Cross-origin media disabled in M1");
          await this.backend.load(this.currentSrc, this.abort.signal);
          return;
        } catch (e) { if (this.dead) throw e; if (choice.node && choice.node.isConnected) dispatchEvent(choice.node, new EngineEvent('error', { bubbles: false, cancelable: false })); }
      }
      if (!this.dead && choices.length) {
        this.failed = true;
        this.error = { code: 4, message: 'No supported media source' };
        dispatchEvent(this.node, new EngineEvent('error', { bubbles: false, cancelable: false }));
      }
      throw new DOMException('No supported media source', 'NotSupportedError');
    })().finally(() => { this.loading = false; if (!this.dead) this.engine.requestPaint(); });
    return this.pending;
  }
  play(): Promise<void> {
    if (this.dead) return Promise.reject(new DOMException('Disposed', 'AbortError'));
    if (!this.loading && this.media.readyState >= 1 && !this.failed) return this.media.play();
    const epoch = this.playEpoch;
    return this.load().then(() => { if (this.dead || epoch !== this.playEpoch) throw new DOMException('Interrupted', 'AbortError'); return this.media.play(); });
  }
  pause() { this.playEpoch++; this.media.pause(); }
  tick() {
    const attrMuted=this.node.hasAttribute('muted');
    if(this.media.defaultMuted!==attrMuted)this.media.defaultMuted=attrMuted;
    if(!this.pending && (this.node.getAttribute('preload')!=='none'||this.media.autoplay))void this.load().catch(()=>{});
    const time = this.media.currentTime;
    this.engine.media.tracks.tick(this.node,time);
    if (this.frame && time !== this.lastTime) { this.lastTime = time; this.engine.requestPaint(); }
  }
  dispose() {
    this.dead = true;
    this.abort.abort();
    for (const [name, fn] of this.listeners) this.media.removeEventListener(name, fn);
    this.backend.dispose();
  }
}
export class MediaController {
  readonly streams=new MediaStreamRegistry();
  readonly audio=new AudioRegistry();
  readonly tracks:TextTrackRegistry;
  private sessions = new Map<Element, MediaSession>();
  private nextScan = 0;
  private unavailableReported = false;
  constructor(private engine: RenderEngine,
    private factory: MediaBackendFactory | null = kind => new BrowserMediaBackend(kind),
    private unavailableReason = 'Media playback is unavailable on this renderer') {
    this.tracks = new TextTrackRegistry(engine);
  }
  get size() { return this.sessions.size; }
  get(node: Element, reset = false): MediaSession | null {
    if (!node.isConnected || node.ownerDocument !== this.engine.document || !['audio','video'].includes(node.tagName)) return null;
    // A host without a decoder must not instantiate a browser HTMLMediaElement
    // or expose fake playing controls. The poster/element remains renderable.
    if (this.factory === null) {
      if (!this.unavailableReported) {
        this.unavailableReported = true;
        this.engine.log(this.unavailableReason, 'warn', 'engine');
      }
      return null;
    }

    const signature = JSON.stringify([node.getAttribute('src'), ...node.children.filter(n => n.tagName === 'source').map(n => [n.getAttribute('src'), n.getAttribute('type')])]);
    let session = this.sessions.get(node);
    let settings: { volume: number; muted: boolean; defaultPlaybackRate: number; playbackRate: number } | undefined;
    if (session && (reset || session.signature !== signature)) {
      settings = { volume: session.media.volume, muted: session.media.muted, defaultPlaybackRate: session.media.defaultPlaybackRate, playbackRate: session.media.defaultPlaybackRate };
      this.remove(node); session = undefined;
    }
    if (!session && this.sessions.size < 8) {
      session = new MediaSession(node, this.engine, this.factory, signature);
      if (settings) Object.assign(session.media, settings);
      this.sessions.set(node, session);
      (node as any)._mediaSession = session;
    }
    return session ?? null;
  }
  tick(t: number) {
    if (t >= this.nextScan) {
      this.nextScan = t + 100;
      this.tracks.prune();
      for (const node of this.sessions.keys()) if (!node.isConnected || node.ownerDocument !== this.engine.document) this.remove(node);
      for (const tag of ['video','audio']) for (const node of this.engine.document?.getElementsByTagName(tag) ?? []) this.get(node);
    }
    for (const session of this.sessions.values()) {
      session.media.loop = session.node.hasAttribute('loop');
      session.media.autoplay = session.node.hasAttribute('autoplay');
      session.tick();
    }
  }
  private remove(node: Element) { this.sessions.get(node)?.dispose(); this.sessions.delete(node); delete (node as any)._mediaSession; }
  clear() { for (const node of this.sessions.keys()) this.remove(node); this.streams.clear(); this.audio.clear(); this.tracks.clear(); this.nextScan = 0; this.unavailableReported = false; }
}
