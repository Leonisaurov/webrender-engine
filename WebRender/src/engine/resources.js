export class ResourceManager {
  constructor(baseURL, onError = () => {}) {
    this.baseURL = new URL(baseURL, location?.href || 'http://localhost/');
    this.onError = onError;
    this.images = new Map();
    this.pending = new Set();
    this.fontsLoaded = new Set();
  }

  resolve(url) {
    try { return new URL(String(url), this.baseURL).href; }
    catch { return String(url); }
  }

  async loadImages(elements) {
    const jobs = [];
    for (const element of elements) {
      const src = element.getAttribute('src');
      if (!src || this.images.has(src)) continue;
      const absolute = this.resolve(src);
      if (this.images.has(absolute)) { this.images.set(src, this.images.get(absolute)); continue; }
      jobs.push(this.loadImage(src, absolute));
    }
    await Promise.allSettled(jobs);
  }

  loadImage(src, absolute = this.resolve(src)) {
    if (this.images.has(src)) return Promise.resolve(this.images.get(src));
    if (this.pending.has(absolute)) return Promise.resolve(null);
    this.pending.add(absolute);
    return new Promise((resolve) => {
      const image = new Image();
      if (/^https?:/.test(absolute) && !absolute.startsWith(location.origin)) image.crossOrigin = 'anonymous';
      image.onload = async () => {
        try { await image.decode(); } catch { /* Canvas can still use a decoded onload image. */ }
        this.images.set(src, image);
        this.images.set(absolute, image);
        this.pending.delete(absolute);
        resolve(image);
      };
      image.onerror = () => {
        this.images.set(src, null);
        this.pending.delete(absolute);
        this.onError('resource', `No se pudo cargar la imagen: ${absolute}`);
        resolve(null);
      };
      image.src = absolute;
    });
  }

  async loadFonts(fontFaces) {
    if (!globalThis.FontFace) return;
    const jobs = [];
    for (const face of fontFaces) {
      const declarations = Object.fromEntries(face.declarations.map((declaration) => [declaration.property, declaration.value]));
      const family = String(declarations['font-family'] || '').replace(/^['"]|['"]$/g, '');
      const src = declarations.src;
      if (!family || !src || this.fontsLoaded.has(family)) continue;
      const url = /url\(['"]?([^'")]+)['"]?\)/.exec(src)?.[1];
      if (!url) continue;
      this.fontsLoaded.add(family);
      jobs.push((async () => {
        try {
          const font = new FontFace(family, `url("${this.resolve(url)}")`, {
            style: declarations['font-style'] || 'normal',
            weight: declarations['font-weight'] || '400',
          });
          await font.load();
          document.fonts.add(font);
        } catch (error) {
          this.fontsLoaded.delete(family);
          this.onError('resource', `No se pudo cargar la fuente ${family}: ${error.message}`);
        }
      })());
    }
    await Promise.allSettled(jobs);
  }

  async fetchText(url, options = {}) {
    const absolute = this.resolve(url);
    const response = await fetch(absolute, { credentials: 'omit', ...options });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const text = await response.text();
    if (text.length > 4 * 1024 * 1024) throw new Error('El recurso supera el límite de 4 MiB');
    return text;
  }

  async loadStylesheets(styleEngine, elements) {
    const jobs = [];
    for (const element of elements) {
      if (!(element.getAttribute('rel') || '').toLowerCase().includes('stylesheet')) continue;
      const href = element.getAttribute('href');
      if (!href || element._loaded) continue;
      element._loaded = true;
      jobs.push((async () => {
        try {
          const css = await this.fetchText(href);
          styleEngine.addStylesheet(element, css, href);
        } catch (error) {
          element._failed = true;
          this.onError('resource', `No se pudo cargar la hoja de estilo ${href}: ${error.message}`);
        }
      })());
    }
    await Promise.allSettled(jobs);
  }
}
