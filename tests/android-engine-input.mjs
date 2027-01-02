import assert from 'node:assert/strict';
import { build } from 'esbuild';

const androidPageRuntimeStub = {
  name: 'android-page-runtime-boundary',
  setup(builder) {
    builder.onResolve({ filter: /^\.\/js\/runtime$/ }, args => ({
      path: args.path,
      namespace: 'android-page-runtime',
      pluginData: { resolveDir: args.resolveDir },
    }));
    builder.onLoad({ filter: /.*/, namespace: 'android-page-runtime' }, () => ({
      contents: `export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled in this test'); } }`,
      loader: 'js',
    }));
  },
};

const bundle = await build({
  entryPoints: ['android/engine/entry.ts'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
  plugins: [androidPageRuntimeStub],
});

const nativeRequests = [];
const nativeFrames = new Map();
const nativeTimers = new Map();
globalThis.__auroraNativeRequestFrame = id => nativeFrames.set(id, true);
globalThis.__auroraNativeCancelFrame = id => nativeFrames.delete(id);
globalThis.__auroraNativeScheduleTimer = (id, delayMs, repeat) => nativeTimers.set(id, { delayMs, repeat });
globalThis.__auroraNativeCancelTimer = id => nativeTimers.delete(id);
// Android entry requires the asynchronous page-request bridge even when this
// renderer-only suite replaces the guest JavaScript runtime.
globalThis.__auroraNativeResourceStart = () => -1;
globalThis.__auroraNativeResourcePoll = () => null;
globalThis.__auroraNativeResourceCancel = () => {};
globalThis.__auroraNativeResourceRequest = (url, destination, method) => {
  nativeRequests.push({ url, destination, method });
  if (url === 'http://redirect.example/start') {
    return {
      status: 200, statusText: 'OK', url: 'https://redirect.example/final',
      redirected: true, type: 'basic', headers: { 'content-type': 'text/html' },
      body: '<!doctype html><html><head><link rel="stylesheet" href="http://resources.example/after-redirect.css"></head><body>Redirected page</body></html>',
    };
  }
  if (url === 'https://downgrade.example/start') {
    throw new Error('HTTPS to HTTP redirects are blocked');
  }
  if (url === 'https://images.example/vector' || url === 'https://images.example/unsafe') {
    const svg = url.endsWith('/unsafe')
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="13"><image href="https://images.example/forbidden.png" width="11" height="13"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="9"><rect width="7" height="9" fill="red"/></svg>';
    return {
      status: 200, statusText: 'OK', url, redirected: false, type: 'basic',
      headers: { 'content-type': 'application/x-aurora-svg-source' },
      body: svg,
    };
  }
  if (url === 'https://images.example/pixel.png') {
    return {
      status: 200, statusText: 'OK', url, redirected: false, type: 'basic',
      headers: { 'content-type': 'image/png' },
      body: JSON.stringify({ id: 'a'.repeat(64), width: 4, height: 3 }),
    };
  }
  return {
    status: 200, statusText: 'OK', url, redirected: false, type: 'basic',
    headers: { 'content-type': 'text/css' }, body: 'body { color: #123456; }',
  };
};
// Match the Android production environment: page scripting is exposed, even
// when a particular document has no executable scripts and needs no guest.
globalThis.__auroraNativeGuestEval = () => 'null';
globalThis.__auroraNativeGuestDispose = () => {};
const compositorReads = [];
globalThis.__auroraNativeCanvasRead = (commands, x, y, width, height, canvasWidth, canvasHeight) => {
  assert.ok(width * height <= 8192 && JSON.parse(commands).length > 0);
  compositorReads.push({ x, y, width, height, canvasWidth, canvasHeight });
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.fill(255, i, i + 4);
  return pixels.toString('base64');
};

globalThis.__auroraNativeTextMeasure = requestJson => {
  const request = JSON.parse(requestJson);
  const size = request.size;
  if (request.kind === 'font') {
    const digit = size * 0.54;
    return JSON.stringify({ ascent: size * 0.8, descent: size * 0.2,
      lineHeight: size * 1.2, xHeight: size * 0.5,
      tabularDigitAdvance: digit, digitWidths: Array(10).fill(digit) });
  }
  const widthOf = character => /\s/.test(character) ? size * 0.29
    : /[ilI.,'`!:;|]/.test(character) ? size * 0.29
      : /[MW@#%&]/.test(character) ? size * 0.86
        : /[\u2e80-\u9fff\uf900-\ufaff]/.test(character) ? size
          : size * (request.weight >= 600 ? 0.59 : 0.54);
  const text = Array.from(request.text);
  const width = text.reduce((sum, character) => sum + widthOf(character), 0)
    + Math.max(0, text.length - 1) * request.letterSpacing;
  return JSON.stringify({ width });
};
const bundleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`;
await import(bundleUrl);

const html = `<!doctype html><html><head><style>
  html,body { margin:0; padding:0; }
  a { display:block; height:40px; padding:4px; }
  #probe { margin-top:180px; height:36px; }
  #spacer { height:620px; }
  #target { height:36px; background:#f00; }
</style></head><body>
  <a id="jump" href="https://aurora.test/#target">Jump to target</a>
  <div id="probe">Scroll probe</div>
  <div id="spacer"></div>
  <div id="target">Destination</div>
</body></html>`;

const initialJson = await globalThis.AuroraAndroid.load(html, 320, 480, 'https://aurora.test/');
const initial = JSON.parse(initialJson);
for (const [type, buttons] of [['pointerdown', 1], ['pointerup', 0], ['pointercancel', 0]]) {
  const pointerDisplayList = JSON.parse(globalThis.AuroraAndroid.pointerEvent(type, 24, 24, buttons));
  assert.ok(Array.isArray(pointerDisplayList), `${type} is forwarded through the Android touch bridge`);
}
const textY = (commands, text) => {
  const command = commands.find(item => item.op === 'text' && item.text.includes(text));
  assert.ok(command, `expected a text command containing ${text}`);
  const transform = command.transform ?? [1, 0, 0, 1, 0, 0];
  return transform[1] * command.x + transform[3] * command.y + transform[5];
};
const parseTapResult = response => {
  const separator = response.indexOf('\n');
  assert.ok(separator >= 0, 'tap response has a bounded navigation header');
  const navigation = JSON.parse(response.slice(0, separator));
  const displayList = response.slice(separator + 1);
  return { navigation, displayList: displayList ? JSON.parse(displayList) : [] };
};
const renderedAlpha = (commands, color, inheritedAlpha = 1) => {
  for (const command of commands) {
    const alpha = inheritedAlpha * (Number.isFinite(command.alpha) ? command.alpha : 1);
    if (command.op === 'rect' && command.color === color) return alpha;
    if (command.op === 'image' && command.commands) {
      const nested = renderedAlpha(command.commands, color, alpha);
      if (nested !== null) return nested;
    }
  }
  return null;
};
const targetBeforeScroll = textY(initial, 'probe');

const pointerMoveOnly = JSON.parse(globalThis.AuroraAndroid.scrollAt(80, 120, 0, 0, false));
assert.equal(textY(pointerMoveOnly, 'probe'), targetBeforeScroll,
  'a coalesced pointer move before touch slop must not scroll the page');

const scrollCommands = JSON.parse(globalThis.AuroraAndroid.scrollAt(80, 120, 0, 80));
const targetAfterScroll = textY(scrollCommands, 'probe');
assert.ok(targetAfterScroll < targetBeforeScroll - 50,
  `wheel input should move page content upward (${targetBeforeScroll} -> ${targetAfterScroll})`);

const responsiveHtml = `<!doctype html><html><head><style>
  @media (max-width: 200px) { #probe { font-size: 12px; color: #ff0000; } }
</style></head><body><div id="probe">Viewport probe</div></body></html>`;
const wideViewport = JSON.parse(await globalThis.AuroraAndroid.load(
  responsiveHtml, 320, 480, 'https://aurora.test/viewport'));
assert.equal(wideViewport.find(command => command.op === 'text' && command.text.includes('Viewport')).fontSize,
  16, 'initial viewport uses the wide media query');
const narrowViewport = JSON.parse(globalThis.AuroraAndroid.setViewport(180, 240));
const narrowText = narrowViewport.find(command => command.op === 'text' && command.text.includes('Viewport'));
assert.equal(narrowText.fontSize, 12, 'resizing updates responsive layout');
assert.equal(narrowText.color.replaceAll(' ', ''), 'rgb(255,0,0)',
  'resizing reapplies media-query styles');

await globalThis.AuroraAndroid.load(html, 320, 480, 'https://aurora.test/');
const samePageResult = parseTapResult(globalThis.AuroraAndroid.tapAt(20, 20));
assert.equal(samePageResult.navigation, null, 'fragment taps stay in the current page');
assert.ok(textY(samePageResult.displayList, 'Destination') < 480,
  'fragment tap scrolls its target into view');

const externalHtml = '<!doctype html><html><body><a style="display:block;height:60px" href="http://links.example/path">External</a></body></html>';
await globalThis.AuroraAndroid.load(externalHtml, 320, 480, 'https://aurora.test/start');
const externalResult = parseTapResult(globalThis.AuroraAndroid.tapAt(12, 20));
assert.equal(externalResult.navigation, 'http://links.example/path',
  'external HTTP(S) navigation is returned to the Java callback instead of fetched in QuickJS');

const pathClipHtml = `<!doctype html><html><body>
  <a style="display:block;width:80px;height:80px;clip-path:path('M 0 0 L 24 0 L 24 80 L 0 80 Z')"
    href="https://aurora.test/path-inside">Path clip target</a>
</body></html>`;
await globalThis.AuroraAndroid.load(pathClipHtml, 320, 480, 'https://aurora.test/path-clip');
assert.equal(parseTapResult(globalThis.AuroraAndroid.tapAt(48, 24)).navigation, null,
  'CSS path() hit-testing excludes points outside its SVG Path2D');
assert.equal(parseTapResult(globalThis.AuroraAndroid.tapAt(12, 24)).navigation,
  'https://aurora.test/path-inside', 'CSS path() hit-testing accepts points inside its SVG Path2D');

const formHtml = `<!doctype html><html><head><style>
  html,body { margin:0; padding:0; }
  #send-form { position:absolute; left:12px; top:12px; width:140px; height:40px; display:block; }
</style></head><body>
  <form action="https://aurora.test/search?existing=a%20b#results">
    <input type="text" name="q" value="hello world &amp; 100%">
    <input type="checkbox" name="flag" value="on" checked>
    <input type="checkbox" name="ignored" value="unchecked">
    <input type="text" name="disabled" value="ignored" disabled>
    <input type="radio" name="mode" value="first" checked>
    <input type="radio" name="mode" value="second">
    <fieldset disabled><input name="fieldsetDisabled" value="ignored"><legend><input name="legendEnabled" value="included"></legend></fieldset>
    <textarea name="note">one\ntwo</textarea>
    <button id="send-form" type="submit" name="send" value="go">Search</button>
    <button type="submit" name="other" value="not-clicked" style="display:none">Other</button>
    <button type="submit" name="disabledSubmit" value="ignored" disabled style="display:none">Disabled</button>
  </form>
</body></html>`;
await globalThis.AuroraAndroid.load(formHtml, 320, 480, 'https://aurora.test/forms');
const formResult = parseTapResult(globalThis.AuroraAndroid.tapAt(24, 24));
assert.equal(formResult.navigation,
  'https://aurora.test/search?existing=a%20b&q=hello+world+%26+100%25&flag=on&mode=first&legendEnabled=included&note=one%0D%0Atwo&send=go#results',
  'valid GET forms navigate through the Android callback with only successful controls serialized');

const invalidFormHtml = '<!doctype html><html><body><form action="/result"><input name="required" required><button id="invalid-submit" style="position:absolute;left:12px;top:12px;width:120px;height:40px">Send</button></form></body></html>';
await globalThis.AuroraAndroid.load(invalidFormHtml, 320, 480, 'https://aurora.test/forms');
assert.equal(parseTapResult(globalThis.AuroraAndroid.tapAt(24, 24)).navigation, null,
  'constraint validation prevents invalid form navigation in the Android bridge');

const postFormHtml = '<!doctype html><html><body><form method="post" action="/result"><input name="q" value="hello"><button id="post-submit" style="position:absolute;left:12px;top:12px;width:120px;height:40px">Send</button></form></body></html>';
await globalThis.AuroraAndroid.load(postFormHtml, 320, 480, 'https://aurora.test/forms');
assert.deepEqual(parseTapResult(globalThis.AuroraAndroid.tapAt(24, 24)).navigation, {
  method: 'POST', url: 'https://aurora.test/result', body: 'q=hello', initiator: 'https://aurora.test/forms',
}, 'physical host input emits the exact structured native POST, never a GET');
assert.equal(globalThis.AuroraAndroid.consumeNavigation(), '', 'tap consumes the POST once');

const oversizedFormHtml = `<!doctype html><html><body><form action="/result">
  <input style="display:none" name="large" value="${'x'.repeat(65_537)}">
  <button id="oversized-submit" style="position:absolute;left:12px;top:12px;width:120px;height:40px">Send</button>
</form></body></html>`;
await globalThis.AuroraAndroid.load(oversizedFormHtml, 320, 480, 'https://aurora.test/forms');
assert.equal(parseTapResult(globalThis.AuroraAndroid.tapAt(24, 24)).navigation, null,
  'GET form URLs above the 64 KiB cap do not cross the Android JNI navigation boundary');

const imeHtml = `<!doctype html><html><head><style>
  html,body { margin:0; padding:0; }
  #ime-field { position:absolute; left:12px; top:12px; width:220px; height:36px; font-size:16px; }
  #ime-area { position:absolute; left:12px; top:64px; width:220px; height:80px; }
</style></head><body><input id="ime-field" type="text"><textarea id="ime-area"></textarea></body></html>`;
await globalThis.AuroraAndroid.load(imeHtml, 320, 480, 'https://aurora.test/ime');
const hostSetTimeout = globalThis.setTimeout;
let imeTap;
const nativeTimersBeforeImeTap = nativeTimers.size;
try {
  globalThis.setTimeout = undefined;
  imeTap = parseTapResult(globalThis.AuroraAndroid.tapAt(32, 28));
} finally {
  globalThis.setTimeout = hostSetTimeout;
}
assert.equal(imeTap.navigation, null, 'focusing a form control does not navigate');
assert.ok(nativeTimers.size > nativeTimersBeforeImeTap,
  'Android input focus schedules canvas refocus through SchedulerBackend without browser-host setTimeout');
assert.equal(JSON.parse(globalThis.AuroraAndroid.textInputState()).editable, true,
  'a focused text input is reported to Android as an editable text target');
assert.equal(JSON.parse(globalThis.AuroraAndroid.textInputState()).inputType, 'text',
  'focused input type is provided to the Android IME');
globalThis.AuroraAndroid.setComposingText('au');
globalThis.AuroraAndroid.setComposingText('aur');
assert.equal(JSON.parse(globalThis.AuroraAndroid.textInputState()).value, 'aur',
  'repeated IME composing updates replace the existing composition');
globalThis.AuroraAndroid.commitText('Aurora 🌌');
assert.equal(JSON.parse(globalThis.AuroraAndroid.textInputState()).value, 'Aurora 🌌',
  'committing text replaces the composing span and preserves Unicode');
globalThis.AuroraAndroid.setTextSelection(1, 4);
globalThis.AuroraAndroid.commitText('X');
assert.equal(JSON.parse(globalThis.AuroraAndroid.textInputState()).value, 'AXra 🌌',
  'IME selection and replacement update the engine control');
globalThis.AuroraAndroid.deleteSurroundingText(1, 0);
assert.equal(JSON.parse(globalThis.AuroraAndroid.textInputState()).value, 'Ara 🌌',
  'IME deletion removes text before the caret');
const finalImeCommands = JSON.parse(globalThis.AuroraAndroid.commitText(' done'));
assert.equal(finalImeCommands.filter(command => command.op === 'text' && command.text.includes('A donera 🌌')).length, 1,
  'committed form text is present once in Aurora’s freshly repainted native display list');

const rasterImageCommands = JSON.parse(await globalThis.AuroraAndroid.load(
  '<!doctype html><html><body><img src="https://images.example/pixel.png" style="width:32px;height:24px"></body></html>',
  320, 480, 'https://aurora.test/image',
));
assert.deepEqual(nativeRequests.filter(request => request.url === 'https://images.example/pixel.png')
  .map(request => request.destination), ['engine-image'], 'trusted Android document images use MIME-aware engine-image destination');
const rasterImage = rasterImageCommands.find(command => command.op === 'image');
assert.equal(rasterImage.imageId, 'a'.repeat(64), 'native raster image handles cross the display-list boundary by ID');
assert.equal(rasterImage.canvasWidth, 4, 'native raster image intrinsic dimensions reach Aurora layout and paint');

// The privileged native image response may carry a bounded static SVG source,
// including extensionless URLs. Raster ID behavior above remains required.
nativeRequests.length = 0;
const vectorCommands = JSON.parse(await globalThis.AuroraAndroid.load(
  '<!doctype html><html><body><p>VECTOR_PAGE_RETAINED</p><img src="https://images.example/vector" style="width:28px;height:36px"><img src="https://images.example/unsafe" style="width:44px;height:52px"></body></html>',
  320, 480, 'https://aurora.test/vector',
));
const vectorRequests = nativeRequests.filter(request => request.url.startsWith('https://images.example/'));
assert.deepEqual(vectorRequests.filter(request => request.url === 'https://images.example/vector')
  .map(request => request.destination), ['engine-image'], 'valid extensionless image is requested exactly once');
const rejectedRequests = vectorRequests.filter(request => request.url === 'https://images.example/unsafe');
assert.ok(rejectedRequests.length >= 1 && rejectedRequests.length <= 2 &&
  rejectedRequests.every(request => request.destination === 'engine-image'),
  'invalid image may receive one renderer fallback request, always through its original trusted destination');
assert.ok(vectorRequests.every(request => request.url === 'https://images.example/vector' ||
  request.url === 'https://images.example/unsafe'), 'nested external SVG image is never fetched');
const vectorImage = vectorCommands.find(command => command.op === 'image' &&
  command.canvasWidth === 7 && command.canvasHeight === 9);
assert.ok(vectorImage && Array.isArray(vectorImage.commands) && vectorImage.commands.length > 0 &&
  !vectorImage.imageId, 'typed SVG source becomes a bounded native display-list image, not a fabricated raster ID');
assert.ok(!vectorCommands.some(command => command.op === 'image' &&
  command.canvasWidth === 11 && command.canvasHeight === 13), 'externally sourced SVG is refused');
assert.ok(vectorCommands.some(command => command.op === 'text' && command.text.includes('VECTOR_PAGE_RETAINED')),
  'refused SVG does not remove the containing document');

nativeRequests.length = 0;
const mixedHtml = '<!doctype html><html><head><link rel="stylesheet" href="http://resources.example/mixed.css"></head><body>Secure page</body></html>';
await globalThis.AuroraAndroid.load(mixedHtml, 320, 480, 'https://secure.example/page');
assert.equal(nativeRequests.length, 0, 'HTTPS pages must not request cleartext HTTP subresources');

const httpHtml = '<!doctype html><html><head><link rel="stylesheet" href="http://resources.example/page.css"></head><body>HTTP page</body></html>';
await globalThis.AuroraAndroid.load(httpHtml, 320, 480, 'http://plain.example/page');
assert.deepEqual(nativeRequests.map(request => request.url), ['http://resources.example/page.css'],
  'HTTP pages may request HTTP resources through the native backend');

const stressHtml = `<!doctype html><html><head><style>
  body { margin: 0; font: 14px sans-serif; }
  .row { height: 28px; border-bottom: 1px solid #bbb; }
</style></head><body><script>document.addEventListener('pointerdown', () => {});</script>${Array.from({ length: 900 }, (_, index) =>
  `<div class="row">STRESS_ROW_${String(index).padStart(4, '0')}</div>`).join('')}</body></html>`;
const stressBefore = JSON.parse(await globalThis.AuroraAndroid.load(
  stressHtml, 320, 480, 'https://aurora.test/touch-stress'));
const stressAfter = JSON.parse(globalThis.AuroraAndroid.scrollAt(160, 300, 0, 160));
assert.ok(textY(stressAfter, 'STRESS_ROW_0010') < textY(stressBefore, 'STRESS_ROW_0010'),
  'scrolling a large static page must not trigger a redundant full recascade');

const animationHtml = `<!doctype html><html><head><style>
  html,body { margin:0; padding:0; }
  #animated { width:40px; height:40px; background:rgb(0, 0, 0); opacity:0;
    animation: aurora-fade 1000ms linear 1 forwards; }
  @keyframes aurora-fade { from { opacity:0; } to { opacity:1; } }
</style></head><body><div id="animated"></div></body></html>`;
const animationStart = Date.now();
await globalThis.AuroraAndroid.load(animationHtml, 320, 480, 'https://aurora.test/animation');
assert.equal(nativeFrames.size, 1, 'Aurora asks Android for one initial animation frame');
const frameId = nativeFrames.keys().next().value;
nativeFrames.delete(frameId);
const middleAnimationFrame = JSON.parse(globalThis.AuroraAndroid.runScheduledFrame(frameId, animationStart + 500));
const middleOpacity = renderedAlpha(middleAnimationFrame, 'rgb(0, 0, 0)');
assert.ok(middleOpacity !== null && middleOpacity > 0 && middleOpacity < 1,
  'Android frame delivery advances CSS keyframes and records the intermediate opacity');
assert.equal(nativeFrames.size, 1, 'an active CSS animation requests its next Android frame');
const finalFrameId = nativeFrames.keys().next().value;
nativeFrames.delete(finalFrameId);
const finalAnimationFrame = JSON.parse(globalThis.AuroraAndroid.runScheduledFrame(finalFrameId, animationStart + 3000));
assert.equal(renderedAlpha(finalAnimationFrame, 'rgb(0, 0, 0)'), 1,
  'a completed CSS animation paints its filled final frame');
assert.equal(nativeFrames.size, 1, 'the engine keeps its host frame loop available after the animation fills its final frame');

nativeRequests.length = 0;
await globalThis.AuroraAndroid.load(null, 320, 480, 'http://redirect.example/start');
assert.deepEqual(nativeRequests.map(request => request.url), ['http://redirect.example/start'],
  'HTTP to HTTPS redirect uses the final HTTPS URL as the document initiator and blocks HTTP subresources');

await assert.rejects(
  globalThis.AuroraAndroid.load(null, 320, 480, 'https://downgrade.example/start'),
  /HTTPS to HTTP redirects are blocked/,
  'HTTPS to HTTP redirect failures are surfaced before loading a downgraded document',
);

const inspectorHtml = `<!doctype html><html><head><style>
html,body { margin:0; padding:0; } #wrap { height:36px; }
#selected { display:block; width:120px; height:32px; color:blue; color:red; }
</style></head><body><div id="wrap"><button id="selected" style="padding:2px">inspect me</button></div>
<h1 id="heading">Heading <span>nested</span> end</h1><p id="para">Paragraph</p><div id="many">${Array.from({ length: 70 }, (_, i) => '<span id="child' + i + '"></span>').join('')}</div>
<div style="height:600px"></div><div id="below" style="height:60px">below</div></body></html>`;
// Static equivalent of the published combined-damage fixture; the production
// native instrumentation additionally exercises the original guest script.
const combinedDamageFixture = "<!doctype html><html><head><meta charset=\"utf-8\"><style>\nhtml,body{margin:0;width:100%;min-height:1600px;background:#eef2f5}#columns{height:210px;width:470px;column-width:145px;column-gap:12px;column-fill:auto;overflow:hidden;padding:6px;background:#dce5ec}.column-item{height:36px;margin:4px;background:#aebfce;border:1px solid #73889a}#scroller{position:absolute;left:10px;top:240px;width:180px;height:96px;overflow:auto;border:4px solid #556b7d}#inner{height:300px;background:linear-gradient(#fff,#abc)}#perspective{position:absolute;left:230px;top:240px;width:190px;height:150px;perspective:500px;transform:rotateY(8deg)}#clip{overflow:hidden;border-radius:18px;width:190px;height:150px;background:#cedce6}#scene{display:block;width:90px;height:74px;transform:rotate(4deg);background:#fff}#scene2{position:absolute;left:330px;top:250px;width:52px;height:52px;background:#fff}.fixed{position:fixed;right:10px;top:12px;width:24px;height:24px;background:#ac3456}\n</style></head><body><div id=\"columns\"><div class=\"column-item\">0</div><div class=\"column-item\">1</div><div class=\"column-item\">2</div><div class=\"column-item\">3</div><div class=\"column-item\">4</div><div class=\"column-item\">5</div><div class=\"column-item\">6</div><div class=\"column-item\">7</div><div class=\"column-item\">8</div><div class=\"column-item\">9</div><div class=\"column-item\">10</div><div class=\"column-item\">11</div><div class=\"column-item\">12</div><div class=\"column-item\">13</div><div class=\"column-item\">14</div><div class=\"column-item\">15</div><div class=\"column-item\">16</div><div class=\"column-item\">17</div><div class=\"column-item\">18</div><div class=\"column-item\">19</div><div class=\"column-item\">20</div><div class=\"column-item\">21</div><div class=\"column-item\">22</div><div class=\"column-item\">23</div><div class=\"column-item\">24</div><div class=\"column-item\">25</div><div class=\"column-item\">26</div><div class=\"column-item\">27</div><div class=\"column-item\">28</div><div class=\"column-item\">29</div></div><div id=\"scroller\"><div id=\"inner\"></div></div><div id=\"perspective\"><div id=\"clip\"><canvas id=\"scene\" width=\"90\" height=\"74\"></canvas></div></div><canvas id=\"scene2\" width=\"52\" height=\"52\"></canvas><div class=\"fixed\"></div><div style=\"height:1200px\"></div></body></html>";
compositorReads.length = 0;
const combinedDisplay = await globalThis.AuroraAndroid.load(combinedDamageFixture, 390, 750, 'https://aurora.test/compositor');
assert.ok(combinedDisplay.length < 1_048_576 && combinedDisplay.includes('"op":"pixelData"'));
assert.ok(compositorReads.length >= 4 && compositorReads.length <= 64);
assert.deepEqual(globalThis.AuroraAndroid.getPageErrors(), []);
console.log('Android combined compositor fixture: bounded tiled raster path and display list passed');

// The Android host has no browser DOM <video>/<audio> decoder. Native
// controls must not cause an exception or pretend a source is playing.
const mediaProbe = '<style>html,body{margin:0}video{display:block;width:180px;height:100px}audio{display:block;width:180px;height:40px}</style><video controls preload="none" src="/unqualified.mp4"></video><audio controls preload="none" src="/unqualified.mp3"></audio>';
await globalThis.AuroraAndroid.load(mediaProbe, 320, 480, 'https://aurora.test/media');
const mediaTap = globalThis.AuroraAndroid.tapAt(12, 85);
assert.ok(mediaTap.startsWith('null\n') && JSON.parse(mediaTap.slice(5)).length > 0);
const audioTap = globalThis.AuroraAndroid.tapAt(12, 125);
assert.ok(audioTap.startsWith('null\n'));
assert.ok(globalThis.AuroraAndroid.getPageConsole().some(e =>
  e.level === 'warn' && e.source === 'engine' && e.message.includes('Android native media playback')));
assert.equal(globalThis.AuroraAndroid.getPageConsole().filter(e => e.message.includes('Android native media playback')).length, 1);
assert.deepEqual(globalThis.AuroraAndroid.getPageErrors(), []);
console.log('Android unsupported native media: video/audio control taps remain safe with explicit diagnostic');

const syncApi = globalThis.AuroraAndroid;
const syncHtml = '<style>html,body{margin:0;padding:0}html{width:720px}#wide{width:720px;height:900px}</style><div id="wide">Scrollable</div>';
await syncApi.load(syncHtml, 320, 480, 'https://aurora.test/sync');
const initialScroll = syncApi.getRootScroll();
assert.equal(initialScroll.x, 0);
assert.equal(initialScroll.y, 0);
assert.equal(initialScroll.maxX, 400);
assert.equal(initialScroll.maxY, 420);
assert.ok(Array.isArray(JSON.parse(syncApi.setRootScroll(initialScroll.generation, 120, 80))));
assert.deepEqual(syncApi.getRootScroll(), { ...initialScroll, x: 120, y: 80 });
syncApi.scrollAt(80, 120, 30, 50);
assert.deepEqual(syncApi.getRootScroll(), { ...initialScroll, x: 150, y: 130 });
syncApi.setRootScroll(initialScroll.generation, 9999, 9999);
assert.deepEqual(syncApi.getRootScroll(), { ...initialScroll, x: 400, y: 420 });
syncApi.setRootScroll(initialScroll.generation, -100, -100);
assert.deepEqual(syncApi.getRootScroll(), initialScroll);
assert.equal(syncApi.setRootScroll(initialScroll.generation, NaN, 0), null);
assert.equal(syncApi.setRootScroll(initialScroll.generation, 0, Infinity), null);
await syncApi.load('<p>replacement</p>', 320, 480, 'https://aurora.test/sync-next');
assert.notEqual(syncApi.getRootScroll().generation, initialScroll.generation);
assert.equal(syncApi.setRootScroll(initialScroll.generation, 50, 50), null);
assert.equal(syncApi.getRootScroll().y, 0);
syncApi.close();
assert.equal(syncApi.getRootScroll(), null);
assert.equal(syncApi.setRootScroll(initialScroll.generation, 0, 0), null);
console.log('Android comparison root scroll: CSS-pixel positions, user input, limits, stale generation, teardown passed');

const inspectorApi = globalThis.AuroraAndroid;
await inspectorApi.load(inspectorHtml, 320, 480, 'https://aurora.test/inspector');
const inspectorTree = inspectorApi.inspectTree();
assert.equal(inspectorTree.nodes.length, 1);
assert.equal(inspectorTree.nodes[0].tag, 'html');
const gen = inspectorTree.generation;
const bodyNode = inspectorApi.inspectTree(gen, inspectorTree.nodes[0].id).nodes.find(n => n.tag === 'body');
const bodyChildren = inspectorApi.inspectTree(gen, bodyNode.id).nodes;
const heading = bodyChildren.find(n => n.label === '<h1#heading>');
const textChildren = inspectorApi.inspectTree(gen, heading.id).nodes;
assert.equal(textChildren[0].tag, '#text');
assert.equal(textChildren[0].text, 'Heading ');
assert.equal(textChildren[1].text, 'nested');
assert.equal(textChildren[2].text, ' end');
assert.equal(inspectorApi.inspectSelect(gen, textChildren[0].id).selected.tag, '#text');
assert.equal(bodyChildren.find(n=>n.label==='<p#para>').text, 'Paragraph');
assert.equal(bodyChildren.find(n=>n.label==='<p#para>').textOnly,true);
assert.equal(heading.textOnly,false);
const container = bodyChildren.find(n => n.label === '<div#many>');
const childrenPageOne = inspectorApi.inspectTree(gen, container.id, 0);
assert.equal(childrenPageOne.nodes.length, 64);
assert.equal(childrenPageOne.nextOffset, 64);
assert.equal(childrenPageOne.total, 70);
const childrenPageTwo = inspectorApi.inspectTree(gen, container.id, 64);
assert.equal(childrenPageTwo.nodes[5].label, '<span#child69>');
assert.equal(childrenPageTwo.nodes[5].index, 69);
assert.equal(childrenPageTwo.nextOffset, null);
const selected = inspectorApi.inspectAt(12, 12);
assert.match(selected.selected.label, /#selected/);
assert.deepEqual(selected.ancestors.map(n => n.tag), ['html', 'body', 'div']);
assert.equal(selected.bounds.x, 0);
assert.equal(selected.bounds.y, 0);
assert.equal(selected.bounds.width, 120);
assert.ok(selected.computed.some(d => d.name === 'width' && d.value === '120px'));
assert.ok(selected.matched.some(r => r.selector === '#selected' && r.declarations.some(d => d.name === 'color')));
assert.ok(selected.matched.some(r => r.selector === 'element.style' && r.declarations.some(d => d.name === 'padding')));
const authored=selected.matched.find(r=>r.selector==='#selected');
assert.equal(authored.editable,true);
const colors=authored.declarations.filter(d=>d.name==='color');
assert.equal(colors.length,2);
assert.deepEqual(colors.map(d=>d.status),['overridden','winning']);
const exactEdit=inspectorApi.inspectEdit(gen,selected.selected.id,authored.ruleId,'color','green',false,colors[0]);
assert.deepEqual(exactEdit.selection.matched.find(r=>r.selector==='#selected').declarations.filter(d=>d.name==='color').map(d=>[d.value,d.status]),[['green','overridden'],['red','winning']]);
assert.throws(()=>inspectorApi.inspectEdit(gen,selected.selected.id,authored.ruleId,'color','blue',false,colors[0]),/cambió/);
const uaRule=exactEdit.selection.matched.find(r=>r.source.startsWith('user agent')&&r.declarations.some(d=>d.name==='color'));
assert.ok(uaRule?.editable);
const uaColor=uaRule.declarations.find(d=>d.name==='color');
assert.equal(uaColor.status,'overridden');
const uaEdit=inspectorApi.inspectEdit(gen,selected.selected.id,uaRule.ruleId,'color','#123456',false,uaColor);
assert.equal(uaEdit.selection.matched.find(r=>r.ruleId===uaRule.ruleId).declarations.find(d=>d.name==='color').status,'overridden');
const ruleEdit=inspectorApi.inspectEdit(gen,selected.selected.id,authored.ruleId,'width','160px',false);
assert.equal(ruleEdit.selection.bounds.width,160);
assert.ok(Array.isArray(JSON.parse(ruleEdit.display)));
const inlineEdit=inspectorApi.inspectEdit(gen,selected.selected.id,0,'width','180px',true);
assert.equal(inlineEdit.selection.bounds.width,180);
assert.equal(inspectorApi.inspectEdit(gen,selected.selected.id,0,'width','',false).selection.bounds.width,160);
assert.throws(()=>inspectorApi.inspectEdit(gen,selected.selected.id,authored.ruleId,'bad-property','garbage',false), /no compatible/);
assert.equal(inspectorApi.inspectAt(-1, 0), null);
assert.equal(inspectorApi.inspectAt(999, 999), null);
const below = bodyChildren.find(n => n.label === '<div#below>');
const before = inspectorApi.inspectSelect(gen, below.id).bounds;
inspectorApi.scrollAt(80, 120, 0, 180);
const after = inspectorApi.inspectSelect(gen, below.id).bounds;
assert.ok(after.y < before.y, 'Inspector highlight geometry follows root scroll');
await inspectorApi.load('<button id="replacement">replacement</button>', 320, 480, 'https://aurora.test/new');
assert.equal(inspectorApi.inspectSelect(gen, selected.selected.id), null);
assert.throws(()=>inspectorApi.inspectEdit(gen,selected.selected.id,0,'width','100px',false),/no disponible/);
assert.equal(inspectorApi.inspectTree(gen, 0), null);
assert.notEqual(inspectorApi.inspectTree().generation, gen);
const replacementRoot=inspectorApi.inspectTree();
const replacementBody=inspectorApi.inspectTree(replacementRoot.generation,replacementRoot.nodes[0].id).nodes.find(n=>n.tag==='body');
const replacementButton=inspectorApi.inspectTree(replacementRoot.generation,replacementBody.id).nodes.find(n=>n.tag==='button');
const replacementSelection=inspectorApi.inspectSelect(replacementRoot.generation,replacementButton.id);
assert.ok(!replacementSelection.matched.some(r=>r.source.startsWith('user agent')&&r.declarations.some(d=>d.name==='color'&&d.value==='#123456')),
  'document-local default style edits do not leak into later page');
inspectorApi.close();
assert.equal(inspectorApi.inspectTree(), null);
assert.deepEqual(inspectorApi.inspectConsole(), []);
console.log('Android trusted Inspector: hit, ancestor path, viewport bounds, pagination, styles, stale generation, teardown passed');

// Responsive ordinary finish-options layout; no external page or service.
const finishLayout = '<style>html,body{margin:0}#finishes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;max-width:200px}label{display:block;height:64px} @media(max-width:190px){#finishes{grid-template-columns:1fr}}</style><div id="finishes"><label id="warm-finish">Warm</label><label id="cool-finish">Cool</label></div>';
for (const width of [320,180]) {
  await inspectorApi.load(finishLayout,width,480,'https://aurora.test/preferences');
  const tree=inspectorApi.inspectTree(),generation=tree.generation;
  const queue=[...tree.nodes], bounds={};
  for(let index=0;index<queue.length&&index<64;index++){
    const node=queue[index];
    if(node.label==='<label#warm-finish>'||node.label==='<label#cool-finish>'){
      bounds[node.label]=inspectorApi.inspectSelect(generation,node.id).bounds;
    }
    if(node.hasChildren)queue.push(...inspectorApi.inspectTree(generation,node.id).nodes);
  }
  const warm=bounds['<label#warm-finish>'],cool=bounds['<label#cool-finish>'];
  assert.ok(warm&&cool,'Both actual layout boxes exist');
  if(width===320){
    assert.deepEqual([warm.x,warm.y,warm.width,warm.height,cool.x,cool.y,cool.width,cool.height],[0,0,96,64,104,0,96,64]);
  }else{
    assert.deepEqual([warm.x,warm.y,warm.width,warm.height,cool.x,cool.y,cool.width,cool.height],[0,0,180,64,0,72,180,64]);
  }
}
console.log('Ordinary responsive finish grid geometry: wide 2 columns, narrow 1 column passed');
globalThis.AuroraAndroid.close();
console.log('Android engine input: viewport scroll, fragment tap, and Java navigation callback passed');
