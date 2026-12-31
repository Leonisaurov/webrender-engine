// CSS url() images can become applicable after the initial document image scan.
// Track only currently computed plain URL background layers. Do not rescan
// DOM images/posters or restart the image-set/cross-fade selection algorithm.
import type { ComputedStyle } from '../css/cascade';
import type { Document } from '../dom/nodes';
import type { ResourceLoader } from './resources';

type AdaptiveState = {
  generation: number;
  active: Set<string>;
  pending: Set<string>;
  failed: Set<string>;
};
const documents = new WeakMap<Document, AdaptiveState>();

export function collectAdaptiveBackgroundUrls(style: ComputedStyle, urls: Set<string>): void {
  // Avoid image-list parsing for the common no-image / gradient-only case.
  if (!/url\(/i.test(style.get('background-image') ?? '')) return;
  for (const image of style.backgroundImages) {
    if (image.type === 'url' && image.url && !image.url.startsWith('#')) urls.add(image.url);
  }
}

export function reconcileAdaptiveBackgrounds(resources: ResourceLoader, doc: Document, generation: number,
  baseUrl: string, urls: ReadonlySet<string>, stillCurrent: () => boolean, invalidate: () => void): void {
  if (!stillCurrent()) return;
  let state = documents.get(doc);
  if (!state || state.generation !== generation) {
    state = { generation, active: new Set(), pending: new Set(), failed: new Set() };
    documents.set(doc, state);
  }
  const current = state;
  current.active = new Set(Array.from(urls, url => resources.resolveUrl(url, baseUrl)));
  // Failed requests are not restarted on each style pass. Removal and later
  // reactivation permit one new attempt, and no inactive failure is retained.
  for (const url of current.failed) if (!current.active.has(url)) current.failed.delete(url);
  for (const url of current.active) {
    if (resources.getCachedImage(url) || current.pending.has(url) || current.failed.has(url)) continue;
    current.pending.add(url);
    void resources.loadImage(url, false).then(image => {
      current.pending.delete(url);
      if (!stillCurrent() || documents.get(doc) !== current || !current.active.has(url)) return;
      if (image?.complete && image.naturalWidth > 0 && image.naturalHeight > 0) {
        // Cache entries may settle while a style is inactive; only the current
        // dependency may invalidate this document. Re-activation uses cache.
        invalidate();
      } else {
        current.failed.add(url);
      }
    }).catch(() => {
      current.pending.delete(url);
      if (stillCurrent() && documents.get(doc) === current && current.active.has(url)) current.failed.add(url);
    });
  }
}
