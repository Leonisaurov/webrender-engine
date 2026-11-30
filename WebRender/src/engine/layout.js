import { TextMeasurer, transformText } from './text.js';
import { parseLength, parseNumber, parseOpacity, parseTransform, splitSpaceTopLevel, transformToMatrix } from './css/values.js';

const REPLACED = new Set(['img', 'svg', 'canvas', 'video', 'iframe', 'object', 'embed']);
const FORM_CONTROLS = new Set(['input', 'textarea', 'select', 'button']);
const BLOCK_DISPLAYS = new Set(['block', 'flow-root', 'list-item', 'flex', 'grid', 'table', 'table-row', 'table-cell', 'flow-root']);

export class LayoutEngine {
  constructor(document, viewport, resources = null, context = null) {
    this.document = document;
    this.viewport = viewport;
    this.resources = resources;
    this.text = new TextMeasurer(context);
    this.rootFontSize = 16;
    this.rootBox = null;
    this.elementBoxes = new Map();
    this.paintBoxes = [];
    this.scrollWidth = 0;
    this.scrollHeight = 0;
  }

  compute(styleEngine) {
    this.rootFontSize = styleEngine.rootFontSize || 16;
    this.elementBoxes.clear();
    const html = this.document.documentElement;
    const body = this.document.body;
    if (!html) return;
    const htmlBox = this.createBox(html);
    this.layoutBox(htmlBox, 0, 0, this.viewport.width, this.viewport.height, { forcedContentWidth: this.viewport.width, forcedContentHeight: this.viewport.height });
    if (body && htmlBox.children.length === 0) {
      const bodyBox = this.createBox(body);
      this.layoutBox(bodyBox, 0, 0, this.viewport.width, this.viewport.height, { forcedContentWidth: this.viewport.width });
      htmlBox.children.push(bodyBox);
      htmlBox.contentHeight = bodyBox.marginBoxHeight;
    }
    this.rootBox = htmlBox;
    this.finalizeGeometry(htmlBox);
    this.scrollWidth = Math.max(this.viewport.width, htmlBox.marginBoxWidth);
    this.scrollHeight = Math.max(this.viewport.height, htmlBox.marginBoxHeight);
    for (const box of this.elementBoxes.values()) {
      this.scrollWidth = Math.max(this.scrollWidth, box.x + box.marginBoxWidth);
      this.scrollHeight = Math.max(this.scrollHeight, box.y + box.marginBoxHeight);
    }
    this.paintBoxes = this.flattenPaint(htmlBox);
    return htmlBox;
  }

  createBox(element, styleOverride = null, pseudo = null) {
    const style = styleOverride || element.computedStyle || {};
    const box = new LayoutBox(element, style, pseudo);
    this.measureBox(box, this.viewport.width, this.viewport.height);
    if (!pseudo && element) this.elementBoxes.set(element, box);
    return box;
  }

  measureBox(box, containingWidth, containingHeight) {
    const style = box.style;
    const fontContext = this.lengthContext(style, containingWidth, containingHeight);
    const side = (property) => parseLength(style[property], fontContext) || 0;
    box.marginTop = side('margin-top');
    box.marginRight = style['margin-right'] === 'auto' ? null : side('margin-right');
    box.marginBottom = side('margin-bottom');
    box.marginLeft = style['margin-left'] === 'auto' ? null : side('margin-left');
    box.paddingTop = side('padding-top');
    box.paddingRight = side('padding-right');
    box.paddingBottom = side('padding-bottom');
    box.paddingLeft = side('padding-left');
    box.borderTop = style['border-top-style'] && style['border-top-style'] !== 'none' && style['border-top-style'] !== 'hidden' ? side('border-top-width') || 1 : 0;
    box.borderRight = style['border-right-style'] && style['border-right-style'] !== 'none' && style['border-right-style'] !== 'hidden' ? side('border-right-width') || 1 : 0;
    box.borderBottom = style['border-bottom-style'] && style['border-bottom-style'] !== 'none' && style['border-bottom-style'] !== 'hidden' ? side('border-bottom-width') || 1 : 0;
    box.borderLeft = style['border-left-style'] && style['border-left-style'] !== 'none' && style['border-left-style'] !== 'hidden' ? side('border-left-width') || 1 : 0;
    box.specifiedWidth = parseLength(style.width, fontContext);
    box.specifiedHeight = parseLength(style.height, { ...fontContext, percentBase: containingHeight });
    box.minWidth = parseLength(style['min-width'], fontContext) || 0;
    box.maxWidth = style['max-width'] === 'none' ? Infinity : parseLength(style['max-width'], fontContext) ?? Infinity;
    box.minHeight = parseLength(style['min-height'], { ...fontContext, percentBase: containingHeight }) || 0;
    box.maxHeight = style['max-height'] === 'none' ? Infinity : parseLength(style['max-height'], { ...fontContext, percentBase: containingHeight }) ?? Infinity;
    box.radius = [
      side('border-top-left-radius'), side('border-top-right-radius'),
      side('border-bottom-right-radius'), side('border-bottom-left-radius'),
    ];
    box.zIndex = style['z-index'] === 'auto' ? 0 : parseNumber(style['z-index'], 0);
    box.opacity = parseOpacity(style.opacity, 1);
    box.inFlow = style.position !== 'absolute' && style.position !== 'fixed';
  }

  lengthContext(style, width = 0, height = 0) {
    const fontSize = this.text.fontSize(style, this.rootFontSize, this.viewport);
    return { fontSize, rootFontSize: this.rootFontSize, percentBase: width, viewportWidth: this.viewport.width, viewportHeight: this.viewport.height };
  }

