// Elementos reemplazados — layout de <svg>, <img>, <canvas>:
// resuelven tamaño natural (viewBox, atributos, imagen cargada) y ratio.

import { Element } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { Box } from './box';
import { LayoutEngine, ContainingBlock } from './layout';

function preferredRatio(raw: string, intrinsic: number | null): number | null {
  const source = raw.trim();
  const withoutAuto = source.replace(/\bauto\b/i, '').trim();
  if (!withoutAuto) return /\bauto\b/i.test(source) ? intrinsic : null;
  const number = '[+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
  const match = withoutAuto.match(new RegExp(`^(${number})(?:\\s*\\/\\s*(${number}))?$`, 'i'));
  if (!match) return null;
  const numerator = Number(match[1]);
  const denominator = Number(match[2] ?? 1);
  if (!(numerator > 0) || !(denominator > 0)) return null;
  const specified = numerator / denominator;
  return /\bauto\b/i.test(source) ? intrinsic ?? specified : specified;
}

export function installReplacedLayout(engine: LayoutEngine) {
  engine._svgImpl = function layoutSvgBox(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    const box = new Box(el, cs);
    box.x = absX;
    box.y = absY;
    box.display = cs.display === 'inline' ? 'inline-block' : cs.display;
    const containerW = cb.width;
    const percentageBasis = cb.boxModelPercentageBasis ?? containerW;
    const margins = engine.readMargins(cs, percentageBasis);
    box.marginTop = margins.top; box.marginRight = margins.right;
    box.marginBottom = margins.bottom; box.marginLeft = margins.left;
    const paddings = engine.resolveSideLengths(cs, 'padding', percentageBasis);
    box.paddingTop = paddings[0]; box.paddingRight = paddings[1];
    box.paddingBottom = paddings[2]; box.paddingLeft = paddings[3];
    box.borders = engine.readBorders(cs, containerW);
    box.borderRadius = engine.readRadii(cs, undefined, undefined);
    const borderW = box.borders[3].width + box.borders[1].width;
    const borderH = box.borders[0].width + box.borders[2].width;
    const padW = box.paddingLeft + box.paddingRight;
    const padH = box.paddingTop + box.paddingBottom;

    // Tamaño: CSS width/height → attrs → viewBox → default 300x150
    const cssW = engine.resolveInlineSize(el, cs, cs.get('width'), containerW);
    const cssH = engine.resolveLen(cs, cs.get('height'), undefined, cb.height ?? undefined, 'y');
    const attrW = parseFloat(el.getAttribute('width') ?? '');
    const attrH = parseFloat(el.getAttribute('height') ?? '');
    const vb = (el.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(parseFloat);
    const vbW = vb.length === 4 && vb[2] > 0 ? vb[2] : null;
    const vbH = vb.length === 4 && vb[3] > 0 ? vb[3] : null;

    let width = cssW ?? (!isNaN(attrW) ? attrW : null) ?? (vbW !== null && cssH === null ? vbW : 300);
    let height = cssH ?? (!isNaN(attrH) ? attrH : null) ?? (vbH !== null && cssW === null ? vbH : 150);
    // A specified preferred ratio overrides the intrinsic viewBox ratio;
    // `auto <ratio>` keeps the intrinsic value when one is available.
    const naturalRatio = vbW && vbH ? vbW / vbH : null;
    const ratio = preferredRatio(cs.get('aspect-ratio'), naturalRatio);
    if (cssW !== null && cssH === null && ratio !== null) height = width / ratio;
    if (cssH !== null && cssW === null && ratio !== null) width = height * ratio;
    if (cs.boxSizing === 'border-box') {
      if (cssW !== null) width = Math.max(0, width - padW - borderW);
      if (cssH !== null) height = Math.max(0, height - padH - borderH);
    }
    // width: auto en flujo (inline-block)
    if (cssW === null && isNaN(attrW) && cb.width < 100000 && cs.display !== 'inline') {
      // mantener el natural
    }

    box.contentW = width;
    box.contentH = height;
    box.width = width + padW + borderW;
    box.height = height + padH + borderH;
    engine.applyRadiiTo(box);
    box.baseline = box.height + box.marginBottom;
    if (cs.position === 'sticky') {
      const left = engine.resolveLen(cs, cs.get('left'), engine.viewport.width, undefined, 'x');
      const right = engine.resolveLen(cs, cs.get('right'), engine.viewport.width, undefined, 'x');
      const rtlBothSides = left !== null && right !== null && cs.get('direction') === 'rtl';
      const top = engine.resolveLen(cs, cs.get('top'), undefined, engine.viewport.height, 'y');
      const bottom = engine.resolveLen(cs, cs.get('bottom'), undefined, engine.viewport.height, 'y');
      box.sticky = {
        flowX: box.x, flowY: box.y,
        left: rtlBothSides ? undefined : left ?? undefined,
        right: left !== null && right !== null && !rtlBothSides ? undefined : right ?? undefined,
        top: top ?? undefined, bottom: bottom ?? undefined,
        appliedY: 0, appliedX: 0,
        parentBox: cb.box ?? undefined,
      };
    }
    box.resolveTransform();
    return box;
  };
}

/** Resuelve la altura natural de un <img> según su ancho ya resuelto. */
export function imgHeightForWidth(img: Element, width: number): number | null {
  const natural = (img as any)._loadedImage as HTMLImageElement | null;
  const naturalW = natural?.naturalWidth ?? 0;
  const naturalH = natural?.naturalHeight ?? 0;
  if (naturalW > 0 && naturalH > 0) return width * naturalH / naturalW;
  // SVG externo
  const svgDoc = (img as any)._svgDocument as Element | null;
  if (svgDoc) {
    const vb = (svgDoc.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(parseFloat);
    if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return width * vb[3] / vb[2];
  }
  return null;
}
