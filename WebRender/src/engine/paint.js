import { colorToCSS, interpolateColor, parseColor, parseLength, parseNumber, parseOpacity, parseTransform, splitTopLevel, transformToMatrix } from './css/values.js';
import { paintedRect } from './layout.js';
import { parseFragment } from './dom.js';
import { TextMeasurer } from './text.js';

export class PaintEngine {
  constructor(context, resources = null) {
    this.context = context;
    this.resources = resources;
    this.text = new TextMeasurer(context);
    this.viewport = { width: 0, height: 0 };
    this.scrollX = 0;
    this.scrollY = 0;
  }

  render(layout, time = performance.now()) {
    const ctx = this.context;
    this.layout = layout;
    this.viewport = layout.viewport;
    this.scrollX = layout.scrollX || 0;
    this.scrollY = layout.scrollY || 0;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const dpr = layout.dpr || 1;
    ctx.scale(dpr, dpr);
    ctx.translate(-this.scrollX, -this.scrollY);
    if (layout.rootBox) this.paintBox(layout.rootBox, { x: 0, y: 0 }, time, 1);
    ctx.restore();
  }

  paintBox(box, parentOffset, time, inheritedOpacity) {
    if (!box || box.style.display === 'none' || box.style.visibility === 'hidden') return;
    const ctx = this.context;
    const style = box.style;
    const rect = paintedRect(box, this.layout);
    let drawX = rect.x + parentOffset.x;
    let drawY = rect.y + parentOffset.y;
    let childOffsetX = parentOffset.x;
    let childOffsetY = parentOffset.y;
    if (box.style.position === 'sticky' || box.style.position === 'fixed') {
      childOffsetX += rect.x - box.x;
      childOffsetY += rect.y - box.y;
      drawX = rect.x + parentOffset.x;
      drawY = rect.y + parentOffset.y;
    }
    box._visualRect = { x: drawX, y: drawY, width: rect.width, height: rect.height };

    const opacity = inheritedOpacity * parseOpacity(style.opacity, 1);
    if (opacity <= 0) return;
    ctx.save();
    ctx.globalAlpha = opacity;
    if (box.element?.localName === 'dialog' && box.element.hasAttribute('open')) {
      ctx.fillStyle = 'rgba(8, 15, 35, 0.66)';
      ctx.fillRect(this.scrollX, this.scrollY, this.viewport.width, this.viewport.height);
    }
    const transform = resolveTransform(style.transform, box, this.layout);
    if (transform !== 'none') {
      const [a, b, c, d, e, f] = transformToMatrix(parseTransform(transform));
      const originX = drawX + box.borderBoxWidth / 2;
      const originY = drawY + box.borderBoxHeight / 2;
      ctx.transform(1, 0, 0, 1, originX, originY);
      ctx.transform(a, b, c, d, e, f);
      ctx.transform(1, 0, 0, 1, -originX, -originY);
    }

    this.paintBackground(box, drawX, drawY);
    this.paintBorders(box, drawX, drawY);
    this.paintOutline(box, drawX, drawY);

    const overflow = style.overflow;
    const clip = overflow === 'hidden' || overflow === 'clip' || overflow === 'auto' || overflow === 'scroll' || style['overflow-x'] === 'hidden' || style['overflow-y'] === 'hidden';
    if (clip) {
      ctx.save();
      roundedRectPath(ctx, drawX, drawY, box.borderBoxWidth, box.borderBoxHeight, box.radius);
      ctx.clip();
    }

    if (box.element) this.paintContent(box, drawX, drawY, time);
    const children = [...box.children].sort(comparePaintOrder);
    for (const child of children) this.paintBox(child, { x: childOffsetX, y: childOffsetY }, time, opacity);

    if (clip) ctx.restore();
    ctx.restore();
  }