  layoutBox(box, x, y, availableWidth, availableHeight = this.viewport.height, options = {}) {
    const style = box.style;
    if (style.display === 'none') return box;
    this.measureBox(box, availableWidth, availableHeight);
    box.x = x;
    box.y = y;
    box.contentX = x + box.borderLeft + box.paddingLeft;
    box.contentY = y + box.borderTop + box.paddingTop;
    box.contentWidth = 0;
    box.contentHeight = 0;
    box.children = [];
    box.inlineLines = [];
    box.positioned = [];

    const paddingBorderX = box.paddingLeft + box.paddingRight + box.borderLeft + box.borderRight;
    const paddingBorderY = box.paddingTop + box.paddingBottom + box.borderTop + box.borderBottom;
    let contentWidth = options.forcedContentWidth;
    if (contentWidth == null) {
      if (box.specifiedWidth != null) contentWidth = style['box-sizing'] === 'border-box' ? Math.max(0, box.specifiedWidth - paddingBorderX) : box.specifiedWidth;
      else if (options.shrinkToFit) contentWidth = Math.max(0, Math.min(this.intrinsicWidth(box.element), Math.max(0, availableWidth - paddingBorderX)));
      else contentWidth = Math.max(0, availableWidth - paddingBorderX);
    }
    contentWidth = Math.max(box.minWidth, Math.min(contentWidth, box.maxWidth));
    box.contentWidth = contentWidth;

    const isReplaced = box.element && REPLACED.has(box.element.localName);
    if (isReplaced && box.specifiedWidth == null && !options.shrinkToFit) {
      const resource = this.resources?.images?.get(box.element.getAttribute('src'));
      if (resource) box.contentWidth = Math.min(contentWidth, resource.naturalWidth || contentWidth);
    }

    if (box.marginLeft == null && box.marginRight == null && box.specifiedWidth != null) {
      const remaining = Math.max(0, availableWidth - contentWidth - paddingBorderX);
      box.marginLeft = remaining / 2;
      box.marginRight = remaining / 2;
      box.x += box.marginLeft;
      box.contentX += box.marginLeft;
    }
    box.marginLeft ??= 0;
    box.marginRight ??= 0;
    box.borderBoxWidth = contentWidth + paddingBorderX;
    box.marginBoxWidth = box.borderBoxWidth + box.marginLeft + box.marginRight;

    const explicitHeight = options.forcedContentHeight ?? (style['box-sizing'] === 'border-box' && box.specifiedHeight != null ? Math.max(0, box.specifiedHeight - paddingBorderY) : box.specifiedHeight);
    const display = style.display;
    const atomicInlineFlex = (display === 'inline-flex' || display === 'flex') && box.element && box.element.children.length === 0 && String(box.element.textContent || '').trim();
    if (isReplaced || FORM_CONTROLS.has(box.element?.localName) || atomicInlineFlex) this.layoutReplaced(box, explicitHeight);
    else if (display === 'flex' || display === 'inline-flex') this.layoutFlex(box, explicitHeight);
    else if (display === 'grid' || display === 'inline-grid') this.layoutGrid(box, explicitHeight);
    else if (display === 'table') this.layoutTable(box, explicitHeight);
    else if (isReplaced || FORM_CONTROLS.has(box.element?.localName)) this.layoutReplaced(box, explicitHeight);
    else this.layoutNormal(box, explicitHeight);

    const minContentHeight = style['box-sizing'] === 'border-box' ? Math.max(0, box.minHeight - paddingBorderY) : box.minHeight;
    const maxContentHeight = style['box-sizing'] === 'border-box' ? Math.max(0, box.maxHeight - paddingBorderY) : box.maxHeight;
    if (explicitHeight != null) box.contentHeight = Math.max(minContentHeight, Math.min(explicitHeight, maxContentHeight));
    else box.contentHeight = Math.max(minContentHeight, Math.min(box.contentHeight, maxContentHeight));
    box.borderBoxHeight = box.contentHeight + paddingBorderY;
    box.marginBoxHeight = box.borderBoxHeight + box.marginTop + box.marginBottom;
    box.scrollWidth = Math.max(box.contentWidth, ...box.children.map((child) => child.x + child.marginBoxWidth - box.contentX), box.contentWidth);
    box.scrollHeight = Math.max(box.contentHeight, ...box.children.map((child) => child.y + child.marginBoxHeight - box.contentY), box.contentHeight);

    this.layoutPositioned(box, availableWidth, availableHeight);
    return box;
  }

  finalizeGeometry(box) {
    box.contentX = box.x + box.borderLeft + box.paddingLeft;
    box.contentY = box.y + box.borderTop + box.paddingTop;
    for (const child of box.children) {
      child.contentX = child.x + child.borderLeft + child.paddingLeft;
      child.contentY = child.y + child.borderTop + child.paddingTop;
      this.finalizeGeometry(child);
    }
  }

  translateBox(box, dx, dy) {
    box.x += dx;
    box.y += dy;
    box.contentX += dx;
    box.contentY += dy;
    for (const child of box.children) {
      if (child.style.position !== 'fixed') this.translateBox(child, dx, dy);
    }
  }

  layoutNormal(box, explicitHeight) {
    let cursorY = 0;
    let previousBottomMargin = 0;
    let inlineGroup = [];
    const items = this.flowItems(box);
    const flushInline = () => {
      if (!inlineGroup.length || inlineGroup.every((item) => item.type === 'text' && !item.text.trim())) { inlineGroup = []; return; }
      const height = this.layoutInline(box, inlineGroup, 0, cursorY, box.contentWidth);
      cursorY += height;
      inlineGroup = [];
      previousBottomMargin = 0;
    };

    for (const item of items) {
      if (item.type === 'text') { inlineGroup.push(item); continue; }
      const element = item.element;
      const style = item.style;
      if (!style || style.display === 'none' || style.visibility === 'collapse') continue;
      if (style.position === 'absolute' || style.position === 'fixed') continue;
      if (element?.localName === 'br') { inlineGroup.push({ type: 'break' }); continue; }
      const inlineLevel = style.display === 'inline' || style.display === 'inline-block' || style.display === 'inline-flex' || style.display === 'inline-grid';
      if (style.display === 'inline' && !REPLACED.has(element?.localName) && !FORM_CONTROLS.has(element?.localName)) {
        inlineGroup.push({ type: 'inline', element, style });
        continue;
      }
      flushInline();
      const child = this.createBox(element, style, item.pseudo);
      this.measureBox(child, box.contentWidth, this.viewport.height);
      const marginTop = child.marginTop;
      const gap = collapseMargins(previousBottomMargin, marginTop);
      child.x = box.contentX + child.marginLeft;
      child.y = box.contentY + cursorY + gap;
      const childOptions = inlineLevel || style.display === 'inline-block' ? { shrinkToFit: true } : {};
      this.layoutBox(child, child.x, child.y, box.contentWidth - child.marginLeft - child.marginRight, explicitHeight == null ? this.viewport.height : Math.max(0, explicitHeight - cursorY), childOptions);
      child.inFlow = true;
      box.children.push(child);
      cursorY += gap + child.borderBoxHeight;
      previousBottomMargin = child.marginBottom;
    }
    flushInline();
    box.contentHeight = cursorY + previousBottomMargin;
    box.positioned = this.collectPositioned(box);
    this.layoutPositioned(box, box.contentWidth, explicitHeight ?? box.contentHeight);
  }

  flowItems(box) {
    if (box.pseudo) {
      const content = generatedContent(box.style.content, box.element);
      return content ? [{ type: 'text', text: content, style: box.style, element: box.element, pseudo: box.pseudo }] : [];
    }
    const items = [];
    if (box.element?._beforeStyle) {
      const pseudo = this.createPseudoItem(box.element, 'before');
      if (pseudo) items.push(pseudo);
    }
    for (const node of box.element?.childNodes || []) {
      if (node.nodeType === 3) {
        if (node.data) items.push({ type: 'text', text: node.data, style: box.style, element: box.element });
      } else if (node.nodeType === 1) items.push({ type: 'element', element: node, style: node.computedStyle });
    }
    if (box.element?._afterStyle) {
      const pseudo = this.createPseudoItem(box.element, 'after');
      if (pseudo) items.push(pseudo);
    }
    return items;
  }

