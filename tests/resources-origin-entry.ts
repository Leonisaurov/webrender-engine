import assert from 'node:assert/strict';
import { ResourceLoader } from '../src/engine/resources/resources';

type FetchCall = { url: string; init?: RequestInit };

const global = globalThis as any;
const originalWindow = global.window;
const originalImage = global.Image;
const originalFetch = global.fetch;
const originalFontFace = global.FontFace;
const originalDocument = global.document;
const fetchCalls: FetchCall[] = [];
const bodyReads: string[] = [];
const images: Array<MockImage> = [];
const responseUrls = new Map<string, string>();

class MockImage {
  crossOrigin: string | null = null;
  onload: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  source = '';
  static failNextLoad = false;

  constructor() { images.push(this); }

  set src(value: string) {
    this.source = value;
    queueMicrotask(() => {
      if (MockImage.failNextLoad) {
        MockImage.failNextLoad = false;
        this.onerror?.({});
      } else {
        this.onload?.({});
      }
    });
  }

  get src(): string { return this.source; }
}

class MockFontFace {
  static created: Array<{ family: string; source: string }> = [];
  constructor(family: string, source: string) {
    MockFontFace.created.push({ family, source });
  }
  load(): Promise<MockFontFace> { return Promise.resolve(this); }
}

try {
  global.window = {
    location: {
      href: 'https://host.app/index.html',
      origin: 'https://host.app',
      protocol: 'https:',
    },
    devicePixelRatio: 1,
  };
  global.Image = MockImage;
  global.FontFace = MockFontFace;
  global.document = { fonts: { add() {}, delete() {} } };
  global.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, init });
    const responseUrl = responseUrls.get(url) ?? url;
    const text = async () => {
      bodyReads.push(url);
      if (url.endsWith('.css')) return 'body { color: red }';
      if (url.endsWith('.svg')) return '<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>';
      return '';
    };
    return {
      ok: true,
      status: 200,
      url: responseUrl,
      text,
    };
  };

  const resources = new ResourceLoader();
  const engine = { currentUrl: 'https://virtual.example/page.html' };
  resources.engine = engine;

  // The embedding site's same-origin status is not inherited by the virtual
  // document. Direct host reads stay blocked for CSS, SVG, and images.
  const beforeHostRequests = fetchCalls.length;
  const beforeHostImages = images.length;
  assert.equal(await resources.loadStylesheetText('https://host.app/page.css'), null);
  assert.equal(await resources.loadSvgDocument('https://host.app/icon.svg'), null);
  assert.equal(await resources.loadImage('https://host.app/icon.png'), null);
  assert.equal(fetchCalls.length, beforeHostRequests, 'host-origin CSS/SVG/images must not fetch');
  assert.equal(images.length, beforeHostImages, 'host-origin images must not reach Image');

  // A virtual-origin resource may be fetched, but the final URL must remain on
  // that origin before its body is consumed.
  assert.equal(await resources.loadStylesheetText('https://virtual.example/page.css'), 'body { color: red }');
  assert.ok(await resources.loadSvgDocument('https://virtual.example/icon.svg'));
  for (const url of ['https://virtual.example/page.css', 'https://virtual.example/icon.svg']) {
    const call = fetchCalls.find(candidate => candidate.url === url);
    assert.equal(call?.init?.credentials, 'omit', 'the host must not lend cookies to a different virtual origin');
    assert.equal(call?.init?.mode, 'cors');
    assert.equal(call?.init?.redirect, 'error', 'resource fetches must reject redirects before following them');
    assert.equal(call?.init?.redirect, 'error', 'resource fetches must reject redirects before following them');
  }

  const cssRedirect = 'https://virtual.example/redirect.css';
  const svgRedirect = 'https://virtual.example/redirect.svg';
  responseUrls.set(cssRedirect, 'https://host.app/redirect.css');
  responseUrls.set(svgRedirect, 'https://host.app/redirect.svg');
  const bodyReadsBeforeRedirects = bodyReads.length;
  assert.equal(await resources.loadStylesheetText(cssRedirect), null);
  assert.equal(await resources.loadSvgDocument(svgRedirect), null);
  assert.equal(bodyReads.length, bodyReadsBeforeRedirects, 'redirected CSS/SVG bodies must be rejected before reading');
  assert.equal(fetchCalls.find(candidate => candidate.url === cssRedirect)?.init?.redirect, 'error');
  assert.equal(fetchCalls.find(candidate => candidate.url === svgRedirect)?.init?.redirect, 'error');
  assert.equal(fetchCalls.find(candidate => candidate.url === cssRedirect)?.init?.redirect, 'error');
  assert.equal(fetchCalls.find(candidate => candidate.url === svgRedirect)?.init?.redirect, 'error');

  // Cross-origin images remain passive and anonymous; a failure never retries
  // through a plain Image that could carry host credentials after redirect.
  MockImage.failNextLoad = true;
  const beforeExternalImage = images.length;
  assert.equal(await resources.loadImage('https://cdn.example/external.png'), null);
  assert.equal(images.length, beforeExternalImage + 1);
  assert.equal(images.at(-1)?.crossOrigin, 'anonymous');
  assert.equal(images.at(-1)?.src, 'https://cdn.example/external.png');

  // Fonts use FontFace's host-managed fetch, so only same-virtual-origin or
  // data sources may be handed to it.
  await resources.loadFontFaces([
    { family: 'Blocked', src: 'url("https://host.app/font.woff2")', sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
    { family: 'Virtual', src: 'url("https://virtual.example/font.woff2")', sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
    { family: 'Inline', src: 'url("data:font/woff2;base64,AA==")', sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://virtual.example/page.html');
  assert.deepEqual(MockFontFace.created.map(font => font.family), ['Virtual', 'Inline']);

  // A same-origin virtual document still loads its own host-origin resources.
  engine.currentUrl = 'https://host.app/page.html';
  assert.equal(await resources.loadStylesheetText('https://host.app/same-origin.css'), 'body { color: red }');
  assert.ok(await resources.loadSvgDocument('https://host.app/same-origin.svg'));
  assert.equal(fetchCalls.at(-1)?.init?.credentials, 'same-origin');
  const directImage = await resources.loadImage('https://host.app/same-origin.png');
  assert.ok(directImage);
  assert.equal(images.at(-1)?.crossOrigin, null);
  assert.equal(images.at(-1)?.src, 'https://host.app/same-origin.png');

  // Opaque virtual documents never resolve relative URLs against host.location.
  engine.currentUrl = 'about:blank';
  assert.equal(resources.resolveUrl('relative.css', 'about:blank'), '');
  assert.equal(resources.resolveUrl('//host.app/relative.svg', 'about:blank'), '');
  const beforeOpaqueRequests = fetchCalls.length;
  const beforeOpaqueImages = images.length;
  assert.equal(await resources.loadStylesheetText(resources.resolveUrl('relative.css', 'about:blank')), null);
  assert.equal(await resources.loadSvgDocument(resources.resolveUrl('relative.svg', 'about:blank')), null);
  assert.equal(await resources.loadImage(resources.resolveUrl('relative.png', 'about:blank')), null);
  assert.equal(fetchCalls.length, beforeOpaqueRequests);
  assert.equal(images.length, beforeOpaqueImages);
} finally {
  global.fetch = originalFetch;
  if (originalWindow === undefined) delete global.window;
  else global.window = originalWindow;
  if (originalImage === undefined) delete global.Image;
  else global.Image = originalImage;
  if (originalFontFace === undefined) delete global.FontFace;
  else global.FontFace = originalFontFace;
  if (originalDocument === undefined) delete global.document;
  else global.document = originalDocument;
}

console.log('Virtual resource origin isolation passed');