  paintBackground(box, x, y) {
    const ctx = this.context;
    const style = box.style;
    const color = style['background-color'];
    const resolved = color === 'currentcolor' ? style.color : color;
    const rgba = parseColor(resolved);
    const hasGradient = style['background-image'] && style['background-image'] !== 'none';
    const imageURL = style['background-image']?.match(/url\(['"]?([^'")]+)['"]?\)/)?.[1];
    const image = imageURL ? this.resources?.images?.get(imageURL) : null;
    if ((!rgba || rgba[3] === 0) && !hasGradient && !image) return;
    ctx.save();
    this.applyShadow(ctx, style['box-shadow'], box);
    roundedRectPath(ctx, x, y, box.borderBoxWidth, box.borderBoxHeight, box.radius);
    if (rgba && rgba[3] > 0) { ctx.fillStyle = colorToCSS(rgba); ctx.fill(); }
    ctx.restore();

    if (hasGradient) {
      ctx.save();
      roundedRectPath(ctx, x, y, box.borderBoxWidth, box.borderBoxHeight, box.radius);
      ctx.clip();
      const gradient = this.createGradient(style['background-image'], x, y, box.borderBoxWidth, box.borderBoxHeight);
      if (gradient) { ctx.fillStyle = gradient; ctx.fillRect(x, y, box.borderBoxWidth, box.borderBoxHeight); }
      ctx.restore();
    }
    if (image) this.drawImageCover(ctx, image, x, y, box.borderBoxWidth, box.borderBoxHeight, style['background-size'] || 'auto');
  }

