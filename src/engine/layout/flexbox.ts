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

    const margins = engine.readMargins(cs, containerW);
    box.marginTop = margins.top; box.marginRight = margins.right;
    box.marginBottom = margins.bottom; box.marginLeft = margins.left;
    box.marginTopAuto = margins.topAuto; box.marginRightAuto = margins.rightAuto;
    box.marginBottomAuto = margins.bottomAuto; box.marginLeftAuto = margins.leftAuto;
    const paddings = engine.resolveSideLengths(cs, 'padding', containerW);
    box.paddingTop = paddings[0]; box.paddingRight = paddings[1];
    box.paddingBottom = paddings[2]; box.paddingLeft = paddings[3];
    box.borders = engine.readBorders(cs, containerW);
    box.borderRadius = engine.readRadii(cs, undefined, undefined);

    const borderW = box.borders[3].width + box.borders[1].width;
    const borderH = box.borders[0].width + box.borders[2].width;
    const padW = box.paddingLeft + box.paddingRight;
    const padH = box.paddingTop + box.paddingBottom;

    // Tamaño principal del contenedor
    const isRow = cs.get('flex-direction').startsWith('row');
    const isReverse = cs.get('flex-direction').endsWith('reverse');
    const mainMarginStart = (item: FlexItem) => isRow ? item.margins.left : item.margins.top;
    const mainMarginEnd = (item: FlexItem) => isRow ? item.margins.right : item.margins.bottom;
    const mainMarginStartAuto = (item: FlexItem) => isRow ? item.margins.leftAuto : item.margins.topAuto;
    const mainMarginEndAuto = (item: FlexItem) => isRow ? item.margins.rightAuto : item.margins.bottomAuto;
    const setMainMarginStart = (item: FlexItem, value: number) => {
      if (isRow) item.margins.left = value; else item.margins.top = value;
    };
    const setMainMarginEnd = (item: FlexItem, value: number) => {
      if (isRow) item.margins.right = value; else item.margins.bottom = value;
    };
    const wrapMode = cs.get('flex-wrap');
    const justify = cs.get('justify-content');
    const justifyParts = justify.trim().toLowerCase().split(/\s+/);
    const justifyMode = justifyParts[justifyParts.length - 1] ?? 'flex-start';
    const justifySafety = justifyParts[0] === 'safe' || justifyParts[0] === 'unsafe' ? justifyParts[0] : null;
    const alignItems = cs.get('align-items') === 'normal' ? 'stretch' : cs.get('align-items');
    const alignContentRaw = cs.get('align-content');
    const alignContentParts = alignContentRaw.trim().toLowerCase().split(/\s+/);
    const alignContentMode = alignContentParts[alignContentParts.length - 1] ?? 'normal';
    const alignContentSafety = alignContentParts[0] === 'safe' || alignContentParts[0] === 'unsafe'
      ? alignContentParts[0] : null;
    const rowGap = engine.resolveLen(cs, cs.get('row-gap'), containerW, undefined, 'x') ?? 0;
    const colGap = engine.resolveLen(cs, cs.get('column-gap'), containerW, undefined, 'x') ?? 0;
    const mainGap = isRow ? colGap : rowGap;
    const crossGap = isRow ? rowGap : colGap;

    // inline-flex calcula un ancho shrink-to-fit. Ese ancho solo es la
    // dimensión principal en filas; en columnas pertenece al eje cruzado.
    const knownMain = isRow ? (cb as any).knownMain as number | undefined : undefined;
    const explicitMain = knownMain !== undefined ? knownMain : (isRow
      ? engine.resolveInlineSize(el, cs, cs.get('width'), containerW)
      : engine.resolveLen(cs, cs.get('height'), undefined, cb.height ?? undefined, 'y'));
    const explicitCross = isRow
      ? engine.resolveLen(cs, cs.get('height'), undefined, cb.height ?? undefined, 'y')
      : engine.resolveInlineSize(el, cs, cs.get('width'), containerW);
    const minMain = isRow
      ? engine.resolveInlineSize(el, cs, cs.get('min-width'), containerW)
      : engine.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
    const maxMain = isRow
      ? engine.resolveInlineSize(el, cs, cs.get('max-width'), containerW)
      : engine.resolveLen(cs, cs.get('max-height'), undefined, cb.height ?? undefined, 'y');

    // Determinar main content size disponible
    let mainSize: number; // content-box
    if (explicitMain !== null) {
      mainSize = cs.boxSizing === 'border-box' ? Math.max(0, explicitMain - padW - borderW - (isRow ? 0 : 0)) : explicitMain;
      if (isRow && cs.boxSizing === 'border-box') mainSize = Math.max(0, explicitMain - padW - borderW);
      if (!isRow && cs.boxSizing === 'border-box') mainSize = Math.max(0, explicitMain - padH - borderH);
    } else if (cb.width >= INTRINSIC_SENTINEL - 1 && isRow) {
      // medición intrínseca: suma de bases
      mainSize = INTRINSIC_SENTINEL;
    } else {
      // NOTA: para column con altura auto, mainSize provisional = 0; tras
      // medir las bases se reemplaza por la suma del contenido (más abajo).
      mainSize = isRow ? Math.max(0, containerW - padW - borderW) : 0;
    }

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
      const itemPadding = engine.resolveSideLengths(st, 'padding', containerW);
      const itemBorders = engine.readBorders(st, containerW);
      items.push({
        element: raw.element, style: st, box: null,
        baseSize: 0, grow, shrink: shrinkVal, order, align,
        margins: engine.readMargins(st, isRow ? mainSize : cb.width),
        itemPadMain: isRow ? itemPadding[1] + itemPadding[3] : itemPadding[0] + itemPadding[2],
        itemBorderMain: isRow ? itemBorders[1].width + itemBorders[3].width : itemBorders[0].width + itemBorders[2].width,
        outerMain: 0, outerCross: 0, frozen: false, mainSize: 0, minMain: 0, maxMain: Infinity,
        probeWidth: 0, probeHeight: null, preferredRatio: preferredRatioForElement(raw.element, st),
      });
    }
    items.sort((a, b) => a.order - b.order);

    // Medición de bases
    for (const item of items) {
      const st = item.style;
      const basisRaw = st.get('flex-basis');
      const mainLenRaw = isRow ? st.get('width') : st.get('height');
      let base: number | null = null;
      if (basisRaw !== 'auto' && basisRaw !== 'content') {
        const resolved = isRow
          ? engine.resolveInlineSize(item.element, st, basisRaw, mainSize)
          : engine.resolveLen(st, basisRaw, undefined, mainSize, 'y');
        if (resolved !== null) {
          // El tamaño base flex se distribuye como border-box. `flex-basis`
          // conserva el modelo de caja de width/height: content-box debe sumar
          // padding y bordes; border-box ya los incluye.
          base = resolved + (st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain);
        }
      }
      if (base === null) {
        const mainLen = isRow
          ? engine.resolveInlineSize(item.element, st, mainLenRaw, mainSize)
          : engine.resolveLen(st, mainLenRaw, undefined, mainSize, 'y');
        if (mainLen !== null) {
          base = mainLen + (st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain);
        } else if (item.preferredRatio !== null) {
          const crossRaw = isRow ? st.get('height') : st.get('width');
          const crossSize = isRow
            ? engine.resolveLen(st, crossRaw, undefined, cb.height ?? undefined, 'y')
            : engine.resolveInlineSize(item.element, st, crossRaw, containerW);
          if (crossSize !== null) {
            if (st.boxSizing === 'border-box') {
              base = isRow ? crossSize * item.preferredRatio : crossSize / item.preferredRatio;
            } else {
              const mainContent = isRow ? crossSize * item.preferredRatio : crossSize / item.preferredRatio;
              base = mainContent + item.itemPadMain + item.itemBorderMain;
            }
          }
          if (base === null) {
            // content: preferred ratio can size the main axis only from a
            // definite cross size; otherwise use the normal intrinsic basis.
            base = isRow
              ? engine.measureIntrinsicWidth(item.element)
              : engine.layoutElement(item.element, st, {
                width: Math.max(0, cb.width - padW - borderW), height: null, x: 0, y: 0, box: null, isInitial: false,
              }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true }).height;
          }
        } else {
          // contenido
          if (isRow) {
            // base border-box (measureIntrinsicWidth ya incluye pad/border)
            base = engine.measureIntrinsicWidth(item.element);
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
      const minRaw = isRow ? st.get('min-width') : st.get('min-height');
      const maxRaw = isRow ? st.get('max-width') : st.get('max-height');
      const minLenCss = isRow
        ? engine.resolveInlineSize(item.element, st, st.get('min-width'), mainSize)
        : engine.resolveLen(st, st.get('min-height'), undefined, undefined, 'y');
      const maxLenCss = isRow
        ? engine.resolveInlineSize(item.element, st, st.get('max-width'), mainSize)
        : engine.resolveLen(st, st.get('max-height'), undefined, undefined, 'y');
      const limitExtras = st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain;
      let minLen = minLenCss === null ? null : minLenCss + limitExtras;
      let maxLen = maxLenCss === null ? null : maxLenCss + limitExtras;
      const measureContentMin = () => {
        if (isRow) return engine.measureMinContentBorderWidth(item.element);
        const cross = explicitCross !== null
          ? Math.max(0, st.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
          : Math.max(0, cb.width - padW - borderW);
        return engine.layoutElement(item.element, st, {
          width: cross, height: null, x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true }).height;
      };
      const measureContentMax = () => {
        if (isRow) return Math.max(0, engine.measureIntrinsicWidth(item.element) - item.margins.left - item.margins.right);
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
        const overflowMain = isRow ? st.overflowX : st.overflowY;
        const overflowCross = isRow ? st.overflowY : st.overflowX;
        const scrollableOverflow = ['auto', 'scroll', 'hidden', 'overlay'].includes(overflowMain) ||
          ['auto', 'scroll', 'hidden', 'overlay'].includes(overflowCross) &&
          ['visible', 'clip'].includes(overflowMain);
        // A scroll container has a zero automatic minimum; visible/clip keep
        // the content-based minimum so long words and replaced content remain
        // readable when flex distributes negative free space.
        if (!scrollableOverflow) {
          automaticMin = measureContentMin();
          const preferred = isRow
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
    if (mainSize >= INTRINSIC_SENTINEL - 1 && isRow) {
      let total = 0;
      for (const item of items) {
        total += engine.measureIntrinsicWidth(item.element);
      }
      total += mainGap * Math.max(0, items.length - 1);
      const padT = padW + borderW;
      return finishBox(box, cs, total + padT, explicitCross !== null ? (cs.boxSizing === 'border-box' ? explicitCross : explicitCross + padH + borderH) : (cb.width >= INTRINSIC_SENTINEL - 1 ? 0 : 0), margins, cb, absX, absY, engine);
    }

    // Column con altura AUTO: el tamaño principal es la suma del CONTENIDO
    // de los items (los items flexibles con basis 0 contribuyen su tamaño de
    // contenido, CSS Flexbox §9.9.1) → sin encogimiento espurio.
    if (!isRow && explicitMain === null && cb.width < INTRINSIC_SENTINEL - 1) {
      const crossAvailAuto = explicitCross !== null
        ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
        : Math.max(0, cb.width - padW - borderW);
      for (const it of items) {
        const st2 = it.style;
        if (st2.position === 'absolute' || st2.position === 'fixed') continue;
        // A definite item height remains its flex base. Measuring its inline
        // contents as a column's auto height made short flex items (like the
        // hamburger's 2px bars) inflate the parent to a full line-height.
        if (engine.resolveLen(st2, st2.get('height'), undefined, undefined, 'y') !== null) continue;
        const p2 = engine.layoutElement(it.element, st2, {
          width: Math.max(0, crossAvailAuto), height: null, x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true });
        // p2.height ya es border-box
        it.baseSize = Math.max(it.baseSize, p2.height);
      }
      const sumBases = items.reduce((s, it) => s + it.baseSize + it.margins.top + it.margins.bottom, 0);
      mainSize = sumBases + mainGap * Math.max(0, items.length - 1);
    }

    // Tamaño exterior de un item en el eje principal (mainSize ya es border-box)
    const outerOf = (it: FlexItem): number => it.mainSize;

    // Envolver en líneas
    const lines: FlexItem[][] = [];
    if (wrapMode === 'nowrap' || !isRow) {
      lines.push(items);
    } else {
      let line: FlexItem[] = [];
      let lineSize = 0;
      for (const item of items) {
        const hypothetical = Math.max(item.minMain, Math.min(item.maxMain, item.baseSize));
        const outer = hypothetical + item.margins.left + item.margins.right;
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
      const crossAvailContent = explicitCross !== null
        ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
        : Math.max(0, cb.width - padW - borderW);
      for (const item of line) {
        // mainSize es border-box: el probe recibe ese ancho disponible
        let probeWidth = isRow ? item.mainSize : crossAvailContent;
        if (!isRow && !['stretch', 'normal', 'auto'].includes(item.align) &&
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
        let usedStyle = styleWithMainSize(item, isRow);
        if (!isRow && item.preferredRatio !== null && item.style.get('width').trim().toLowerCase() === 'auto' &&
            item.align !== 'stretch' && item.align !== 'normal' && item.align !== 'auto') {
          const itemPadding = engine.resolveSideLengths(item.style, 'padding', crossAvailContent);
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
        item.probeHeight = isRow ? (cb.height ?? null) : item.mainSize;
        const probe = engine.layoutElement(item.element, usedStyle, {
          width: item.probeWidth,
          height: item.probeHeight,
          x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true });
        item.box = probe;
        // AXIS: en fila el cross es el alto; en COLUMNA el cross es el ANCHO
        const crossOuter = isRow ? probe.marginBoxH : probe.marginBoxW;
        lineCross = Math.max(lineCross, crossOuter);
      }
      let lineBaseline = 0;
      if (isRow) {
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
          ? Math.max(0, explicitCross - (isRow ? padH + borderH : padW + borderW))
          : explicitCross;
      }
      placedLines.push({ items: line, crossSize: lineCross, offset: crossCursor, baseline: lineBaseline });
      crossCursor += lineCross + crossGap;
    }

    // Distribución del eje cruzado (align-content)
    const totalCross = placedLines.reduce((s, l) => s + l.crossSize, 0) + crossGap * Math.max(0, placedLines.length - 1);
    let crossExtra = 0;
    if (!isRow) {
      // main = vertical: align-content no aplica igual; usar justify para distribuir
      const availCross = explicitCross !== null ? Math.max(0, (cs.boxSizing === 'border-box' ? explicitCross - padH - borderH : explicitCross)) : totalCross;
      crossExtra = availCross - totalCross;
      let offset = 0;
      if (crossExtra > 0) {
        if (justify === 'center') offset = crossExtra / 2;
        else if (justify === 'flex-end' || justify === 'end') offset = crossExtra;
        else if (justify === 'space-between' && placedLines.length > 1) offset = 0;
      }
      for (const line of placedLines) {
        line.offset += offset;
        if (justify === 'space-between' && placedLines.length > 1 && crossExtra > 0) {
          // redistribuir — simplificado
        }
        void offset;
      }
    } else if (alignContentMode !== 'normal' && wrapMode !== 'nowrap') {
      const availCross = explicitCross !== null
        ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padH - borderH : explicitCross)
        : Math.max(totalCross, cb.height ?? 0);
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

    // Contenedor de una sola línea en fila: la línea ocupa TODO el alto
    // disponible (height o min-height) y align-items coloca los items dentro.
    // Sin esto, `min-height` + `align-items: center` dejaba los items arriba
    // (CSS Flexbox §9.4: align-content no aplica a una sola línea).
    if (isRow && placedLines.length === 1) {
      let availCross = 0;
      if (explicitCross !== null) {
        availCross = cs.boxSizing === 'border-box'
          ? Math.max(0, explicitCross - padH - borderH)
          : explicitCross;
      } else {
        const minCross = engine.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
        if (minCross !== null) {
          availCross = cs.boxSizing === 'border-box' ? Math.max(0, minCross - padH - borderH) : minCross;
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
        const crossProperty = isRow ? 'height' : 'width';
        const crossAxis = isRow ? 'y' : 'x';
        const crossPercentageBase = isRow
          ? (cb.height ?? undefined)
          : (explicitCross !== null
            ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
            : Math.max(0, cb.width - padW - borderW));
        const rawCrossSize = item.style.get(crossProperty);
        const resolvedCrossSize = engine.resolveLen(item.style, rawCrossSize,
            isRow ? undefined : crossPercentageBase,
            isRow ? crossPercentageBase : undefined, crossAxis);
        if (rawCrossSize !== 'auto' && !(resolvedCrossSize === null && rawCrossSize.trim().endsWith('%'))) continue;

        const crossMarginStart = isRow ? item.margins.top : item.margins.left;
        const crossMarginEnd = isRow ? item.margins.bottom : item.margins.right;
        const crossMarginStartAuto = isRow ? item.margins.topAuto : item.margins.leftAuto;
        const crossMarginEndAuto = isRow ? item.margins.bottomAuto : item.margins.rightAuto;
        if (crossMarginStartAuto || crossMarginEndAuto) continue;

        const targetBorderSize = Math.max(0, line.crossSize - crossMarginStart - crossMarginEnd);
        const currentOuterSize = isRow ? item.box!.marginBoxH : item.box!.marginBoxW;
        if (Math.abs(currentOuterSize - line.crossSize) <= 0.5) continue;

        const padding = engine.resolveSideLengths(item.style, 'padding', item.probeWidth);
        const borders = engine.readBorders(item.style, item.probeWidth);
        const extra = isRow
          ? padding[0] + padding[2] + borders[0].width + borders[2].width
          : padding[1] + padding[3] + borders[1].width + borders[3].width;
        const usedSize = item.style.boxSizing === 'border-box'
          ? targetBorderSize
          : Math.max(0, targetBorderSize - extra);
        const usedStyle = styleWithCrossSize(styleWithMainSize(item, isRow), isRow, usedSize);
        const oldBox = item.box!;
        item.box = engine.layoutElement(item.element, usedStyle, {
          width: item.probeWidth, height: item.probeHeight,
          x: oldBox.x, y: oldBox.y, box: null, isInitial: false,
        }, oldBox.x, oldBox.y, { isFormattingContextRoot: true, marginTopApplied: true });
      }
    }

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

      if (isReverse) {
        // Los flex items conservan su orden de fuente; row/column-reverse
        // cambia el lado desde el que se colocan, no vuelve a invertir el
        // orden de iteración (hacer ambas cosas cancela la inversión).
        // Safe alignment falls back to the container's logical start. That
        // side is opposite to the flex main-start in a reverse direction.
        let revCursor = safeMainOverflow ? totalOuter : mainSize - startOffset;
        for (const item of line.items) {
          revCursor -= outerOf(item) + mainMarginEnd(item);
          placeItem(engine, item, box, isRow, revCursor, line.offset + crossGap * 0, line.crossSize, line.baseline, false, cs.get('direction'));
          revCursor -= mainMarginStart(item) + mainGap + between;
        }
      } else {
        let cursor = startOffset;
        for (const item of line.items) {
          cursor += mainMarginStart(item);
          placeItem(engine, item, box, isRow, cursor, line.offset, line.crossSize, line.baseline, true, cs.get('direction'));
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
    if (isRow) {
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
    if (isRow) {
      const minCross = engine.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
      const maxCross = engine.resolveLen(cs, cs.get('max-height'), undefined, cb.height ?? undefined, 'y');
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
      const mv = cs.boxSizing === 'border-box' ? Math.max(0, minMain - (isRow ? padW + borderW : padH + borderH)) : minMain;
      mainContent = Math.max(mainContent, mv);
    }
    if (maxMain !== null) {
      const mv = cs.boxSizing === 'border-box' ? Math.max(0, maxMain - (isRow ? padW + borderW : padH + borderH)) : maxMain;
      mainContent = Math.min(mainContent, mv);
    }

    if (isRow) {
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

  function placeItem(engine: LayoutEngine, item: FlexItem, parentBox: Box, isRow: boolean, mainOffset: number, lineOffset: number, lineCross: number, lineBaseline: number, forward: boolean, containerDirection: string) {
    void forward;
    const st = item.style;
    const contentX = parentBox.contentX;
    const contentY = parentBox.contentY;
    let x: number, y: number;
    if (isRow) {
      x = contentX + mainOffset;
      // cross
      const itemOuter = item.box!.marginBoxH;
      let crossOffset = lineOffset;
      const alignParts = item.align.trim().toLowerCase().split(/\s+/);
      const alignMode = alignParts[alignParts.length - 1] ?? 'stretch';
      const alignSafety = alignParts[0] === 'safe' || alignParts[0] === 'unsafe' ? alignParts[0] : null;
      const safeCrossOverflow = alignSafety === 'safe' && itemOuter > lineCross + 0.01;
      const crossAlign = safeCrossOverflow ? 'flex-start'
        : alignMode === 'self-start' ? 'flex-start'
        : alignMode === 'self-end' ? 'flex-end'
        : alignMode;
      switch (crossAlign) {
        case 'stretch': case 'normal': case 'auto':
          crossOffset = lineOffset;
          break;
        case 'center':
          crossOffset = lineOffset + (lineCross - itemOuter) / 2;
          break;
        case 'flex-end': case 'end':
          crossOffset = lineOffset + lineCross - itemOuter;
          break;
        case 'flex-start': case 'start':
          crossOffset = lineOffset;
          break;
        case 'baseline':
          crossOffset = lineOffset + lineBaseline - item.margins.top - firstBaseline(item);
          break;
      }
      y = contentY + crossOffset + item.margins.top;
      engine.shiftBox(item.box!, x - item.box!.x, y - item.box!.y);
    } else {
      y = contentY + mainOffset;
      const itemOuter = item.box!.marginBoxW;
      let crossOffset = lineOffset;
      const alignParts = item.align.trim().toLowerCase().split(/\s+/);
      const alignMode = alignParts[alignParts.length - 1] ?? 'stretch';
      const alignSafety = alignParts[0] === 'safe' || alignParts[0] === 'unsafe' ? alignParts[0] : null;
      const safeCrossOverflow = alignSafety === 'safe' && itemOuter > lineCross + 0.01;
      const crossAlign = safeCrossOverflow ? 'start'
        : alignMode;
      switch (crossAlign) {
        case 'center':
          crossOffset = lineOffset + (lineCross - itemOuter) / 2;
          break;
        case 'flex-end': case 'end':
          crossOffset = lineOffset + (containerDirection === 'rtl' ? 0 : lineCross - itemOuter);
          break;
        case 'self-start': case 'self-end':
          crossOffset = lineOffset + (item.style.get('direction') === 'rtl'
            ? (crossAlign === 'self-start' ? lineCross - itemOuter : 0)
            : (crossAlign === 'self-start' ? 0 : lineCross - itemOuter));
          break;
        case 'start':
          crossOffset = lineOffset + (containerDirection === 'rtl' ? lineCross - itemOuter : 0);
          break;
        case 'flex-start':
          crossOffset = lineOffset + (containerDirection === 'rtl' ? lineCross - itemOuter : 0);
          break;
        default:
          crossOffset = lineOffset;
      }
      x = contentX + crossOffset + item.margins.left;
      engine.shiftBox(item.box!, x - item.box!.x, y - item.box!.y);
    }
    (item.element as any)._primaryBox = item.box;
    parentBox.children.push(item.box!);
  }

  function styleWithMainSize(item: FlexItem, isRow: boolean): ComputedStyle {
    const st = item.style;
    const mainDimension = isRow ? 'width' : 'height';
    const mainMargins = isRow
      ? item.margins.left + item.margins.right
      : item.margins.top + item.margins.bottom;
    const autoSizeWithMargins = st.get(mainDimension) === 'auto' && mainMargins > 0.01;
    if (Math.abs(item.mainSize - item.baseSize) <= 0.5 && !autoSizeWithMargins) return st;
    const longhands = new Map(st.longhands);
    const dimension = item.mainSize - (st.boxSizing === 'border-box' ? 0 : item.itemPadMain + item.itemBorderMain);
    longhands.set(isRow ? 'width' : 'height', `${Math.max(0, dimension)}px`);
    const used = new ComputedStyle(item.element, longhands, st.customProps);
    used.parentFontSize = st.parentFontSize;
    used.parentWeight = st.parentWeight;
    used.viewportRef = st.viewportRef;
    used.rootFontSizeRef = st.rootFontSizeRef;
    used._blockified = st._blockified;
    return used;
  }

  function styleWithCrossSize(style: ComputedStyle, isRow: boolean, size: number): ComputedStyle {
    const longhands = new Map(style.longhands);
    longhands.set(isRow ? 'height' : 'width', `${Math.max(0, size)}px`);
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
