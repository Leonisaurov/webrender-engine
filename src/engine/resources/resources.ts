// ResourceLoader — carga de recursos externos: hojas de estilo (<link>),
// imágenes (<img> y background-image), fuentes (@font-face vía FontFace del
// host para que el host y el motor compartan exactamente los mismos archivos).

import { Element, Document } from '../dom/nodes';
import { HTMLParser } from '../html/parser';
import { FontFaceRule } from '../css/parser';
import { ImageSetCandidate, orderImageSetImages, parseImageSet } from '../css/image-set';
import { BorderImageComponent, parseBorderImageComponent, parseBorderImageCrossFade } from '../css/image-functions';
import { splitTopLevel } from '../css/values';
import { invalidateTextMetrics } from '../text/metrics';
import {
  NetworkBackend,
  browserFetchNetworkBackend,
  networkResponseOk,
  networkResponseText,
} from '../network';

/** Versión global para invalidar la caché de rasterizado de SVG del pintor. */
let svgVersionSeq = 0;

function normalizeUrlPath(path: string): string {
  const hasLeadingSlash = path.startsWith('/');
  const hasTrailingSlash = /\/(?:\.|\.\.)?$/.test(path);
  const segments: string[] = [];
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  let normalized = `${hasLeadingSlash ? '/' : ''}${segments.join('/')}`;
  if (hasTrailingSlash && normalized && !normalized.endsWith('/')) normalized += '/';
  return normalized || '/';
}

