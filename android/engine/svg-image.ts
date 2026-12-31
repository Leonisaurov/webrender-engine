// Native static SVG image admission; no guest execution or external renderer.
import { CanvasRecorder } from './canvas-recorder';
import { HTMLParser } from '../../src/engine/html/parser';
import { Element } from '../../src/engine/dom/nodes';
import { renderSvgElement, svgNaturalSize } from '../../src/engine/svg/svgrender';

/** Same bounded vector subset as the portable Linux host experiment. */
export function recordStaticSvgImage(source: string): { width: number; height: number; recorder: CanvasRecorder } {
  if (source.length > 2 * 1024 * 1024) throw new RangeError('SVG text limit');
  const rootText = source.match(/<svg[\s\S]*<\/svg>/i)?.[0];
  if (!rootText) throw new TypeError('No SVG root');
  const root = HTMLParser.parseFragment(rootText).childNodes.find(n => n.nodeType === 1 && (n as Element).tagName === 'svg') as Element | undefined;
  if (!root) throw new TypeError('No SVG element');
  const nodes = [root, ...Array.from(root.descendants()).filter(n => n.nodeType === 1) as Element[]];
  if (nodes.length > 4096) throw new RangeError('SVG element limit');
  for (const el of nodes) {
    if (['script','foreignobject','image','iframe','object','embed','animate','animatetransform','animatemotion','set'].includes(el.tagName.toLowerCase())) {
      throw new TypeError('Active or externally sourced SVG is outside native image subset');
    }
    const href = el.getAttribute('href') ?? el.getAttribute('xlink:href');
    if (href && !href.startsWith('#')) throw new TypeError('External SVG reference rejected');
  }
  const size = svgNaturalSize(root);
  const width = Math.ceil(size.width), height = Math.ceil(size.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 ||
      width > 1024 || height > 1024 || width * height > 1024 * 1024) throw new RangeError('Native SVG image dimensions');
  const recorder = new CanvasRecorder(width,height);
  renderSvgElement(root,recorder.context,0,0,width,height);
  // Validate recorder command/serialization bounds before admitting the image.
  recorder.toJSON();
  return { width,height,recorder };
}
