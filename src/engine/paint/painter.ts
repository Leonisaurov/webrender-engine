// Paint Engine — convierte el árbol de cajas en un orden de pintura correcto
// (stacking contexts, z-index, fases CSS) y lo dibuja con Canvas 2D:
// fondos (color/gradientes/imagen), bordes con radios, sombras, texto,
// imágenes (object-fit), SVG, transforms, opacidad, clipping por overflow
// y scrollbars.

import { Element } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { Box, InlineFragment } from '../layout/box';
import { GradientImage, Matrix2D, Color, colorToCss, mixColors, parseLengthValue, resolveLength } from '../css/values';
import { renderSvgElement } from '../svg/svgrender';
import { roundRectPath } from '../svg/svgrender';
import { measureText, fontMetrics, FontStyle } from '../text/metrics';

export interface PaintOptions {
  /** scroll del documento (root scroller) */
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  /** resaltados de devtools */
  highlightElement?: Element | null;
  hoverElement?: Element | null;
  /** elementos fixed se pintan sin scroll */
  showScrollbars?: boolean;
  inspectMode?: boolean;
  /** versión de estilos para las cachés de capas (blur/sombras) */
  styleVersion?: number;
}

interface PaintedRun {
  element: Element;
  font: string;
  letterSpacing: number | null;
  color: string;
  decoration: string;
  text: string;
  x: number;
  y: number;   // baseline
}

export class PaintEngine {
  private ctx: CanvasRenderingContext2D;
  private imageResolver: (url: string) => HTMLImageElement | null;
  private paintedRunsWithStyle: PaintedRun[] = [];
  stats = { boxes: 0, runs: 0, timeMs: 0 };
  /** sondeo: qué cajas pintan sobre un punto dado (debug) */
  probePoint: { x: number; y: number } | null = null;
  /** caché de capas difuminadas (filter: blur) — key uid|w|h|blur|ver */
  private blurLayerCache = new Map<string, HTMLCanvasElement>();
  /** caché de sombras exteriores (offscreen) — key uid|w|h|shadows|ver */
  private shadowCache = new Map<string, HTMLCanvasElement>();
  private paintVersion = 0;
  probeHits: string[] = [];

  constructor(ctx: CanvasRenderingContext2D, imageResolver: (url: string) => HTMLImageElement | null) {
    this.ctx = ctx;
    this.imageResolver = imageResolver;
  }