  createPseudoItem(element, name) {
    const style = name === 'before' ? element._beforeStyle : element._afterStyle;
    if (!style || style.content === 'normal' || style.content === 'none' || style.display === 'none') return null;
    const content = generatedContent(style.content, element);
    return { type: 'element', element, style, pseudo: name, text: content };
  }

  layoutInline(box, items, startX, startY, maxWidth) {
    const pieces = [];
    for (const item of items) {
      if (item.type === 'break') { pieces.push({ type: 'break' }); continue; }
      if (item.type === 'text') {
        const transformed = transformText(item.text, item.style);
        for (const token of this.text.split(transformed, item.style['white-space'])) {
          pieces.push({ type: 'text', text: token, style: item.style, element: item.element });
        }
      } else if (item.type === 'inline') this.collectInlinePieces(item.element, item.style, pieces);
      else if (item.text) {
        for (const token of this.text.split(transformText(item.text, item.style), item.style['white-space'])) pieces.push({ type: 'text', text: token, style: item.style, element: item.element, pseudo: item.pseudo });
      }
    }

    const lines = [];
    let line = this.newInlineLine();
    let x = 0;
    const whiteSpace = box.style['white-space'];
    for (const piece of pieces) {
      if (piece.type === 'break') { lines.push(line); line = this.newInlineLine(); x = 0; continue; }
      const width = piece.text === '\n' ? 0 : this.text.measure(piece.text, piece.style, this.rootFontSize, this.viewport);
      const preservesSpace = piece.style['white-space'] === 'pre' || piece.style['white-space'] === 'pre-wrap' || piece.style['white-space'] === 'break-spaces';
      const isNewline = piece.text === '\n';
      const isSpace = /^\s+$/.test(piece.text);
      if (isNewline) { lines.push(line); line = this.newInlineLine(); x = 0; continue; }
      if (whiteSpace === 'nowrap' || piece.style['white-space'] === 'nowrap' || preservesSpace) {
        if (isSpace && line.runs.length === 0 && !preservesSpace) continue;
        line.runs.push({ ...piece, x, width });
        x += width;
        continue;
      }
      if (line.runs.length && x + width > maxWidth && !isSpace) {
        lines.push(line);
        line = this.newInlineLine();
        x = 0;
        if (isSpace) continue;
      }
      if (isSpace && !line.runs.length) continue;
      if (width > maxWidth && !isSpace) {
        for (const character of piece.text) {
          const run = { ...piece, text: character };
          run.width = this.text.measure(character, piece.style, this.rootFontSize, this.viewport);
          if (line.runs.length && x + run.width > maxWidth) { lines.push(line); line = this.newInlineLine(); x = 0; }
          run.x = x;
          line.runs.push(run);
          x += run.width;
        }
      } else {
        line.runs.push({ ...piece, x, width });
        x += width;
      }
    }
    if (line.runs.length || !lines.length) lines.push(line);

    let y = startY;
    for (const current of lines) {
      current.width = current.runs.reduce((max, run) => Math.max(max, run.x + run.width), 0);
      current.height = current.runs.reduce((height, run) => Math.max(height, this.text.lineHeight(run.style, this.rootFontSize, this.viewport)), box.style['line-height'] === 'normal' ? this.text.fontSize(box.style) * 1.2 : this.text.lineHeight(box.style, this.rootFontSize, this.viewport));
      current.y = y;
      current.x = startX;
      this.alignInlineLine(current, box.contentWidth, box.style['text-align']);
      box.inlineLines.push(current);
      y += current.height;
    }
    return y - startY;
  }

  collectInlinePieces(element, style, pieces) {
    if (style.display === 'none') return;
    if (element.localName === 'br') { pieces.push({ type: 'break' }); return; }
    if (style['white-space'] === 'pre' || style['white-space'] === 'pre-wrap') {
      for (const node of element.childNodes) {
        if (node.nodeType === 3) for (const token of this.text.split(transformText(node.data, style), style['white-space'])) pieces.push({ type: 'text', text: token, style, element });
        else if (node.nodeType === 1) this.collectInlinePieces(node, node.computedStyle, pieces);
      }
      return;
    }
    for (const node of element.childNodes) {
      if (node.nodeType === 3) {
        for (const token of this.text.split(transformText(node.data, style), style['white-space'])) pieces.push({ type: 'text', text: token, style, element });
      } else if (node.nodeType === 1) this.collectInlinePieces(node, node.computedStyle, pieces);
    }
  }

  newInlineLine() { return { runs: [], width: 0, height: 0, x: 0, y: 0 }; }

  alignInlineLine(line, availableWidth, align) {
    let offset = 0;
    if (align === 'center' || align === '-webkit-center') offset = (availableWidth - line.width) / 2;
    else if (align === 'right' || align === 'end') offset = availableWidth - line.width;
    if (align === 'justify' && line.runs.length > 1) {
      const spaces = line.runs.filter((run) => /^\s+$/.test(run.text));
      if (spaces.length) {
        const extra = Math.max(0, availableWidth - line.width) / spaces.length;
        for (const run of line.runs) if (/^\s+$/.test(run.text)) run.width += extra;
      }
    }
    for (const run of line.runs) run.x += offset;
    line.x += offset;
  }

