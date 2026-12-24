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

export function findScrollAnchor(scroller: Box, port: Scrollport): Box[] | null {
  const path = [scroller];

  const search = (box: Box): Box[] | null => {
    if (box.positioned === 'fixed' || box.positioned === 'absolute' || box.positioned === 'sticky' ||
        box.style.get('overflow-anchor') === 'none') return null;

    const right = box.x + box.width;
    const bottom = box.y + box.height;
    if (right <= port.left || box.x >= port.right || bottom <= port.top || box.y >= port.bottom) return null;

    path.push(box);
    const viable = !box.isAnonymous && !box.pseudoTag && box.display !== 'inline' &&
      box.style.get('visibility') === 'visible';
    const contained = box.x >= port.left && right <= port.right && box.y >= port.top && bottom <= port.bottom;
    if (viable && contained) return path;

    if (!box.scroll) {
      for (const child of box.children) {
        const anchor = search(child);
        if (anchor) return anchor;
      }
    }
    if (viable) return path;
    path.pop();
    return null;
  };

  for (const child of scroller.children) {
    const anchor = search(child);
    if (anchor) return anchor;
  }
  return null;
}

export function scrollAnchorDelta(path: Box[], scrollportDelta: number): number {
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
  return currentAnchor ? currentAnchor.y - anchor.y - scrollportDelta : 0;
}
