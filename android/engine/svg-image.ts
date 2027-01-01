// Native static SVG image admission; no guest execution or external renderer.
import { CanvasRecorder } from './canvas-recorder';
import { HTMLParser } from '../../src/engine/html/parser';
import { Element } from '../../src/engine/dom/nodes';
import { renderSvgElement, svgNaturalSize } from '../../src/engine/svg/svgrender';

/** Reject a foreign root, DTD, active subtree or external references before
 * admitting the same bounded vector subset used by the Linux host. */
export function validateStaticSvgSource(source: string): Element {
  if (source.length > 2 * 1024 * 1024) throw new RangeError('SVG text limit');
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new TypeError('SVG document types are not admitted');
  const text = source.replace(/^\uFEFF?\s*/, '').replace(/^<\?xml\s[^?]*\?>\s*/i,'').replace(/^(?:<!--[\s\S]*?-->\s*)*/,'');
  const closedRoot = /<\/svg\s*>\s*(?:<!--[\s\S]*?-->\s*)*$/i.test(text);
  const emptyRoot = /^<svg(?:\s[^<>]*)?\/>\s*(?:<!--[\s\S]*?-->\s*)*$/i.test(text);
  if (!/^<svg(?:\s|\/?>)/i.test(text) || (!closedRoot && !emptyRoot)) {
    throw new TypeError('No SVG document root');
  }
  const children = HTMLParser.parseFragment(text).childNodes;
  const elements = children.filter(n => n.nodeType === 1) as Element[];
  const root = elements[0];
  if (elements.length !== 1 || !root || root.tagName !== 'svg' ||
      children.some(n => n.nodeType === 3 && n.textContent?.trim())) throw new TypeError('No isolated SVG root');
  const nodes = [root, ...Array.from(root.descendants()).filter(n => n.nodeType === 1) as Element[]];
  if (nodes.length > 4096) throw new RangeError('SVG element limit');
  for (const el of nodes) {
    if (['script','foreignobject','image','iframe','object','embed','animate','animatetransform','animatemotion','set'].includes(el.tagName.toLowerCase())) {
      throw new TypeError('Active or externally sourced SVG is outside the native image subset');
    }
    const href = el.getAttribute('href') ?? el.getAttribute('xlink:href');
    if (href && !href.startsWith('#')) throw new TypeError('External SVG reference rejected');
  }
  const size = svgNaturalSize(root);
  const width = Math.ceil(size.width), height = Math.ceil(size.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 ||
      width > 1024 || height > 1024 || width * height > 1024 * 1024) throw new RangeError('Native SVG image dimensions');
  return root;
}
export function recordStaticSvgImage(source: string): { width: number; height: number; recorder: CanvasRecorder } {
  const root = validateStaticSvgSource(source);
  const size = svgNaturalSize(root), width = Math.ceil(size.width), height = Math.ceil(size.height);
  const recorder = new CanvasRecorder(width,height);
  renderSvgElement(root,recorder.context,0,0,width,height);
  recorder.toJSON();
  return { width,height,recorder };
}
