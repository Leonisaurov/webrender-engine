// Native Linux host only. Reuse the actual shared Aurora SVG parser/painter.
import '../../android/engine/entry';
import { CanvasRecorder } from '../../android/engine/canvas-recorder';
import { HTMLParser } from '../../src/engine/html/parser';
import { Element } from '../../src/engine/dom/nodes';
import { renderSvgElement, svgNaturalSize } from '../../src/engine/svg/svgrender';

const decodeSvg = (source: string): string => {
  if (source.length > 2 * 1024 * 1024) throw new RangeError('SVG text limit');
  const rootText = source.match(/<svg[\s\S]*<\/svg>/i)?.[0];
  if (!rootText) throw new TypeError('No SVG root');
  const root = HTMLParser.parseFragment(rootText).childNodes.find(n => n.nodeType === 1 && (n as Element).tagName === 'svg') as Element | undefined;
  if (!root) throw new TypeError('No SVG element');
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
  if (!Number.isFinite(width) || !Number.isFinite(height) || width<1 || height<1 || width>1024 || height>1024 || width*height>1024*1024) {
    throw new RangeError('Native SVG image dimensions');
  }
  const recorder = new CanvasRecorder(width,height);
  renderSvgElement(root,recorder.context,0,0,width,height);
  return JSON.stringify({width,height,commands:JSON.parse(recorder.toJSON())});
};
Object.defineProperty(globalThis,'__auroraLinuxDecodeSvg',{value:decodeSvg,configurable:true});

// Capture title from the document already parsed by the shared RenderEngine.
// This is a privileged Linux-only host hook; no guest API or second parse.
import { RenderEngine } from '../../src/engine/engine';
import type { NativeFormPostRequest } from '../../src/engine/events/input';
let pendingNativePost: NativeFormPostRequest | null = null;
let pageTitle = '';
const loadDocument = RenderEngine.prototype.loadDocument;
RenderEngine.prototype.loadDocument = async function (this: RenderEngine, ...args: Parameters<RenderEngine['loadDocument']>) {
  pendingNativePost = null;
  await loadDocument.apply(this, args);
  // The carrier exists only in this script-disabled Linux host. It is drained
  // by C after a real native TAP or KEY action; no guest storage or API.
  if (this.input) this.input.nativeFormPost = request => {
    if (pendingNativePost) throw new Error('Native POST already pending');
    pendingNativePost = request;
  };
  // The current parser may not assign doc.head for an explicit head tag.
  // Read the corresponding HTML title in the already-parsed tree instead;
  // do not use arbitrary body or SVG title elements.
  const doc = this.document;
  const misplacedHead = !doc?.head ? doc?.body?.children[0] : undefined;
  const misplacedTitle = misplacedHead?.tagName === 'head' ? misplacedHead.children.find(child => child.tagName === 'title')?.textContent : '';
  const documentTitle = doc?.title || misplacedTitle || '';
  pageTitle = documentTitle.replace(/[\s\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, 160);
};
Object.defineProperty(globalThis, '__auroraLinuxPageTitle', {value: () => pageTitle, configurable: true});

Object.defineProperty(globalThis, '__auroraLinuxTakeFormPost', {value: () => {
  const request = pendingNativePost;
  pendingNativePost = null;
  return request ? JSON.stringify(request) : '';
}, configurable: true});
