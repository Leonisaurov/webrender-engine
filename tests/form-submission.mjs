import assert from 'node:assert/strict';
import { build } from 'esbuild';
import pw from './cdp.mjs';

const pageRuntimeStub = {
  name: 'form-submission-page-runtime-stub',
  setup(builder) {
    builder.onResolve({ filter: /^\.\/js\/runtime$/ }, args => ({
      path: args.path,
      namespace: 'form-page-runtime',
      pluginData: { resolveDir: args.resolveDir },
    }));
    builder.onLoad({ filter: /.*/, namespace: 'form-page-runtime' }, () => ({
      contents: `export class ScriptRuntime { static async create() { throw new Error('Page scripts are disabled in this test'); } }`,
      loader: 'js',
    }));
  },
};

const bundle = await build({
  entryPoints: ['src/engine/engine.ts'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'AuroraFormTest',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
  plugins: [pageRuntimeStub],
});

const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(bundle.outputFiles[0].text);

  const result = await page.evaluate(async () => {
    const engine = new window.AuroraFormTest.RenderEngine({
      canvas: document.createElement('canvas'),
      viewport: { width: 320, height: 480 },
      mediaFeatures: { scripting: 'none' },
    });
    const navigations = [];
    engine.navigate = url => navigations.push(url);

    await engine.loadDocument(`<!doctype html><html><body>
      <form id="get-form" action="/search?existing=a%20b#results">
        <input name="q" value="hello world &amp; 100%">
        <input type="checkbox" name="flag" value="on" checked>
        <input type="checkbox" name="ignored" value="unchecked">
        <input name="disabled" value="ignored" disabled>
        <input type="radio" name="mode" value="first" checked>
        <input type="radio" name="mode" value="second">
        <fieldset disabled><input name="fieldsetDisabled" value="ignored"><legend><input name="legendEnabled" value="included"></legend></fieldset>
        <select name="choice"><option value="first">First</option><option value="picked" selected>Picked</option></select>
        <textarea name="note">one\ntwo</textarea>
        <button id="send" type="submit" name="send" value="go">Search</button>
        <button type="submit" name="other" value="not-clicked">Other</button>
        <button type="submit" name="disabledSubmit" value="ignored" disabled>Disabled</button>
      </form>
    </body></html>`, 'https://forms.test/current#old');
    const form = engine.document.getElementById('get-form');
    let submitEvent = null;
    form.addEventListener('submit', event => {
      submitEvent = {
        bubbles: event.bubbles,
        cancelable: event.cancelable,
        submitterId: event.submitter?.id ?? null,
      };
    });
    engine.input.synthesizeClick(engine.document.getElementById('send'));
    const getNavigation = navigations.at(-1) ?? null;

    await engine.loadDocument('<form id="cancel-form" action="/must-not-open"><button id="cancel" type="submit">Cancel</button></form>',
      'https://forms.test/current');
    const cancelForm = engine.document.getElementById('cancel-form');
    let canceledSubmitSeen = false;
    cancelForm.addEventListener('submit', event => {
      event.preventDefault();
      canceledSubmitSeen = event.defaultPrevented;
    });
    engine.input.synthesizeClick(engine.document.getElementById('cancel'));
    const canceledNavigation = navigations.length;

    await engine.loadDocument('<form id="invalid-form" action="/must-not-open"><input id="required" name="q" required><button id="invalid" type="submit">Send</button></form>',
      'https://forms.test/current');
    let invalidEventCount = 0;
    engine.document.getElementById('required').addEventListener('invalid', () => invalidEventCount++);
    engine.input.synthesizeClick(engine.document.getElementById('invalid'));
    const invalidNavigation = navigations.length;

    await engine.loadDocument('<form id="post-form" method="post" action="/must-not-open"><input name="q" value="x"><button id="post" type="submit">Send</button></form>',
      'https://forms.test/current');
    engine.input.synthesizeClick(engine.document.getElementById('post'));
    const postNavigation = navigations.length;

    await engine.loadDocument('<form id="override-form" method="post"><input name="q" value="x"><button id="override" type="submit" formmethod="get" formaction="/override?old=1#frag" name="send" value="yes">Send</button></form>',
      'https://forms.test/current');
    engine.input.synthesizeClick(engine.document.getElementById('override'));
    const overrideNavigation = navigations.at(-1) ?? null;

    const navigationCount = navigations.length;
    const manyControls = Array.from({ length: 1025 }, (_, index) =>
      `<input name="field${index}" value="x">`).join('');
    await engine.loadDocument(`<form id="too-many-form" action="/must-not-open">${manyControls}<button id="too-many">Send</button></form>`,
      'https://forms.test/current');
    engine.input.synthesizeClick(engine.document.getElementById('too-many'));
    const tooManyNavigationCount = navigations.length;

    engine.destroy();
    return {
      getNavigation, submitEvent, canceledSubmitSeen, canceledNavigation,
      invalidEventCount, invalidNavigation, postNavigation, overrideNavigation,
      navigationCount, tooManyNavigationCount,
    };
  });

  assert.equal(result.getNavigation,
    'https://forms.test/search?existing=a%20b&q=hello+world+%26+100%25&flag=on&mode=first&legendEnabled=included&choice=picked&note=one%0D%0Atwo&send=go#results');
  assert.deepEqual(result.submitEvent, { bubbles: true, cancelable: true, submitterId: 'send' });
  assert.equal(result.canceledSubmitSeen, true);
  assert.equal(result.canceledNavigation, 1, 'preventDefault blocks the form navigation');
  assert.equal(result.invalidEventCount, 1, 'native required validation dispatches invalid');
  assert.equal(result.invalidNavigation, 1, 'invalid controls block form navigation');
  assert.equal(result.postNavigation, 1, 'POST is rejected without pretending to send GET');
  assert.equal(result.overrideNavigation, 'https://forms.test/override?old=1&q=x&send=yes#frag',
    'submitter formaction/formmethod override the form defaults while preserving query and fragment');
  assert.equal(result.tooManyNavigationCount, result.navigationCount,
    'GET forms above the 1,024-entry cap do not navigate');
  console.log('Form submission: GET serialization, validation, cancellation and POST rejection passed');
} finally {
  await browser.close();
}