  layoutReplaced(box, explicitHeight) {
    const element = box.element;
    const style = box.style;
    if (!element) { box.contentHeight = explicitHeight ?? 0; return; }
    if (element.localName === 'img' || element.localName === 'svg') {
      const resource = this.resources?.images?.get(element.getAttribute('src'));
      const intrinsicWidth = resource?.naturalWidth || parseLength(element.getAttribute('width'), { percentBase: box.contentWidth }) || 300;
      const intrinsicHeight = resource?.naturalHeight || parseLength(element.getAttribute('height'), { percentBase: this.viewport.height }) || 150;
      if (box.specifiedWidth == null) box.contentWidth = Math.min(box.contentWidth, intrinsicWidth);
      box.contentHeight = explicitHeight ?? (box.specifiedHeight ?? intrinsicHeight * box.contentWidth / intrinsicWidth);
      if (explicitHeight != null && box.specifiedWidth == null) box.contentHeight = explicitHeight;
    } else if (element.localName === 'input') {
      const type = element.getAttribute('type') || 'text';
      if (type === 'checkbox' || type === 'radio') {
        if (box.specifiedWidth == null) box.contentWidth = 16;
        box.contentHeight = explicitHeight ?? 16;
      } else {
        const value = element.value || element.getAttribute('placeholder') || '';
        const min = this.text.measure(value || ' '.repeat(20), box.style, this.rootFontSize, this.viewport) + box.paddingLeft + box.paddingRight;
        if (box.specifiedWidth == null && box.style.width === 'auto') box.contentWidth = Math.min(box.contentWidth, Math.max(min, box.contentWidth));
        box.contentHeight = explicitHeight ?? Math.max(this.text.fontSize(box.style, this.rootFontSize, this.viewport) * 1.4 + box.paddingTop + box.paddingBottom, 24);
      }
    } else if (element.localName === 'textarea') {
      box.contentHeight = explicitHeight ?? Math.max(48, this.text.lineHeight(box.style, this.rootFontSize, this.viewport) * Number(element.getAttribute('rows') || 2) + box.paddingTop + box.paddingBottom);
    } else if (element.localName === 'select') {
      box.contentHeight = explicitHeight ?? Math.max(28, this.text.fontSize(box.style, this.rootFontSize, this.viewport) + box.paddingTop + box.paddingBottom + 8);
    } else if (element.localName === 'button') {
      const width = this.text.measure(element.textContent, box.style, this.rootFontSize, this.viewport);
      if (box.specifiedWidth == null) box.contentWidth = Math.min(box.contentWidth, width + box.paddingLeft + box.paddingRight);
      box.contentHeight = explicitHeight ?? Math.max(this.text.lineHeight(box.style, this.rootFontSize, this.viewport) + box.paddingTop + box.paddingBottom, 24);
    } else if (style.display === 'flex' || style.display === 'inline-flex') {
      const label = element.textContent.trim();
      const width = this.text.measure(label, box.style, this.rootFontSize, this.viewport);
      if (box.specifiedWidth == null) box.contentWidth = Math.min(box.contentWidth, width + box.paddingLeft + box.paddingRight);
      const lineHeight = this.text.lineHeight(box.style, this.rootFontSize, this.viewport);
      box.contentHeight = explicitHeight ?? lineHeight + box.paddingTop + box.paddingBottom;
      const offset = style['text-align'] === 'center' ? Math.max(0, (box.contentWidth - width) / 2) : 0;
      box.inlineLines = label ? [{ x: offset, y: 0, width, height: lineHeight, runs: [{ text: label, style, element, x: offset, width }] }] : [];
    } else box.contentHeight = explicitHeight ?? 150;
    box.borderBoxWidth = box.contentWidth + box.paddingLeft + box.paddingRight + box.borderLeft + box.borderRight;
    box.borderBoxHeight = box.contentHeight + box.paddingTop + box.paddingBottom + box.borderTop + box.borderBottom;
    box.marginBoxWidth = box.borderBoxWidth + box.marginLeft + box.marginRight;
    box.marginBoxHeight = box.borderBoxHeight + box.marginTop + box.marginBottom;
  }

