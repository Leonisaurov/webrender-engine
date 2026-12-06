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

/** Versión global para invalidar la caché de rasterizado de SVG del pintor. */
let svgVersionSeq = 0;

function httpOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

function hostPageOrigin(): string | null {
  try { return httpOrigin(window.location.href || window.location.origin); }
  catch { return null; }
}

function isDataUrl(value: string): boolean {
  return /^data:/i.test(value);
}

function isAllowedVirtualNetworkUrl(value: string, documentUrl: string): boolean {
  const targetOrigin = httpOrigin(value);
  const virtualOrigin = httpOrigin(documentUrl);
  return targetOrigin !== null && targetOrigin === virtualOrigin;
}

function isAllowedVirtualResourceUrl(value: string, documentUrl: string): boolean {
  return isDataUrl(value) || isAllowedVirtualNetworkUrl(value, documentUrl);
}

function isAllowedVirtualResponseUrl(responseUrl: string, requestedUrl: string, documentUrl: string): boolean {
  if (!responseUrl) return false;
  if (isDataUrl(requestedUrl)) return isDataUrl(responseUrl);
  return isAllowedVirtualNetworkUrl(responseUrl, documentUrl);
}

function isAllowedImageUrl(value: string, documentUrl: string, hostOrigin: string | null): boolean {
  if (isDataUrl(value)) return true;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'blob:') return true;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  } catch {
    // Relative or malformed values must never be handed to the host Image API.
    return false;
  }
  return !needsAnonymousHostImage(value, documentUrl, hostOrigin);
}

/** Only let browser-managed cookies flow when host and virtual origins agree. */
function virtualResourceCredentials(url: string, documentUrl: string, hostOrigin: string | null): RequestCredentials {
  const targetOrigin = httpOrigin(url);
  const virtualOrigin = httpOrigin(documentUrl);
  return targetOrigin && targetOrigin === virtualOrigin && targetOrigin === hostOrigin
    ? 'same-origin'
    : 'omit';
}

function needsAnonymousHostImage(url: string, documentUrl: string, hostOrigin: string | null): boolean {
  const targetOrigin = httpOrigin(url);
  const virtualOrigin = httpOrigin(documentUrl);
  return targetOrigin !== null && targetOrigin === hostOrigin && targetOrigin !== virtualOrigin;
}

export class ResourceLoader {
  private imageCache = new Map<string, HTMLImageElement>();
  private pendingImages = new Map<string, Promise<HTMLImageElement | null>>();
  private svgDocumentCache = new Map<string, Element>();
  private pendingSvgDocuments = new Map<string, Promise<Element | null>>();
  private failedSvgDocuments = new Set<string>();
  private fontFaces: FontFace[] = [];
  engine: any;

  resolveUrl(url: string, baseUrl: string): string {
    if (!url) return url;
    if (isDataUrl(url) || /^[a-z][a-z\d+.-]*:/i.test(url)) return url;
    const documentUrl = String(this.engine?.currentUrl ?? '');
    // Protocol-relative and ordinary relative references need a trustworthy
    // HTTP(S) document base. Never borrow the embedding page's origin for an
    // opaque/about:blank virtual document.
    if (!httpOrigin(documentUrl)) return '';
    try {
      const base = baseUrl && httpOrigin(baseUrl) === httpOrigin(documentUrl)
        ? baseUrl
        : documentUrl;
      return new URL(url, base).href;
    } catch {
      return '';
    }
  }

  /** El RenderEngine inyecta: al asentarse una imagen hay que re-layoutar
   * (el tamaño intrínseco cambió el flujo, como en un navegador real). */
  onImageSettled: (() => void) | null = null;

