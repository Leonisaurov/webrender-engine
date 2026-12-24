import type { Element } from '../dom/nodes';
import type { Box } from './box';

interface Scrollport {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const suppressionProperties = [
  'top', 'right', 'bottom', 'left',
  'width', 'min-width', 'max-width', 'height', 'min-height', 'max-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'transform', 'translate', 'rotate', 'scale', 'position',
];

function excluded(box: Box): boolean {
  return box.positioned === 'fixed' || box.positioned === 'absolute' || box.positioned === 'sticky' ||
    box.style.get('overflow-anchor') === 'none';
}

function viable(box: Box): boolean {
  return !box.isAnonymous && !box.pseudoTag && box.display !== 'inline' && box.style.get('visibility') === 'visible';
}

function intersects(box: Box, port: Scrollport): boolean {
  return box.x + box.width > port.left && box.x < port.right && box.y + box.height > port.top && box.y < port.bottom;
}

function hasIndependentScrolling(box: Box): boolean {
  return !!box.scroll && (box.scroll.contentW > box.contentW || box.scroll.contentH > box.contentH);
}

function focusedAnchor(scroller: Box, port: Scrollport, focus: Element): Box[] | null {
  let element: Element | null = focus;
  const ancestors: Box[] = [];
  for (; element && element !== scroller.element; element = element.parentElement) {
    const box = (element as Element & { _primaryBox?: Box })._primaryBox;
    if (!box) {
      if (element._computedStyle?.get('overflow-anchor') === 'none') return null;
      continue;
    }
    if (excluded(box) || (ancestors.length && hasIndependentScrolling(box))) return null;
    if (ancestors.length || viable(box)) ancestors.push(box);
  }
  if (element !== scroller.element || !ancestors.length || !intersects(ancestors[0], port)) return null;
  return [scroller, ...ancestors.reverse()];
}

export function findScrollAnchor(scroller: Box, port: Scrollport, focus: Element | null): Box[] | null {
  if (focus && scroller.element.contains(focus)) {
    const priority = focusedAnchor(scroller, port, focus);
    if (priority) return priority;
  }
  const path = [scroller];

  const search = (box: Box): Box[] | null => {
    if (excluded(box) || !intersects(box, port)) return null;

    path.push(box);
    const candidate = viable(box);
    const contained = box.x >= port.left && box.x + box.width <= port.right &&
      box.y >= port.top && box.y + box.height <= port.bottom;
    if (candidate && contained) return path;

    if (!hasIndependentScrolling(box)) {
      for (const child of box.children) {
        const anchor = search(child);
        if (anchor) return anchor;
      }
    }
    if (candidate) return path;
    path.pop();
    return null;
  };

  for (const child of scroller.children) {
    const anchor = search(child);
    if (anchor) return anchor;
  }
  return null;
}

export function scrollAnchorDelta(path: Box[], axis: 'x' | 'y', scrollportDelta: number): number {
  const anchor = path[path.length - 1];
  let currentAnchor: Box | undefined;
  for (const previous of path) {
    if (previous.isAnonymous || previous.pseudoTag) continue;
    const element = previous.element as Element & { _primaryBox?: Box };
    const current = element.isConnected && element._primaryBox;
    if (!current || !previous.element.contains(anchor.element) || current.style.get('overflow-anchor') === 'none' ||
        (previous.style !== current.style &&
          suppressionProperties.some(property => previous.style.get(property) !== current.style.get(property)))) return 0;
    currentAnchor = current;
  }
  return currentAnchor ? currentAnchor[axis] - anchor[axis] - scrollportDelta : 0;
}