  layoutFlex(box, explicitHeight) {
    const style = box.style;
    const direction = style['flex-direction'] || 'row';
    const reverse = direction.endsWith('reverse');
    const vertical = direction.startsWith('column');
    const wrap = style['flex-wrap'] === 'wrap' || style['flex-wrap'] === 'wrap-reverse';
    const gap = parseLength(style.gap, this.lengthContext(style, box.contentWidth)) || parseLength(vertical ? style['row-gap'] : style['column-gap'], this.lengthContext(style, box.contentWidth)) || 0;
    const children = box.children;
    children.length = 0;
    const entries = [];
    for (const item of this.flowItems(box)) {
      if (item.type === 'text' && !item.text.trim()) continue;
      if (item.type === 'text') entries.push({ anonymous: true, item, element: null, style: box.style, pseudo: null });
      else if (item.style?.display !== 'none' && item.style.position !== 'absolute' && item.style.position !== 'fixed') entries.push({ item, element: item.element, style: item.style, pseudo: item.pseudo });
    }
    for (const entry of entries) {
      entry.box = this.createBox(entry.element, entry.style, entry.pseudo);
      if (!entry.element) entry.box.isAnonymous = true;
      entry.flex = parseFlex(entry.style.flex);
      entry.order = parseNumber(entry.style.order, 0);
    }
    entries.sort((left, right) => left.order - right.order);
    let mainSize = vertical ? (explicitHeight ?? Infinity) : box.contentWidth;
    const crossSize = vertical ? box.contentWidth : (explicitHeight ?? 0);
    const lines = [[]];
    let usedMain = 0;
    for (const entry of entries) {
      const basis = flexBasis(entry, vertical, this, box.contentWidth, explicitHeight ?? 0);
      entry.base = Math.max(0, basis);
      entry.frozen = false;
      if (wrap && lines.at(-1).length && usedMain + gap + entry.base > mainSize) { lines.push([]); usedMain = 0; }
      lines.at(-1).push(entry);
      usedMain += entry.base + (lines.at(-1).length > 1 ? gap : 0);
    }
    if (!Number.isFinite(mainSize)) mainSize = usedMain;
    let mainCursor = 0;
    let crossCursor = 0;
    const lineCrossSizes = [];
    for (const line of lines) {
      this.distributeFlex(line, mainSize, gap, vertical);
      const freeCross = crossSize - crossCursor;
      let lineCross = 0;
      for (const entry of line) {
        const intrinsicCross = vertical ? this.intrinsicWidth(entry.element) : this.intrinsicHeight(entry.element);
        entry.cross = Math.max(intrinsicCross, specifiedCross(entry, vertical, this, box.contentWidth, explicitHeight ?? 0));
        lineCross = Math.max(lineCross, entry.cross);
      }
      lineCrossSizes.push(lineCross);
      crossCursor += lineCross + gap;
    }
    if (explicitHeight != null && vertical) {
      const total = lineCrossSizes.reduce((sum, value) => sum + value, 0);
      box.contentHeight = explicitHeight;
      if (!wrap) lineCrossSizes[0] = Math.max(lineCrossSizes[0], explicitHeight);
      else if (total > explicitHeight) box.scrollHeight = total;
    }
    mainCursor = 0;
    crossCursor = 0;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex];
      const lineMain = line.reduce((sum, entry) => sum + entry.size + (sum ? gap : 0), 0);
      const lineCross = lineCrossSizes[lineIndex];
      let lineStart = 0;
      const free = mainSize - lineMain;
      const justify = style['justify-content'] || 'flex-start';
      if (justify === 'center') lineStart = free / 2;
      else if (justify === 'flex-end' || justify === 'end') lineStart = free;
      else if (justify === 'space-between' && line.length > 1) lineStart = 0;
      else if (justify === 'space-around') lineStart = free / line.length / 2;
      let cursor = lineStart;
      for (let index = 0; index < line.length; index++) {
        const entry = line[index];
        const autoFree = Math.max(0, mainSize - lineMain);
        let autoRight = 0;
        if (!vertical && entry.box.marginLeft == null) cursor += entry.box.marginRight == null ? autoFree / 2 : autoFree;
        else if (!vertical && entry.box.marginRight == null) autoRight = autoFree;
        if (vertical && entry.box.marginTop == null) mainCursor += entry.box.marginBottom == null ? autoFree / 2 : autoFree;
        else if (vertical && entry.box.marginBottom == null) mainCursor += autoFree;
        if (justify === 'space-between' && line.length > 1) cursor += index ? free / (line.length - 1) : 0;
        if (justify === 'space-around') cursor += index ? free / line.length : 0;
        if (justify === 'space-evenly') cursor += index ? free / (line.length + 1) : free / (line.length + 1);
        const align = entry.style['align-self'] !== 'auto' ? entry.style['align-self'] : style['align-items'] || 'stretch';
        let cross = entry.cross;
        if (align === 'stretch' && specifiedCross(entry, vertical, this, box.contentWidth, explicitHeight ?? 0) == null) cross = lineCross;
        let crossOffset = 0;
        if (align === 'center') crossOffset = (lineCross - cross) / 2;
        else if (align === 'flex-end' || align === 'end') crossOffset = lineCross - cross;
        const mainOuter = entry.size;
        const crossOuter = cross;
        const forcedMainContent = Math.max(0, mainOuter - entry.box.paddingLeft - entry.box.paddingRight - entry.box.borderLeft - entry.box.borderRight - entry.box.marginLeft - entry.box.marginRight);
        const forcedCrossContent = Math.max(0, crossOuter - entry.box.paddingTop - entry.box.paddingBottom - entry.box.borderTop - entry.box.borderBottom - entry.box.marginTop - entry.box.marginBottom);
        const childX = (vertical ? box.contentX + crossOffset : box.contentX + cursor) + entry.box.marginLeft;
        const childY = (vertical ? box.contentY + mainCursor : box.contentY + crossCursor + crossOffset) + entry.box.marginTop;
        this.layoutBox(entry.box, childX, childY, vertical ? crossOuter : mainOuter, vertical ? mainOuter : crossOuter, {
          forcedContentWidth: vertical ? forcedCrossContent : forcedMainContent,
          forcedContentHeight: vertical ? forcedMainContent : forcedCrossContent,
        });
        entry.box.inFlow = true;
        box.children.push(entry.box);
        if (vertical) mainCursor += entry.size + gap + (entry.box.marginTop || 0) + (entry.box.marginBottom || 0);
        else cursor += entry.size + gap + (entry.box.marginLeft || 0) + (entry.box.marginRight || 0) + autoRight;
      }
      if (vertical) mainCursor = lineStart + lineMain + gap;
      else crossCursor += lineCross + gap;
    }
    if (explicitHeight == null) {
      box.contentHeight = vertical ? Math.max(0, mainCursor - gap) : Math.max(0, crossCursor - gap);
    }
    box.positioned = this.collectPositioned(box);
    this.layoutPositioned(box, box.contentWidth, explicitHeight ?? box.contentHeight);
  }

  distributeFlex(line, mainSize, gap, vertical) {
    const totalGap = Math.max(0, line.length - 1) * gap;
    const baseTotal = line.reduce((sum, entry) => sum + entry.base, 0);
    const free = mainSize - totalGap - baseTotal;
    if (free > 0) {
      const grow = line.reduce((sum, entry) => sum + entry.flex.grow, 0);
      if (grow > 0) for (const entry of line) entry.size = entry.base + free * entry.flex.grow / grow;
      else for (const entry of line) entry.size = entry.base;
    } else if (free < 0) {
      const shrink = line.reduce((sum, entry) => sum + entry.flex.shrink * entry.base, 0);
      if (shrink > 0) for (const entry of line) entry.size = Math.max(0, entry.base + free * entry.flex.shrink * entry.base / shrink);
      else for (const entry of line) entry.size = Math.max(0, entry.base + free / line.length);
    } else for (const entry of line) entry.size = entry.base;
  }

  layoutGrid(box, explicitHeight) {
    const style = box.style;
    const gapX = parseLength(style['column-gap'], this.lengthContext(style, box.contentWidth)) || 0;
    const gapY = parseLength(style['row-gap'], this.lengthContext(style, box.contentWidth)) || 0;
    const columns = parseGridTemplate(style['grid-template-columns'], box.contentWidth, this.lengthContext(style, box.contentWidth), gapX);
    const columnCount = Math.max(1, columns.length);
    const entries = [];
    for (const item of this.flowItems(box)) {
      if (item.type === 'text' && !item.text.trim()) continue;
      if (item.type !== 'element' || !item.style || item.style.display === 'none' || item.style.position === 'absolute' || item.style.position === 'fixed') continue;
      entries.push({ item, element: item.element, style: item.style, pseudo: item.pseudo, box: this.createBox(item.element, item.style, item.pseudo), column: 0, span: 1, row: 0 });
    }
    let cursor = 0;
    for (const entry of entries) {
      const columnValue = entry.style['grid-column'] || 'auto';
      const spanMatch = /span\s+(\d+)/.exec(columnValue);
      entry.span = Math.min(columnCount, Number(spanMatch?.[1] || 1));
      const startMatch = /^\d+/.exec(columnValue);
      if (startMatch) cursor = Math.max(0, Math.min(columnCount - entry.span, Number(startMatch[0]) - 1));
      if (cursor + entry.span > columnCount) cursor = 0;
      entry.column = cursor;
      cursor = (cursor + entry.span) % columnCount;
      if (entry.span === columnCount) cursor = 0;
    }
    const minimums = Array(columnCount).fill(0);
    for (const entry of entries) {
      if (entry.span === 1) minimums[entry.column] = Math.max(minimums[entry.column], this.minContentWidth(entry.element) + entry.box.marginLeft + entry.box.marginRight);
    }
    let deficit = 0;
    for (let index = 0; index < columns.length; index++) {
      if (columns[index] < minimums[index]) { deficit += minimums[index] - columns[index]; columns[index] = minimums[index]; }
    }
    if (deficit > 0) {
      const surplus = columns.map((width, index) => Math.max(0, width - minimums[index]));
      const totalSurplus = surplus.reduce((sum, value) => sum + value, 0);
      if (totalSurplus > 0) for (let index = 0; index < columns.length; index++) columns[index] = minimums[index] + surplus[index] * Math.max(0, 1 - deficit / totalSurplus);
    }
    const rowCount = Math.max(1, Math.ceil(entries.length / columnCount));
    const rowHeights = Array(rowCount).fill(0);
    const positions = [];
    let row = 0;
    let column = 0;
    for (const entry of entries) {
      if (entry.style['grid-row'] && /^\d+/.test(entry.style['grid-row'])) row = Math.max(0, Number.parseInt(entry.style['grid-row'], 10) - 1);
      else {
        while (column + entry.span > columnCount) { row++; column = 0; }
      }
      const width = columns.slice(column, column + entry.span).reduce((sum, value) => sum + value, 0) + gapX * (entry.span - 1);
      const childX = box.contentX + columns.slice(0, column).reduce((sum, value) => sum + value, 0) + column * gapX + entry.box.marginLeft;
      const childY = box.contentY + rowHeights.slice(0, row).reduce((sum, value) => sum + value, 0) + row * gapY + entry.box.marginTop;
      this.layoutBox(entry.box, childX, childY, width, explicitHeight ?? this.viewport.height);
      entry.box.inFlow = true;
      box.children.push(entry.box);
      rowHeights[row] = Math.max(rowHeights[row] || 0, entry.box.marginBoxHeight);
      positions.push({ row, column, entry });
      column += entry.span;
      if (column >= columnCount) { column = 0; row++; }
    }
    if (explicitHeight != null && rowHeights.length) {
      const free = explicitHeight - rowHeights.reduce((sum, value) => sum + value, 0) - gapY * (rowHeights.length - 1);
      if (free > 0) for (let index = 0; index < rowHeights.length; index++) rowHeights[index] += free / rowHeights.length;
      box.contentHeight = explicitHeight;
    } else box.contentHeight = rowHeights.reduce((sum, value) => sum + value, 0) + Math.max(0, rowHeights.length - 1) * gapY;
    for (const position of positions) {
      const align = position.entry.style['align-self'] !== 'auto' ? position.entry.style['align-self'] : style['align-items'] || 'stretch';
      const free = Math.max(0, rowHeights[position.row] - position.entry.box.marginBoxHeight);
      if (align === 'center') this.translateBox(position.entry.box, 0, free / 2);
      else if (align === 'end' || align === 'flex-end') this.translateBox(position.entry.box, 0, free);
    }
    box.positioned = this.collectPositioned(box);
    this.layoutPositioned(box, box.contentWidth, explicitHeight ?? box.contentHeight);
  }

  layoutTable(box, explicitHeight) {
    const rows = [];
    const collect = (node) => {
      for (const child of node.children) {
        if (child.localName === 'tr') rows.push(child);
        else if (['thead', 'tbody', 'tfoot'].includes(child.localName)) collect(child);
      }
    };
    collect(box.element);
    const data = rows.map((row) => row.children.filter((cell) => cell.localName === 'td' || cell.localName === 'th'));
    const columnCount = Math.max(1, ...data.map((row) => row.length));
    const intrinsic = Array(columnCount).fill(0);
    for (const row of data) row.forEach((cell, index) => { intrinsic[index] = Math.max(intrinsic[index], this.intrinsicWidth(cell) + 16); });
    const totalIntrinsic = intrinsic.reduce((sum, value) => sum + value, 0);
    const widths = intrinsic.map((value) => totalIntrinsic > box.contentWidth ? value / totalIntrinsic * box.contentWidth : value);
    let remainder = box.contentWidth - widths.reduce((sum, value) => sum + value, 0);
    if (remainder > 0) widths[widths.length - 1] += remainder;
    const spacing = parseLength(box.style['border-spacing'], this.lengthContext(box.style, box.contentWidth)) || 0;
    let y = 0;
    for (const rowElement of rows) {
      const rowBox = this.createBox(rowElement);
      rowBox.x = box.contentX;
      rowBox.y = box.contentY + y;
      rowBox.children = [];
      let rowHeight = 0;
      const cells = rowElement.children.filter((cell) => cell.localName === 'td' || cell.localName === 'th');
      let x = spacing;
      cells.forEach((cell, index) => {
        const cellBox = this.createBox(cell);
        this.layoutBox(cellBox, box.contentX + x, box.contentY + y, widths[index] || 0, this.viewport.height);
        cellBox.inFlow = true;
        rowBox.children.push(cellBox);
        rowHeight = Math.max(rowHeight, cellBox.marginBoxHeight);
        x += (widths[index] || 0) + spacing;
      });
      rowBox.contentWidth = box.contentWidth;
      rowBox.contentHeight = rowHeight;
      rowBox.borderBoxWidth = rowBox.contentWidth;
      rowBox.borderBoxHeight = rowHeight;
      rowBox.marginBoxWidth = rowBox.borderBoxWidth;
      rowBox.marginBoxHeight = rowHeight;
      rowBox.inFlow = true;
      box.children.push(rowBox);
      y += rowHeight + spacing;
    }
    box.contentHeight = explicitHeight ?? Math.max(0, y - spacing);
  }

  collectPositioned(box) {
    const result = [];
    for (const item of this.flowItems(box)) {
      if (item.type !== 'element' || !item.style) continue;
      if (item.style.position === 'absolute' || item.style.position === 'fixed') {
        if (!item.pseudo && item.element === box.element) throw new Error(`Layout recursion: ${box.element.localName}.${box.element.className} se posicionó a sí mismo`);
        const child = this.createBox(item.element, item.style, item.pseudo);
        child.inFlow = false;
        result.push(child);
      }
    }
    return result;
  }

  layoutPositioned(box, containingWidth, containingHeight) {
    for (const child of box.positioned || []) {
      const style = child.style;
      const isFixed = style.position === 'fixed';
      const cbWidth = isFixed ? this.viewport.width : box.borderBoxWidth || containingWidth;
      const cbHeight = isFixed ? this.viewport.height : box.borderBoxHeight || containingHeight;
      const context = this.lengthContext(style, cbWidth, cbHeight);
      const left = parseLength(style.left, context);
      const right = parseLength(style.right, context);
      const top = parseLength(style.top, context);
      const bottom = parseLength(style.bottom, context);
      let width = child.specifiedWidth;
      if (width == null && left != null && right != null) width = Math.max(0, cbWidth - left - right);
      let height = child.specifiedHeight;
      if (height == null && top != null && bottom != null) height = Math.max(0, cbHeight - top - bottom);
      const baseX = isFixed ? 0 : box.contentX;
      const baseY = isFixed ? 0 : box.contentY;
      child.x = baseX + (left != null ? left : right != null ? cbWidth - right - (child.specifiedWidth ?? this.intrinsicWidth(child.element)) : 0) + child.marginLeft;
      child.y = baseY + (top != null ? top : bottom != null ? cbHeight - bottom - (child.specifiedHeight ?? this.intrinsicHeight(child.element)) : 0) + child.marginTop;
      this.layoutBox(child, child.x, child.y, width ?? this.intrinsicWidth(child.element), height ?? this.intrinsicHeight(child.element), {
        forcedContentWidth: width != null && style['box-sizing'] !== 'border-box' ? width : undefined,
        forcedContentHeight: height != null && style['box-sizing'] !== 'border-box' ? height : undefined,
        shrinkToFit: width == null,
      });
      child.inFlow = false;
      box.children.push(child);
    }
    box.positioned = [];
  }

  minContentWidth(element) {
    if (!element) return 0;
    const style = element.computedStyle || {};
    if (style.display === 'none') return 0;
    if (String(style.width || '').includes('%')) return 0;
    const context = this.lengthContext(style, this.viewport.width);
    if (REPLACED.has(element.localName)) {
      if (String(style.width || '').includes('%')) return 0;
      const resource = this.resources?.images?.get(element.getAttribute('src'));
      return resource?.naturalWidth || parseLength(element.getAttribute('width'), context) || 0;
    }
    const specified = parseLength(style.width, context);
    if (specified != null) return style['box-sizing'] === 'border-box' ? specified : specified + (parseLength(style['padding-left'], context) || 0) + (parseLength(style['padding-right'], context) || 0);
    if (FORM_CONTROLS.has(element.localName)) return this.intrinsicWidth(element);
    let maximum = 0;
    let inline = 0;
    for (const node of element.childNodes) {
      if (node.nodeType === 3) {
        for (const word of String(node.data).trim().split(/\s+/).filter(Boolean)) maximum = Math.max(maximum, this.text.measure(word, style, this.rootFontSize, this.viewport));
      } else if (node.nodeType === 1) {
        const child = node.computedStyle || {};
        if (BLOCK_DISPLAYS.has(child.display) || child.display === 'flex' || child.display === 'grid') {
          maximum = Math.max(maximum, this.minContentWidth(node));
        } else inline += this.minContentWidth(node);
      }
    }
    return Math.max(maximum, inline);
  }

  intrinsicWidth(element) {
    if (!element) return 0;
    const style = element.computedStyle || {};
    if (style.display === 'none') return 0;
    const context = this.lengthContext(style, this.viewport.width);
    const specified = parseLength(style.width, context);
    if (specified != null) return style['box-sizing'] === 'border-box' ? specified : specified + (parseLength(style['padding-left'], context) || 0) + (parseLength(style['padding-right'], context) || 0) + (parseLength(style['border-left-width'], context) || 0) + (parseLength(style['border-right-width'], context) || 0);
    if (REPLACED.has(element.localName)) {
      const resource = this.resources?.images?.get(element.getAttribute('src'));
      return resource?.naturalWidth || parseLength(element.getAttribute('width'), context) || 300;
    }
    if (FORM_CONTROLS.has(element.localName)) {
      const context = this.lengthContext(style, this.viewport.width);
      const chrome = (parseLength(style['padding-left'], context) || 0) + (parseLength(style['padding-right'], context) || 0) + (parseLength(style['border-left-width'], context) || 0) + (parseLength(style['border-right-width'], context) || 0);
      return Math.max(60, this.text.measure(element.value || element.textContent || ' '.repeat(10), style, this.rootFontSize, this.viewport) + chrome);
    }
    if (style.display === 'flex' || style.display === 'inline-flex') {
      const children = element.children.filter((child) => child.computedStyle?.display !== 'none' && !['absolute', 'fixed'].includes(child.computedStyle?.position));
      if (!children.length) {
        const chrome = (parseLength(style['padding-left'], context) || 0) + (parseLength(style['padding-right'], context) || 0);
        return this.text.measure(element.textContent, style, this.rootFontSize, this.viewport) + chrome;
      }
      const gap = parseLength(style.gap, context) || parseLength(style['column-gap'], context) || 0;
      return children.reduce((sum, child) => sum + this.intrinsicWidth(child), 0) + Math.max(0, children.length - 1) * gap;
    }
    let maxLine = 0;
    let current = 0;
    for (const node of element.childNodes) {
      if (node.nodeType === 3) {
        for (const part of String(node.data).split(/\s+/)) current += this.text.measure(`${part} `, style, this.rootFontSize, this.viewport);
      } else if (node.nodeType === 1) {
        if (BLOCK_DISPLAYS.has(node.computedStyle?.display)) { maxLine = Math.max(maxLine, current); current = 0; maxLine = Math.max(maxLine, this.intrinsicWidth(node)); }
        else current += this.intrinsicWidth(node);
      }
    }
    return Math.max(maxLine, current, element.childNodes.length ? 0 : this.text.measure(element.textContent, style, this.rootFontSize, this.viewport));
  }

  intrinsicHeight(element) {
    if (!element) return 0;
    const style = element.computedStyle || {};
    const context = this.lengthContext(style, this.viewport.width, this.viewport.height);
    const chromeY = (parseLength(style['padding-top'], context) || 0) + (parseLength(style['padding-bottom'], context) || 0) + (parseLength(style['border-top-width'], context) || 0) + (parseLength(style['border-bottom-width'], context) || 0);
    const specified = parseLength(style.height, context);
    if (specified != null) return (style['box-sizing'] === 'border-box' ? specified : specified + chromeY);
    if (element.localName === 'img' || element.localName === 'svg') return this.intrinsicWidth(element) * 0.6;
    if (FORM_CONTROLS.has(element.localName)) return Math.max(parseLength(style['min-height'], context) || 0, element.localName === 'textarea' ? 64 + chromeY : this.text.lineHeight(style, this.rootFontSize, this.viewport) + chromeY);
    const lineCount = Math.max(1, Math.ceil(this.intrinsicWidth(element) / Math.max(1, this.viewport.width)));
    return Math.max(parseLength(style['min-height'], context) || 0, lineCount * this.text.lineHeight(style, this.rootFontSize, this.viewport) + chromeY);
  }

  getBox(element) { return this.elementBoxes.get(element) || null; }

  getBoundingClientRect(element) {
    const box = this.getBox(element);
    if (!box) return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    const rect = box._visualRect || paintedRect(box, this);
    let x = rect.x - (this.scrollX || 0);
    let y = rect.y - (this.scrollY || 0);
    let width = rect.width;
    let height = rect.height;
    const transform = resolveTransformLengths(box.style.transform, box, this);
    if (transform !== 'none') {
      const [a, b, c, d, e, f] = transformToMatrix(parseTransform(transform));
      const [originX, originY] = resolveTransformOrigin(box.style['transform-origin'], width, height);
      const corners = [[0, 0], [width, 0], [width, height], [0, height]].map(([px, py]) => {
        const dx = px - originX;
        const dy = py - originY;
        return [x + originX + a * dx + c * dy + e, y + originY + b * dx + d * dy + f];
      });
      const xs = corners.map((point) => point[0]);
      const ys = corners.map((point) => point[1]);
      x = Math.min(...xs);
      y = Math.min(...ys);
      width = Math.max(...xs) - x;
      height = Math.max(...ys) - y;
    }
    return { x, y, left: x, top: y, right: x + width, bottom: y + height, width, height };
  }

  hitTest(x, y) {
    const pageX = x + (this.scrollX || 0);
    const pageY = y + (this.scrollY || 0);
    for (let index = this.paintBoxes.length - 1; index >= 0; index--) {
      const box = this.paintBoxes[index];
      if (!box.element || box.style.display === 'none' || box.style.visibility === 'hidden' || box.style['pointer-events'] === 'none') continue;
      const rect = box._visualRect || paintedRect(box, this);
      if (pageX >= rect.x && pageX <= rect.x + rect.width && pageY >= rect.y && pageY <= rect.y + rect.height) return box.element;
    }
    return null;
  }

  flattenPaint(box, output = []) {
    output.push(box);
    const children = [...box.children].sort(comparePaintOrder);
    for (const child of children) this.flattenPaint(child, output);
    return output;
  }
}

