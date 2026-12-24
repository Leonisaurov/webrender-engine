// Flexbox — implementación del algoritmo de CSS Flexbox (nivel 1):
// ejes principal/cruzado, flex-grow/shrink/basis con congelación, wrap,
// justify-content, align-items/self/content, gap, order.

import { Element } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { Box } from './box';
import { LayoutEngine, ContainingBlock, INTRINSIC_SENTINEL, collapseMargins, applyAutoMargins, anonymousItemText, preferredAspectRatio as preferredRatioForElement } from './layout';

interface FlexItem {
  element: Element;
  style: ComputedStyle;
  box: Box | null;
  /** base main size (content-box) */
  baseSize: number;
  grow: number;
  shrink: number;
  order: number;
  align: string;
  margins: ReturnType<LayoutEngine['readMargins']>;
  /** padding/border en el eje principal (para pasar border-box al probe) */
  itemPadMain: number;
  itemBorderMain: number;
  outerMain: number;   // main + margins
  outerCross: number;
  frozen: boolean;
  mainSize: number;
  /** Minimum outer size used by flex shrink (includes CSS automatic minimum). */
  minMain: number;
  /** Maximum outer size used when the flex target is clamped. */
  maxMain: number;
  /** Preferred ratio used to transfer a definite size between flex axes. */
  preferredRatio: number | null;
  /** containing block que se usó para medir el tamaño del eje cruzado */
  probeWidth: number;
  probeHeight: number | null;
  isAnonymousText?: boolean;
  minContentHeight?: number;
  maxContentHeight?: number;
  /** The resolved flex-basis supplies the main size in place of width/height. */
  hasResolvedBasis?: boolean;
  /** Shared baseline offset of the item's border box in a vertical flex container. */
  verticalBaseline?: { offset: number; fromEnd: boolean };
}