  paintBorders(box, x, y) {
    const ctx = this.context;
    const style = box.style;
    ctx.save();
    roundedRectPath(ctx, x, y, box.borderBoxWidth, box.borderBoxHeight, box.radius);
    const sides = [
      ['top', box.borderTop, x, y, x + box.borderBoxWidth, y],
      ['right', box.borderRight, x + box.borderBoxWidth, y, x + box.borderBoxWidth, y + box.borderBoxHeight],
      ['bottom', box.borderBottom, x + box.borderBoxWidth, y + box.borderBoxHeight, x, y + box.borderBoxHeight],
      ['left', box.borderLeft, x, y + box.borderBoxHeight, x, y],
    ];
    for (const [side, width, x1, y1, x2, y2] of sides) {
      if (!width) continue;
      const borderStyle = style[`border-${side}-style`];
      if (borderStyle === 'none' || borderStyle === 'hidden') continue;
      const color = style[`border-${side}-color`] === 'currentcolor' ? style.color : style[`border-${side}-color`];
      ctx.strokeStyle = colorToCSS(parseColor(color) || [0, 0, 0, 1]);
      ctx.lineWidth = width;
      ctx.setLineDash(borderStyle === 'dashed' ? [width * 3, width * 2] : borderStyle === 'dotted' ? [width, width * 2] : []);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  paintOutline(box, x, y) {
    if (box.style.outline === 'none' || box.style['outline-style'] === 'none') return;
    const ctx = this.context;
    const width = parseLength(box.style['outline-width'], { fontSize: 16 }) || 1;
    const offset = parseLength(box.style['outline-offset'], { fontSize: 16 }) || 0;
    ctx.save();
    ctx.strokeStyle = colorToCSS(parseColor(box.style['outline-color']) || [0, 0, 255, 1]);
    ctx.lineWidth = width;
    ctx.setLineDash(box.style['outline-style'] === 'dashed' ? [width * 3, width * 2] : []);
    roundedRectPath(ctx, x - offset, y - offset, box.borderBoxWidth + offset * 2, box.borderBoxHeight + offset * 2, box.radius);
    ctx.stroke();
    ctx.restore();
  }

  paintContent(box, x, y, time) {
    const element = box.element;
    const style = box.style;
    if (!element) return;
    if (element.localName === 'img') {
      const image = this.resources?.images?.get(element.getAttribute('src'));
      if (image) this.drawImageCover(this.context, image, box.contentX + x - box.x, box.contentY + y - box.y, box.contentWidth, box.contentHeight, style['object-fit'] || 'fill');
      else {
        this.context.fillStyle = '#e5e7eb';
        this.context.fillRect(box.contentX + x - box.x, box.contentY + y - box.y, box.contentWidth, box.contentHeight);
        this.context.fillStyle = '#6b7280';
        this.context.font = '12px sans-serif';
        this.context.fillText(element.getAttribute('alt') || 'Imagen no disponible', box.contentX + x - box.x + 4, box.contentY + y - box.y + 18);
      }
      return;
    }
    if (element.localName === 'svg') { this.paintSVG(box, x, y); return; }
    if (element.localName === 'input') { this.paintInput(box, x, y); return; }
    if (element.localName === 'textarea') { this.paintTextarea(box, x, y); return; }
    if (element.localName === 'select') { this.paintSelect(box, x, y); return; }
    if (element.localName === 'button') {
      this.paintButton(box, x, y);
      return;
    }
    if (element.localName === 'li' && style['list-style-type'] !== 'none') this.paintListMarker(box, x, y);
    this.paintInlineText(box, x, y, time);
  }

  paintInlineText(box, x, y, time) {
    const ctx = this.context;
    for (const line of box.inlineLines) {
      for (const run of line.runs) {
        if (!run.text || run.text === '\n') continue;
        const style = run.style || box.style;
        const color = style['-webkit-text-fill-color'] && style['-webkit-text-fill-color'] !== 'currentcolor' ? style['-webkit-text-fill-color'] : style.color;
        ctx.save();
        ctx.font = this.text.font(style, this.layout?.rootFontSize || 16, this.layout?.viewport || this.viewport);
        ctx.fillStyle = colorToCSS(parseColor(color) || [0, 0, 0, 1]);
        const size = this.text.fontSize(style, this.layout?.rootFontSize || 16, this.layout?.viewport || this.viewport);
        const baseline = box.contentY + y - box.y + line.y + (line.height - size) / 2 + size * 0.82;
        const runX = box.contentX + x - box.x + run.x;
        this.applyTextShadow(ctx, style['text-shadow']);
        const spacing = this.text.letterSpacing(style, this.layout?.rootFontSize || 16, this.layout?.viewport || this.viewport);
        if (spacing && ctx.letterSpacing !== undefined) ctx.letterSpacing = `${spacing}px`;
        ctx.fillText(run.text, runX, baseline);
        if (style['text-decoration-line']?.includes('underline') || style['text-decoration'] === 'underline') {
          ctx.fillRect(runX, baseline + size * 0.08, run.width, Math.max(1, size / 16));
        }
        if (style['text-decoration-line']?.includes('line-through') || style['text-decoration'] === 'line-through') {
          ctx.fillRect(runX, baseline - size * 0.3, run.width, Math.max(1, size / 16));
        }
        ctx.restore();
      }
    }
  }

  paintButton(box, x, y) {
    const ctx = this.context;
    const label = box.element.textContent.trim();
    if (!label) return;
    ctx.save();
    ctx.font = this.text.font(box.style, this.layout?.rootFontSize || 16, this.layout?.viewport || this.viewport);
    ctx.fillStyle = colorToCSS(parseColor(box.style.color) || [0, 0, 0, 1]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, box.contentX + x - box.x + box.contentWidth / 2, box.contentY + y - box.y + box.contentHeight / 2, Math.max(0, box.contentWidth - 4));
    ctx.restore();
  }

  paintInput(box, x, y) {
    const ctx = this.context;
    const element = box.element;
    const left = box.contentX + x - box.x;
    const top = box.contentY + y - box.y;
    const type = element.getAttribute('type') || 'text';
    if (type === 'checkbox' || type === 'radio') {
      ctx.save();
      ctx.fillStyle = colorToCSS(parseColor(box.style['background-color']) || [255, 255, 255, 1]);
      ctx.strokeStyle = colorToCSS(parseColor(box.style['border-left-color']) || [100, 100, 100, 1]);
      ctx.lineWidth = Math.max(1, box.borderLeft);
      ctx.beginPath();
      if (type === 'radio') ctx.arc(left + box.contentWidth / 2, top + box.contentHeight / 2, Math.min(box.contentWidth, box.contentHeight) / 2, 0, Math.PI * 2);
      else ctx.rect(left, top, box.contentWidth, box.contentHeight);
      ctx.fill(); ctx.stroke();
      if (element.checked) {
        ctx.fillStyle = colorToCSS(parseColor(element.getAttribute('accent-color') || box.style.color) || [0, 0, 0, 1]);
        ctx.beginPath();
        if (type === 'radio') ctx.arc(left + box.contentWidth / 2, top + box.contentHeight / 2, Math.min(box.contentWidth, box.contentHeight) / 4, 0, Math.PI * 2);
        else ctx.rect(left + 3, top + 3, Math.max(1, box.contentWidth - 6), Math.max(1, box.contentHeight - 6));
        ctx.fill();
      }
      ctx.restore();
      return;
    }
    if (type === 'range') {
      ctx.strokeStyle = '#9ca3af'; ctx.beginPath(); ctx.moveTo(left, top + box.contentHeight / 2); ctx.lineTo(left + box.contentWidth, top + box.contentHeight / 2); ctx.stroke();
      return;
    }
    const value = type === 'password' ? '•'.repeat(element.value.length) : element.value;
    const display = value || element.getAttribute('placeholder') || '';
    ctx.save();
    ctx.font = this.text.font(box.style, this.layout?.rootFontSize || 16, this.layout?.viewport || this.viewport);
    ctx.fillStyle = colorToCSS(parseColor(value ? box.style.color : '#9ca3af') || [0, 0, 0, 1]);
    ctx.textBaseline = 'middle';
    ctx.fillText(display, left + 2, top + box.contentHeight / 2, Math.max(0, box.contentWidth - 4));
    ctx.restore();
  }

  paintTextarea(box, x, y) {
    const ctx = this.context;
    ctx.save();
    ctx.font = this.text.font(box.style, this.layout?.rootFontSize || 16, this.layout?.viewport || this.viewport);
    ctx.fillStyle = colorToCSS(parseColor(box.style.color) || [0, 0, 0, 1]);
    ctx.textBaseline = 'top';
    const lines = String(box.element.value || '').split('\n');
    const lineHeight = this.text.lineHeight(box.style, this.layout?.rootFontSize || 16, this.layout?.viewport || this.viewport);
    lines.forEach((line, index) => ctx.fillText(line, box.contentX + x - box.x, box.contentY + y - box.y + index * lineHeight, box.contentWidth));
    ctx.restore();
  }

  paintSelect(box, x, y) {
    const ctx = this.context;
    ctx.save();
    ctx.font = this.text.font(box.style, this.layout?.rootFontSize || 16, this.layout?.viewport || this.viewport);
    ctx.fillStyle = colorToCSS(parseColor(box.style.color) || [0, 0, 0, 1]);
    ctx.textBaseline = 'middle';
    ctx.fillText(box.element.value || box.element.textContent, box.contentX + x - box.x, box.contentY + y - box.y + box.contentHeight / 2, box.contentWidth - 20);
    ctx.beginPath();
    ctx.moveTo(box.contentX + x - box.x + box.contentWidth - 14, box.contentY + y - box.y + box.contentHeight / 2 - 3);
    ctx.lineTo(box.contentX + x - box.x + box.contentWidth - 8, box.contentY + y - box.y + box.contentHeight / 2 + 3);
    ctx.lineTo(box.contentX + x - box.x + box.contentWidth - 20, box.contentY + y - box.y + box.contentHeight / 2 + 3);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  paintListMarker(box, x, y) {
    const ctx = this.context;
    const markerX = box.contentX + x - box.x - 14;
    const markerY = box.contentY + y - box.y + this.text.fontSize(box.style) * 0.6;
    ctx.save();
    ctx.fillStyle = colorToCSS(parseColor(box.style.color) || [0, 0, 0, 1]);
    ctx.beginPath(); ctx.arc(markerX, markerY, 2, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }

  paintSVG(box, x, y) {
    const ctx = this.context;
    const element = box.element;
    let root;
    try { root = parseFragment(element.innerHTML, element.ownerDocument, 'svg'); }
    catch { root = element; }
    const viewBox = (element.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const hasViewBox = viewBox.length === 4 && viewBox.every(Number.isFinite);
    const svgX = box.contentX + x - box.x;
    const svgY = box.contentY + y - box.y;
    ctx.save();
    ctx.beginPath(); ctx.rect(svgX, svgY, box.contentWidth, box.contentHeight); ctx.clip();
    if (hasViewBox) {
      const scale = Math.min(box.contentWidth / viewBox[2], box.contentHeight / viewBox[3]);
      ctx.translate(svgX + (box.contentWidth - viewBox[2] * scale) / 2, svgY + (box.contentHeight - viewBox[3] * scale) / 2);
      ctx.scale(scale, scale);
      ctx.translate(-viewBox[0], -viewBox[1]);
    } else ctx.translate(svgX, svgY);
    this.drawSvgNode(root, ctx);
    ctx.restore();
  }

  drawSvgNode(node, ctx) {
    if (node.nodeType === 3) return;
    if (node.nodeType !== 1) { for (const child of node.children || []) this.drawSvgNode(child, ctx); return; }
    const name = node.localName;
    if (name === 'defs' || name === 'title' || name === 'desc' || name === 'style') return;
    ctx.save();
    const transform = node.getAttribute('transform');
    if (transform) {
      const [a, b, c, d, e, f] = transformToMatrix(parseTransform(transform));
      ctx.transform(a, b, c, d, e, f);
    }
    const style = node.computedStyle || {};
    const fillValue = node.getAttribute('fill') || style.fill || 'black';
    const strokeValue = node.getAttribute('stroke') || style.stroke || 'none';
    ctx.fillStyle = fillValue === 'none' ? 'transparent' : colorToCSS(parseColor(fillValue) || [0, 0, 0, 1]);
    ctx.strokeStyle = strokeValue === 'none' ? 'transparent' : colorToCSS(parseColor(strokeValue) || [0, 0, 0, 1]);
    ctx.lineWidth = parseNumber(node.getAttribute('stroke-width') || style['stroke-width'], 1);
    ctx.lineCap = node.getAttribute('stroke-linecap') || 'butt';
    ctx.lineJoin = node.getAttribute('stroke-linejoin') || 'miter';
    if (name === 'g' || name === 'svg') {
      for (const child of node.children) this.drawSvgNode(child, ctx);
    } else if (name === 'path') {
      const path = new Path2D(node.getAttribute('d') || '');
      if (fillValue !== 'none') ctx.fill(path);
      if (strokeValue !== 'none') ctx.stroke(path);
    } else if (name === 'rect') {
      const x = parseNumber(node.getAttribute('x')), y = parseNumber(node.getAttribute('y'));
      const width = parseNumber(node.getAttribute('width')), height = parseNumber(node.getAttribute('height'));
      const rx = parseNumber(node.getAttribute('rx')), ry = parseNumber(node.getAttribute('ry'), rx);
      ctx.beginPath(); ctx.roundRect(x, y, width, height, [rx, ry]); if (fillValue !== 'none') ctx.fill(); if (strokeValue !== 'none') ctx.stroke();
    } else if (name === 'circle' || name === 'ellipse') {
      ctx.beginPath();
      if (name === 'circle') ctx.arc(parseNumber(node.getAttribute('cx')), parseNumber(node.getAttribute('cy')), parseNumber(node.getAttribute('r')), 0, Math.PI * 2);
      else ctx.ellipse(parseNumber(node.getAttribute('cx')), parseNumber(node.getAttribute('cy')), parseNumber(node.getAttribute('rx')), parseNumber(node.getAttribute('ry')), 0, 0, Math.PI * 2);
      if (fillValue !== 'none') ctx.fill(); if (strokeValue !== 'none') ctx.stroke();
    } else if (name === 'line') {
      ctx.beginPath(); ctx.moveTo(parseNumber(node.getAttribute('x1')), parseNumber(node.getAttribute('y1'))); ctx.lineTo(parseNumber(node.getAttribute('x2')), parseNumber(node.getAttribute('y2'))); ctx.stroke();
    } else if (name === 'polyline' || name === 'polygon') {
      const points = (node.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
      ctx.beginPath();
      for (let index = 0; index + 1 < points.length; index += 2) index === 0 ? ctx.moveTo(points[index], points[index + 1]) : ctx.lineTo(points[index], points[index + 1]);
      if (name === 'polygon') ctx.closePath();
      if (fillValue !== 'none') ctx.fill(); if (strokeValue !== 'none') ctx.stroke();
    } else if (name === 'text') {
      ctx.font = `${node.getAttribute('font-weight') || style['font-weight'] || '400'} ${parseNumber(node.getAttribute('font-size') || style['font-size'], 16)}px ${node.getAttribute('font-family') || style['font-family'] || 'sans-serif'}`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(node.textContent, parseNumber(node.getAttribute('x')), parseNumber(node.getAttribute('y')));
    } else {
      for (const child of node.children) this.drawSvgNode(child, ctx);
    }
    ctx.restore();
  }

  drawImageCover(ctx, image, x, y, width, height, fit = 'fill') {
    if (fit === 'contain' || fit === 'scale-down') {
      const scale = fit === 'scale-down' ? Math.min(1, width / image.naturalWidth, height / image.naturalHeight) : Math.min(width / image.naturalWidth, height / image.naturalHeight);
      const drawWidth = image.naturalWidth * scale;
      const drawHeight = image.naturalHeight * scale;
      ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
    } else if (fit === 'cover' || fit === 'auto') {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const drawWidth = image.naturalWidth * scale;
      const drawHeight = image.naturalHeight * scale;
      ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
    } else ctx.drawImage(image, x, y, width, height);
  }

  createGradient(value, x, y, width, height) {
    const ctx = this.context;
    const linear = /linear-gradient\(([^)]+)\)/.exec(value);
    const radial = /radial-gradient\(([^)]+)\)/.exec(value);
    if (!linear && !radial) return null;
    const body = (linear || radial)[1];
    const parts = splitTopLevel(body).map((part) => part.trim());
    const first = parts.shift() || '';
    const stops = parts.map(parseGradientStop).filter(Boolean);
    if (!stops.length) return null;
    let gradient;
    if (linear) {
      let angle = 180;
      let direction = first;
      if (/^-?[\d.]+(deg|turn|rad)$/.test(first)) { angle = parseAngle(first); direction = parts.shift() || 'to bottom'; parts.unshift(direction); }
      const radians = (angle - 90) * Math.PI / 180;
      const dx = Math.cos(radians) * width;
      const dy = Math.sin(radians) * height;
      gradient = ctx.createLinearGradient(x + width / 2 - dx / 2, y + height / 2 - dy / 2, x + width / 2 + dx / 2, y + height / 2 + dy / 2);
    } else gradient = ctx.createRadialGradient(x + width / 2, y + height / 2, 0, x + width / 2, y + height / 2, Math.max(width, height) / 2);
    for (let index = 0; index < stops.length; index++) {
      const stop = stops[index];
      gradient.addColorStop(stop.position ?? (stops.length === 1 ? 0 : index / (stops.length - 1)), colorToCSS(stop.color));
    }
    return gradient;
  }

  applyShadow(ctx, value, box) {
    if (!value || value === 'none') return;
    const shadow = splitTopLevel(value)[0];
    if (!shadow) return;
    const colorMatch = /(rgba?\([^)]+\)|#[0-9a-f]{3,8}|[a-z]+)\s*$/i.exec(shadow);
    const withoutColor = colorMatch ? shadow.slice(0, colorMatch.index).trim() : shadow;
    const lengths = splitSpace(withoutColor).map((part) => parseLength(part, { fontSize: 16 }) || 0);
    ctx.shadowColor = colorToCSS(parseColor(colorMatch?.[1] || 'rgba(0,0,0,.2)') || [0, 0, 0, 0.2]);
    ctx.shadowOffsetX = lengths[0] || 0;
    ctx.shadowOffsetY = lengths[1] || 0;
    ctx.shadowBlur = lengths[2] || 0;
  }

  applyTextShadow(ctx, value) {
    if (!value || value === 'none') return;
    const parts = splitSpace(value).map((part) => parseLength(part, { fontSize: 16 }) || 0);
    ctx.shadowColor = 'rgba(0,0,0,.25)';
    ctx.shadowOffsetX = parts[0] || 0;
    ctx.shadowOffsetY = parts[1] || 0;
    ctx.shadowBlur = parts[2] || 0;
  }
}

function roundedRectPath(ctx, x, y, width, height, radii = [0, 0, 0, 0]) {
  const maxRadius = Math.min(width, height) / 2;
  const [tl, tr, br, bl] = radii.map((radius) => Math.min(radius || 0, maxRadius));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + width - tr, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + tr);
  ctx.lineTo(x + width, y + height - br);
  ctx.quadraticCurveTo(x + width, y + height, x + width - br, y + height);
  ctx.lineTo(x + bl, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - bl);
  ctx.lineTo(x, y + tl);
  ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

function parseGradientStop(value) {
  const match = /^(.*?)(?:\s+([\d.]+%))?$/.exec(value);
  if (!match) return null;
  const color = parseColor(match[1]);
  if (!color) return null;
  return { color, position: match[2] ? Number.parseFloat(match[2]) / 100 : null };
}

function parseAngle(value) {
  if (value.endsWith('turn')) return Number.parseFloat(value) * 360;
  if (value.endsWith('rad')) return Number.parseFloat(value) * 180 / Math.PI;
  return Number.parseFloat(value);
}

function splitSpace(value) {
  return String(value).trim().split(/\s+/).filter(Boolean);
}

function resolveTransform(value, box, layout) {
  return String(value || '').replace(/(translate(?:x|y)?)\(([^)]+)\)/gi, (_full, rawName, args) => {
    const name = rawName.toLowerCase();
    const parts = args.split(/[\s,]+/).filter(Boolean).map((part) => `${parseLength(part, { fontSize: layout?.text?.fontSize(box.style) || 16, percentBase: name === 'x' ? box.borderBoxWidth : box.borderBoxHeight }) || 0}px`);
    return `${name}(${parts.join(', ')})`;
  });
}

function comparePaintOrder(left, right) {
  const positioned = (box) => ['absolute', 'fixed', 'relative', 'sticky'].includes(box.style.position);
  if (positioned(left) !== positioned(right)) return positioned(left) ? 1 : -1;
  return (left.zIndex || 0) - (right.zIndex || 0);
}