  /** Carga una imagen; resuelve al terminar (o null si falla). */
  loadImage(url: string): Promise<HTMLImageElement | null> {
    const documentUrl = String(this.engine?.currentUrl ?? '');
    const hostOrigin = hostPageOrigin();
    if (!isAllowedImageUrl(url, documentUrl, hostOrigin)) return Promise.resolve(null);
    if (this.imageCache.has(url)) {
      return Promise.resolve(this.imageCache.get(url)!);
    }
    if (this.pendingImages.has(url)) {
      return this.pendingImages.get(url)!;
    }
    const promise = new Promise<HTMLImageElement | null>((resolve) => {
      const targetOrigin = httpOrigin(url);
      const anonymousRequest = targetOrigin !== null && targetOrigin !== hostOrigin;
      const allowPlainFallback = targetOrigin !== null
        && targetOrigin === hostOrigin
        && targetOrigin === httpOrigin(documentUrl);
      let settled = false;
      const finish = (img: HTMLImageElement | null) => {
        if (settled) return;
        settled = true;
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
        if (anonymousRequest || !allowPlainFallback) {
          // A plain retry can follow redirects with the embedding page's
          // credentials, so keep cross-origin images anonymous on failure.
          finish(null);
          return;
        }
        // reintento sin crossOrigin (servidor sin CORS: la imagen se muestra,
        // aunque contamine el canvas para exportación)
        if ((img as any).__retried) { finish(null); return; }
        (img as any).__retried = true;
        const plain = new Image();
        plain.onload = () => { this.imageCache.set(url, plain); finish(plain); };
        plain.onerror = () => finish(null);
        plain.src = url;
      };
      // Cross-host images use anonymous CORS. A URL that is same-origin with
      // the host app but not the virtual document also takes an anonymous path.
      if (anonymousRequest) {
        img.crossOrigin = 'anonymous';
      }
      img.src = url;
    });
    this.pendingImages.set(url, promise);
    return promise;
  }

  getCachedImage(url: string): HTMLImageElement | null {
    if (!isAllowedImageUrl(url, String(this.engine?.currentUrl ?? ''), hostPageOrigin())) return null;
    return this.imageCache.get(url) ?? null;
  }

  /** Carga el texto de una hoja de estilo. */
  async loadStylesheetText(url: string): Promise<string | null> {
    try {
      const documentUrl = String(this.engine?.currentUrl ?? '');
      if (!isAllowedVirtualResourceUrl(url, documentUrl)) return null;
      const res = await fetch(url, {
        mode: 'cors',
        credentials: virtualResourceCredentials(url, documentUrl, hostPageOrigin()),
        redirect: 'error',
      });
      if (!res.ok || !isAllowedVirtualResponseUrl(res.url, url, documentUrl)) return null;
      return await res.text();
    } catch {
      return null;
    }
  }

  /** Carga un archivo SVG (para <img src="*.svg">) y lo parsea. */
  getCachedSvgDocument(url: string): Element | null {
    if (!isAllowedVirtualResourceUrl(url, String(this.engine?.currentUrl ?? ''))) return null;
    return this.svgDocumentCache.get(url) ?? null;
  }

  loadSvgDocument(url: string): Promise<Element | null> {
    const documentUrl = String(this.engine?.currentUrl ?? '');
    if (!isAllowedVirtualResourceUrl(url, documentUrl)) return Promise.resolve(null);
    const cached = this.svgDocumentCache.get(url);
    if (cached) return Promise.resolve(cached);
    const pending = this.pendingSvgDocuments.get(url);
    if (pending) return pending;
    if (this.failedSvgDocuments.has(url)) return Promise.resolve(null);
    const request = (async () => {
      try {
        const res = await fetch(url, {
          mode: 'cors',
          credentials: virtualResourceCredentials(url, documentUrl, hostPageOrigin()),
          redirect: 'error',
        });
        if (!res.ok || !isAllowedVirtualResponseUrl(res.url, url, documentUrl)) {
          this.failedSvgDocuments.add(url);
          return null;
        }
        const text = await res.text();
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
        this.failedSvgDocuments.add(url);
        return null;
      }
    })();
    this.pendingSvgDocuments.set(url, request);
    void request.then(() => {
      if (this.pendingSvgDocuments.get(url) === request) this.pendingSvgDocuments.delete(url);
    });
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
        const documentUrl = String(this.engine?.currentUrl ?? '');
        let deniedNetworkSource = false;
        const src = rule.src.replace(/url\(\s*(?:(['"])(.*?)\1|([^)]*?))\s*\)/gi,
          (_match, quote: string | undefined, quoted: string | undefined, unquoted: string | undefined) => {
            const rawUrl = (quoted ?? unquoted ?? '').trim();
            const url = this.resolveUrl(rawUrl, rule.sourceBaseUrl ?? baseUrl);
            if (!isAllowedVirtualResourceUrl(url, documentUrl)) {
              deniedNetworkSource = true;
            }
            return `url("${url.replace(/["\\]/g, '\\$&')}")`;
          });
        if (deniedNetworkSource) {
          onLog?.(`fuente bloqueada por origen virtual: ${rule.family}`);
          continue;
        }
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
  async loadDocumentImages(doc: Document, baseUrl: string): Promise<void> {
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
          this.loadSvgDocument(url).then((svgDoc) => {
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
  }
}