class LayoutBox {
  constructor(element, style, pseudo = null) {
    this.element = element;
    this.style = style;
    this.pseudo = pseudo;
    this.children = [];
    this.positioned = [];
    this.inlineLines = [];
    this.inFlow = true;
    this.x = 0; this.y = 0;
    this.contentX = 0; this.contentY = 0;
    this.contentWidth = 0; this.contentHeight = 0;
    this.borderBoxWidth = 0; this.borderBoxHeight = 0;
    this.marginBoxWidth = 0; this.marginBoxHeight = 0;
    this.marginTop = 0; this.marginRight = 0; this.marginBottom = 0; this.marginLeft = 0;
    this.paddingTop = 0; this.paddingRight = 0; this.paddingBottom = 0; this.paddingLeft = 0;
    this.borderTop = 0; this.borderRight = 0; this.borderBottom = 0; this.borderLeft = 0;
    this.specifiedWidth = null; this.specifiedHeight = null;
    this.scrollWidth = 0; this.scrollHeight = 0;
  }
}

function collapseMargins(previous, next) {
  if (previous >= 0 && next >= 0) return Math.max(previous, next);
  if (previous <= 0 && next <= 0) return Math.min(previous, next);
  return previous + next;
}

function parseFlex(value) {
  const parts = String(value || '0 1 auto').trim().split(/\s+/);
  if (parts.length === 1 && /^[\d.]+$/.test(parts[0])) return { grow: Number(parts[0]), shrink: 1, basis: 'auto' };
  if (parts.length === 1 && parts[0] === 'none') return { grow: 0, shrink: 0, basis: 'auto' };
  return { grow: Number(parts[0] || 0), shrink: Number(parts[1] ?? 1), basis: parts[2] || 'auto' };
}