export function createFlexLayout(engine: LayoutEngine) {
  const firstBaseline = (item: FlexItem): number => {
    const box = item.box!;
    const line = box.lineInfos[0];
    if (line) return line.baseline - box.y;
    if (box.baseline > 0) return box.baseline;
    // Si el item no genera una baseline de texto, CSS Flexbox sintetiza una
    // en el borde inferior de su caja.
    return box.height;
  };

  return function layoutFlex(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number, _display: string): Box {
    const box = new Box(el, cs);
    box.x = absX;
    box.y = absY;
    box.display = cs.display === 'inline-flex' ? 'inline-block' : cs.display;
    box.positioned = cs.position;
    const containerW = cb.width;

    const percentageBasis = cb.boxModelPercentageBasis ?? containerW;
    const margins = engine.readMargins(cs, percentageBasis);
    box.marginTop = margins.top; box.marginRight = margins.right;
    box.marginBottom = margins.bottom; box.marginLeft = margins.left;
    box.marginTopAuto = margins.topAuto; box.marginRightAuto = margins.rightAuto;
    box.marginBottomAuto = margins.bottomAuto; box.marginLeftAuto = margins.leftAuto;
    const paddings = engine.resolveSideLengths(cs, 'padding', percentageBasis);
    box.paddingTop = paddings[0]; box.paddingRight = paddings[1];
    box.paddingBottom = paddings[2]; box.paddingLeft = paddings[3];
    box.borders = engine.readBorders(cs, containerW);
    box.borderRadius = engine.readRadii(cs, undefined, undefined);

    const borderW = box.borders[3].width + box.borders[1].width;
    const borderH = box.borders[0].width + box.borders[2].width;
    const padW = box.paddingLeft + box.paddingRight;
    const padH = box.paddingTop + box.paddingBottom;

    // flex-direction names logical axes; all geometry below uses physical X/Y.
    const flexDirection = cs.get('flex-direction');
    const isFlexRow = flexDirection.startsWith('row');
    const isReverse = cs.get('flex-direction').endsWith('reverse');
    const writingMode = cs.get('writing-mode').toLowerCase();
    const verticalWriting = /^(?:vertical|sideways)/.test(writingMode);
    const directionRtl = cs.get('direction') === 'rtl';
    const mainIsX = isFlexRow !== verticalWriting;
    const verticalInlineFlex = verticalWriting && cs.display === 'inline-flex';
    // Physical main-start can point toward the right or bottom. `*-reverse`
    // flips that side without changing the source order of the flex items.
    let mainStartAtMax = mainIsX
      ? (verticalWriting ? !isFlexRow && writingMode.endsWith('-rl') : isFlexRow && directionRtl)
      : (verticalWriting && isFlexRow && directionRtl);
    if (isReverse) mainStartAtMax = !mainStartAtMax;
    const mainMarginStart = (item: FlexItem) => mainIsX
      ? (mainStartAtMax ? item.margins.right : item.margins.left)
      : (mainStartAtMax ? item.margins.bottom : item.margins.top);
    const mainMarginEnd = (item: FlexItem) => mainIsX
      ? (mainStartAtMax ? item.margins.left : item.margins.right)
      : (mainStartAtMax ? item.margins.top : item.margins.bottom);
    const mainMarginStartAuto = (item: FlexItem) => mainIsX
      ? (mainStartAtMax ? item.margins.rightAuto : item.margins.leftAuto)
      : (mainStartAtMax ? item.margins.bottomAuto : item.margins.topAuto);
    const mainMarginEndAuto = (item: FlexItem) => mainIsX
      ? (mainStartAtMax ? item.margins.leftAuto : item.margins.rightAuto)
      : (mainStartAtMax ? item.margins.topAuto : item.margins.bottomAuto);
    const setMainMarginStart = (item: FlexItem, value: number) => {
      if (mainIsX) {
        if (mainStartAtMax) item.margins.right = value; else item.margins.left = value;
      } else if (mainStartAtMax) item.margins.bottom = value; else item.margins.top = value;
    };
    const setMainMarginEnd = (item: FlexItem, value: number) => {
      if (mainIsX) {
        if (mainStartAtMax) item.margins.left = value; else item.margins.right = value;
      } else if (mainStartAtMax) item.margins.top = value; else item.margins.bottom = value;
    };
    const wrapMode = cs.get('flex-wrap');
    const justify = cs.get('justify-content');
    const justifyParts = justify.trim().toLowerCase().split(/\s+/);
    const justifyMode = justifyParts[justifyParts.length - 1] ?? 'flex-start';
    const justifySafety = justifyParts[0] === 'safe' || justifyParts[0] === 'unsafe' ? justifyParts[0] : null;
    const alignItems = cs.get('align-items') === 'normal' ? 'stretch' : cs.get('align-items');
    const alignContentRaw = cs.get('align-content');
    const alignContentParts = alignContentRaw.trim().toLowerCase().split(/\s+/);
    const alignContentValue = alignContentParts[alignContentParts.length - 1] ?? 'normal';
    const alignContentMode = verticalWriting && alignContentValue === 'normal' && wrapMode !== 'nowrap'
      ? 'stretch' : alignContentValue;
    const alignContentSafety = alignContentParts[0] === 'safe' || alignContentParts[0] === 'unsafe'
      ? alignContentParts[0] : null;
    // The inline-flex shrink-to-fit hint currently describes physical width;
    // it is the flex main size only for a horizontal row.
    const knownMain = mainIsX && !verticalWriting ? cb.inlineFlexWidth : undefined;
    let explicitMain = knownMain !== undefined ? knownMain : (mainIsX
      ? engine.resolveInlineSize(el, cs, cs.get('width'), containerW)
      : engine.resolveLen(cs, cs.get('height'), undefined, cb.height ?? undefined, 'y'));
    let explicitCross = mainIsX
      ? engine.resolveLen(cs, cs.get('height'), undefined, cb.height ?? undefined, 'y')
      : engine.resolveInlineSize(el, cs, cs.get('width'), containerW);
    if (verticalInlineFlex && mainIsX && explicitMain === null) {
      const intrinsic = engine.flexMaxContent(el, cs);
      explicitMain = cs.boxSizing === 'border-box' ? intrinsic : Math.max(0, intrinsic - padW - borderW);
    }
    let minMain = mainIsX
      ? engine.resolveInlineSize(el, cs, cs.get('min-width'), containerW)
      : engine.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
    let maxMain = mainIsX
      ? engine.resolveInlineSize(el, cs, cs.get('max-width'), containerW)
      : engine.resolveLen(cs, cs.get('max-height'), undefined, cb.height ?? undefined, 'y');

    // Determinar main content size disponible
    let mainSize: number; // content-box
    if (explicitMain !== null) {
      mainSize = cs.boxSizing === 'border-box'
        ? Math.max(0, explicitMain - (mainIsX ? padW + borderW : padH + borderH)) : explicitMain;
    } else if (cb.width >= INTRINSIC_SENTINEL - 1 && mainIsX) {
      // medición intrínseca: suma de bases
      mainSize = INTRINSIC_SENTINEL;
    } else {
      // NOTA: para column con altura auto, mainSize provisional = 0; tras
      // medir las bases se reemplaza por la suma del contenido (más abajo).
      mainSize = mainIsX ? Math.max(0, containerW - padW - borderW) : 0;
    }

    // Flex gaps follow the flex axes: in a vertical writing mode a logical
    // row's column-gap is physically vertical, while row-gap is horizontal.
    // Percentage gaps use the size of the physical axis they occupy.
    const crossPadBorderForGap = mainIsX ? padH + borderH : padW + borderW;
    const crossContainingBlockForGap = mainIsX ? cb.height : cb.width;
    const crossGapBasis = explicitCross !== null
      ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - crossPadBorderForGap : explicitCross)
      : (crossContainingBlockForGap == null ? undefined : Math.max(0, crossContainingBlockForGap - crossPadBorderForGap));
    const resolveGap = (raw: string, axis: 'x' | 'y', basis: number) =>
      engine.resolveLen(cs, raw, axis === 'x' ? basis : undefined, axis === 'y' ? basis : undefined, axis) ?? 0;
    const mainGapRaw = isFlexRow ? cs.get('column-gap') : cs.get('row-gap');
    const crossGapRaw = isFlexRow ? cs.get('row-gap') : cs.get('column-gap');
    const mainAxis = mainIsX ? 'x' : 'y';
    const sizedHeight = cs.get('height');
    const heightIsIntrinsic = /^(min-content|max-content|fit-content)$/.test(sizedHeight);
    const minHeight = cs.get('min-height');
    const maxHeight = cs.get('max-height');
    let intrinsicMinCross: number | null = null;
    let intrinsicMaxCross: number | null = null;
    const heightLimitsAreIntrinsic = /^(min-content|max-content|fit-content)$/.test(minHeight) ||
      /^(min-content|max-content|fit-content)$/.test(maxHeight);
    const crossAxis = mainIsX ? 'y' : 'x';
    const crossAxisStartAtMaxBase = mainIsX
      ? (verticalWriting && !isFlexRow && directionRtl)
      : (verticalWriting ? isFlexRow && writingMode.endsWith('-rl') : !isFlexRow && directionRtl);
    const crossAxisStartAtMax = crossAxisStartAtMaxBase !== (wrapMode === 'wrap-reverse');
    let mainGap = resolveGap(mainGapRaw, mainAxis, mainSize);
    const crossGap = crossGapBasis === undefined ? 0 : resolveGap(crossGapRaw, crossAxis, crossGapBasis);

    // A vertical containing block's inline size is its physical content height.
    const inlineSize = mainIsX ? explicitCross : explicitMain;
    const boxModelPercentageBasis = verticalWriting && inlineSize !== null
      ? Math.max(0, inlineSize - (cs.boxSizing === 'border-box' ? padH + borderH : 0)) : undefined;

    // Recoger items
    const rawItems: Array<{ element: Element; style: ComputedStyle }> = [];
    let textBuffer = '';
    let textStyle = cs;
    const flushText = () => {
      const text = anonymousItemText(textBuffer, textStyle);
      if (text !== null) {
        const anon = engine.makeAnonymousTextElement(text, textStyle);
        (anon as any)._owner = el;
        rawItems.push({ element: anon, style: anon._computedStyle });
        textBuffer = '';
      } else {
        textBuffer = '';
      }
    };
    for (const child of engine.formattingChildren(el)) {
      if (child.element) {
        flushText();
        // blockificación: los hijos inline se vuelven items de bloque (§4)
        const cStyle = engine.blockifyStyle(child.style, child.element);
        rawItems.push({ element: child.element, style: cStyle });
      } else if (child.textNode) {
        if (textBuffer && textStyle !== child.style) flushText();
        textStyle = child.style;
        textBuffer += child.textNode.data;
      }
    }
    flushText();

    // Orden y filtrado de items fuera de flujo
    const items: FlexItem[] = [];
    let staticY = 0;
    for (const raw of rawItems) {
      const st = raw.style;
      if (st.position === 'absolute' || st.position === 'fixed') {
        (el as any)._absChildren = (el as any)._absChildren ?? [];
        engine.registerAbsOwner(el);
        (el as any)._absChildren.push({ element: raw.element, style: st, staticX: 0, staticY: staticY });
        continue;
      }
      const order = parseInt(st.get('order'), 10) || 0;
      const grow = parseFloat(st.get('flex-grow')) || 0;
      const shrink = parseFloat(st.get('flex-shrink'));
      const shrinkVal = isNaN(shrink) ? 1 : shrink;
      let align = st.get('align-self');
      if (align === 'auto' || align === 'normal') align = alignItems;
      const itemPadding = engine.resolveSideLengths(st, 'padding', boxModelPercentageBasis ?? containerW);
      const itemBorders = engine.readBorders(st, containerW);
      items.push({
        element: raw.element, style: st, box: null,
        baseSize: 0, grow, shrink: shrinkVal, order, align,
        margins: engine.readMargins(st, boxModelPercentageBasis ?? cb.width),
        itemPadMain: mainIsX ? itemPadding[1] + itemPadding[3] : itemPadding[0] + itemPadding[2],
        itemBorderMain: mainIsX ? itemBorders[1].width + itemBorders[3].width : itemBorders[0].width + itemBorders[2].width,
        outerMain: 0, outerCross: 0, frozen: false, mainSize: 0, minMain: 0, maxMain: Infinity,
        probeWidth: 0, probeHeight: null, preferredRatio: preferredRatioForElement(raw.element, st),
      });
    }
    items.sort((a, b) => a.order - b.order);

    const widthForHeightProbe = !mainIsX && explicitCross !== null
      ? Math.max(0, explicitCross - (cs.boxSizing === 'border-box' ? padW + borderW : 0))
      : Math.max(0, cb.width - padW - borderW);
    const measureHeight = (item: FlexItem, minimum: boolean, width = widthForHeightProbe) => {
      const style = item.style;
      if (/^(?:vertical|sideways)-/.test(style.get('writing-mode')) &&
          engine.resolveLen(style, style.get('height'), undefined, undefined, 'y') === null) {
        return engine.measureVerticalInlineContentHeight(item.element, style, width, minimum, boxModelPercentageBasis);
      }
      return engine.layoutElement(item.element, style, {
        width, height: null, boxModelPercentageBasis, x: 0, y: 0, box: null, isInitial: false,
      }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true }).height;
    };
    const measureMainHeight = (item: FlexItem, minimum: boolean) => {
      const key = minimum ? 'minContentHeight' : 'maxContentHeight';
      return item[key] ??= measureHeight(item, minimum);
    };

    // Medición de bases
    for (const item of items) {
      const st = item.style;
      const basisRaw = st.get('flex-basis');
      const mainLenRaw = mainIsX ? st.get('width') : st.get('height');
      let base: number | null = null;
      if (basisRaw !== 'auto' && basisRaw !== 'content') {
        const resolved = mainIsX
          ? engine.resolveInlineSize(item.element, st, basisRaw, mainSize)
          : engine.resolveLen(st, basisRaw, undefined, mainSize, 'y');
        if (resolved !== null) {
          // El tamaño base flex se distribuye como border-box. `flex-basis`
          // conserva el modelo de caja de width/height: content-box debe sumar
          // padding y bordes; border-box ya los incluye.
          base = resolved + (st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain);
          item.hasResolvedBasis = !basisRaw.includes('%') || explicitMain !== null ||
            (mainIsX && !verticalInlineFlex && mainSize < INTRINSIC_SENTINEL - 1);
        }
      }
      if (base === null) {
        const mainLen = mainIsX
          ? engine.resolveInlineSize(item.element, st, mainLenRaw, mainSize)
          : engine.resolveLen(st, mainLenRaw, undefined, mainSize, 'y');
        if (mainLen !== null) {
          base = mainLen + (st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain);
        } else if (item.preferredRatio !== null) {
          const crossRaw = mainIsX ? st.get('height') : st.get('width');
          const crossSize = mainIsX
            ? engine.resolveLen(st, crossRaw, undefined, cb.height ?? undefined, 'y')
            : engine.resolveInlineSize(item.element, st, crossRaw, containerW);
          if (crossSize !== null) {
            if (st.boxSizing === 'border-box') {
              base = mainIsX ? crossSize * item.preferredRatio : crossSize / item.preferredRatio;
            } else {
              const mainContent = mainIsX ? crossSize * item.preferredRatio : crossSize / item.preferredRatio;
              base = mainContent + item.itemPadMain + item.itemBorderMain;
            }
          }
          if (base === null) {
            // content: preferred ratio can size the main axis only from a
            // definite cross size; otherwise use the normal intrinsic basis.
            base = mainIsX
              ? engine.measureIntrinsicWidth(item.element)
              : verticalWriting ? measureMainHeight(item, false)
                : engine.layoutElement(item.element, st, {
                  width: Math.max(0, cb.width - padW - borderW), height: null, x: 0, y: 0, box: null, isInitial: false,
                }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true }).height;
          }
        } else {
          // contenido
          if (mainIsX) {
            // base border-box (measureIntrinsicWidth ya incluye pad/border)
            base = engine.measureIntrinsicWidth(item.element);
          } else if (verticalWriting) {
            base = measureMainHeight(item, basisRaw === 'min-content' || (basisRaw === 'auto' && mainLenRaw === 'min-content'));
          } else {
            // columna: alto = layout con ancho disponible (border-box del probe)
            const crossAvail = explicitCross !== null
              ? Math.max(0, (cs.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross))
              : (cb.width >= INTRINSIC_SENTINEL - 1 ? engine.measureIntrinsicWidth(item.element) : cb.width - padW - borderW);
            const probe = engine.layoutElement(item.element, st, {
              width: Math.max(0, crossAvail), height: null, x: 0, y: 0, box: null, isInitial: false,
            }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true });
            // base border-box
            base = probe.height;
          }
        }
      }
      // min/max del main axis
      const minRaw = mainIsX ? st.get('min-width') : st.get('min-height');
      const maxRaw = mainIsX ? st.get('max-width') : st.get('max-height');
      const minLenCss = mainIsX
        ? engine.resolveInlineSize(item.element, st, st.get('min-width'), mainSize)
        : engine.resolveLen(st, st.get('min-height'), undefined, undefined, 'y');
      const maxLenCss = mainIsX
        ? engine.resolveInlineSize(item.element, st, st.get('max-width'), mainSize)
        : engine.resolveLen(st, st.get('max-height'), undefined, undefined, 'y');
      const limitExtras = st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain;
      let minLen = minLenCss === null ? null : minLenCss + limitExtras;
      let maxLen = maxLenCss === null ? null : maxLenCss + limitExtras;
      const measureContentMin = () => {
        if (mainIsX) return engine.measureMinContentBorderWidth(item.element);
        if (verticalWriting) return measureMainHeight(item, true);
        const cross = explicitCross !== null
          ? Math.max(0, st.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
          : Math.max(0, cb.width - padW - borderW);
        return engine.layoutElement(item.element, st, {
          width: cross, height: null, x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true }).height;
      };
      const measureContentMax = () => {
        if (mainIsX) return Math.max(0, engine.measureIntrinsicWidth(item.element) - item.margins.left - item.margins.right);
        if (verticalWriting) return measureMainHeight(item, false);
        const cross = explicitCross !== null
          ? Math.max(0, st.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
          : Math.max(0, cb.width - padW - borderW);
        return engine.layoutElement(item.element, st, {
          width: cross, height: null, x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true }).height;
      };
      if (minLen === null && minRaw === 'min-content') minLen = measureContentMin();
      if (minLen === null && minRaw === 'max-content') minLen = measureContentMax();
      if (maxLen === null && maxRaw === 'min-content') maxLen = measureContentMin();
      if (maxLen === null && maxRaw === 'max-content') maxLen = measureContentMax();
      let automaticMin = 0;
      if (minRaw === 'auto') {
        const overflowMain = mainIsX ? st.overflowX : st.overflowY;
        const overflowCross = mainIsX ? st.overflowY : st.overflowX;
        const scrollableOverflow = ['auto', 'scroll', 'hidden', 'overlay'].includes(overflowMain) ||
          ['auto', 'scroll', 'hidden', 'overlay'].includes(overflowCross) &&
          ['visible', 'clip'].includes(overflowMain);
        // A scroll container has a zero automatic minimum; visible/clip keep
        // the content-based minimum so long words and replaced content remain
        // readable when flex distributes negative free space.
        if (!scrollableOverflow) {
          automaticMin = measureContentMin();
          const preferred = mainIsX
            ? engine.resolveInlineSize(item.element, st, st.get('width'), mainSize)
            : engine.resolveLen(st, st.get('height'), undefined, mainSize, 'y');
          if (preferred !== null) {
            automaticMin = Math.min(automaticMin,
              preferred + (st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain));
          }
          if (maxLen !== null) automaticMin = Math.min(automaticMin, maxLen);
        }
      }
      item.minMain = minLen ?? automaticMin;
      item.maxMain = Math.max(item.minMain, maxLen ?? Infinity);
      item.baseSize = base;
      void st;
    }

    // Medición intrínseca del contenedor (sentinela)
    // La contribución de cada item es su tamaño border-box + márgenes
    // (max-content contribution, CSS Flexbox §9.9)
    if (mainSize >= INTRINSIC_SENTINEL - 1 && mainIsX && !verticalWriting) {
      let total = 0;
      for (const item of items) {
        total += engine.measureIntrinsicWidth(item.element);
      }
      total += mainGap * Math.max(0, items.length - 1);
      const padT = padW + borderW;
      return finishBox(box, cs, total + padT, explicitCross !== null ? (cs.boxSizing === 'border-box' ? explicitCross : explicitCross + padH + borderH) : (cb.width >= INTRINSIC_SENTINEL - 1 ? 0 : 0), margins, cb, absX, absY, engine);
    }

    if (verticalWriting && (!mainIsX || heightIsIntrinsic || heightLimitsAreIntrinsic)) {
      const verticalExtras = padH + borderH;
      const cssExtras = cs.boxSizing === 'border-box' ? verticalExtras : 0;
      const available = (cb.availableHeight ?? cb.height ?? engine.viewport.height) -
        box.marginTop - box.marginBottom - verticalExtras;
      const intrinsicHeight = (minimum: boolean) => {
        const sizes = items.map(item => {
          let height = mainIsX ? measureHeight(item, minimum, item.baseSize) : measureMainHeight(item, minimum);
          if (!mainIsX) height = Math.max(item.minMain, Math.min(item.maxMain, height));
          return height + item.margins.top + item.margins.bottom;
        });
        if (mainIsX || (minimum && wrapMode !== 'nowrap')) return Math.max(0, ...sizes);
        return sizes.reduce((sum, size) => sum + size, 0) + mainGap * Math.max(0, sizes.length - 1);
      };
      const cssIntrinsicHeight = (value: string): number | null => {
        if (value === 'min-content') return intrinsicHeight(true) + cssExtras;
        if (value === 'max-content') return intrinsicHeight(false) + cssExtras;
        if (value === 'fit-content') {
          return Math.max(intrinsicHeight(true), Math.min(available, intrinsicHeight(false))) + cssExtras;
        }
        return null;
      };
      if (!mainIsX) {
        minMain ??= cssIntrinsicHeight(minHeight);
        maxMain ??= cssIntrinsicHeight(maxHeight);
        explicitMain ??= cssIntrinsicHeight(sizedHeight);
        if (explicitMain === null) {
          const maxContent = intrinsicHeight(false);
          mainSize = verticalInlineFlex
            ? Math.max(intrinsicHeight(true), Math.min(available, maxContent)) : maxContent;
        } else {
          mainSize = Math.max(0, explicitMain - cssExtras);
        }
        if (maxMain !== null) mainSize = Math.min(mainSize, Math.max(0, maxMain - cssExtras));
        if (minMain !== null) mainSize = Math.max(mainSize, minMain - cssExtras);
        // Use the resolved size for placement, even when an item overflows it.
        explicitMain = mainSize + cssExtras;
        if (verticalInlineFlex || heightIsIntrinsic) mainGap = resolveGap(mainGapRaw, mainAxis, mainSize);
      } else {
        explicitCross ??= cssIntrinsicHeight(sizedHeight);
        intrinsicMinCross = cssIntrinsicHeight(minHeight);
        intrinsicMaxCross = cssIntrinsicHeight(maxHeight);
        if (explicitCross !== null) {
          if (intrinsicMaxCross !== null) explicitCross = Math.min(explicitCross, intrinsicMaxCross);
          if (intrinsicMinCross !== null) explicitCross = Math.max(explicitCross, intrinsicMinCross);
        }
      }
    }

    // Preserve the auto block-size of horizontal flex columns.
    if (!verticalWriting && !mainIsX && explicitMain === null && cb.width < INTRINSIC_SENTINEL - 1) {
      for (const item of items) {
        if (engine.resolveLen(item.style, item.style.get('height'), undefined, undefined, 'y') !== null) continue;
        item.baseSize = Math.max(item.baseSize, measureMainHeight(item, false));
      }
      mainSize = items.reduce((sum, item) => sum + item.baseSize + mainMarginStart(item) + mainMarginEnd(item), 0) +
        mainGap * Math.max(0, items.length - 1);
    }

    // Tamaño exterior de un item en el eje principal (mainSize ya es border-box)
    const outerOf = (it: FlexItem): number => it.mainSize;

    // Envolver en líneas
    const lines: FlexItem[][] = [];
    if (wrapMode === 'nowrap') {
      lines.push(items);
    } else {
      let line: FlexItem[] = [];
      let lineSize = 0;
      for (const item of items) {
        const hypothetical = Math.max(item.minMain, Math.min(item.maxMain, item.baseSize));
        const outer = hypothetical + mainMarginStart(item) + mainMarginEnd(item);
        const gap = line.length > 0 ? mainGap : 0;
        if (line.length > 0 && lineSize + gap + outer > mainSize) {
          lines.push(line);
          line = [item];
          lineSize = outer;
        } else {
          line.push(item);
          lineSize += gap + outer;
        }
      }
      if (line.length > 0) lines.push(line);
    }

    // Resolver cada línea
    const placedLines: Array<{ items: FlexItem[]; crossSize: number; offset: number; baseline: number }> = [];
    let crossCursor = 0;
    for (const line of lines) {
      // Distribución flexible (main)
      let totalBase = 0;
      let totalGrow = 0, totalShrink = 0;
      for (const item of line) {
        totalBase += item.baseSize + mainMarginStart(item) + mainMarginEnd(item);
        totalGrow += item.grow;
        totalShrink += item.shrink;
      }
      totalBase += mainGap * Math.max(0, line.length - 1);
      const freeSpace = mainSize - totalBase;

      if (freeSpace > 0 && totalGrow > 0) {
        // Distribuir el espacio libre contra la suma original de factores.
        // Reducir `remaining` y volver a dividirlo por la suma total en cada
        // iteración sesgaba el resultado por orden (1fr, 2/3fr, 4/9fr…).
        const growable = line.filter(it => it.grow > 0);
        const growSum = growable.reduce((sum, item) => sum + item.grow, 0);
        for (const item of growable) {
          const share = freeSpace * item.grow / growSum;
          item.mainSize = Math.max(item.minMain, Math.min(item.maxMain, item.baseSize + share));
        }
        for (const item of line) {
          if (item.grow === 0) item.mainSize = Math.max(item.minMain, Math.min(item.maxMain, item.baseSize));
        }
      } else if (freeSpace < 0 && totalShrink > 0) {
        // encoger (algoritmo con congelación)
        for (const item of line) item.mainSize = item.baseSize;
        let remainingShrink = totalShrink;
        let deficit = -freeSpace;
        let frozen = new Set<FlexItem>();
        let guard = 0;
        while (deficit > 0.5 && guard++ < 20) {
          const shrinkable = line.filter(it => !frozen.has(it) && it.shrink > 0);
          if (shrinkable.length === 0) break;
          const sum = shrinkable.reduce((s, it) => s + it.shrink * it.baseSize, 0);
          if (sum <= 0) break;
          for (const item of shrinkable) {
            // fracción exacta: shrink×base / Σ(shrink×base); la suma de las
            // fracciones es 1 → se absorbe el déficit completo (§9.7)
            const scaled = item.shrink * item.baseSize / sum;
            const shrinkAmount = deficit * scaled;
            let newSize = item.mainSize - shrinkAmount;
            const clamped = Math.max(item.minMain, Math.min(item.maxMain, newSize));
            if (clamped !== newSize) frozen.add(item);
            newSize = clamped;
            item.mainSize = newSize;
          }
          const freeSpaceAfterShrink = mainSize - line.reduce((s, it) => s + it.mainSize + mainMarginStart(it) + mainMarginEnd(it), 0) - mainGap * (line.length - 1);
          // Si algún item llegó a su min-content y quedó congelado, el
          // déficit restante debe volver a distribuirse entre los demás.
          deficit = Math.max(0, -freeSpaceAfterShrink);
          void remainingShrink;
        }
      } else {
        for (const item of line) item.mainSize = Math.max(item.minMain, Math.min(item.maxMain, item.baseSize));
      }

      // Colocar items en main y medir cross
      let mainCursor = 0;
      const gapTotal = mainGap * Math.max(0, line.length - 1);
      const totalOuter = line.reduce((s, it) => s + outerOf(it) + mainMarginStart(it) + mainMarginEnd(it), 0) + gapTotal;
      const justifySpace = mainSize - totalOuter;
      let justifyOffsets: number[] = [];
      if (justify === 'flex-end' || justify === 'end' || justify === 'right') {
        mainCursor = justifySpace;
      } else if (justify === 'center') {
        mainCursor = justifySpace / 2;
      } else if (justify === 'space-between') {
        justifyOffsets = line.map((_, i) => i === 0 ? 0 : i === line.length - 1 ? 0 : 0);
        mainCursor = 0;
      } else if (justify === 'space-around' || justify === 'space-evenly') {
        mainCursor = justify === 'space-evenly' ? justifySpace / (line.length + 1) : justifySpace / (line.length * 2);
      }

      // Resolver cross sizes
      let lineCross = 0;
      const crossPadBorder = mainIsX ? padH + borderH : padW + borderW;
      const crossContainingBlock = mainIsX ? cb.height : cb.width;
      const crossAvailContent = explicitCross !== null
        ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - crossPadBorder : explicitCross)
        : Math.max(0, (crossContainingBlock ?? 0) - crossPadBorder);
      for (const item of line) {
        // mainSize es border-box: el probe recibe ese ancho disponible
        let probeWidth = mainIsX ? item.mainSize : crossAvailContent;
        if (!mainIsX && (verticalInlineFlex && explicitCross === null || !['stretch', 'normal', 'auto'].includes(item.align)) &&
            engine.resolveInlineSize(item.element, item.style, item.style.get('width'), crossAvailContent) === null) {
          // Los flex items de una columna que no se estiran en el eje cruzado
          // usan fit-content para su ancho auto, también con flex-start y
          // baseline. Sus descendientes con width:% se resuelven contra ese
          // ancho después de calcular la contribución max-content.
          // ancho max-content limitado por el espacio disponible y el mínimo
          // intrínseco. Pasar el ancho entero al layout los convertía en bloques
          // de ancho completo, distinto del navegador y especialmente visible
          // en medios centrados de showcase en tablet.
          const margins = item.margins.left + item.margins.right;
          const available = Math.max(0, crossAvailContent - margins);
          const maxContent = Math.max(0, engine.measureIntrinsicWidth(item.element) - margins);
          const minContent = Math.max(0, engine.measureMinContentBorderWidth(item.element) - margins);
          probeWidth = Math.max(minContent, Math.min(available, maxContent));
        }
        // Flex sizing resuelve un tamaño principal usado, pero pasarlo solo
        // como containing block no basta para hijos cuyo tamaño automático
        // conserva su dimensión intrínseca (por ejemplo listas y controles).
        // Materializar el tamaño resuelto en el estilo de layout hace que la
        // caja y su contenido usen la misma medida que distribuyó Flexbox.
        let usedStyle = styleWithMainSize(item, mainIsX);
        if (!mainIsX && item.preferredRatio !== null && item.style.get('width').trim().toLowerCase() === 'auto' &&
            item.align !== 'stretch' && item.align !== 'normal' && item.align !== 'auto') {
          const itemPadding = engine.resolveSideLengths(item.style, 'padding', boxModelPercentageBasis ?? crossAvailContent);
          const itemBorders = engine.readBorders(item.style, crossAvailContent);
          const crossExtras = itemPadding[1] + itemPadding[3] + itemBorders[1].width + itemBorders[3].width;
          const mainContent = item.style.boxSizing === 'border-box'
            ? item.mainSize * item.preferredRatio
            : Math.max(0, item.mainSize - item.itemPadMain - item.itemBorderMain) * item.preferredRatio;
          const widthBorderBox = item.style.boxSizing === 'border-box' ? mainContent : mainContent + crossExtras;
          const widthCss = item.style.boxSizing === 'border-box' ? widthBorderBox : Math.max(0, widthBorderBox - crossExtras);
          usedStyle = styleWithCrossSize(usedStyle, false, widthCss);
        }
        item.probeWidth = Math.max(0, probeWidth);
        item.probeHeight = mainIsX ? (cb.height ?? null) : item.mainSize;
        const probe = engine.layoutElement(item.element, usedStyle, {
          width: item.probeWidth,
          height: item.probeHeight,
          boxModelPercentageBasis,
          x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true });
        item.box = probe;
        // AXIS: en fila el cross es el alto; en COLUMNA el cross es el ANCHO
        const crossOuter = mainIsX ? probe.marginBoxH : probe.marginBoxW;
        lineCross = Math.max(lineCross, crossOuter);
      }
      let lineBaseline = 0;
      if (verticalWriting) {
        const central = !writingMode.startsWith('sideways') && cs.get('text-orientation') !== 'sideways';
        const startMargin = (item: FlexItem) => mainIsX ? item.margins.top : item.margins.left;
        const endMargin = (item: FlexItem) => mainIsX ? item.margins.bottom : item.margins.right;
        const crossSize = (item: FlexItem) => mainIsX ? item.box!.height : item.box!.width;
        for (const last of [false, true]) {
          const group = line.filter(item => {
            const autoMargin = mainIsX ? item.margins.topAuto || item.margins.bottomAuto
              : item.margins.leftAuto || item.margins.rightAuto;
            return !autoMargin && (last ? item.align === 'last baseline' : item.align === 'baseline' || item.align === 'first baseline');
          });
          if (!group.length) continue;
          const baselines = group.map(item => {
            const itemBox = item.box!;
            const itemVertical = /^(?:vertical|sideways)-/.test(item.style.get('writing-mode'));
            const line = itemVertical !== mainIsX ? itemBox.lineInfos.at(last ? -1 : 0) : undefined;
            let position: number;
            if (!line) {
              position = central ? crossSize(item) / 2 : mainIsX || writingMode === 'sideways-lr' ? crossSize(item) : 0;
            } else if (mainIsX) {
              position = line.baseline - itemBox.y;
            } else {
              position = (central ? line.x + line.height / 2 : line.baseline) - itemBox.x;
            }
            return { item, position };
          });
          const before = Math.max(...baselines.map(({ item, position }) => startMargin(item) + position));
          const after = Math.max(...baselines.map(({ item, position }) => crossSize(item) + endMargin(item) - position));
          const firstFromEnd = mainIsX ? wrapMode === 'wrap-reverse' : crossAxisStartAtMax;
          const fromEnd = firstFromEnd !== last;
          for (const { item, position } of baselines) {
            item.verticalBaseline = { offset: fromEnd ? after + position : before - position, fromEnd };
          }
          lineCross = Math.max(lineCross, before + after);
        }
      }
      if (isFlexRow && !verticalWriting) {
        const baselineItems = line.filter(item => item.align === 'baseline');
        if (baselineItems.length > 0) {
          const baselineAscent = Math.max(...baselineItems.map(item => item.margins.top + firstBaseline(item)));
          const baselineDescent = Math.max(...baselineItems.map(item =>
            item.box!.height - firstBaseline(item) + item.margins.bottom));
          lineBaseline = baselineAscent;
          lineCross = Math.max(lineCross, baselineAscent + baselineDescent);
        }
      }
      const isMultiLine = wrapMode === 'wrap' || wrapMode === 'wrap-reverse';
      if (explicitCross !== null && alignContentMode === 'normal' && !isMultiLine) {
        lineCross = cs.boxSizing === 'border-box'
          ? Math.max(0, explicitCross - (mainIsX ? padH + borderH : padW + borderW))
          : explicitCross;
      }
      placedLines.push({ items: line, crossSize: lineCross, offset: crossCursor, baseline: lineBaseline });
      crossCursor += lineCross + crossGap;
    }

    // Distribución del eje cruzado (align-content)
    const totalCross = placedLines.reduce((s, l) => s + l.crossSize, 0) + crossGap * Math.max(0, placedLines.length - 1);
    let crossExtra = 0;
    if (alignContentMode !== 'normal' && wrapMode !== 'nowrap') {
      const crossPadBorder = mainIsX ? padH + borderH : padW + borderW;
      const crossContainingBlock = mainIsX ? cb.height : cb.width;
      const availCross = explicitCross !== null
        ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - crossPadBorder : explicitCross)
        : verticalInlineFlex ? totalCross : Math.max(totalCross, crossContainingBlock ?? 0);
      crossExtra = availCross - totalCross;
      let offset = 0;
      let perLine = 0;
      if (crossExtra > 0) {
        if (alignContentMode === 'center') offset = crossExtra / 2;
        else if (alignContentMode === 'flex-end' || alignContentMode === 'end') offset = crossExtra;
        else if (alignContentMode === 'space-between' && placedLines.length > 1) perLine = crossExtra / (placedLines.length - 1);
        else if (alignContentMode === 'space-around') perLine = crossExtra / placedLines.length;
        else if (alignContentMode === 'stretch') perLine = crossExtra / placedLines.length;
      } else if (crossExtra < -0.01 && alignContentSafety !== 'safe') {
        if (alignContentMode === 'center') offset = crossExtra / 2;
        else if (alignContentMode === 'flex-end' || alignContentMode === 'end') offset = crossExtra;
      }
      let acc = 0;
      for (const line of placedLines) {
        line.offset = acc + offset;
        acc += line.crossSize + crossGap + perLine;
        // stretch: agrandar líneas
        if (alignContentMode === 'stretch' && crossExtra > 0) {
          line.crossSize += perLine;
        }
      }
    }

    // A nowrap flex container has one line, which fills its cross size. This
    // applies to both logical rows and columns, including vertical writing.
    if (wrapMode === 'nowrap' && placedLines.length === 1) {
      const crossPadBorder = mainIsX ? padH + borderH : padW + borderW;
      let availCross = 0;
      if (explicitCross !== null) {
        availCross = cs.boxSizing === 'border-box'
          ? Math.max(0, explicitCross - crossPadBorder)
          : explicitCross;
      } else {
        const minCross = mainIsX
          ? intrinsicMinCross ?? engine.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y')
          : engine.resolveInlineSize(el, cs, cs.get('min-width'), cb.width);
        if (minCross !== null) {
          availCross = cs.boxSizing === 'border-box' ? Math.max(0, minCross - crossPadBorder) : minCross;
        }
      }
      if (availCross > placedLines[0].crossSize) {
        placedLines[0].crossSize = availCross;
        placedLines[0].offset = 0;
      }
    }

    // align-items:stretch se aplica con el tamaño final de cada línea. El probe
    // anterior mide la altura natural, pero no materializa el tamaño estirado
    // en la caja; por eso los hermanos quedaban cortos si otro item envolvía
    // su texto en más renglones.
    for (const line of placedLines) {
      for (const item of line.items) {
        if (item.align !== 'stretch' && item.align !== 'normal') continue;
        const crossProperty = mainIsX ? 'height' : 'width';
        const crossAxis = mainIsX ? 'y' : 'x';
        const crossPercentageBase = mainIsX
          ? (explicitCross !== null
            ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padH - borderH : explicitCross)
            : cb.height ?? undefined)
          : (explicitCross !== null
            ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
            : Math.max(0, cb.width - padW - borderW));
        const rawCrossSize = item.style.get(crossProperty);
        const resolvedCrossSize = engine.resolveLen(item.style, rawCrossSize,
            mainIsX ? undefined : crossPercentageBase,
            mainIsX ? crossPercentageBase : undefined, crossAxis);
        if (rawCrossSize !== 'auto' && !(resolvedCrossSize === null && rawCrossSize.trim().endsWith('%'))) continue;

        const crossMarginStart = mainIsX ? item.margins.top : item.margins.left;
        const crossMarginEnd = mainIsX ? item.margins.bottom : item.margins.right;
        const crossMarginStartAuto = mainIsX ? item.margins.topAuto : item.margins.leftAuto;
        const crossMarginEndAuto = mainIsX ? item.margins.bottomAuto : item.margins.rightAuto;
        if (crossMarginStartAuto || crossMarginEndAuto) continue;

        const targetBorderSize = Math.max(0, line.crossSize - crossMarginStart - crossMarginEnd);
        const currentOuterSize = mainIsX ? item.box!.marginBoxH : item.box!.marginBoxW;
        if (Math.abs(currentOuterSize - line.crossSize) <= 0.5) continue;

        const padding = engine.resolveSideLengths(item.style, 'padding', boxModelPercentageBasis ?? item.probeWidth);
        const borders = engine.readBorders(item.style, item.probeWidth);
        const extra = mainIsX
          ? padding[0] + padding[2] + borders[0].width + borders[2].width
          : padding[1] + padding[3] + borders[1].width + borders[3].width;
        const usedSize = item.style.boxSizing === 'border-box'
          ? targetBorderSize
          : Math.max(0, targetBorderSize - extra);
        const usedStyle = styleWithCrossSize(styleWithMainSize(item, mainIsX), mainIsX, usedSize);
        const oldBox = item.box!;
        item.box = engine.layoutElement(item.element, usedStyle, {
          width: item.probeWidth, height: item.probeHeight, boxModelPercentageBasis,
          x: oldBox.x, y: oldBox.y, box: null, isInitial: false,
        }, oldBox.x, oldBox.y, { isFormattingContextRoot: true, marginTopApplied: true });
      }
    }

    const crossPadBorderForPlacement = mainIsX ? padH + borderH : padW + borderW;
    const crossAvailableForLines = explicitCross !== null
      ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - crossPadBorderForPlacement : explicitCross)
      : totalCross;

    // Posicionar items
    for (const line of placedLines) {
      let mainCursor = 0;
      void mainCursor;
      const gapTotal = mainGap * Math.max(0, line.items.length - 1);
      const totalOuter = line.items.reduce((s, it) => s + outerOf(it) + mainMarginStart(it) + mainMarginEnd(it), 0) + gapTotal;
      const justifySpace = mainSize - totalOuter;
      const safeMainOverflow = justifySafety === 'safe' && justifySpace < -0.01;
      let startOffset = 0;
      let between = 0;
      // márgenes auto absorben el espacio libre ANTES de justify-content
      // (CSS Flexbox §8.1: si hay auto margins, justify-content no tiene efecto)
      const autoCount = line.items.reduce((n, it) => n + (mainMarginStartAuto(it) ? 1 : 0) + (mainMarginEndAuto(it) ? 1 : 0), 0);
      if (autoCount > 0 && justifySpace > 0) {
        const per = justifySpace / autoCount;
        for (const it of line.items) {
          if (mainMarginStartAuto(it)) setMainMarginStart(it, per);
          if (mainMarginEndAuto(it)) setMainMarginEnd(it, per);
        }
      } else if (!safeMainOverflow && (justifyMode === 'flex-end' || justifyMode === 'end')) startOffset = justifySpace;
      else if (!safeMainOverflow && justifyMode === 'center') startOffset = justifySpace / 2;
      else if (!safeMainOverflow && justifyMode === 'space-between' && line.items.length > 1) between = justifySpace / (line.items.length - 1);
      else if (!safeMainOverflow && justifyMode === 'space-around') { startOffset = justifySpace / (line.items.length * 2); between = justifySpace / line.items.length; }
      else if (!safeMainOverflow && justifyMode === 'space-evenly') { startOffset = justifySpace / (line.items.length + 1); between = justifySpace / (line.items.length + 1); }

      const logicalLineOffset = crossAxisStartAtMax
        ? crossAvailableForLines - line.offset - line.crossSize
        : line.offset;
      if (mainStartAtMax) {
        // Los flex items conservan su orden de fuente; row/column-reverse
        // cambia el lado desde el que se colocan, no vuelve a invertir el
        // orden de iteración (hacer ambas cosas cancela la inversión).
        // Safe alignment falls back to the container's logical start. That
        // side is opposite to the flex main-start in a reverse direction.
        let revCursor = safeMainOverflow ? totalOuter : mainSize - startOffset;
        for (const item of line.items) {
          revCursor -= outerOf(item) + mainMarginEnd(item);
          placeItem(engine, item, box, mainIsX, revCursor, logicalLineOffset, line.crossSize, line.baseline, false,
            cs.get('direction'), crossAxisStartAtMax);
          revCursor -= mainMarginStart(item) + mainGap + between;
        }
      } else {
        let cursor = startOffset;
        for (const item of line.items) {
          cursor += mainMarginStart(item);
          placeItem(engine, item, box, mainIsX, cursor, logicalLineOffset, line.crossSize, line.baseline, true,
            cs.get('direction'), crossAxisStartAtMax);
          cursor += outerOf(item) + mainMarginEnd(item) + mainGap + between;
        }
      }
    }

    // Tamaño final del contenedor
    const contentMain = Math.max(mainSize, placedLines.reduce((mx, l) => {
      const totalOuter = l.items.reduce((s, it) => s + outerOf(it) + mainMarginStart(it) + mainMarginEnd(it), 0) + mainGap * Math.max(0, l.items.length - 1);
      return Math.max(mx, totalOuter);
    }, 0));
    const contentCross = Math.max(totalCross, 0);

    let mainContent: number, crossContent: number;
    if (mainIsX) {
      // Un flex de bloque conserva el ancho disponible aunque sus min-content
      // no quepan; el desbordamiento pertenece a los items, no al contenedor.
      mainContent = explicitMain !== null || cs.display === 'flex' ? mainSize : contentMain;
      crossContent = explicitCross !== null ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padH - borderH : explicitCross) : contentCross;
    } else {
      // column: main = vertical (alto), cross = horizontal (ancho).
      // Un contenedor flex a nivel de bloque LLENA el ancho disponible
      // (fill-available); inline-flex se ajusta al contenido.
      const fillAvail = cs.display === 'flex' && cb.width < INTRINSIC_SENTINEL - 1;
      mainContent = explicitMain !== null ? mainSize : contentMain;
      crossContent = explicitCross !== null
        ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
        : (fillAvail ? Math.max(0, cb.width - padW - borderW) : contentCross);
    }
    // min/max del eje cruzado (p. ej. min-height de un flex row)
    if (mainIsX) {
      const minCross = intrinsicMinCross ?? engine.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
      const maxCross = intrinsicMaxCross ?? engine.resolveLen(cs, cs.get('max-height'), undefined, cb.height ?? undefined, 'y');
      if (minCross !== null) {
        const mv = cs.boxSizing === 'border-box' ? Math.max(0, minCross - padH - borderH) : minCross;
        crossContent = Math.max(crossContent, mv);
      }
      if (maxCross !== null) {
        const mv = cs.boxSizing === 'border-box' ? Math.max(0, maxCross - padH - borderH) : maxCross;
        crossContent = Math.min(crossContent, mv);
      }
    } else {
      const minCross = engine.resolveInlineSize(el, cs, cs.get('min-width'), undefined);
      const maxCross = engine.resolveInlineSize(el, cs, cs.get('max-width'), undefined);
      if (minCross !== null) {
        const mv = cs.boxSizing === 'border-box' ? Math.max(0, minCross - padW - borderW) : minCross;
        crossContent = Math.max(crossContent, mv);
      }
      if (maxCross !== null) {
        const mv = cs.boxSizing === 'border-box' ? Math.max(0, maxCross - padW - borderW) : maxCross;
        crossContent = Math.min(crossContent, mv);
      }
    }
    // min/max main
    if (minMain !== null) {
      const mv = cs.boxSizing === 'border-box' ? Math.max(0, minMain - (mainIsX ? padW + borderW : padH + borderH)) : minMain;
      mainContent = Math.max(mainContent, mv);
    }
    if (maxMain !== null) {
      const mv = cs.boxSizing === 'border-box' ? Math.max(0, maxMain - (mainIsX ? padW + borderW : padH + borderH)) : maxMain;
      mainContent = Math.min(mainContent, mv);
    }

    if (mainIsX) {
      box.contentW = mainContent;
      box.contentH = crossContent;
    } else {
      box.contentW = crossContent;
      box.contentH = mainContent;
    }
    box.width = box.contentW + padW + borderW;
    box.height = box.contentH + padH + borderH;
    engine.applyRadiiTo(box);

    // Overflow
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      let extW = box.contentW, extH = box.contentH;
      for (const line of placedLines) {
        for (const item of line.items) {
          if (item.box) {
            extW = Math.max(extW, item.box.x + item.box.marginBoxW - box.contentX);
            extH = Math.max(extH, item.box.y + item.box.marginBoxH - box.contentY);
          }
        }
      }
      box.scroll = {
        x: (el as any)._scrollX ?? 0, y: (el as any)._scrollY ?? 0,
        contentW: extW, contentH: extH,
        enabledX: cs.overflowX === 'scroll' || (cs.overflowX === 'auto' && extW > box.contentW + 1),
        enabledY: cs.overflowY === 'scroll' || (cs.overflowY === 'auto' && extH > box.contentH + 1),
      };
    }

    // centrado con márgenes auto
    applyAutoMargins(box, containerW);

    // Absolute/fixed insets are resolved before entering the flex layout.
    // Only relative positioning adds an offset at this stage.
    if (cs.position === 'relative') {
      const top = engine.resolveLen(cs, cs.get('top'), undefined, cb.height ?? undefined, 'y');
      const left = engine.resolveLen(cs, cs.get('left'), containerW, undefined, 'x');
      const right = engine.resolveLen(cs, cs.get('right'), containerW, undefined, 'x');
      const bottom = engine.resolveLen(cs, cs.get('bottom'), undefined, cb.height ?? undefined, 'y');
      let dx = 0, dy = 0;
      if (left !== null) dx = left; else if (right !== null) dx = -right;
      if (top !== null) dy = top; else if (bottom !== null) dy = -bottom;
      if (dx !== 0 || dy !== 0) engine.shiftBox(box, dx, dy);
    }

    box.resolveTransform();
    return box;
  };

  function placeItem(engine: LayoutEngine, item: FlexItem, parentBox: Box, mainIsX: boolean, mainOffset: number,
    lineOffset: number, lineCross: number, lineBaseline: number, _forward: boolean, containerDirection: string,
    crossStartAtMax: boolean) {
    const itemBox = item.box!;
    const alignParts = item.align.trim().toLowerCase().split(/\s+/);
    let alignMode = alignParts[alignParts.length - 1] ?? 'stretch';
    const alignSafety = alignParts[0] === 'safe' || alignParts[0] === 'unsafe' ? alignParts[0] : null;
    const crossMarginStartAuto = mainIsX ? item.margins.topAuto : item.margins.leftAuto;
    const crossMarginEndAuto = mainIsX ? item.margins.bottomAuto : item.margins.rightAuto;
    const crossStartMargin = mainIsX ? item.margins.top : item.margins.left;
    const crossEndMargin = mainIsX ? item.margins.bottom : item.margins.right;
    const crossBorderSize = mainIsX ? itemBox.height : itemBox.width;
    const autoCrossMarginCount = Number(crossMarginStartAuto) + Number(crossMarginEndAuto);
    if (autoCrossMarginCount > 0) {
      const free = Math.max(0, lineCross - crossBorderSize - (crossMarginStartAuto ? 0 : crossStartMargin) -
        (crossMarginEndAuto ? 0 : crossEndMargin));
      const each = free / autoCrossMarginCount;
      if (crossMarginStartAuto) {
        if (mainIsX) item.margins.top = each; else item.margins.left = each;
      }
      if (crossMarginEndAuto) {
        if (mainIsX) item.margins.bottom = each; else item.margins.right = each;
      }
    }
    const usedCrossStartMargin = mainIsX ? item.margins.top : item.margins.left;
    const usedCrossEndMargin = mainIsX ? item.margins.bottom : item.margins.right;
    const itemOuter = crossBorderSize + usedCrossStartMargin + usedCrossEndMargin;
    if (alignSafety === 'safe' && itemOuter > lineCross + 0.01 &&
        (alignMode === 'center' || alignMode === 'end' || alignMode === 'flex-end')) {
      alignMode = 'flex-start';
    }

    let alignmentStartAtMax = crossStartAtMax;
    if (alignMode === 'self-start' || alignMode === 'self-end') {
      const itemWritingMode = item.style.get('writing-mode').toLowerCase();
      const itemVertical = /^(?:vertical|sideways)/.test(itemWritingMode);
      const itemRtl = item.style.get('direction') === 'rtl';
      alignmentStartAtMax = mainIsX
        ? itemVertical && itemRtl
        : (itemVertical ? itemWritingMode.endsWith('-rl') : itemRtl);
    }

    let crossOffset = 0;
    switch (alignMode) {
      case 'center':
        crossOffset = (lineCross - itemOuter) / 2;
        break;
      case 'flex-end': case 'end':
        crossOffset = alignmentStartAtMax ? 0 : lineCross - itemOuter;
        break;
      case 'self-end':
        crossOffset = alignmentStartAtMax ? 0 : lineCross - itemOuter;
        break;
      case 'self-start': case 'start': case 'flex-start':
        crossOffset = alignmentStartAtMax ? lineCross - itemOuter : 0;
        break;
      case 'baseline':
        if (item.verticalBaseline) {
          const { offset, fromEnd } = item.verticalBaseline;
          crossOffset = (fromEnd ? lineCross - offset : offset) - usedCrossStartMargin;
        } else if (mainIsX && !crossStartAtMax) {
          crossOffset = lineBaseline - item.margins.top - firstBaseline(item);
        }
        break;
      default: // stretch, normal, auto
        crossOffset = 0;
        break;
    }

    const x = mainIsX
      ? parentBox.contentX + mainOffset
      : parentBox.contentX + lineOffset + crossOffset + item.margins.left;
    const y = mainIsX
      ? parentBox.contentY + lineOffset + crossOffset + item.margins.top
      : parentBox.contentY + mainOffset;
    engine.shiftBox(itemBox, x - itemBox.x, y - itemBox.y);
    (item.element as any)._primaryBox = itemBox;
    parentBox.children.push(itemBox);
    void containerDirection;
  }

  function styleWithMainSize(item: FlexItem, mainIsX: boolean): ComputedStyle {
    const st = item.style;
    const mainDimension = mainIsX ? 'width' : 'height';
    const mainMargins = mainIsX
      ? item.margins.left + item.margins.right
      : item.margins.top + item.margins.bottom;
    const autoSizeWithMargins = st.get(mainDimension) === 'auto' && mainMargins > 0.01;
    const verticalIntrinsicHeight = !mainIsX && /^(?:vertical|sideways)-/.test(st.get('writing-mode')) &&
      /^(auto|min-content|max-content|fit-content|.*%)$/.test(st.get('height'));
    if (Math.abs(item.mainSize - item.baseSize) <= 0.5 &&
        !item.hasResolvedBasis && !autoSizeWithMargins && !verticalIntrinsicHeight) return st;
    const longhands = new Map(st.longhands);
    const dimension = item.mainSize - (st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain);
    longhands.set(mainIsX ? 'width' : 'height', `${Math.max(0, dimension)}px`);
    const used = new ComputedStyle(item.element, longhands, st.customProps);
    used.parentFontSize = st.parentFontSize;
    used.parentWeight = st.parentWeight;
    used.viewportRef = st.viewportRef;
    used.rootFontSizeRef = st.rootFontSizeRef;
    used._blockified = st._blockified;
    return used;
  }

  function styleWithCrossSize(style: ComputedStyle, mainIsX: boolean, size: number): ComputedStyle {
    const longhands = new Map(style.longhands);
    longhands.set(mainIsX ? 'height' : 'width', `${Math.max(0, size)}px`);
    const used = new ComputedStyle(style.element, longhands, style.customProps);
    used.parentFontSize = style.parentFontSize;
    used.parentWeight = style.parentWeight;
    used.viewportRef = style.viewportRef;
    used.rootFontSizeRef = style.rootFontSizeRef;
    used._blockified = style._blockified;
    return used;
  }

  function finishBox(box: Box, cs: ComputedStyle, w: number, h: number, margins: any, cb: ContainingBlock, absX: number, absY: number, engine: LayoutEngine): Box {
    void margins; void cb; void absX; void absY; void engine;
    box.contentW = w - box.paddingLeft - box.paddingRight - box.borders[3].width - box.borders[1].width;
    box.contentH = h;
    box.width = w;
    box.height = h > 0 ? h : cs.fontSizePx * 1.2;
    return box;
  }
}

export function collapseFlex(a: number, b: number): number {
  return collapseMargins(a, b);
}
