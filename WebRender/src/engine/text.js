import { parseLength, parseNumber } from './css/values.js';

export class TextMeasurer {
  constructor(context) { this.context = context; }

  font(style, rootFontSize = 16, viewport = {}) {
    const size = parseLength(style['font-size'], { fontSize: 16, rootFontSize, viewportWidth: viewport.width || 0, viewportHeight: viewport.height || 0 }) || 16;
    const family = String(style['font-family'] || 'serif').split(',').map((name) => name.trim().replace(/^['"]|['"]$/g, '')).join(', ');
    const italic = style['font-style'] === 'italic' || style['font-style'] === 'oblique' ? 'italic' : '';
    const weight = style['font-weight'] || '400';
    return `${italic} ${weight} ${size}px ${family}`.trim();
  }

  fontSize(style, rootFontSize = 16, viewport = {}) {
    return parseLength(style['font-size'], { fontSize: 16, rootFontSize, viewportWidth: viewport.width || 0, viewportHeight: viewport.height || 0 }) || 16;
  }

  lineHeight(style, rootFontSize = 16, viewport = {}) {
    const value = String(style['line-height'] || 'normal');
    const size = this.fontSize(style, rootFontSize, viewport);
    if (value === 'normal') return size * 1.2;
    if (/^[\d.]+$/.test(value)) return Number(value) * size;
    return parseLength(value, { fontSize: size, rootFontSize, viewportWidth: viewport.width || 0, viewportHeight: viewport.height || 0 }) ?? size * 1.2;
  }

  letterSpacing(style, rootFontSize = 16, viewport = {}) {
    const value = String(style['letter-spacing'] || 'normal');
    if (value === 'normal') return 0;
    return parseLength(value, { fontSize: this.fontSize(style, rootFontSize, viewport), rootFontSize, viewportWidth: viewport.width || 0, viewportHeight: viewport.height || 0 }) || 0;
  }

  measure(text, style, rootFontSize = 16, viewport = {}) {
    if (!this.context) return text.length * this.fontSize(style) * 0.55;
    this.context.font = this.font(style, rootFontSize, viewport);
    const spacing = this.letterSpacing(style, rootFontSize, viewport);
    const width = this.context.measureText(text).width + Math.max(0, text.length - 1) * spacing;
    return width;
  }

  split(text, whiteSpace = 'normal') {
    const normalized = text.replace(/\r\n?/g, '\n');
    if (whiteSpace === 'pre' || whiteSpace === 'pre-wrap' || whiteSpace === 'break-spaces') {
      return normalized.split(/(\n|\s+)/).filter((part) => part !== '');
    }
    if (whiteSpace === 'pre-line') return normalized.replace(/[^\S\n]+/g, ' ').split(/(\n| )/).filter((part) => part !== '');
    return normalized.replace(/[^\S\n]+/g, ' ').split(/(\n| )/).filter((part) => part !== '');
  }

  ellipsis(text, maxWidth, style, rootFontSize, viewport) {
    if (this.measure(text, style, rootFontSize, viewport) <= maxWidth) return text;
    const suffix = '…';
    let output = text;
    while (output && this.measure(output + suffix, style, rootFontSize, viewport) > maxWidth) output = output.slice(0, -1);
    return output + suffix;
  }
}

export function transformText(text, style) {
  switch (style['text-transform']) {
    case 'uppercase': return text.toUpperCase();
    case 'lowercase': return text.toLowerCase();
    case 'capitalize': return text.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
    default: return text;
  }
}

export function verticalAlignOffset(value, lineHeight, fontSize) {
  switch (value) {
    case 'top': return 0;
    case 'middle': return lineHeight / 2 - fontSize * 0.35;
    case 'bottom': return lineHeight - fontSize;
    case 'text-top': return 0;
    case 'text-bottom': return lineHeight - fontSize;
    case 'super': return -fontSize * 0.4;
    case 'sub': return fontSize * 0.25;
    default: return parseNumber(value, 0);
  }
}