  /**
   * Pinta el documento completo. Las coordenadas son absolutas del documento;
   * el scroll se aplica como traslación (fixed lo ignora).
   */
  paint(root: Box, opts: PaintOptions) {
    const start = performance.now();
    const ctx = this.ctx;
    const dpr = opts.dpr;
    this.paintVersion = opts.styleVersion ?? 0;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, opts.viewportWidth, opts.viewportHeight);
    // Fondo del canvas: color del html/body si existe
    const htmlStyle = root.element._computedStyle as ComputedStyle;
    const bodyStyle = root.children[0]?.element._computedStyle as ComputedStyle | undefined;
    // Propagación de background: html → canvas; body → html
    let canvasBg: Color | null = null;
    let htmlBgPainted = false;
    const htmlBg = htmlStyle.backgroundColor;
    const bodyBg = bodyStyle?.backgroundColor;
    // Chrome: si html no tiene fondo, se usa el de body para el canvas
    if (htmlBg.a > 0 || (htmlStyle.backgroundImages?.length ?? 0) > 0) {
      canvasBg = htmlBg;
    } else if (bodyBg && bodyBg.a > 0) {
      canvasBg = bodyBg;
      htmlBgPainted = true; // el body no vuelve a pintar su fondo
    }
    if (canvasBg && canvasBg.a > 0) {
      ctx.save();
      ctx.fillStyle = colorToCss(canvasBg);
      ctx.fillRect(0, 0, opts.viewportWidth, opts.viewportHeight);
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, opts.viewportWidth, opts.viewportHeight);
      ctx.restore();
    }

    this.paintedRunsWithStyle = [];
    this.stats.boxes = 0;
    this.stats.runs = 0;

    const paintCtx: PaintCtx = {
      ctx,
      engine: this,
      opts,
      scrollX: -opts.scrollX,
      scrollY: -opts.scrollY,
      transformStack: [],
      skipHtmlBodyBg: htmlBgPainted,
      runCollector: this.paintedRunsWithStyle,
    };
    // límites de pintura (visual overflow) + marcas de fixed: una pasada O(n)
    // antes de pintar permite culling por viewport sin perder hijos escapados
    this.rebuildPaintBounds(root);

    // Contenido con scroll (los fixed se pintan aparte, sin scroll)
    ctx.save();
    ctx.translate(paintCtx.scrollX, paintCtx.scrollY);
    this.paintStackingContext(root, paintCtx, true);
    ctx.restore();

    // fixed con CB = viewport
    for (const fb of (root as any)._rootAbsoluteBoxes ?? []) {
      this.paintStackingContext(fb, paintCtx, false);
    }

    // Highlight de devtools
    if (opts.highlightElement) {
      const box = (opts.highlightElement as any)._primaryBox as Box | undefined;
      if (box) {
        ctx.save();
        ctx.translate(paintCtx.scrollX, paintCtx.scrollY);
        ctx.strokeStyle = 'rgba(150, 80, 255, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(box.x - 0.5, box.y - 0.5, box.width + 1, box.height + 1);
        ctx.setLineDash([]);
        // etiqueta
        const label = `${box.element.tagName.toLowerCase()}${box.element.id ? '#' + box.element.id : ''} ${Math.round(box.width)}×${Math.round(box.height)}`;
        ctx.font = '11px monospace';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(150, 80, 255, 0.9)';
        ctx.fillRect(box.x, box.y - 14, tw + 8, 14);
        ctx.fillStyle = '#fff';
        ctx.fillText(label, box.x + 4, box.y - 3);
        ctx.restore();
      }
    }

    // Scrollbars
    if (opts.showScrollbars) {
      this.paintDocumentScrollbar(root, paintCtx, opts);
    }

    this.stats.timeMs = performance.now() - start;
  }

  private paintDocumentScrollbar(root: Box, pctx: PaintCtx, opts: PaintOptions) {
    const ctx = pctx.ctx;
    // Determinar altura del documento
    let docH = opts.viewportHeight;
    const walk = (b: Box) => {
      docH = Math.max(docH, b.y + b.marginBoxH);
      for (const c of b.children) walk(c);
    };
    if (root.scroll?.contentH) docH = Math.max(docH, root.scroll.contentH);
    else walk(root);
    if (docH > opts.viewportHeight + 1) {
      const barW = 10;
      const x = opts.viewportWidth - barW;
      const trackH = opts.viewportHeight;
      const thumbH = Math.max(30, trackH * opts.viewportHeight / docH);
      const maxScroll = docH - opts.viewportHeight;
      const scrollY = Math.min(Math.max(0, -pctx.scrollY), maxScroll);
      const thumbY = (scrollY / maxScroll) * (trackH - thumbH);
      ctx.save();
      ctx.fillStyle = 'rgba(121, 121, 121, 0.4)';
      roundRectPath(ctx, x + 2, thumbY + 2, barW - 4, thumbH - 4, 3);
      ctx.fill();
      ctx.restore();
    }
  }

  /** Pinta un stacking context completo (fases CSS simplificadas). */
  paintStackingContext(box: Box, pctx: PaintCtx, isRoot: boolean) {
    const ctx = pctx.ctx;
    this.stats.boxes++;
    ctx.save();

    // transform propio (afecta a descendientes)
    if (box.transform) {
      const origin = this.transformOrigin(box);
      ctx.translate(box.x + origin.x, box.y + origin.y);
      ctx.transform(box.transform.a, box.transform.b, box.transform.c, box.transform.d, box.transform.e, box.transform.f);
      ctx.translate(-(box.x + origin.x), -(box.y + origin.y));
    }

    if (box.opacity < 1) {
      ctx.globalAlpha *= box.opacity;
    }

    // 1. fondo y borde del propio box
    if (!pctx.skipHtmlBodyBg || !(box.element.tagName === 'body' || box.element.tagName === 'html')) {
      this.paintBackgroundAndBorders(box, pctx);
    }
    if (this.probePoint) {
      const { x: px, y: py } = this.probePoint;
      if (px >= box.x && px <= box.x + box.width && py >= box.y && py <= box.y + box.height) {
        this.probeHits.push((box.element?.tagName ?? 'anon') + (box.element?.getAttribute('class') ? '.' + box.element.getAttribute('class') : '') + ` [${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}] borderR=[${box.borderRadius.map(r => r[0]).join(',')}]`);
      }
    }

    // contenido reemplazado (img / svg)
    if (box.element.tagName === 'img') {
      this.paintImage(box, pctx);
    } else if (box.element.tagName === 'svg') {
      this.paintSvgInline(box, pctx);
    }

    // 2. clasificar hijos
    const negative: Box[] = [];
    const zAuto: Box[] = [];
    const positive: Array<{ box: Box; z: number }> = [];
    for (const child of box.children) {
      if (child.display === 'none') continue;
      if (child.style.visibility === 'hidden') continue;
      const z = typeof child.zIndex === 'number' ? child.zIndex : 0;
      if (child.zIndex !== 'auto' && z < 0) negative.push(child);
      else if (child.zIndex !== 'auto' && z > 0) positive.push({ box: child, z });
      else zAuto.push(child);
    }

    // 3. negativos primero
    for (const child of negative) {
      this.paintChild(child, pctx);
    }

    // 4. hijos en flujo (incluye inline content y atomics) en orden del árbol
    for (const child of zAuto) {
      this.paintChild(child, pctx);
    }

    // 5. contenido inline propio (fragmentos de texto y marcadores de lista)
    this.paintOwnInlineContent(box, pctx);

    // 6. positivos por z-index
    positive.sort((a, b) => a.z - b.z);
    for (const { box: child } of positive) {
      this.paintChild(child, pctx);
    }

    // scrollbars propios
    if (box.scroll && pctx.opts.showScrollbars) {
      this.paintScrollbarFor(box, pctx);
    }

    ctx.restore();
  }

  /**
   * Pasa O(n) que calcula por caja sus límites de pintura (rect propio
   * transformado ∪ fragmentos ∪ hijos, con overflow:hidden recortando) y si
   * el subárbol contiene fixed. Permite culling por viewport sin perder
   * hijos que escapan del bbox del padre.
   */
  private rebuildPaintBounds(root: Box) {
    const union = (a: { x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number) => {
      const x2 = Math.max(a.x + a.w, x + w);
      const y2 = Math.max(a.y + a.h, y + h);
      a.x = Math.min(a.x, x);
      a.y = Math.min(a.y, y);
      a.w = Math.max(0, x2 - a.x);
      a.h = Math.max(0, y2 - a.y);
    };
    const walk = (box: Box): void => {
      let hx = box.x, hy = box.y, hw = box.width, hh = box.height;
      // propio transform: bbox de las 4 esquinas transformadas
      const t = box.transform;
      if (t) {
        const origin = this.transformOrigin(box);
        const corners = [[0, 0], [box.width, 0], [0, box.height], [box.width, box.height]];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [cx, cy] of corners) {
          const dx = cx - origin.x, dy = cy - origin.y;
          const nx = box.x + origin.x + t.a * dx + t.c * dy + t.e;
          const ny = box.y + origin.y + t.b * dx + t.d * dy + t.f;
          minX = Math.min(minX, nx); minY = Math.min(minY, ny);
          maxX = Math.max(maxX, nx); maxY = Math.max(maxY, ny);
        }
        hx = minX; hy = minY; hw = maxX - minX; hh = maxY - minY;
      }
      const bounds = { x: hx, y: hy, w: hw, h: hh };
      const clips = box.style.overflowX !== 'visible' || box.style.overflowY !== 'visible';
      let hasFixed = box.positioned === 'fixed';
      for (const child of box.children) {
        if (child.style.display === 'none' || child.style.visibility === 'hidden') continue;
        walk(child);
        const cp = (child as any)._paintBounds as { x: number; y: number; w: number; h: number };
        if (child.positioned === 'fixed') {
          // el fixed se ancla al viewport: no contribuye a los límites doc
          hasFixed = true;
          continue;
        }
        if (clips) {
          // recortar la contribución del hijo al padding box del padre
          const bx = box.x + box.borders[3].width, by = box.y + box.borders[0].width;
          const bw = Math.max(0, box.width - box.borders[3].width - box.borders[1].width);
          const bh = Math.max(0, box.height - box.borders[0].width - box.borders[2].width);
          union(bounds, Math.max(cp.x, bx), Math.max(cp.y, by),
            Math.min(cp.w, bx + bw - Math.max(cp.x, bx)), Math.min(cp.h, by + bh - Math.max(cp.y, by)));
        } else {
          union(bounds, cp.x, cp.y, cp.w, cp.h);
        }
        hasFixed = hasFixed || !!(child as any)._subtreeHasFixed;
      }
      // fragmentos de texto propios (nowrap puede desbordar el ancho);
      // extensión vertical de la línea contenedora (f.y es baseline)
      for (const f of box.fragments) {
        const li = box.lineInfos?.[f.lineIndex];
        const top = li ? li.y : f.y - 20;
        const hh = li ? li.height : 30;
        union(bounds, f.x, top, f.width, hh);
      }
      (box as any)._paintBounds = bounds;
      (box as any)._subtreeHasFixed = hasFixed;
    };
    walk(root);
  }

  private paintChild(child: Box, pctx: PaintCtx) {
    if (child.style.display === 'none') return;
    if (child.style.visibility === 'hidden') return;
    // culling por viewport: usa _paintBounds (incluye overflow visual de
    // transforms/fragments). Los fixed se miden en coords de viewport; un
    // subárbol con fixed pegado no se recorta nunca (escapa del scroll).
    {
      const isFixed = child.positioned === 'fixed';
      const pb = (child as any)._paintBounds as { x: number; y: number; w: number; h: number } | undefined;
      let vx = isFixed ? child.x : (pb ? pb.x : child.x) + pctx.scrollX;
      let vy = isFixed ? child.y : (pb ? pb.y : child.y) + pctx.scrollY;
      const vw = isFixed ? child.width : (pb ? pb.w : child.width);
      const vh = isFixed ? child.height : (pb ? pb.h : child.height);
      const M = 160;
      if (vx > pctx.opts.viewportWidth + M || vy > pctx.opts.viewportHeight + M ||
          vx + vw < -M || vy + vh < -M) {
        if (!(child as any)._subtreeHasFixed) return;
      }
    }
    const ctx = pctx.ctx;
    const isFixed = child.positioned === 'fixed';
    ctx.save();
    if (isFixed) {
      // cancelar el scroll (coordenadas de viewport)
      ctx.translate(-pctx.scrollX, -pctx.scrollY);
    }
    if (child.style.overflowY !== 'visible' || child.style.overflowX !== 'visible') {
      // clip por overflow (con radios)
      const radii = child.borderRadius;
      const [rtl, rtr, rbr, rbl] = radii.map(c => c[0]);
      ctx.beginPath();
      roundedRectFull(ctx, child.x, child.y, child.width, child.height, rtl, rtr, rbr, rbl);
      ctx.clip();
    }
    if (child.scroll) {
      // aplicar scroll interno
      ctx.translate(-child.scroll.x, -child.scroll.y);
    }
    this.paintStackingContext(child, pctx, false);
    ctx.restore();
  }

  private isFixedBox(box: Box): boolean {
    return box.positioned === 'fixed';
  }

  private transformOrigin(box: Box): { x: number; y: number } {
    const raw = box.style.get('transform-origin');
    let ox = box.width / 2, oy = box.height / 2;
    if (raw && raw !== '50% 50%') {
      const parts = raw.split(/\s+/);
      const px = (v: string, size: number) => {
        if (v.endsWith('%')) return size * parseFloat(v) / 100;
        return parseFloat(v) || 0;
      };
      if (parts[0]) {
        if (parts[0] === 'left') ox = 0;
        else if (parts[0] === 'right') ox = box.width;
        else if (parts[0] === 'center') ox = box.width / 2;
        else ox = px(parts[0], box.width);
      }
      if (parts[1]) {
        if (parts[1] === 'top') oy = 0;
        else if (parts[1] === 'bottom') oy = box.height;
        else if (parts[1] === 'center') oy = box.height / 2;
        else oy = px(parts[1], box.height);
      }
    }
    return { x: ox, y: oy };
  }

  // -----------------------------------------------------------------------
  // Fondo, borde, sombra
  // -----------------------------------------------------------------------
  private paintBackgroundAndBorders(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const cs = box.style;
    const x = box.x, y = box.y, w = box.width, h = box.height;
    const [rtl, rtr, rbr, rbl] = box.borderRadius.map(c => c[0]);

    if (w <= 0 || h <= 0) return;

    // sombra exterior: se renderiza en un canvas fuera de pantalla para no
    // contaminar el contenido (blur + destination-out solo en el offscreen)
    const shadows = (window as any).__noShadows ? [] : cs.boxShadowList.filter(s => !s.inset);
    if (shadows.length > 0) {
      const margin = 80;
      const ox = Math.floor(x - margin);
      const oy = Math.floor(y - margin);
      const ow = Math.ceil(w + margin * 2);
      const oh = Math.ceil(h + margin * 2);
      if (ow > 0 && oh > 0 && ow < 4000 && oh < 4000) {
        // caché de sombras: la silueta no cambia frame a frame para elementos
        // estáticos (las animaciones de transform son paint-only)
        const shKey = shadows.map(sh => `${sh.x},${sh.y},${sh.blur},${sh.spread},${colorToCss(sh.color)}`).join(';');
        // clave por versión de estilo del PROPIO elemento: otras cascadas (p. ej.
        // un textContent lejano) no invalidan esta silueta
        const elVer = (box.element as any)?._styleVersion ?? 0;
        const cacheKey = `${box.element?.uid ?? 0}|${w}|${h}|${shKey}|${elVer}`;
        let off = this.shadowCache.get(cacheKey);
        if (!off) {
        off = document.createElement('canvas');
        off.width = ow;
        off.height = oh;
        const octx = off.getContext('2d')!;
        for (const sh of shadows) {
          octx.save();
          octx.shadowColor = colorToCss(sh.color);
          octx.shadowBlur = sh.blur;
          octx.shadowOffsetX = sh.x;
          octx.shadowOffsetY = sh.y;
          octx.fillStyle = '#000';
          octx.beginPath();
          roundedRectFull(octx, ox === 0 ? x - ox + sh.spread : sh.spread, sh.spread,
            Math.max(0, w - sh.spread * 2), Math.max(0, h - sh.spread * 2),
            rtl, rtr, rbr, rbl);
          octx.fill();
          octx.restore();
          // recortar el interior (la sombra solo queda fuera del box)
          octx.save();
          octx.globalCompositeOperation = 'destination-out';
          octx.fillStyle = '#000';
          octx.beginPath();
          roundedRectFull(octx, sh.spread, sh.spread, Math.max(0, w - sh.spread * 2), Math.max(0, h - sh.spread * 2), rtl, rtr, rbr, rbl);
          octx.fill();
          octx.restore();
        }
        this.shadowCache.set(cacheKey, off);
        if (this.shadowCache.size > 64) {
          const first = this.shadowCache.keys().next().value;
          if (first !== undefined) this.shadowCache.delete(first);
        }
        }
        ctx.drawImage(off, ox, oy);
      }
    }

    // fondo
    const bgArea = {
      x: x, y: y, w: w, h: h,
      clipX: x, clipY: y, clipW: w, clipH: h,
    };
    const clipRaw = cs.get('background-clip');
    if (clipRaw === 'padding-box') {
      bgArea.clipX = x + box.borders[3].width;
      bgArea.clipY = y + box.borders[0].width;
      bgArea.clipW = w - box.borders[3].width - box.borders[1].width;
      bgArea.clipH = h - box.borders[0].width - box.borders[2].width;
    } else if (clipRaw === 'content-box') {
      bgArea.clipX = box.contentX;
      bgArea.clipY = box.contentY;
      bgArea.clipW = box.contentW;
      bgArea.clipH = box.contentH;
    }

    const hasBg = !(window as any).__noBg && (cs.backgroundColor.a > 0 || (cs.backgroundImages?.length ?? 0) > 0);
    // filter: blur(Npx) — como un navegador: el elemento se pinta en una capa
    // (fondo ya recortado por border-radius), la capa COMPLETA se difumina y
    // se compone; así el recorte duro se convierte en glow sin anillo interior.
    const filterRaw = cs.get('filter');
    const blurMatch = hasBg ? filterRaw?.match(/blur\(([-\d.]+)px\)/) : null;
    const blurPx = blurMatch ? Math.max(0, parseFloat(blurMatch[1])) : 0;
    if (hasBg && blurPx > 0) {
      const pad = Math.ceil(blurPx * 2 + 8);
      const ow = Math.ceil(bgArea.clipW + pad * 2);
      const oh = Math.ceil(bgArea.clipH + pad * 2);
      if (ow > 0 && oh > 0 && ow < 4000 && oh < 4000) {
        // caché de la capa difuminada: el fondo del elemento no cambia frame
        // a frame (las animaciones de transform son paint-only). Clave con
        // versión de estilo del elemento + huella del fondo pintado (color,
        // nº capas, radios) para que cambios de tema/fondo la invaliden.
        const elVer = (box.element as any)?._styleVersion ?? 0;
        const imgs = cs.backgroundImages ?? [];
        const bgFp = `${colorToCss(cs.backgroundColor)}|${imgs.length}|${imgs.map(i => (i as any).type ?? (i as any).url ?? '').join('.')}`;
        const cacheKey = `${box.element?.uid ?? 0}|${ow}|${oh}|${blurPx}|${elVer}|${bgFp}`;
        let off = this.blurLayerCache.get(cacheKey);
        if (!off) {
          off = document.createElement('canvas');
          off.width = ow;
          off.height = oh;
          const octx = off.getContext('2d')!;
          octx.save();
          octx.translate(pad - bgArea.clipX, pad - bgArea.clipY);
          octx.beginPath();
          roundedRectFull(octx, bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH, rtl, rtr, rbr, rbl);
          octx.clip();
          if (cs.backgroundColor.a > 0) {
            octx.fillStyle = colorToCss(cs.backgroundColor);
            octx.fillRect(bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH);
          }
          const imagesB = cs.backgroundImages ?? [];
          const sizesB = cs.backgroundSizeList;
          const repeatsB = cs.backgroundRepeatList;
          for (let i = imagesB.length - 1; i >= 0; i--) {
            const layerSize = sizesB.length > 0 ? sizesB[i % sizesB.length] : 'auto';
            const layerRepeat = repeatsB.length > 0 ? repeatsB[i % repeatsB.length] : 'repeat';
            this.paintBackgroundLayer(box, imagesB[i], bgArea, layerSize, layerRepeat, octx);
          }
          octx.restore();
          // pre-difuminar DENTRO de la caché (el blur por frame es carísimo):
          // off (nítido) → blurred (filter) → la caché guarda `blurred`
          const blurred = document.createElement('canvas');
          blurred.width = ow;
          blurred.height = oh;
          const bctx = blurred.getContext('2d')!;
          try { bctx.filter = `blur(${blurMatch![1]}px)`; } catch { /* no soportado */ }
          bctx.drawImage(off, 0, 0);
          try { bctx.filter = 'none'; } catch { /* noop */ }
          off = blurred;
          this.blurLayerCache.set(cacheKey, off);
          if (this.blurLayerCache.size > 48) {
            const first = this.blurLayerCache.keys().next().value;
            if (first !== undefined) this.blurLayerCache.delete(first);
          }
        }
        ctx.drawImage(off, bgArea.clipX - pad, bgArea.clipY - pad, ow, oh);
      }
    } else if (hasBg) {
      ctx.save();
      ctx.beginPath();
      roundedRectFull(ctx, bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH, rtl, rtr, rbr, rbl);
      ctx.clip();
      if (cs.backgroundColor.a > 0) {
        ctx.fillStyle = colorToCss(cs.backgroundColor);
        ctx.fillRect(bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH);
      }
      // imágenes de fondo por capa (gradientes/urls) con size/repeat/position propios
      const images = cs.backgroundImages ?? [];
      const sizes = cs.backgroundSizeList;
      const repeats = cs.backgroundRepeatList;
      for (let i = images.length - 1; i >= 0; i--) {
        const image = images[i];
        const layerSize = sizes.length > 0 ? sizes[i % sizes.length] : 'auto';
        const layerRepeat = repeats.length > 0 ? repeats[i % repeats.length] : 'repeat';
        this.paintBackgroundLayer(box, image, bgArea, layerSize, layerRepeat, ctx);
      }
      ctx.restore();
    }

    // borde
    this.paintBorders(box, pctx);
  }

  /**
   * Pinta una capa de background con su propio size/repeat.
   * size: 'auto' | 'cover' | 'contain' | '<w> <h>' (longitudes/%)
   * repeat: 'repeat' | 'no-repeat' | 'repeat-x' | 'repeat-y'
   */
  private paintBackgroundLayer(box: Box, image: GradientImage | { type: 'url'; url: string }, area: { clipX: number; clipY: number; clipW: number; clipH: number }, sizeRaw: string, repeat: string, ctx: CanvasRenderingContext2D) {
    // tamaño del "tile" (región en la que se dibuja la imagen una vez)
    let tileW = area.clipW;
    let tileH = area.clipH;
    const s = (sizeRaw || 'auto').trim().toLowerCase();
    if (s === 'cover' || s === 'contain') {
      // para gradientes cover/contain equivalen al área completa
      tileW = area.clipW;
      tileH = area.clipH;
    } else if (s !== 'auto' && /^([\d.]+(px|%|em|rem|vw|vh)?\s*){1,2}$/.test(s)) {
      const parts = s.split(/\s+/);
      const one = (v: string, basis: number, def: number) => {
        if (v === 'auto' || v === undefined) return def;
        if (v.endsWith('%')) return basis * parseFloat(v) / 100;
        const len = parseLengthSafe(v, box.style);
        return len > 0 ? len : def;
      };
      tileW = Math.max(1, one(parts[0], area.clipW, area.clipW));
      tileH = Math.max(1, parts[1] ? one(parts[1], area.clipH, tileW) : tileW);
    }

    const paintTile = (ox: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number) => {
      if (image.type === 'linear') {
        const g = this.createLinearGradient(ox, image as any, x0, y0, w, h) as CanvasGradient | null;
        if (g) { ox.fillStyle = g; ox.fillRect(x0, y0, w, h); }
      } else if (image.type === 'radial') {
        const g = this.createRadialGradient(ox, image as any, x0, y0, w, h) as CanvasGradient | null;
        if (g) { ox.fillStyle = g; ox.fillRect(x0, y0, w, h); }
      } else {
        const img = this.imageResolver(image.url);
        if (img && img.complete && img.naturalWidth > 0) {
          // ratio natural: cubrir el tile sin deformar (approx cover)
          const ir = img.naturalWidth / img.naturalHeight;
          const tr = w / h;
          let dw = w, dh = h, dx = 0, dy = 0;
          if (ir > tr) { dh = h; dw = h * ir; dx = (w - dw) / 2; }
          else { dw = w; dh = w / ir; dy = (h - dh) / 2; }
          ox.drawImage(img, x0 + dx, y0 + dy, dw, dh);
        }
      }
    };

    const wholeTile = tileW >= area.clipW - 0.5 && tileH >= area.clipH - 0.5;
    if (wholeTile) {
      paintTile(ctx, area.clipX, area.clipY, area.clipW, area.clipH);
      return;
    }
    // tiling con pattern
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.ceil(tileW));
    off.height = Math.max(1, Math.ceil(tileH));
    const octx = off.getContext('2d')!;
    paintTile(octx, 0, 0, off.width, off.height);
    const mode = repeat === 'repeat-x' ? 'repeat-x' : repeat === 'repeat-y' ? 'repeat-y' : repeat === 'no-repeat' ? 'no-repeat' : 'repeat';
    const pattern = ctx.createPattern(off, mode);
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(area.clipX, area.clipY, area.clipW, area.clipH);
    }
  }

  private createLinearGradient(ctx: CanvasRenderingContext2D, grad: { angle: number; stops: Array<{ color: Color; pos: number }> }, x: number, y: number, w: number, h: number): CanvasGradient | null {
    const angle = grad.angle * Math.PI / 180;
    // línea de gradiente que cubre el área
    const cx = x + w / 2;
    const cy = y + h / 2;
    const len = Math.abs(w * Math.sin(angle)) + Math.abs(h * Math.cos(angle));
    const dx = Math.sin(angle) * len / 2;
    const dy = -Math.cos(angle) * len / 2;
    const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    for (const stop of grad.stops) {
      g.addColorStop(Math.max(0, Math.min(1, stop.pos ?? 0)), colorToCss(stop.color));
    }
    if (grad.stops.length === 1) {
      g.addColorStop(1, colorToCss(grad.stops[0].color));
    }
    return g;
  }

  private createRadialGradient(ctx: CanvasRenderingContext2D, grad: { shape: string; size: string; posX: number; posY: number; stops: Array<{ color: Color; pos: number }> }, x: number, y: number, w: number, h: number): CanvasGradient | null {
    const cx = x + w * grad.posX / 100;
    const cy = y + h * grad.posY / 100;
    let r: number;
    switch (grad.size) {
      case 'closest-side': r = Math.min(cx - x, y + h - cy, cx - x, x + w - cx); break;
      case 'farthest-side': r = Math.max(cx - x, y + h - cy, cx - x, x + w - cx); break;
      case 'closest-corner': r = Math.sqrt(Math.pow(Math.min(cx - x, x + w - cx), 2) + Math.pow(Math.min(cy - y, y + h - cy), 2)); break;
      case 'farthest-corner': default: r = Math.sqrt(Math.pow(Math.max(cx - x, x + w - cx), 2) + Math.pow(Math.max(cy - y, y + h - cy), 2)); break;
    }
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(0.01, r));
    for (const stop of grad.stops) {
      g.addColorStop(Math.max(0, Math.min(1, stop.pos ?? 0)), colorToCss(stop.color));
    }
    return g;
  }

  private paintBorders(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const { x, y, width: w, height: h } = box;
    const [top, right, bottom, left] = box.borders;
    if ((window as any).__noBorders || top.width <= 0 && right.width <= 0 && bottom.width <= 0 && left.width <= 0) return;
    const [rtl, rtr, rbr, rbl] = box.borderRadius.map(c => c[0]);
    const hasRadius = rtl > 0 || rtr > 0 || rbr > 0 || rbl > 0;

    if (!hasRadius) {
      // 4 trapecios
      const edges: Array<{ o: typeof top; path: Array<[number, number]> }> = [
        { o: top, path: [[x, y], [x + w, y], [x + w - right.width, y + top.width], [x + left.width, y + top.width]] },
        { o: right, path: [[x + w, y], [x + w, y + h], [x + w - right.width, y + h - bottom.width], [x + w - right.width, y + top.width]] },
        { o: bottom, path: [[x, y + h], [x + w, y + h], [x + w - right.width, y + h - bottom.width], [x + left.width, y + h - bottom.width]] },
        { o: left, path: [[x, y], [x, y + h], [x + left.width, y + h - bottom.width], [x + left.width, y + top.width]] },
      ];
      for (const e of edges) {
        if (e.o.width <= 0 || e.o.style === 'none') continue;
        ctx.save();
        ctx.fillStyle = colorToCss(e.o.color);
        ctx.beginPath();
        ctx.moveTo(e.path[0][0], e.path[0][1]);
        for (let i = 1; i < e.path.length; i++) ctx.lineTo(e.path[i][0], e.path[i][1]);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      return;
    }

    // con radios: trazo 4 arcos como path único (aprox: stroke de cada lado)
    const sides: Array<{ e: typeof top; x1: number; y1: number; x2: number; y2: number }> = [
      { e: top, x1: x + rtl, y1: y, x2: x + w - rtr, y2: y },
      { e: right, x1: x + w, y1: y + rtr, x2: x + w, y2: y + h - rbr },
      { e: bottom, x1: x + w - rbr, y1: y + h, x2: x + rbl, y2: y + h },
      { e: left, x1: x, y1: y + h - rbl, x2: x, y2: y + rtl },
    ];
    // regla CSS: los radios se reducen si exceden la mitad del tamaño del box
    const clampR = (r: number) => Math.max(0, Math.min(r, w / 2, h / 2));
    const crtl = clampR(rtl), crtr = clampR(rtr), crbr = clampR(rbr), crbl = clampR(rbl);
    const sides2: Array<{ e: typeof top; x1: number; y1: number; x2: number; y2: number }> = [
      { e: top, x1: x + crtl, y1: y, x2: x + w - crtr, y2: y },
      { e: right, x1: x + w, y1: y + crtr, x2: x + w, y2: y + h - crbr },
      { e: bottom, x1: x + w - crbr, y1: y + h, x2: x + crbl, y2: y + h },
      { e: left, x1: x, y1: y + h - crbl, x2: x, y2: y + crtl },
    ];
    ctx.save();
    for (const s of sides2) {
      if (s.e.width <= 0 || s.e.style === 'none') continue;
      ctx.strokeStyle = colorToCss(s.e.color);
      ctx.lineWidth = s.e.width;
      if (s.e.style === 'dashed') ctx.setLineDash([s.e.width * 3, s.e.width * 3]);
      else if (s.e.style === 'dotted') ctx.setLineDash([s.e.width, s.e.width]);
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // esquinas con radio
    const corners: Array<{ cx: number; cy: number; r: number; e: typeof top; a0: number; a1: number }> = [
      { cx: x + crtl, cy: y + crtl, r: crtl, e: top, a0: Math.PI, a1: Math.PI * 1.5 },
      { cx: x + w - crtr, cy: y + crtr, r: crtr, e: right, a0: Math.PI * 1.5, a1: 0 },
      { cx: x + w - crbr, cy: y + h - crbr, r: crbr, e: bottom, a0: 0, a1: Math.PI * 0.5 },
      { cx: x + crbl, cy: y + h - crbl, r: crbl, e: left, a0: Math.PI * 0.5, a1: Math.PI },
    ];
    for (const c of corners) {
      if (c.r <= 0 || c.e.width <= 0 || c.e.style === 'none') continue;
      ctx.strokeStyle = colorToCss(c.e.color);
      ctx.lineWidth = c.e.width;
      ctx.beginPath();
      ctx.arc(c.cx, c.cy, c.r, c.a0, c.a1);
      ctx.stroke();
    }
    ctx.restore();
  }

  // -----------------------------------------------------------------------
  // Contenido inline propio: texto y marcadores
  // -----------------------------------------------------------------------
  private paintOwnInlineContent(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    // fragmentos de texto del propio box
    for (const frag of box.fragments) {
      this.paintFragment(frag, pctx);
    }
    // marcador de lista
    if (box.listMarker) {
      const cs = box.style;
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSizePx}px ${cs.fontFamilyList.join(', ')}`;
      ctx.save();
      ctx.font = font;
      ctx.fillStyle = colorToCss(cs.color);
      ctx.fillText(box.listMarker.text, box.listMarker.x, box.listMarker.y);
      ctx.restore();
      this.stats.runs++;
    }
    // valores de inputs / placeholders
    if (box.element.tagName === 'input' || box.element.tagName === 'textarea') {
      this.paintFormControl(box, pctx);
    }
    // checkbox / radio
    if (box.element.tagName === 'input' && (box.element.type === 'checkbox' || box.element.type === 'radio')) {
      this.paintCheckboxRadio(box, pctx);
    }
    // texto alt de imágenes rotas
    if (box.element.tagName === 'img' && box.element._imageFailed) {
      const cs = box.style;
      ctx.save();
      ctx.font = `${cs.fontSizePx}px ${cs.fontFamilyList.join(', ')}`;
      ctx.fillStyle = '#888';
      ctx.fillText(box.element.getAttribute('alt') ?? '', box.contentX, box.contentY + cs.fontSizePx);
      ctx.strokeStyle = '#ccc';
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      ctx.restore();
    }
  }

  private paintFormControl(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const el = box.element;
    const cs = box.style;
    const isTextarea = el.tagName === 'textarea';
    const value = el.value ?? '';
    const hasFocus = el._state.focus;
    const placeholder = el.getAttribute('placeholder');
    ctx.save();
    // contenido de texto del control
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSizePx}px ${cs.fontFamilyList.join(', ')}`;
    ctx.font = font;
    const textY = box.contentY + cs.fontSizePx * 1.05 + (isTextarea ? 0 : (box.contentH - cs.fontSizePx * 1.2) / 2 - 1);
    if (value) {
      ctx.fillStyle = el.disabled ? '#999' : colorToCss(cs.color);
      // textarea: multilínea
      if (isTextarea) {
        const lines = value.split('\n');
        let yy = box.contentY + cs.fontSizePx * 1.2;
        for (const line of lines) {
          ctx.fillText(line, box.contentX + 2, yy);
          yy += cs.lineHeight ?? cs.fontSizePx * 1.2;
        }
      } else {
        ctx.fillText(value, box.contentX + 2, textY);
        // caret
        if (hasFocus) {
          const before = value.slice(0, (el as any)._caret ?? value.length);
          const cw = ctx.measureText(before).width;
          const blink = (Date.now() / 500) % 2 < 1;
          if (blink) {
            ctx.fillStyle = colorToCss(cs.color);
            ctx.fillRect(box.contentX + 2 + cw, textY - cs.fontSizePx, 1.5, cs.fontSizePx * 1.25);
          }
        }
      }
    } else if (placeholder) {
      ctx.fillStyle = '#757575';
      ctx.fillText(placeholder, box.contentX + 2, textY);
    }
    // borde de focus
    if (hasFocus) {
      ctx.strokeStyle = 'rgb(0, 95, 204)';
      ctx.lineWidth = 2;
      ctx.strokeRect(box.x + 1, box.y + 1, box.width - 2, box.height - 2);
    }
    ctx.restore();
    this.stats.runs++;
  }

  private paintCheckboxRadio(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const el = box.element;
    const isRadio = el.type === 'radio';
    const size = Math.min(box.width, box.height);
    if (!(size > 3)) return; // control sin tamaño aún
    const cx = box.x + size / 2;
    const cy = box.y + size / 2;
    ctx.save();
    ctx.strokeStyle = 'rgb(118, 118, 118)';
    ctx.fillStyle = '#fff';
    ctx.lineWidth = 1;
    if (isRadio) {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(0.5, size / 2 - 1), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (el.checked) {
        ctx.fillStyle = 'rgb(0, 95, 204)';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0.5, size / 2 - 4), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.beginPath();
      roundRectPath(ctx, box.x + 1, box.y + 1, size - 2, size - 2, 2);
      ctx.fill();
      ctx.stroke();
      if (el.checked) {
        ctx.strokeStyle = 'rgb(0, 95, 204)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.22, cy);
        ctx.lineTo(cx - size * 0.05, cy + size * 0.18);
        ctx.lineTo(cx + size * 0.24, cy - size * 0.15);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private paintFragment(frag: InlineFragment, pctx: PaintCtx) {
    if ((window as any).__noText) return;
    const ctx = pctx.ctx;
    const el = frag.element;
    const cs = el._computedStyle as ComputedStyle;
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSizePx}px ${frag.font}`;
    ctx.save();
    ctx.font = font;
    // background-clip: text (p.ej. texto con gradiente)
    const clipText = cs.get('background-clip') === 'text' || cs.get('-webkit-background-clip') === 'text';
    const bgImages = cs.backgroundImages ?? [];
    if (clipText && bgImages.length > 0 && (cs.color as any).a === 0) {
      const first = bgImages[0];
      let fill: string | CanvasGradient | null = null;
      if (first.type === 'linear') {
        fill = this.createLinearGradient(ctx, first as any, frag.x, frag.y - cs.fontSizePx, frag.width, cs.fontSizePx * 1.2) as any;
      } else if (first.type === 'radial') {
        fill = this.createRadialGradient(ctx, first as any, frag.x, frag.y - cs.fontSizePx, frag.width, cs.fontSizePx * 1.2) as any;
      } else {
        const img = this.imageResolver((first as any).url);
        if (img && img.complete) fill = colorToCss(cs.color);
      }
      ctx.fillStyle = (fill as any) ?? colorToCss(cs.color);
    } else {
      ctx.fillStyle = colorToCss(cs.color);
    }
    if (frag.letterSpacing !== null && 'letterSpacing' in ctx) {
      (ctx as any).letterSpacing = `${frag.letterSpacing}px`;
    }
    ctx.fillText(frag.text, frag.x, frag.y);
    if (frag.letterSpacing !== null && 'letterSpacing' in ctx) {
      (ctx as any).letterSpacing = '0px';
    }
    // decoraciones
    if (frag.decoration && frag.decoration !== 'none') {
      const fm = fontMetrics({ family: frag.font, size: cs.fontSizePx, weight: cs.fontWeight, style: cs.fontStyle, letterSpacing: frag.letterSpacing });
      const deco = frag.decoration;
      const startY = frag.y;
      if (deco.includes('underline')) {
        ctx.fillStyle = colorToCss(cs.color);
        ctx.fillRect(frag.x, startY + fm.descent - 1, frag.width, Math.max(1, cs.fontSizePx / 16));
      }
      if (deco.includes('line-through')) {
        ctx.fillStyle = colorToCss(cs.color);
        ctx.fillRect(frag.x, startY - cs.fontSizePx * 0.28, frag.width, Math.max(1, cs.fontSizePx / 16));
      }
    }
    // text-shadow
    const shadows = cs.textShadowList;
    if (shadows.length > 0) {
      // repintar con sombra: pintar primero la sombra (aprox)
      ctx.shadowColor = colorToCss(shadows[0].color);
      ctx.shadowBlur = shadows[0].blur;
      ctx.shadowOffsetX = shadows[0].x;
      ctx.shadowOffsetY = shadows[0].y;
      ctx.fillStyle = colorToCss(cs.color);
      ctx.fillText(frag.text, frag.x, frag.y);
    }
    ctx.restore();
    this.stats.runs++;
    // registrar run para el sistema de eventos (hit testing de texto)
  }

  // -----------------------------------------------------------------------
  // SVG de <svg> inline
  // -----------------------------------------------------------------------
  paintSvgInline(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const el = box.element;
    if (!el._svgTree && el.children.length === 0) return;
    ctx.save();
    // clip con radios
    const [rtl, rtr, rbr, rbl] = box.borderRadius.map(c => c[0]);
    if (rtl > 0 || rtr > 0 || rbr > 0 || rbl > 0) {
      ctx.beginPath();
      roundedRectFull(ctx, box.x, box.y, box.width, box.height, rtl, rtr, rbr, rbl);
      ctx.clip();
    }
    renderSvgElement(el, ctx, box.contentX, box.contentY, box.contentW, box.contentH);
    ctx.restore();
  }

  // -----------------------------------------------------------------------
  // Imágenes (replaced)
  // -----------------------------------------------------------------------
  paintImage(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const el = box.element;
    // SVG externo
    const svgDoc = (el as any)._svgDocument as Element | null;
    if (svgDoc) {
      ctx.save();
      const [rtl, rtr, rbr, rbl] = box.borderRadius.map(c => c[0]);
      if (rtl > 0 || rtr > 0 || rbr > 0 || rbl > 0) {
        ctx.beginPath();
        roundedRectFull(ctx, box.x, box.y, box.width, box.height, rtl, rtr, rbr, rbl);
        ctx.clip();
      }
      renderSvgElement(svgDoc, ctx, box.contentX, box.contentY, box.contentW, box.contentH);
      ctx.restore();
      return;
    }
    const img = el._loadedImage as HTMLImageElement | null;
    if (!img || !img.complete || img.naturalWidth === 0) return;
    const fit = box.style.get('object-fit') || 'fill';
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const cw = box.contentW, ch = box.contentH;
    let dx = box.contentX, dy = box.contentY, dw = cw, dh = ch;
    if (fit === 'cover' || fit === 'contain' || fit === 'scale-down') {
      const scaleCover = Math.max(cw / iw, ch / ih);
      const scaleContain = Math.min(cw / iw, ch / ih);
      let scale = fit === 'cover' ? scaleCover : scaleContain;
      if (fit === 'scale-down') scale = Math.min(1, scaleContain);
      dw = iw * scale;
      dh = ih * scale;
      dx += (cw - dw) / 2;
      dy += (ch - dh) / 2;
    }
    ctx.save();
    const [rtl, rtr, rbr, rbl] = box.borderRadius.map(c => c[0]);
    if (rtl > 0 || rtr > 0 || rbr > 0 || rbl > 0) {
      ctx.beginPath();
      roundedRectFull(ctx, box.x, box.y, box.width, box.height, rtl, rtr, rbr, rbl);
      ctx.clip();
    }
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  private paintScrollbarFor(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const scroll = box.scroll!;
    const barW = 10;
    // vertical
    if (scroll.enabledY && scroll.contentH > box.contentH + 1) {
      const maxScroll = scroll.contentH - box.contentH;
      const scrollY = Math.min(Math.max(0, scroll.y), maxScroll);
      const trackTop = box.paddingBoxY + 2;
      const trackH = box.paddingBoxH - 4;
      const thumbH = Math.max(30, trackH * box.contentH / scroll.contentH);
      const thumbY = trackTop + (scrollY / maxScroll) * (trackH - thumbH);
      ctx.save();
      ctx.fillStyle = 'rgba(121, 121, 121, 0.4)';
      roundRectPath(ctx, box.x + box.width - barW - 1, thumbY, barW - 3, thumbH, 3);
      ctx.fill();
      ctx.restore();
    }
    // horizontal
    if (scroll.enabledX && scroll.contentW > box.contentW + 1) {
      const maxScroll = scroll.contentW - box.contentW;
      const scrollX = Math.min(Math.max(0, scroll.x), maxScroll);
      const trackLeft = box.paddingBoxX + 2;
      const trackW = box.paddingBoxW - 4;
      const thumbW = Math.max(30, trackW * box.contentW / scroll.contentW);
      const thumbX = trackLeft + (scrollX / maxScroll) * (trackW - thumbW);
      ctx.save();
      ctx.fillStyle = 'rgba(121, 121, 121, 0.4)';
      roundRectPath(ctx, thumbX, box.y + box.height - barW - 1, thumbW, barW - 3, 3);
      ctx.fill();
      ctx.restore();
    }
  }
}

interface PaintCtx {
  ctx: CanvasRenderingContext2D;
  engine: PaintEngine;
  opts: PaintOptions;
  scrollX: number;
  scrollY: number;
  transformStack: Matrix2D[];
  skipHtmlBodyBg: boolean;
  runCollector: PaintedRun[];
}

function parseLengthSafe(v: string, cs: ComputedStyle): number {
  try {
    const node = parseLengthValue(v);
    if (!node) return 0;
    const px = resolveLength(node, {
      fontSize: cs.fontSizePx, rootFontSize: cs.rootFontSizeRef ?? 16,
      viewportW: 1440, viewportH: 900, containerW: 0, containerH: 0,
    }, 'x');
    return px ?? 0;
  } catch {
    return 0;
  }
}

function roundedRectFull(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rtl: number, rtr: number, rbr: number, rbl: number) {
  // clamp de radios (regla CSS)
  const total = rtl + rtr;
  if (total > w) { const f = w / total; rtl *= f; rtr *= f; }
  const total2 = rbr + rbl;
  if (total2 > w) { const f = w / total2; rbr *= f; rbl *= f; }
  const total3 = rtl + rbl;
  if (total3 > h) { const f = h / total3; rtl *= f; rbl *= f; }
  const total4 = rtr + rbr;
  if (total4 > h) { const f = h / total4; rtr *= f; rbr *= f; }
  ctx.moveTo(x + rtl, y);
  ctx.lineTo(x + w - rtr, y);
  if (rtr > 0) ctx.arcTo(x + w, y, x + w, y + rtr, rtr);
  ctx.lineTo(x + w, y + h - rbr);
  if (rbr > 0) ctx.arcTo(x + w, y + h, x + w - rbr, y + h, rbr);
  ctx.lineTo(x + rbl, y + h);
  if (rbl > 0) ctx.arcTo(x, y + h, x, y + h - rbl, rbl);
  ctx.lineTo(x, y + rtl);
  if (rtl > 0) ctx.arcTo(x, y, x + rtl, y, rtl);
  ctx.closePath();
}

void mixColors;
void measureText;