function flexBasis(entry, vertical, layout, width, height) {
  if (entry.flex.basis !== 'auto') return parseLength(entry.flex.basis, layout.lengthContext(entry.style, width, height)) || 0;
  const specified = parseLength(vertical ? entry.style.height : entry.style.width, layout.lengthContext(entry.style, width, height));
  if (specified != null) return specified;
  return vertical ? layout.intrinsicHeight(entry.element) : layout.intrinsicWidth(entry.element);
}

function specifiedCross(entry, vertical, layout, width, height) {
  const value = vertical ? entry.style.width : entry.style.height;
  return parseLength(value, layout.lengthContext(entry.style, width, height));
}

function parseGridTemplate(template, availableWidth, context, gap = 0) {
  const value = String(template || 'none');
  if (value === 'none' || value === 'subgrid') return [availableWidth];
  const tokens = splitGridTokens(value);
  const expanded = [];
  for (let index = 0; index < tokens.length; index++) {
    const repeat = /^repeat\((\d+),(.*)\)$/i.exec(tokens[index]);
    if (repeat) {
      const count = Math.min(50, Number(repeat[1]));
      const inner = splitGridTokens(repeat[2]);
      for (let iteration = 0; iteration < count; iteration++) expanded.push(...inner);
    } else expanded.push(tokens[index]);
  }
  let fractions = 0;
  let fixed = 0;
  const tracks = expanded.map((token) => {
    const minmax = /^minmax\(([^,]+),([^)]+)\)$/i.exec(token);
    const measure = minmax ? minmax[2] : token;
    const fr = /^([\d.]+)fr$/i.exec(measure);
    if (fr) { fractions += Number(fr[1]); return { fr: Number(fr[1]), min: minmax ? parseLength(minmax[1], context) || 0 : 0 }; }
    const length = parseLength(measure, context);
    if (length != null) { fixed += length; return { fixed: length }; }
    return { auto: true };
  });
  if (!tracks.length) return [availableWidth];
  const trackSpace = Math.max(0, availableWidth - gap * Math.max(0, tracks.length - 1));
  if (!fractions) return tracks.map((track) => track.fixed ?? Math.max(0, (trackSpace - fixed) / tracks.length));
  const available = Math.max(0, trackSpace - fixed);
  return tracks.map((track) => track.fr != null ? Math.max(track.min, available * track.fr / fractions) : track.fixed ?? 0);
}

