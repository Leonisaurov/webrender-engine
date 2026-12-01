// Flexbox — implementación del algoritmo de CSS Flexbox (nivel 1):
// ejes principal/cruzado, flex-grow/shrink/basis con congelación, wrap,
// justify-content, align-items/self/content, gap, order.

import { Element, Text, ELEMENT_NODE } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { Box } from './box';
import { LayoutEngine, ContainingBlock, INTRINSIC_SENTINEL, collapseMargins, applyAutoMargins } from './layout';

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
  /** cross size (content) tras resolver */
  crossSize: number;
  mainSize: number;
  isAnonymousText?: boolean;
}

export function createFlexLayout(engine: LayoutEngine) {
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
    const wrapMode = cs.get('flex-wrap');
    const justify = cs.get('justify-content');
    const alignItems = cs.get('align-items') === 'normal' ? 'stretch' : cs.get('align-items');
    const alignContentRaw = cs.get('align-content');
    const rowGap = engine.resolveLen(cs, cs.get('row-gap'), containerW, undefined, 'x') ?? 0;
    const colGap = engine.resolveLen(cs, cs.get('column-gap'), containerW, undefined, 'x') ?? 0;
    const mainGap = isRow ? colGap : rowGap;
    const crossGap = isRow ? rowGap : colGap;

    const knownMain = (cb as any).knownMain as number | undefined;
    const explicitMain = knownMain !== undefined ? knownMain : (isRow
      ? engine.resolveLen(cs, cs.get('width'), containerW, undefined, 'x')
      : engine.resolveLen(cs, cs.get('height'), undefined, cb.height ?? undefined, 'y'));
    const explicitCross = isRow
      ? engine.resolveLen(cs, cs.get('height'), undefined, cb.height ?? undefined, 'y')
      : engine.resolveLen(cs, cs.get('width'), containerW, undefined, 'x');
    const minMain = isRow
      ? engine.resolveLen(cs, cs.get('min-width'), containerW, undefined, 'x')
      : engine.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
    const maxMain = isRow
      ? engine.resolveLen(cs, cs.get('max-width'), containerW, undefined, 'x')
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
    const pb = (el as any)._pseudoBefore as Element | undefined;
    const pa = (el as any)._pseudoAfter as Element | undefined;
    if (pb && pb._computedStyle && (pb._computedStyle as ComputedStyle).get('content') !== 'none' &&
        !['', 'normal'].includes((pb._computedStyle as ComputedStyle).get('content'))) {
      rawItems.push({ element: pb, style: engine.blockifyStyle(pb._computedStyle as ComputedStyle, pb) });
    }
    let textBuffer = '';
    const flushText = () => {
      if (textBuffer.trim()) {
        const anon = engine.makeAnonymousTextElement(textBuffer, cs);
        (anon as any)._owner = el;
        rawItems.push({ element: anon, style: anon._computedStyle });
        textBuffer = '';
      } else {
        textBuffer = '';
      }
    };
    for (const child of el.childNodes) {
      if (child.nodeType === ELEMENT_NODE) {
        const cStyle0 = (child as Element)._computedStyle as ComputedStyle | undefined;
        if (!cStyle0 || cStyle0.display === 'none') continue;
        flushText();
        // blockificación: los hijos inline se vuelven items de bloque (§4)
        const cStyle = engine.blockifyStyle(cStyle0, child as Element);
        rawItems.push({ element: child as Element, style: cStyle });
      } else if (child.nodeType === 3) {
        textBuffer += (child as Text).data;
      }
    }
    flushText();
    if (pa && pa._computedStyle && (pa._computedStyle as ComputedStyle).get('content') !== 'none' &&
        !['', 'normal'].includes((pa._computedStyle as ComputedStyle).get('content'))) {
      rawItems.push({ element: pa, style: engine.blockifyStyle(pa._computedStyle as ComputedStyle, pa) });
    }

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
      items.push({
        element: raw.element, style: st, box: null,
        baseSize: 0, grow, shrink: shrinkVal, order, align,
        margins: engine.readMargins(st, isRow ? mainSize : cb.width),
        itemPadMain: 0, itemBorderMain: 0,
        outerMain: 0, outerCross: 0, frozen: false, crossSize: 0, mainSize: 0,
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
        const resolved = engine.resolveLen(st, basisRaw, isRow ? mainSize : undefined, isRow ? undefined : mainSize, isRow ? 'x' : 'y');
        if (resolved !== null) {
          // base border-box (para box-sizing: border-box el basis lo incluye)
          base = resolved;
        }
      }
      if (base === null) {
        const mainLen = engine.resolveLen(st, mainLenRaw, isRow ? mainSize : undefined, isRow ? undefined : mainSize, isRow ? 'x' : 'y');
        if (mainLen !== null) {
          base = mainLen;
          if (st.boxSizing === 'border-box') {
            const padB = engine.resolveSideLengths(st, 'padding', isRow ? mainSize : undefined);
            const bd = engine.readBorders(st, isRow ? mainSize : undefined);
            base = Math.max(0, mainLen - (isRow ? padB[1] + padB[3] + bd[1].width + bd[3].width : padB[0] + padB[2] + bd[0].width + bd[2].width));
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
            }, 0, 0);
            // base border-box
            base = probe.height;
          }
        }
      }
      // min/max del main axis
      const minLen = isRow
        ? engine.resolveLen(st, st.get('min-width'), mainSize, undefined, 'x')
        : engine.resolveLen(st, st.get('min-height'), undefined, undefined, 'y');
      const maxLen = isRow
        ? engine.resolveLen(st, st.get('max-width'), mainSize, undefined, 'x')
        : engine.resolveLen(st, st.get('max-height'), undefined, undefined, 'y');
      if (maxLen !== null) base = Math.min(base, maxLen);
      if (minLen !== null) base = Math.max(base, minLen);
      // min-width:auto → floor min-content (row)
      if (minLen === null && isRow && st.get('min-width') === 'auto') {
        base = Math.max(base, 0);
      }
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
        const p2 = engine.layoutElement(it.element, st2, {
          width: Math.max(0, crossAvailAuto), height: null, x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0);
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
        const outer = item.baseSize + item.margins.left + item.margins.right;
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
    const placedLines: Array<{ items: FlexItem[]; crossSize: number; offset: number }> = [];
    let crossCursor = 0;
    for (const line of lines) {
      // Distribución flexible (main)
      let totalBase = 0;
      let totalGrow = 0, totalShrink = 0;
      for (const item of line) {
        totalBase += item.baseSize + item.margins.left + item.margins.right;
        totalGrow += item.grow;
        totalShrink += item.shrink;
      }
      totalBase += mainGap * Math.max(0, line.length - 1);
      const freeSpace = mainSize - totalBase;

      if (freeSpace > 0 && totalGrow > 0) {
        // crecer
        let remaining = freeSpace;
        const growable = line.filter(it => it.grow > 0);
        for (const item of growable) {
          const share = remaining * item.grow / growable.reduce((s, g) => s + g.grow, 0);
          item.mainSize = item.baseSize + share;
          remaining -= share;
        }
        for (const item of line) {
          if (item.grow === 0) item.mainSize = item.baseSize;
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
            // floor: min-content aproximado
            const minC = engine.measureMinContentWidth(item.element);
            if (newSize < minC) { newSize = minC; frozen.add(item); }
            item.mainSize = newSize;
          }
          deficit = mainSize - line.reduce((s, it) => s + it.mainSize + it.margins.left + it.margins.right, 0) - mainGap * (line.length - 1);
          if (deficit < 0) deficit = 0;
          void remainingShrink;
        }
      } else {
        for (const item of line) item.mainSize = item.baseSize;
      }

      // Colocar items en main y medir cross
      let mainCursor = 0;
      const gapTotal = mainGap * Math.max(0, line.length - 1);
      const totalOuter = line.reduce((s, it) => s + outerOf(it) + it.margins.left + it.margins.right, 0) + gapTotal;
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
      const crossProbes: Array<{ item: FlexItem; height: number }> = [];
      const crossAvailContent = explicitCross !== null
        ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padW - borderW : explicitCross)
        : Math.max(0, cb.width - padW - borderW);
      for (const item of line) {
        // mainSize es border-box: el probe recibe ese ancho disponible
        const probeWidth = isRow ? item.mainSize : crossAvailContent;
        const probe = engine.layoutElement(item.element, item.style, {
          width: Math.max(0, probeWidth),
          height: isRow ? (cb.height ?? null) : item.mainSize,
          x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0);
        item.box = probe;
        // AXIS: en fila el cross es el alto; en COLUMNA el cross es el ANCHO
        const crossOuter = isRow ? probe.marginBoxH : probe.marginBoxW;
        crossProbes.push({ item, height: crossOuter });
        lineCross = Math.max(lineCross, crossOuter);
      }
      // stretch: los items con align stretch estiran al lineCross
      for (const { item, height } of crossProbes) {
        if ((item.align === 'stretch' || item.align === 'normal') && height < lineCross) {
          item.crossSize = lineCross;
        } else {
          item.crossSize = height;
        }
      }
      const isMultiLine = wrapMode === 'wrap' || wrapMode === 'wrap-reverse';
      if (explicitCross !== null && alignContentRaw === 'normal' && !isMultiLine) {
        lineCross = cs.boxSizing === 'border-box'
          ? Math.max(0, explicitCross - (isRow ? padH + borderH : padW + borderW))
          : explicitCross;
      }
      placedLines.push({ items: line, crossSize: lineCross, offset: crossCursor });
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
    } else if (alignContentRaw !== 'normal' && wrapMode !== 'nowrap') {
      const availCross = explicitCross !== null
        ? Math.max(0, cs.boxSizing === 'border-box' ? explicitCross - padH - borderH : explicitCross)
        : Math.max(totalCross, cb.height ?? 0);
      crossExtra = availCross - totalCross;
      let offset = 0;
      let perLine = 0;
      if (crossExtra > 0) {
        if (alignContentRaw === 'center') offset = crossExtra / 2;
        else if (alignContentRaw === 'flex-end' || alignContentRaw === 'end') offset = crossExtra;
        else if (alignContentRaw === 'space-between' && placedLines.length > 1) perLine = crossExtra / (placedLines.length - 1);
        else if (alignContentRaw === 'space-around') perLine = crossExtra / placedLines.length;
        else if (alignContentRaw === 'stretch') perLine = crossExtra / placedLines.length;
      }
      let acc = 0;
      for (const line of placedLines) {
        line.offset = acc + offset;
        acc += line.crossSize + crossGap + perLine;
        // stretch: agrandar líneas
        if (alignContentRaw === 'stretch' && crossExtra > 0) {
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

    // Posicionar items
    for (const line of placedLines) {
      let mainCursor = 0;
      void mainCursor;
      const gapTotal = mainGap * Math.max(0, line.items.length - 1);
      const totalOuter = line.items.reduce((s, it) => s + outerOf(it) + it.margins.left + it.margins.right, 0) + gapTotal;
      const justifySpace = mainSize - totalOuter;
      let startOffset = 0;
      let between = 0;
      // márgenes auto absorben el espacio libre ANTES de justify-content
      // (CSS Flexbox §8.1: si hay auto margins, justify-content no tiene efecto)
      const autoCount = line.items.reduce((n, it) => n + (it.margins.leftAuto ? 1 : 0) + (it.margins.rightAuto ? 1 : 0), 0);
      if (autoCount > 0 && justifySpace > 0) {
        const per = justifySpace / autoCount;
        for (const it of line.items) {
          if (it.margins.leftAuto) it.margins.left = per;
          if (it.margins.rightAuto) it.margins.right = per;
        }
      } else if (justify === 'flex-end' || justify === 'end') startOffset = justifySpace;
      else if (justify === 'center') startOffset = justifySpace / 2;
      else if (justify === 'space-between' && line.items.length > 1) between = justifySpace / (line.items.length - 1);
      else if (justify === 'space-around') { startOffset = justifySpace / (line.items.length * 2); between = justifySpace / line.items.length; }
      else if (justify === 'space-evenly') { startOffset = justifySpace / (line.items.length + 1); between = justifySpace / (line.items.length + 1); }

      if (isReverse) {
        // colocar de derecha a izquierda
        let revCursor = mainSize - startOffset;
        for (let i = line.items.length - 1; i >= 0; i--) {
          const item = line.items[i];
          revCursor -= outerOf(item) + item.margins.right;
          placeItem(engine, item, box, isRow, revCursor, line.offset + crossGap * 0, line.crossSize, false);
          revCursor -= item.margins.left + mainGap;
        }
      } else {
        let cursor = startOffset;
        for (const item of line.items) {
          cursor += item.margins.left;
          placeItem(engine, item, box, isRow, cursor, line.offset, line.crossSize, true);
          cursor += outerOf(item) + item.margins.right + mainGap + between;
        }
      }
    }

    // Tamaño final del contenedor
    const contentMain = Math.max(mainSize, placedLines.reduce((mx, l) => {
      const totalOuter = l.items.reduce((s, it) => s + outerOf(it) + it.margins.left + it.margins.right, 0) + mainGap * Math.max(0, l.items.length - 1);
      return Math.max(mx, totalOuter);
    }, 0));
    const contentCross = Math.max(totalCross, 0);

    let mainContent: number, crossContent: number;
    if (isRow) {
      mainContent = explicitMain !== null ? mainSize : contentMain;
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
      const minCross = engine.resolveLen(cs, cs.get('min-width'), undefined, undefined, 'x');
      const maxCross = engine.resolveLen(cs, cs.get('max-width'), undefined, undefined, 'x');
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

    // relative offset
    {
      const top = engine.resolveLen(cs, cs.get('top'), undefined, engine.viewport.height, 'y');
      const left = engine.resolveLen(cs, cs.get('left'), undefined, engine.viewport.width, 'x');
      const right = engine.resolveLen(cs, cs.get('right'), undefined, engine.viewport.width, 'x');
      const bottom = engine.resolveLen(cs, cs.get('bottom'), undefined, engine.viewport.height, 'y');
      let dx = 0, dy = 0;
      if (left !== null) dx = left; else if (right !== null) dx = -right;
      if (top !== null) dy = top; else if (bottom !== null) dy = -bottom;
      if (dx !== 0 || dy !== 0) engine.shiftBox(box, dx, dy);
    }

    return box;
  };

  function placeItem(engine: LayoutEngine, item: FlexItem, parentBox: Box, isRow: boolean, mainOffset: number, lineOffset: number, lineCross: number, forward: boolean) {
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
      switch (item.align) {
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
          crossOffset = lineOffset;
          break;
      }
      y = contentY + crossOffset + item.margins.top;
      engine.shiftBox(item.box!, x - item.box!.x, y - item.box!.y);
    } else {
      y = contentY + mainOffset;
      const itemOuter = item.box!.marginBoxW;
      let crossOffset = lineOffset;
      switch (item.align) {
        case 'center':
          crossOffset = lineOffset + (lineCross - itemOuter) / 2;
          break;
        case 'flex-end': case 'end':
          crossOffset = lineOffset + lineCross - itemOuter;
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
