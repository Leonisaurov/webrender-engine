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
      pageScripting: { javascript: false, lua: false },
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
    let invalidSubmitEventCount = 0;
    engine.document.getElementById('required').addEventListener('invalid', () => invalidEventCount++);
    engine.document.getElementById('invalid-form').addEventListener('submit', () => invalidSubmitEventCount++);
    engine.input.synthesizeClick(engine.document.getElementById('invalid'));
    const invalidNavigation = navigations.length;

    await engine.loadDocument('<form id="post-form" method="post" action="/must-not-open"><input name="q" value="x"><button id="post" type="submit">Send</button></form>',
      'https://forms.test/current');
    const nativePosts = [];
    engine.input.nativeFormPost = request => nativePosts.push(request);
    engine.input.synthesizeClick(engine.document.getElementById('post'));
    engine.input.requestSubmit(engine.document.getElementById('post-form'), engine.document.getElementById('post'));
    engine.input.submit(engine.document.getElementById('post-form'));
    await engine.loadDocument('<form method="post" action="/must-not-open"><input id="synthetic-note" name="note" value="test"></form>', 'https://forms.test/current');
    engine.input.nativeFormPost = request => nativePosts.push(request);
    engine.requestFocus(engine.document.getElementById('synthetic-note'));
    engine.input.canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',cancelable:true}));
    const blockedNativePosts = nativePosts.length;
    const postNavigation = navigations.length;

    await engine.loadDocument('<form id="override-form" method="post"><input name="q" value="x"><button id="override" type="submit" formmethod="get" formaction="/override?old=1#frag" name="send" value="yes">Send</button></form>',
      'https://forms.test/current');
    engine.input.synthesizeClick(engine.document.getElementById('override'));
    const overrideNavigation = navigations.at(-1) ?? null;

    await engine.loadDocument('<form id="request-form" action="/request"><input name="q" value="programmatic"><button id="request-button" type="submit" name="commit" value="yes">Send</button><input id="not-a-submitter" name="other" value="no"></form>',
      'https://forms.test/current');
    const requestForm = engine.document.getElementById('request-form');
    const requestButton = engine.document.getElementById('request-button');
    const requestSubmitEvents = [];
    requestForm.addEventListener('submit', event => {
      requestSubmitEvents.push({ submitterId: event.submitter?.id ?? null, bubbles: event.bubbles, cancelable: event.cancelable });
    });
    engine.input.requestSubmit(requestForm, requestButton);
    const requestSubmitNavigation = navigations.at(-1) ?? null;
    let invalidSubmitterName = '';
    try { engine.input.requestSubmit(requestForm, engine.document.getElementById('not-a-submitter')); }
    catch (error) { invalidSubmitterName = error?.name ?? ''; }
    engine.input.requestSubmit(requestForm);
    const requestSubmitWithoutButton = navigations.at(-1) ?? null;

    await engine.loadDocument('<form id="direct-submit-form" action="/direct"><input id="direct-required" name="q" required><button type="submit">Send</button></form>',
      'https://forms.test/current');
    let directSubmitEventCount = 0;
    let directInvalidEventCount = 0;
    const directForm = engine.document.getElementById('direct-submit-form');
    directForm.addEventListener('submit', () => directSubmitEventCount++);
    engine.document.getElementById('direct-required').addEventListener('invalid', () => directInvalidEventCount++);
    engine.input.submit(directForm);
    const directSubmitNavigation = navigations.at(-1) ?? null;

    await engine.loadDocument(`<form id="associated-form" action="/associated"><input name="inside" value="one"></form>
      <input id="associated-field" form="associated-form" name="outside" value="two">
      <button id="associated-submit" form="associated-form" type="submit" name="send" value="yes">Send</button>`,
      'https://forms.test/current');
    const associatedForm = engine.document.getElementById('associated-form');
    const associatedField = engine.document.getElementById('associated-field');
    const associatedSubmit = engine.document.getElementById('associated-submit');
    const externalFormOwners = associatedField.form === associatedForm && associatedSubmit.form === associatedForm;
    associatedField.value = 'edited';
    associatedForm.reset();
    const externalReset = associatedField.value === 'two';
    engine.input.requestSubmit(associatedForm, associatedSubmit);
    const associatedNavigation = navigations.at(-1) ?? null;

    const navigationCount = navigations.length;
    const manyControls = Array.from({ length: 1025 }, (_, index) =>
      `<input name="field${index}" value="x">`).join('');
    await engine.loadDocument(`<form id="too-many-form" action="/must-not-open">${manyControls}<button id="too-many">Send</button></form>`,
      'https://forms.test/current');
    engine.input.synthesizeClick(engine.document.getElementById('too-many'));
    const tooManyNavigationCount = navigations.length;

    await engine.loadDocument(`<form id="swatch-prefs" action="/prefs">
      <input id="warm" type="checkbox" name="finish" value="warm">
      <label for="warm"><img id="warm-preview" alt="Warm finish"></label>
      <label><input id="cool" type="checkbox" name="finish" value="cool"><span><img id="cool-preview" alt="Cool finish"></span><a href="#details"><span id="details-link">Details</span></a></label>
      <fieldset disabled><label><input id="disabled-pref" type="checkbox"><img id="disabled-preview"></label></fieldset>
      <label for=""><input id="unassociated" type="checkbox"><span id="invalid-label">Invalid</span></label>
      <label><input id="canceled-peer" type="checkbox"><img id="canceled-preview"></label>
      <label><input id="control-cancel" type="checkbox"><img id="control-cancel-preview"></label>
      <span id="details">Details</span></form>`, 'https://forms.test/current');
    const byId = id => engine.document.getElementById(id);
    const click = id => engine.input.synthesizeClick(byId(id));
    let checkClicks = 0;
    byId('warm').addEventListener('click', () => checkClicks++);
    click('warm-preview');
    const explicitChecked = byId('warm').checked;
    click('warm-preview');
    const explicitUnchecked = !byId('warm').checked;
    click('cool-preview');
    const implicitChecked = byId('cool').checked;
    click('details-link');
    const nestedInteractiveIgnored = byId('cool').checked;
    click('cool');
    const directlyUnchecked = !byId('cool').checked;
    click('disabled-preview');
    click('invalid-label');
    byId('canceled-preview').addEventListener('click', e => e.preventDefault());
    click('canceled-preview');
    byId('control-cancel').addEventListener('click', e => e.preventDefault());
    click('control-cancel-preview');
    const swatchChecks = {explicitChecked, explicitUnchecked, implicitChecked, nestedInteractiveIgnored,
      directlyUnchecked, checkClicks, disabled: !byId('disabled-pref').checked,
      unassociated: !byId('unassociated').checked, canceled: !byId('canceled-peer').checked,
      controlCanceled: !byId('control-cancel').checked};
    await engine.loadDocument(`<form id="order-a" action="/order-a">
        <input name="customer" value="A"><button id="wrong-owner" form="missing">Submit</button>
        <button id="empty-owner" form="">Submit</button>
        <button id="other-owner" form="order-b" name="operation" value="apply">Apply</button>
        <input type="radio" id="choice-a" name="finish" value="matte">
        <input form="order-b" type="radio" id="choice-b" name="finish" value="gloss" checked>
        <button id="reset-b" form="order-b" type="reset">Reset</button>
      </form>
      <form id="order-b" action="/order-b"><input name="customer" value="B"></form>
      <input id="external-field" form="order-b" name="note" value="original">`, 'https://forms.test/current');
    const own=id=>engine.document.getElementById(id), press=id=>engine.input.synthesizeClick(own(id));
    let previous=navigations.length;
    press('wrong-owner');press('empty-owner');
    const orphanNavigations=navigations.length-previous;
    press('other-owner');
    const otherOwnerNavigation=navigations.at(-1);
    const events=[];
    own('choice-a').addEventListener('input',()=>events.push('input'));
    own('choice-a').addEventListener('change',()=>events.push('change'));
    press('choice-a');press('choice-a');
    const radioOwner={a:own('choice-a').checked,b:own('choice-b').checked,events};
    own('external-field').value='edited';
    press('reset-b');
    const externalResetViaButton=own('external-field').value;
    await engine.loadDocument('<form action="/single"><input id="only" name="q" value="one"></form>','https://forms.test/current');
    engine.input.nativeFormPost=()=>{};
    engine.requestFocus(own('only'));
    previous=navigations.length;
    engine.input.canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',cancelable:true}));
    const singleImplicit=navigations.length>previous?navigations.at(-1):null;
    await engine.loadDocument('<form action="/must-not-open"><input id="q" name="q" value="one"><button disabled type="submit">Disabled default</button><button type="submit">Later</button></form>','https://forms.test/current');
    engine.requestFocus(own('q'));
    previous=navigations.length;
    engine.input.canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',cancelable:true}));
    const disabledImplicit=navigations.length-previous;
    await engine.loadDocument('<form action="/uppercase"><input name="q" value="one"><button id="uppercase" type="SUBMIT">Send</button></form>','https://forms.test/current');
    previous=navigations.length;press('uppercase');
    const uppercaseNavigation=navigations.length>previous?navigations.at(-1):null;
    const formOwnership={orphanNavigations,otherOwnerNavigation,radioOwner,externalResetViaButton,singleImplicit,disabledImplicit,uppercaseNavigation};
    engine.destroy();
    return {
      getNavigation, submitEvent, canceledSubmitSeen, canceledNavigation,
      invalidEventCount, invalidSubmitEventCount, invalidNavigation, postNavigation, blockedNativePosts, overrideNavigation,
      requestSubmitEvents, requestSubmitNavigation, invalidSubmitterName, requestSubmitWithoutButton,
      directSubmitEventCount, directInvalidEventCount, directSubmitNavigation,
      externalFormOwners, externalReset, associatedNavigation,
      navigationCount, tooManyNavigationCount, swatchChecks, formOwnership,
    };
  });

  assert.equal(result.getNavigation,
    'https://forms.test/search?existing=a%20b&q=hello+world+%26+100%25&flag=on&mode=first&legendEnabled=included&choice=picked&note=one%0D%0Atwo&send=go#results');
  assert.deepEqual(result.submitEvent, { bubbles: true, cancelable: true, submitterId: 'send' });
  assert.equal(result.canceledSubmitSeen, true);
  assert.equal(result.canceledNavigation, 1, 'preventDefault blocks the form navigation');
  assert.equal(result.invalidEventCount, 1, 'native required validation dispatches invalid');
  assert.equal(result.invalidSubmitEventCount, 0, 'invalid forms do not dispatch submit before validation');
  assert.equal(result.invalidNavigation, 1, 'invalid controls block form navigation');
  assert.equal(result.postNavigation, 1, 'POST is rejected without pretending to send GET');
  assert.equal(result.blockedNativePosts, 0, 'Synthetic click/requestSubmit/submit cannot initiate native POST even with host installed');
  assert.equal(result.overrideNavigation, 'https://forms.test/override?old=1&q=x&send=yes#frag',
    'submitter formaction/formmethod override the form defaults while preserving query and fragment');
  assert.deepEqual(result.requestSubmitEvents, [
    { submitterId: 'request-button', bubbles: true, cancelable: true },
    { submitterId: null, bubbles: true, cancelable: true },
  ]);
  assert.equal(result.requestSubmitNavigation, 'https://forms.test/request?q=programmatic&commit=yes&other=no',
    'requestSubmit validates and includes its submitter');
  assert.equal(result.invalidSubmitterName, 'InvalidStateError', 'requestSubmit rejects controls that are not submitters');
  assert.equal(result.requestSubmitWithoutButton, 'https://forms.test/request?q=programmatic&other=no',
    'requestSubmit without an argument sends the form without successful submitter controls');
  assert.equal(result.directSubmitEventCount, 0, 'submit bypasses the submit event');
  assert.equal(result.directInvalidEventCount, 0, 'submit bypasses interactive constraint validation');
  assert.equal(result.directSubmitNavigation, 'https://forms.test/direct?q=', 'submit still applies GET serialization');
  assert.equal(result.externalFormOwners, true, 'form attributes associate controls outside the form subtree');
  assert.equal(result.externalReset, true, 'form.reset also resets externally associated controls');
  assert.equal(result.associatedNavigation, 'https://forms.test/associated?inside=one&outside=two&send=yes',
    'GET submission includes externally associated controls and submitters in document order');
  assert.equal(result.tooManyNavigationCount, result.navigationCount,
    'GET forms above the 1,024-entry cap do not navigate');
  assert.deepEqual(result.swatchChecks, { explicitChecked:true, explicitUnchecked:true, implicitChecked:true, nestedInteractiveIgnored:true, directlyUnchecked:true, checkClicks:2, disabled:true, unassociated:true, canceled:true, controlCanceled:true });
  console.log('ORDINARY_FORM_OWNERSHIP '+JSON.stringify(result.formOwnership));
  assert.deepEqual(result.formOwnership,{
    orphanNavigations:0,otherOwnerNavigation:'https://forms.test/order-b?operation=apply&finish=gloss&customer=B&note=original',
    radioOwner:{a:true,b:true,events:['input','change']},externalResetViaButton:'original',
    singleImplicit:'https://forms.test/single?q=one',disabledImplicit:0,
    uppercaseNavigation:'https://forms.test/uppercase?q=one'
  });
  console.log('Form submission: GET serialization, validation, cancellation, POST rejection, ordinary labels and ownership passed');
} finally {
  await browser.close();
}
