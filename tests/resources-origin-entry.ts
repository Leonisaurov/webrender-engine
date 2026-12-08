import assert from 'node:assert/strict';
import { ResourceLoader } from '../src/engine/resources/resources';

type FetchCall = { url: string; init?: RequestInit };

const global = globalThis as any;
const originalWindow = global.window;
const originalImage = global.Image;
const originalFetch = global.fetch;
const originalFontFace = global.FontFace;
const originalDocument = global.document;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const fetchCalls: FetchCall[] = [];
const bodyReads: string[] = [];
const fontBodyReads: string[] = [];
const createdFontUrls: string[] = [];
const revokedFontUrls: string[] = [];
const streamingFontBytes = new Map<string, number>();
const cancelledFontStreams: string[] = [];
const streamingResourceBytes = new Map<string, number>();
const declaredResourceBytes = new Map<string, number>();
const cancelledResourceStreams: string[] = [];
const sharedFontChunk = new Uint8Array(1024 * 1024);
const images: Array<MockImage> = [];
const responseUrls = new Map<string, string>();
let pendingFontAbort: AbortSignal | null = null;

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
  URL.createObjectURL = ((blob: Blob) => {
    const url = originalCreateObjectURL.call(URL, blob);
    createdFontUrls.push(url);
    return url;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = ((url: string) => {
    revokedFontUrls.push(url);
    originalRevokeObjectURL.call(URL, url);
  }) as typeof URL.revokeObjectURL;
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
    if (url.includes('pending-font')) {
      pendingFontAbort = init?.signal ?? null;
      return new Promise((_resolve, reject) => {
        pendingFontAbort?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    }
    const responseUrl = responseUrls.get(url) ?? url;
    const streamSize = streamingFontBytes.get(url) ?? streamingResourceBytes.get(url);
    let streamOffset = 0;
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
      headers: {
        get(name: string) {
          if (name.toLowerCase() === 'content-type' && url.endsWith('.woff2')) return 'font/woff2';
          if (name.toLowerCase() === 'content-length' && url.includes('large-font')) return String(16 * 1024 * 1024 + 1);
          if (name.toLowerCase() === 'content-length' && declaredResourceBytes.has(url)) {
            return String(declaredResourceBytes.get(url));
          }
          return null;
        },
      },
      body: streamSize === undefined ? null : {
        async cancel() { cancelledResourceStreams.push(url); },
        getReader() {
          return {
            async read() {
              if (streamOffset >= streamSize) return { done: true, value: undefined };
              streamOffset += sharedFontChunk.byteLength;
              return { done: false, value: sharedFontChunk };
            },
            async cancel() {
              if (streamingFontBytes.has(url)) cancelledFontStreams.push(url);
              else cancelledResourceStreams.push(url);
            },
            releaseLock() {},
          };
        },
      },
      arrayBuffer: async () => {
        if (url.endsWith('.css') || url.startsWith('data:text/css')) {
          bodyReads.push(url);
          return new TextEncoder().encode('body { color: red }').buffer;
        }
        if (url.endsWith('.svg') || url.startsWith('data:image/svg+xml')) {
          bodyReads.push(url);
          return new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>').buffer;
        }
        fontBodyReads.push(url);
        return new Uint8Array([0, 1, 2, 3]).buffer;
      },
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
  }

  const resourceLimitBytes = 4 * 1024 * 1024;
  const oversizedCss = 'https://virtual.example/oversized.css';
  const oversizedSvg = 'https://virtual.example/oversized.svg';
  for (const url of [oversizedCss, oversizedSvg]) {
    streamingResourceBytes.set(url, resourceLimitBytes + 1);
    declaredResourceBytes.set(url, resourceLimitBytes + 1);
  }
  const beforeDeclaredLimit = bodyReads.length;
  assert.equal(await resources.loadStylesheetText(oversizedCss), null);
  assert.equal(await resources.loadSvgDocument(oversizedSvg), null);
  assert.ok(cancelledResourceStreams.includes(oversizedCss), 'oversized CSS is cancelled from Content-Length before reading');
  assert.ok(cancelledResourceStreams.includes(oversizedSvg), 'oversized SVG is cancelled from Content-Length before reading');
  assert.equal(bodyReads.length, beforeDeclaredLimit, 'declared oversized CSS/SVG bodies are not read');
  for (const url of [oversizedCss, oversizedSvg]) {
    streamingResourceBytes.delete(url);
    declaredResourceBytes.delete(url);
  }

  const streamingCss = 'https://virtual.example/streaming-oversized.css';
  const streamingSvg = 'https://virtual.example/streaming-oversized.svg';
  streamingResourceBytes.set(streamingCss, resourceLimitBytes + 1);
  streamingResourceBytes.set(streamingSvg, resourceLimitBytes + 1);
  const beforeStreamingLimit = bodyReads.length;
  assert.equal(await resources.loadStylesheetText(streamingCss), null);
  assert.equal(await resources.loadSvgDocument(streamingSvg), null);
  assert.ok(cancelledResourceStreams.includes(streamingCss), 'CSS stream is cancelled immediately after crossing the cap');
  assert.ok(cancelledResourceStreams.includes(streamingSvg), 'SVG stream is cancelled immediately after crossing the cap');
  assert.equal(bodyReads.length, beforeStreamingLimit, 'streaming oversized CSS/SVG bodies never reach text decoding');
  streamingResourceBytes.delete(streamingCss);
  streamingResourceBytes.delete(streamingSvg);

  const oversizedDataCss = `data:text/css,${'x'.repeat(resourceLimitBytes + 1)}`;
  const oversizedDataSvg = `data:image/svg+xml;base64,${'AAAA'.repeat(Math.ceil((resourceLimitBytes + 1) / 3))}`;
  const beforeOversizedData = fetchCalls.length;
  assert.equal(await resources.loadStylesheetText(oversizedDataCss), null);
  assert.equal(await resources.loadSvgDocument(oversizedDataSvg), null);
  assert.equal(await resources.loadSvgDocument(oversizedDataSvg), null, 'rejected SVG data URLs are cached without rescanning');
  assert.equal(fetchCalls.length, beforeOversizedData, 'oversized CSS/SVG data URLs are rejected before fetch decodes them');
  const oversizedDataImage = `data:image/png,${'x'.repeat(resourceLimitBytes + 1)}`;
  const beforeOversizedDataImage = images.length;
  assert.equal(await resources.loadImage(oversizedDataImage), null);
  assert.equal(resources.getCachedImage(oversizedDataImage), null);
  assert.equal(images.length, beforeOversizedDataImage, 'oversized image data URLs are rejected before reaching Image');
  const smallDataCss = 'data:text/css,body%20%7B%20color%3A%20red%20%7D';
  const smallDataSvg = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%2F%3E%3C%2Fsvg%3E';
  const smallDataImage = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(await resources.loadStylesheetText(smallDataCss), 'body { color: red }', 'small CSS data URLs still load');
  assert.ok(await resources.loadSvgDocument(smallDataSvg), 'small SVG data URLs still load');
  assert.ok(await resources.loadImage(smallDataImage), 'small image data URLs still load');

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

  // Fonts are fetched through the same origin/redirect checks before FontFace
  // receives a temporary blob URL. Data sources stay self-contained.
  await resources.loadFontFaces([
    { family: 'Blocked', src: 'url("https://host.app/font.woff2")', sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
    { family: 'Virtual', src: 'url("https://virtual.example/font.woff2")', sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
    { family: 'Inline', src: 'url("data:font/woff2;base64,AA==")', sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://virtual.example/page.html');
  assert.deepEqual(MockFontFace.created.map(font => font.family), ['Virtual', 'Inline']);
  const virtualFontFetch = fetchCalls.find(candidate => candidate.url === 'https://virtual.example/font.woff2');
  assert.equal(virtualFontFetch?.init?.credentials, 'omit');
  assert.equal(virtualFontFetch?.init?.mode, 'cors');
  assert.equal(virtualFontFetch?.init?.redirect, 'error');
  assert.deepEqual(fontBodyReads, ['https://virtual.example/font.woff2']);
  assert.match(MockFontFace.created.find(font => font.family === 'Virtual')?.source ?? '', /url\("blob:/);
  assert.deepEqual(revokedFontUrls, createdFontUrls, 'temporary font object URLs are revoked after FontFace.load');

  const fontRedirect = 'https://virtual.example/redirect-font.woff2';
  responseUrls.set(fontRedirect, 'https://host.app/redirect-font.woff2');
  const bodyReadsBeforeFontRedirect = fontBodyReads.length;
  await resources.loadFontFaces([
    { family: 'Redirected', src: `url("${fontRedirect}")`, sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://virtual.example/page.html');
  const redirectFontFetch = fetchCalls.find(candidate => candidate.url === fontRedirect);
  assert.equal(redirectFontFetch?.init?.redirect, 'error', 'font requests reject redirects before the host follows them');
  assert.equal(fontBodyReads.length, bodyReadsBeforeFontRedirect, 'a redirected font body must not be read');
  assert.equal(MockFontFace.created.some(font => font.family === 'Redirected'), false, 'redirected font bytes never reach FontFace');
  assert.equal(fetchCalls.some(candidate => candidate.url === 'https://host.app/redirect-font.woff2'), false,
    'a rejected redirect destination is never requested by the loader');

  const bodyReadsBeforeLargeFont = fontBodyReads.length;
  await resources.loadFontFaces([
    { family: 'Oversized', src: 'url("https://virtual.example/large-font.woff2")', sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://virtual.example/page.html');
  assert.equal(fontBodyReads.length, bodyReadsBeforeLargeFont, 'oversized font bodies are rejected from Content-Length first');
  assert.equal(MockFontFace.created.some(font => font.family === 'Oversized'), false, 'oversized font bytes never reach FontFace');

  const fallbackRule = {
    family: 'Allowed fallback',
    src: 'url("https://host.app/blocked.woff2") format("woff2"), url("data:font/woff2;base64,AA==") format("woff2")',
    sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null,
  };
  const fontCountBeforeFallback = MockFontFace.created.length;
  const fetchCountBeforeFallback = fetchCalls.length;
  await resources.loadFontFaces([fallbackRule], 'https://virtual.example/page.html');
  assert.equal(MockFontFace.created.length, fontCountBeforeFallback + 1,
    'a blocked cross-origin source does not discard a later allowed fallback');
  assert.equal(MockFontFace.created.at(-1)?.family, 'Allowed fallback');
  assert.equal(fetchCalls.length, fetchCountBeforeFallback, 'blocked source alternatives are rejected before fetch');

  const firstAggregateFont = 'https://virtual.example/aggregate-first.woff2';
  const secondAggregateFont = 'https://virtual.example/aggregate-second.woff2';
  streamingFontBytes.set(firstAggregateFont, 12 * 1024 * 1024);
  streamingFontBytes.set(secondAggregateFont, 5 * 1024 * 1024);
  const fontCountBeforeAggregate = MockFontFace.created.length;
  await resources.loadFontFaces([
    { family: 'Aggregate first', src: `url("${firstAggregateFont}")`, sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
    { family: 'Aggregate second', src: `url("${secondAggregateFont}")`, sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://virtual.example/page.html');
  assert.deepEqual(MockFontFace.created.slice(fontCountBeforeAggregate).map(font => font.family), ['Aggregate first'],
    'font bodies share one 16 MiB allowance per load');
  assert.ok(cancelledFontStreams.includes(secondAggregateFont), 'aggregate overflow cancels the stream as soon as the cap is crossed');
  streamingFontBytes.delete(firstAggregateFont);
  streamingFontBytes.delete(secondAggregateFont);

  const oversizedStreamFont = 'https://virtual.example/stream-oversized.woff2';
  streamingFontBytes.set(oversizedStreamFont, 17 * 1024 * 1024);
  const fontCountBeforeStreamLimit = MockFontFace.created.length;
  await resources.loadFontFaces([
    { family: 'Stream oversized', src: `url("${oversizedStreamFont}")`, sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://virtual.example/page.html');
  assert.ok(cancelledFontStreams.includes(oversizedStreamFont), 'streaming responses are cancelled when they exceed the resource cap');
  assert.equal(MockFontFace.created.length, fontCountBeforeStreamLimit, 'streaming overflow never reaches FontFace');
  streamingFontBytes.delete(oversizedStreamFont);

  const largeDataUri = `data:font/woff2;base64,${'A'.repeat(16 * 1024 * 1024 + 1)}`;
  const fontCountBeforeDataLimit = MockFontFace.created.length;
  await resources.loadFontFaces([
    { family: 'Data oversized', src: `url("${largeDataUri}")`, sourceUrl: 'https://virtual.example/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://virtual.example/page.html');
  assert.equal(MockFontFace.created.length, fontCountBeforeDataLimit, 'oversized data URI sources are rejected before FontFace');

  // A same-origin virtual document still loads its own host-origin resources.
  engine.currentUrl = 'https://host.app/page.html';
  assert.equal(await resources.loadStylesheetText('https://host.app/same-origin.css'), 'body { color: red }');
  assert.ok(await resources.loadSvgDocument('https://host.app/same-origin.svg'));
  assert.equal(fetchCalls.at(-1)?.init?.credentials, 'same-origin');
  const directImage = await resources.loadImage('https://host.app/same-origin.png');
  assert.ok(directImage);
  assert.equal(images.at(-1)?.crossOrigin, null);
  assert.equal(images.at(-1)?.src, 'https://host.app/same-origin.png');
  await resources.loadFontFaces([
    { family: 'Same host', src: 'url("https://host.app/same-origin.woff2")', sourceUrl: 'https://host.app/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://host.app/page.html');
  assert.equal(fetchCalls.find(candidate => candidate.url === 'https://host.app/same-origin.woff2')?.init?.credentials, 'same-origin');
  assert.equal(fetchCalls.find(candidate => candidate.url === 'https://host.app/same-origin.woff2')?.init?.redirect, 'error');

  const pendingFontLoad = resources.loadFontFaces([
    { family: 'Pending', src: 'url("https://host.app/pending-font.woff2")', sourceUrl: 'https://host.app/styles.css', weight: 'normal', style: 'normal', display: 'swap', media: null },
  ], 'https://host.app/page.html');
  assert.ok(pendingFontAbort, 'font requests receive an AbortSignal');
  resources.cancelFontLoads();
  await pendingFontLoad;
  assert.equal(pendingFontAbort.aborted, true, 'navigation can abort a pending font request');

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
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
}

console.log('Virtual resource origin isolation passed');