/** Resolve HTTP(S) references without depending on a browser URL global. */
function resolveHttpReference(reference: string, baseUrl: string): string | null {
  const base = baseUrl.match(/^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(?:#.*)?$/i);
  if (!base) return null;

  const scheme = base[1];
  const authority = base[2];
  const basePath = base[3] || '/';
  const baseQuery = base[4] || '';
  const origin = `${scheme}://${authority}`;

  if (/^[a-z][a-z\d+.-]*:/i.test(reference)) return reference;
  if (reference.startsWith('//')) return `${scheme}:${reference}`;
  if (reference.startsWith('#')) return `${origin}${basePath}${baseQuery}${reference}`;
  if (reference.startsWith('?')) return `${origin}${basePath}${reference}`;
  if (!reference) return `${origin}${basePath}${baseQuery}`;

  const fragmentStart = reference.indexOf('#');
  const fragment = fragmentStart >= 0 ? reference.slice(fragmentStart) : '';
  const withoutFragment = fragmentStart >= 0 ? reference.slice(0, fragmentStart) : reference;
  const queryStart = withoutFragment.indexOf('?');
  const query = queryStart >= 0 ? withoutFragment.slice(queryStart) : '';
  const referencePath = queryStart >= 0 ? withoutFragment.slice(0, queryStart) : withoutFragment;
  const joinedPath = referencePath.startsWith('/')
    ? referencePath
    : `${basePath.slice(0, basePath.lastIndexOf('/') + 1)}${referencePath}`;
  return `${origin}${normalizeUrlPath(joinedPath)}${query}${fragment}`;
}

export class ResourceLoader {
  private imageCache = new Map<string, HTMLImageElement>();
  private pendingImages = new Map<string, Promise<HTMLImageElement | null>>();
  private svgDocumentCache = new Map<string, Element>();
  private pendingSvgDocuments = new Map<string, Promise<Element | null>>();
  private failedSvgDocuments = new Set<string>();
  private fontFaces: FontFace[] = [];
  engine: any;

  constructor(private readonly networkBackend: NetworkBackend = browserFetchNetworkBackend) {}

  resolveUrl(url: string, baseUrl: string): string {
    if (!url) return url;
    if (url.startsWith('data:')) return url;
    const resolvedHttp = resolveHttpReference(url, baseUrl);
    if (resolvedHttp) return resolvedHttp;
    if (/^https?:\/\//i.test(url)) return url;
    if (url.startsWith('//')) return `${window.location.protocol}${url}`;
    let absoluteBase = baseUrl;
    if (baseUrl.startsWith('/')) {
      absoluteBase = window.location.origin + baseUrl;
    } else if (!/^https?:\/\//.test(baseUrl)) {
      absoluteBase = window.location.origin + '/' + baseUrl.replace(/^\.\//, '');
    }
    try {
      return new URL(url, absoluteBase).href;
    } catch {
      return url;
    }
  }

  /** El RenderEngine inyecta: al asentarse una imagen hay que re-layoutar
   * (el tamaño intrínseco cambió el flujo, como en un navegador real). */
  onImageSettled: (() => void) | null = null;

  /** Carga una imagen; resuelve al terminar (o null si falla). */
  loadImage(url: string): Promise<HTMLImageElement | null> {
    if (this.imageCache.has(url)) {
      return Promise.resolve(this.imageCache.get(url)!);
    }
    if (this.pendingImages.has(url)) {
      return this.pendingImages.get(url)!;
    }
    // A platform without the browser host Image API can still load the rest of
    // a document. Its native image decoder can be added through a future
    // adapter; until then, mark raster images unavailable instead of throwing
    // from a Promise executor and leaving loadDocumentImages rejected.
    if (typeof Image === 'undefined') {
      try { this.onImageSettled?.(); } catch { /* noop */ }
      return Promise.resolve(null);
    }
    const promise = new Promise<HTMLImageElement | null>((resolve) => {
      const finish = (img: HTMLImageElement | null) => {
        this.pendingImages.delete(url);
        // el tamaño intrínseco ya está: el documento debe re-layoutarse
        try { this.onImageSettled?.(); } catch { /* noop */ }
        resolve(img);
      };
      const img = new Image();
      img.onload = () => {
        this.imageCache.set(url, img);
        finish(img);
      };
      img.onerror = () => {
        // reintento sin crossOrigin (servidor sin CORS: la imagen se muestra,
        // aunque contamine el canvas para exportación)
        if ((img as any).__retried) { finish(null); return; }
        (img as any).__retried = true;
        const plain = new Image();
        plain.onload = () => { this.imageCache.set(url, plain); finish(plain); };
        plain.onerror = () => finish(null);
        plain.src = url;
      };
      // cross-origin: pedir CORS para poder exportar el canvas sin taint;
      // mismo origen: no hace falta
      if (/^https?:\/\//i.test(url) && !url.startsWith(window.location.origin)) {
        img.crossOrigin = 'anonymous';
      }
      img.src = url;
    });
    this.pendingImages.set(url, promise);
    return promise;
  }

  getCachedImage(url: string): HTMLImageElement | null {
    return this.imageCache.get(url) ?? null;
  }

  /** Carga el texto de una hoja de estilo. */
  async loadStylesheetText(
    url: string,
    requestContext: { signal?: AbortSignal; initiatorUrl?: string } = {},
  ): Promise<string | null> {
    try {
      const res = await this.networkBackend.request({
        url,
        destination: 'stylesheet',
        initiatorUrl: requestContext.initiatorUrl,
        signal: requestContext.signal,
      });
      if (!networkResponseOk(res)) return null;
      return networkResponseText(res);
    } catch {
      return null;
    }
  }

  /** Carga un archivo SVG (para <img src="*.svg">) y lo parsea. */
  getCachedSvgDocument(url: string): Element | null {
    return this.svgDocumentCache.get(url) ?? null;
  }

  loadSvgDocument(
    url: string,
    requestContext: { signal?: AbortSignal; initiatorUrl?: string } = {},
  ): Promise<Element | null> {
    const cached = this.svgDocumentCache.get(url);
    if (cached) return Promise.resolve(cached);
    const pending = this.pendingSvgDocuments.get(url);
    if (pending) return pending;
    if (this.failedSvgDocuments.has(url)) return Promise.resolve(null);
    let request!: Promise<Element | null>;
    request = (async () => {
      try {
        const res = await this.networkBackend.request({
          url,
          destination: 'svg',
          initiatorUrl: requestContext.initiatorUrl,
          signal: requestContext.signal,
        });
        if (requestContext.signal?.aborted) return null;
        if (!networkResponseOk(res)) {
          this.failedSvgDocuments.add(url);
          return null;
        }
        const text = networkResponseText(res);
        // Buscar el elemento <svg> raíz
        const m = text.match(/<svg[\s\S]*<\/svg>/i);
        const svgText = m ? m[0] : text;
        const frag = HTMLParser.parseFragment(svgText);
        for (const child of frag.childNodes) {
          if (child.nodeType === 1 && (child as Element).tagName === 'svg') {
            this.svgDocumentCache.set(url, child as Element);
            return child as Element;
          }
        }
        this.failedSvgDocuments.add(url);
        return null;
      } catch {
        if (!requestContext.signal?.aborted) this.failedSvgDocuments.add(url);
        return null;
      } finally {
        if (this.pendingSvgDocuments.get(url) === request) this.pendingSvgDocuments.delete(url);
      }
    })();
    this.pendingSvgDocuments.set(url, request);
    return request;
  }

  /** Registra las fuentes @font-face de las hojas y espera su carga. */
  async loadFontFaces(rules: FontFaceRule[], baseUrl: string, onLog?: (msg: string) => void): Promise<void> {
    // Este ResourceLoader puede reutilizarse al navegar entre documentos. Quita
    // sus fuentes anteriores para evitar que una @font-face con igual familia
    // y peso siga seleccionando el archivo viejo.
    for (const face of this.fontFaces) document.fonts.delete(face);
    this.fontFaces = [];
    invalidateTextMetrics();

    const jobs: Promise<void>[] = [];
    for (const rule of rules) {
      if (!rule.sourceUrl && !/\blocal\s*\(/i.test(rule.src)) continue;
      try {
        const src = rule.src.replace(/url\(\s*(?:(['"])(.*?)\1|([^)]*?))\s*\)/gi,
          (_match, quote: string | undefined, quoted: string | undefined, unquoted: string | undefined) => {
            const rawUrl = (quoted ?? unquoted ?? '').trim();
            const url = this.resolveUrl(rawUrl, rule.sourceBaseUrl ?? baseUrl);
            return `url("${url.replace(/["\\]/g, '\\$&')}")`;
          });
        const weight = rule.weight === 'normal' ? '400' : rule.weight === 'bold' ? '700' : rule.weight;
        const descriptors = Object.fromEntries(Object.entries({
          weight, style: rule.style, display: rule.display,
          stretch: rule.stretch, unicodeRange: rule.unicodeRange, variant: rule.variant,
          featureSettings: rule.featureSettings, variationSettings: rule.variationSettings,
          ascentOverride: rule.ascentOverride, descentOverride: rule.descentOverride,
          lineGapOverride: rule.lineGapOverride, sizeAdjust: rule.sizeAdjust,
        }).filter(([, value]) => value !== undefined && value !== '')) as FontFaceDescriptors & Record<string, string>;
        const ff = new FontFace(rule.family, src, descriptors);
        this.fontFaces.push(ff);
        jobs.push(
          ff.load().then(() => {
            document.fonts.add(ff);
          }).catch((err) => {
            onLog?.(`fallo al cargar fuente ${rule.family}: ${err}`);
          }),
        );
      } catch (err: any) {
        onLog?.(`fallo al registrar fuente ${rule.family}: ${err?.message ?? err}`);
      }
    }
    await Promise.all(jobs);
    // FontFace.load() no garantiza que las medidas que el canvas calculó antes
    // de registrar la cara sigan siendo válidas.
    invalidateTextMetrics();
  }

  /** Carga todas las imágenes del documento. */
  async loadDocumentImages(
    doc: Document,
    baseUrl: string,
    requestContext: { signal?: AbortSignal; initiatorUrl?: string } = {},
  ): Promise<boolean> {
    const jobs: Promise<void>[] = [];
    for (const img of doc.getElementsByTagName('img')) {
      const src = img.getAttribute('src');
      if (!src) continue;
      const url = this.resolveUrl(src, baseUrl);
      jobs.push(
        this.loadImage(url).then((loaded) => {
          if (loaded) {
            (img as any)._loadedImage = loaded;
          } else {
            (img as any)._imageFailed = true;
          }
        }),
      );
      // SVG externo: parsear para renderizarlo con el motor propio
      if (/\.svg(\?|$)/i.test(url)) {
        jobs.push(
          this.loadSvgDocument(url, {
            signal: requestContext.signal,
            initiatorUrl: requestContext.initiatorUrl ?? baseUrl,
          }).then((svgDoc) => {
            if (svgDoc) {
              (img as any)._svgDocument = svgDoc;
              // sella la versión: el pintor cachea el rasterizado del SVG
              (img as any)._svgVersion = ++svgVersionSeq;
            }
          }),
        );
      }
    }
    for (const video of doc.getElementsByTagName('video')) {
      const poster = video.getAttribute('poster');
      if (!poster) continue;
      const url = this.resolveUrl(poster, baseUrl);
      jobs.push(this.loadImage(url).then((loaded) => {
        if (loaded) (video as any)._posterImage = loaded;
        else (video as any)._posterFailed = true;
      }));
    }
    // imágenes de fondo y máscaras (background-image/mask-image: url(...))
    const bgUrls = new Set<string>();
    for (const el of [...doc.descendants()]) {
      if (el.nodeType !== 1) continue;
      const cs = (el as Element)._computedStyle;
      if (cs) {
        const queueImageSet = (candidates: ImageSetCandidate[]) => {
          const ordered = orderImageSetImages(candidates, this.engine?.dpr ?? window.devicePixelRatio ?? 1);
          if (ordered.length) jobs.push((async () => {
            for (const candidate of ordered) {
              if (candidate.kind === 'gradient') break;
              const candidateUrl = this.resolveUrl(candidate.url, baseUrl);
              if (await this.loadImage(candidateUrl)) break;
            }
          })());
        };
        const queueImageComponent = (image: BorderImageComponent) => {
          if (image.kind === 'url') bgUrls.add(image.url);
          else if (image.kind === 'image-set') queueImageSet(image.candidates);
        };
        for (const image of cs.backgroundImages ?? []) {
          if (image.type === 'url') bgUrls.add(image.url);
          else if (image.type === 'image-set') queueImageSet(image.candidates);
          else if (image.type === 'cross-fade') {
            for (const input of image.inputs) if (input.weight > 0) queueImageComponent(input.image);
          }
        }
        const maskValue = cs.get('mask-image') ?? 'none';
        for (const layer of splitTopLevel(maskValue, ',')) {
          const imageValue = layer.trim();
          const crossFade = parseBorderImageCrossFade(imageValue);
          if (crossFade) {
            for (const input of crossFade) if (input.weight > 0) queueImageComponent(input.image);
            continue;
          }
          const imageSet = parseImageSet(imageValue);
          if (imageSet) {
            queueImageSet(imageSet);
            continue;
          }
          for (const match of layer.matchAll(/url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]*))\s*\)/gi)) {
            const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
            if (raw && !raw.startsWith('#')) bgUrls.add(raw);
          }
        }
        const borderImageSource = cs.get('border-image-source') ?? 'none';
        const borderImage = parseBorderImageComponent(borderImageSource);
        if (borderImage) queueImageComponent(borderImage);
        const crossFade = parseBorderImageCrossFade(borderImageSource);
        for (const input of crossFade ?? []) if (input.weight > 0) queueImageComponent(input.image);
      }
    }
    for (const raw of bgUrls) {
      const url = this.resolveUrl(raw, baseUrl);
      jobs.push(this.loadImage(url).then(() => undefined));
    }
    await Promise.all(jobs);
    return jobs.length > 0;
  }
}