function splitGridTokens(value) {
  const tokens = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index++) {
    if (value[index] === '(') depth++;
    else if (value[index] === ')') depth--;
    else if (/\s/.test(value[index]) && depth === 0) { if (value.slice(start, index).trim()) tokens.push(value.slice(start, index).trim()); start = index + 1; }
  }
  if (value.slice(start).trim()) tokens.push(value.slice(start).trim());
  return tokens;
}

function generatedContent(value, element) {
  const strings = [...String(value).matchAll(/(['"])(.*?)\1/g)].map((match) => match[2]);
  const attrs = [...String(value).matchAll(/attr\(([^)]+)\)/g)].map((match) => element.getAttribute(match[1].trim()) || '');
  return strings.concat(attrs).join('');
}

function comparePaintOrder(left, right) {
  const leftPositioned = left.style.position === 'absolute' || left.style.position === 'fixed' || left.style.position === 'relative';
  const rightPositioned = right.style.position === 'absolute' || right.style.position === 'fixed' || right.style.position === 'relative';
  if (leftPositioned !== rightPositioned) return leftPositioned ? 1 : -1;
  return (left.zIndex || 0) - (right.zIndex || 0);
}

function resolveTransformOrigin(value, width, height) {
  const parts = splitSpaceTopLevel(value || '50% 50%');
  const keywords = { left: '0%', center: '50%', right: '100%', top: '0%', bottom: '100%' };
  const resolve = (part, axis, size) => {
    const lower = String(part).trim().toLowerCase();
    const keyword = axis === 'x' ? { left: '0%', center: '50%', right: '100%' }[lower] : { top: '0%', center: '50%', bottom: '100%' }[lower];
    return parseLength(keyword || part, { percentBase: size }) ?? size / 2;
  };
  if (parts.length === 1) {
    const lower = parts[0].toLowerCase();
    if (lower in keywords && !['left', 'center', 'right'].includes(lower)) return [width / 2, resolve(parts[0], 'y', height)];
    return [resolve(parts[0], 'x', width), height / 2];
  }
  return [resolve(parts[0], 'x', width), resolve(parts[1], 'y', height)];
}

function resolveTransformLengths(value, box, layout) {
  return String(value || 'none').replace(/(translate(?:x|y)?)\(([^)]+)\)/gi, (_full, rawName, args) => {
    const name = rawName.toLowerCase();
    const fontSize = layout.text.fontSize(box.style, layout.rootFontSize, layout.viewport);
    const parts = args.split(/[\s,]+/).filter(Boolean).map((part, index) => {
      const axis = name === 'translatey' ? 'y' : name === 'translatex' ? 'x' : index === 0 ? 'x' : 'y';
      const percentBase = axis === 'x' ? box.borderBoxWidth : box.borderBoxHeight;
      return `${parseLength(part, { fontSize, rootFontSize: layout.rootFontSize, percentBase }) || 0}px`;
    });
    return `${name}(${parts.join(', ')})`;
  });
}

export function paintedRect(box, layout) {
  let x = box.x;
  let y = box.y;
  if (box.style.position === 'fixed') {
    x += layout.scrollX || 0;
    y += layout.scrollY || 0;
  } else if (box.style.position === 'sticky') {
    const scroll = layout.scrollY || 0;
    const original = box._stickyOriginalY ?? box.y;
    if (box._stickyOriginalY == null) box._stickyOriginalY = box.y;
    const top = parseLength(box.style.top, layout.lengthContext(box.style, layout.viewport.width)) || 0;
    y = Math.max(original, top + scroll);
  }
  return { x, y, width: box.borderBoxWidth, height: box.borderBoxHeight };
}
