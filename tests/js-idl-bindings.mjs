import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const scratch = mkdtempSync(join(tmpdir(), 'aurora-js-idl-'));
const idlModulePath = join(scratch, 'web-idl.mjs');
await build({
  entryPoints: ['src/engine/scripting/web-idl.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  outfile: idlModulePath,
  logLevel: 'silent',
});
const { AURORA_WEB_IDL } = await import(pathToFileURL(idlModulePath).href);
const interfaces = new Map(AURORA_WEB_IDL.map((iface) => [iface.name, iface]));
function membersFor(name) {
  const chain = [];
  let current = interfaces.get(name);
  while (current) {
    chain.unshift(current);
    current = current.inherits ? interfaces.get(current.inherits) : undefined;
  }
  const attributes = new Set();
  const operations = new Set();
  for (const iface of chain) {
    for (const attribute of iface.attributes) attributes.add(attribute.name);
    for (const operation of iface.operations) if (!operation.luaOnly) operations.add(operation.name);
  }
  return { attributes: [...attributes], operations: [...operations] };
}

const expected = Object.fromEntries(AURORA_WEB_IDL.map((iface) => [iface.name, membersFor(iface.name)]));
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });

try {
  await page.goto(`${BASE}/?vw=800&vh=600`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate((members) => {
    const engine = window.__ENGINE__;
    if (!engine.scriptRuntime?.ctx) throw new Error('QuickJS runtime is not initialized');
    const appendFixtureChild = (parent, child) => {
      child.parentNode = parent;
      child.ownerDocument = engine.document;
      parent.childNodes.push(child);
    };
    const setQuickGlobal = (name, node) => {
      const context = engine.scriptRuntime.ctx;
      const global = context.global;
      const handle = engine.scriptRuntime.wrapNode(node);
      try { context.setProp(global, name, handle); }
      finally { global.dispose(); handle.dispose(); }
    };
    const nodeBoundary = engine.document.createElement('div');
    for (let index = 0; index < 65_536; index++) {
      appendFixtureChild(nodeBoundary, engine.document.createTextNode(''));
    }
    const nodeOverflow = engine.document.createElement('div');
    appendFixtureChild(nodeOverflow, engine.document.createTextNode(''));
    for (let index = 0; index < 65_536; index++) {
      appendFixtureChild(nodeOverflow, engine.document.createComment(''));
    }
    const byteBoundary = engine.document.createElement('div');
    appendFixtureChild(byteBoundary, engine.document.createTextNode('x'.repeat(5 * 1024 * 1024)));
    const byteOverflow = engine.document.createElement('div');
    appendFixtureChild(byteOverflow, engine.document.createTextNode('left'));
    appendFixtureChild(byteOverflow, engine.document.createTextNode('right'));
    appendFixtureChild(byteOverflow, engine.document.createTextNode('x'.repeat(5 * 1024 * 1024 + 1)));
    const equalityNodeBoundaryLeft = engine.document.createDocumentFragment();
    const equalityNodeBoundaryRight = engine.document.createDocumentFragment();
    for (let index = 0; index < 65_535; index++) {
      appendFixtureChild(equalityNodeBoundaryLeft, engine.document.createComment(''));
      appendFixtureChild(equalityNodeBoundaryRight, engine.document.createComment(''));
    }
    const equalityNodeOverflow = engine.document.createDocumentFragment();
    for (let index = 0; index < 65_536; index++) {
      appendFixtureChild(equalityNodeOverflow, engine.document.createComment(''));
    }
    const equalityByteBoundaryLeft = engine.document.createTextNode('x'.repeat(5 * 1024 * 1024 - '#text'.length));
    const equalityByteBoundaryRight = engine.document.createTextNode('x'.repeat(5 * 1024 * 1024 - '#text'.length));
    const equalityByteOverflow = engine.document.createTextNode('x'.repeat(5 * 1024 * 1024 - '#text'.length + 1));
    const equalityAttributePrefixLeft = engine.document.createElementNS('urn:elements', 'left:root');
    const equalityAttributePrefixRight = engine.document.createElementNS('urn:elements', 'right:root');
    equalityAttributePrefixLeft._attrs.set('first:label', 'value');
    equalityAttributePrefixLeft._attributeNamespaces.set('first:label', 'urn:attributes');
    equalityAttributePrefixRight._attrs.set('second:label', 'value');
    equalityAttributePrefixRight._attributeNamespaces.set('second:label', 'urn:attributes');
    const equalityAttributeNamespaceMismatch = engine.document.createElementNS('urn:elements', 'other:root');
    equalityAttributeNamespaceMismatch._attrs.set('other:label', 'value');
    equalityAttributeNamespaceMismatch._attributeNamespaces.set('other:label', 'urn:other-attributes');
    const equalityDuplicateAttributesLeft = engine.document.createElementNS('urn:elements', 'root');
    const equalityDuplicateAttributesRight = engine.document.createElementNS('urn:elements', 'root');
    equalityDuplicateAttributesLeft._attrs.set('first:label', 'one');
    equalityDuplicateAttributesLeft._attributeNamespaces.set('first:label', 'urn:attributes');
    equalityDuplicateAttributesLeft._attrs.set('second:label', 'two');
    equalityDuplicateAttributesLeft._attributeNamespaces.set('second:label', 'urn:attributes');
    equalityDuplicateAttributesRight._attrs.set('third:label', 'two');
    equalityDuplicateAttributesRight._attributeNamespaces.set('third:label', 'urn:attributes');
    equalityDuplicateAttributesRight._attrs.set('fourth:label', 'one');
    equalityDuplicateAttributesRight._attributeNamespaces.set('fourth:label', 'urn:attributes');
    const equalityAttributeOverflow = engine.document.createElement('div');
    for (let index = 0; index < 65_536; index++) equalityAttributeOverflow._attrs.set(`data-${index}`, 'v');
    const cloneTextFixture = engine.document.createTextNode('text source');
    cloneTextFixture.ownerDocument = engine.document;
    const cloneCommentFixture = engine.document.createComment('comment source');
    cloneCommentFixture.ownerDocument = engine.document;
    const cloneFragmentFixture = engine.document.createDocumentFragment();
    appendFixtureChild(cloneFragmentFixture, engine.document.createTextNode('fragment text'));
    appendFixtureChild(cloneFragmentFixture, engine.document.createComment('fragment comment'));
    const cloneDoctypeFixture = engine.document.doctype;
    if (!cloneDoctypeFixture) throw new Error('Node clone test needs a modeled DocumentType fixture');
    const cloneByteBoundaryFixture = engine.document.createTextNode('x'.repeat(5 * 1024 * 1024));
    cloneByteBoundaryFixture.ownerDocument = engine.document;
    const cloneByteOverflowText = engine.document.createTextNode('x'.repeat(5 * 1024 * 1024 + 1));
    cloneByteOverflowText.ownerDocument = engine.document;
    const cloneByteOverflowParent = engine.document.createElement('div');
    appendFixtureChild(cloneByteOverflowParent, cloneByteOverflowText);
    const cloneDocumentFixture = new engine.document.constructor();
    cloneDocumentFixture.ownerDocument = cloneDocumentFixture;
    cloneDocumentFixture._title = 'cloned document title';
    cloneDocumentFixture.compatMode = 'BackCompat';
    cloneDocumentFixture.readyState = 'complete';
    const doctypeCloneSource = new cloneDoctypeFixture.constructor('html');
    const cloneDocumentHtml = cloneDocumentFixture.createElement('html');
    const cloneDocumentHead = cloneDocumentFixture.createElement('head');
    const cloneDocumentBody = cloneDocumentFixture.createElement('body');
    const appendCloneDocumentChild = (parent, child) => {
      child.parentNode = parent;
      child.ownerDocument = cloneDocumentFixture;
      parent.childNodes.push(child);
    };
    appendCloneDocumentChild(cloneDocumentFixture, doctypeCloneSource);
    appendCloneDocumentChild(cloneDocumentFixture, cloneDocumentHtml);
    appendCloneDocumentChild(cloneDocumentHtml, cloneDocumentHead);
    appendCloneDocumentChild(cloneDocumentHtml, cloneDocumentBody);
    cloneDocumentFixture.documentElement = cloneDocumentHtml;
    cloneDocumentFixture.head = cloneDocumentHead;
    cloneDocumentFixture.body = cloneDocumentBody;
    const cloneCacheFixture = engine.document.createElement('input');
    cloneCacheFixture.ownerDocument = engine.document;
    cloneCacheFixture._engine = engine;
    cloneCacheFixture._computedStyle = { sentinel: true };
    cloneCacheFixture._boxes = [{ sentinel: true }];
    cloneCacheFixture._listeners = new Map([['clone-test', [{ fn: () => {}, capture: false, once: false }]]]);
    cloneCacheFixture._attrs.set('value', 'default');
    cloneCacheFixture._value = 'live value';
    cloneCacheFixture._state.checked = false;
    cloneCacheFixture._state.disabled = true;
    cloneCacheFixture.style._props.set('color', 'red');
    const cloneClassOverflowFixture = engine.document.createElement('div');
    for (let index = 0; index < 65_536; index++) cloneClassOverflowFixture.classList._set.add(`class-${index}`);
    const cloneStyleOverflowFixture = engine.document.createElement('div');
    for (let index = 0; index < 65_536; index++) cloneStyleOverflowFixture.style._props.set(`--style-${index}`, '');
    setQuickGlobal('__normalizeNodeBoundary', nodeBoundary);
    setQuickGlobal('__normalizeNodeOverflow', nodeOverflow);
    setQuickGlobal('__normalizeByteBoundary', byteBoundary);
    setQuickGlobal('__normalizeByteOverflow', byteOverflow);
    setQuickGlobal('__equalityNodeBoundaryLeft', equalityNodeBoundaryLeft);
    setQuickGlobal('__equalityNodeBoundaryRight', equalityNodeBoundaryRight);
    setQuickGlobal('__equalityNodeOverflow', equalityNodeOverflow);
    setQuickGlobal('__equalityByteBoundaryLeft', equalityByteBoundaryLeft);
    setQuickGlobal('__equalityByteBoundaryRight', equalityByteBoundaryRight);
    setQuickGlobal('__equalityByteOverflow', equalityByteOverflow);
    setQuickGlobal('__equalityAttributePrefixLeft', equalityAttributePrefixLeft);
    setQuickGlobal('__equalityAttributePrefixRight', equalityAttributePrefixRight);
    setQuickGlobal('__equalityAttributeNamespaceMismatch', equalityAttributeNamespaceMismatch);
    setQuickGlobal('__equalityDuplicateAttributesLeft', equalityDuplicateAttributesLeft);
    setQuickGlobal('__equalityDuplicateAttributesRight', equalityDuplicateAttributesRight);
    setQuickGlobal('__equalityAttributeOverflow', equalityAttributeOverflow);
    setQuickGlobal('__cloneTextFixture', cloneTextFixture);
    setQuickGlobal('__cloneCommentFixture', cloneCommentFixture);
    setQuickGlobal('__cloneFragmentFixture', cloneFragmentFixture);
    setQuickGlobal('__cloneDoctypeFixture', cloneDoctypeFixture);
    setQuickGlobal('__cloneByteBoundaryFixture', cloneByteBoundaryFixture);
    setQuickGlobal('__cloneByteOverflowText', cloneByteOverflowText);
    setQuickGlobal('__cloneByteOverflowParent', cloneByteOverflowParent);
    setQuickGlobal('__cloneDocumentFixture', cloneDocumentFixture);
    setQuickGlobal('__cloneCacheFixture', cloneCacheFixture);
    setQuickGlobal('__cloneClassOverflowFixture', cloneClassOverflowFixture);
    setQuickGlobal('__cloneStyleOverflowFixture', cloneStyleOverflowFixture);
    const expectedDpr = engine.dpr ?? 1;
    const expectedScrollX = engine.rootScroll.x;
    const expectedScrollY = engine.rootScroll.y;
    const expectedViewportWidth = engine.viewport.width;
    const expectedViewportHeight = engine.viewport.height;
    const source = `(() => {
      const element = document.createElement('div');
      const input = document.createElement('input');
      const scriptElement = document.createElement('script');
      const dialog = document.createElement('dialog');
      const siblingParent = document.createElement('div');
      const leftSibling = document.createElement('i');
      const textGap = document.createTextNode('gap');
      const middleSibling = document.createElement('b');
      const commentGap = document.createComment('gap');
      const rightSibling = document.createElement('u');
      siblingParent.append(leftSibling, textGap, middleSibling, commentGap, rightSibling);
      const textNode = document.createTextNode('text');
      const surfaceFragment = document.createDocumentFragment();
      const recordTarget = document.createElement('div');
      const observer = new MutationObserver(() => {});
      observer.observe(recordTarget, { attributes: true, attributeOldValue: true });
      recordTarget.setAttribute('data-idl-check', 'yes');
      const record = observer.takeRecords()[0];
      if (!record) return JSON.stringify(['MutationRecord (no QuickJS sample)']);
      const event = new Event('idl-check');
      const keyboardEvent = new KeyboardEvent('keydown', { key: 'x' });
      const mouseEvent = new MouseEvent('click', { clientX: 1, clientY: 2 });
      const wheelEvent = new WheelEvent('wheel', { deltaX: -2.5, deltaY: 4, deltaMode: 1 });
      const inputEvent = new InputEvent('input', { data: 'x', inputType: 'insertText' });
      const mediaQueryList = matchMedia('(min-width: 1px)');
      const mediaQueryListEvent = new MediaQueryListEvent('change', { media: '(min-width: 1px)', matches: true });
      const surfaces = {
        EventTarget: [window],
        Node: [element],
        Document: [document],
        DocumentFragment: [surfaceFragment],
        DOMRectReadOnly: [element.getBoundingClientRect()],
        Element: [element, input, scriptElement, dialog],
        DOMTokenList: [element.classList],
        DOMStringMap: [element.dataset],
        CSSStyleDeclaration: [element.style],
        Storage: [localStorage],
        Location: [location],
        History: [window.history],
        Navigator: [navigator],
        PopStateEvent: [new PopStateEvent('popstate', { state: 'synthetic-state' })],
        HashChangeEvent: [new HashChangeEvent('hashchange', { oldURL: 'https://aurora.test/#old', newURL: 'https://aurora.test/#new' })],
        URL: [new URL('https://aurora.test/path?x=1#h')],
        URLSearchParams: [new URLSearchParams('x=1')],
        FormData: [new FormData()],
        ValidityState: [input.validity],
        Performance: [window.performance],
        Event: [event, keyboardEvent, mouseEvent, wheelEvent, inputEvent],
        MediaQueryList: [mediaQueryList],
        MediaQueryListEvent: [mediaQueryListEvent],
        MutationObserver: [observer],
        MutationRecord: [record],
        Window: [window],
        Console: [console],
      };
      const expected = ${JSON.stringify(members)};
      const missing = [];
      const assertGuest = (condition, message) => { if (!condition) missing.push(message); };
      assertGuest(event.srcElement === null && event.srcElement === event.target,
        'Event.srcElement aliases a null target before dispatch');
      const history = window.history;
      const originalHistoryUrl = location.href;
      const originalHistoryState = history.state;
      const originalHistoryLength = history.length;
      history.pushState('first', 'title', '#idl-history-first');
      const pushesTextState = history.length === originalHistoryLength + 1 &&
        history.state === 'first' && location.hash === '#idl-history-first';
      history.replaceState('replacement', 'title', '#idl-history-replaced');
      const replacesCurrentEntry = history.length === originalHistoryLength + 1 &&
        history.state === 'replacement' && location.hash === '#idl-history-replaced';
      let rejectsCrossOriginHistoryUrl = false;
      try { history.pushState('blocked', 'title', 'https://other.aurora.test/'); }
      catch { rejectsCrossOriginHistoryUrl = true; }
      const rejectsNonTextHistoryState = (() => {
        try { history.pushState({ nested: true }, 'title'); return false; }
        catch { return true; }
      })();
      history.replaceState(12.5, 'title', originalHistoryUrl);
      const preservesNumericHistoryState = history.state === 12.5;
      history.replaceState(false, 'title', originalHistoryUrl);
      const preservesBooleanHistoryState = history.state === false;
      const rejectsNonfiniteHistoryState = (() => {
        try { history.replaceState(Number.NaN, 'title'); return false; }
        catch { return true; }
      })();
      history.replaceState(originalHistoryState, 'title', originalHistoryUrl);
      assertGuest(pushesTextState && replacesCurrentEntry && rejectsCrossOriginHistoryUrl &&
        rejectsNonTextHistoryState && rejectsNonfiniteHistoryState &&
        preservesNumericHistoryState && preservesBooleanHistoryState &&
        history.length === originalHistoryLength + 1 &&
        history.state === originalHistoryState && location.href === originalHistoryUrl,
      'History preserves bounded same-origin scalar state and restores replaced URLs');
      assertGuest(window.navigator === navigator &&
        navigator.userAgent === 'AuroraEngine/1.0 (Motor de renderizado propio)' &&
        navigator.language === 'es' && navigator.languages.length === 1 && navigator.languages[0] === 'es' &&
        navigator.platform === 'AuroraSandbox' && navigator.sendBeacon('/metrics') === 0,
      'Navigator fields and the unsupported sendBeacon result match the shared facade');
      const syntheticPopState = new PopStateEvent('popstate', { state: 'synthetic-state' });
      assertGuest(syntheticPopState.state === 'synthetic-state' && !syntheticPopState.bubbles && !syntheticPopState.cancelable,
        'PopStateEvent exposes text state with non-bubbling defaults');
      assertGuest(Object.getOwnPropertyDescriptor(syntheticPopState, 'state')?.writable === false,
        'PopStateEvent state is readonly');
      assertGuest(new PopStateEvent('popstate', { state: 42 }).state === 42
        && new PopStateEvent('popstate', { state: false }).state === false,
      'PopStateEvent preserves scalar numeric and boolean state');
      const syntheticHashChange = new HashChangeEvent('hashchange', {
        oldURL: 'https://aurora.test/#old', newURL: 'https://aurora.test/#new',
      });
      assertGuest(syntheticHashChange.oldURL === 'https://aurora.test/#old'
        && syntheticHashChange.newURL === 'https://aurora.test/#new'
        && !syntheticHashChange.bubbles && !syntheticHashChange.cancelable,
      'HashChangeEvent exposes complete URLs with non-bubbling defaults');
      assertGuest(Object.getOwnPropertyDescriptor(syntheticHashChange, 'oldURL')?.writable === false
        && Object.getOwnPropertyDescriptor(syntheticHashChange, 'newURL')?.writable === false,
      'HashChangeEvent URL fields are readonly');
      assertGuest(window.devicePixelRatio === ${JSON.stringify(expectedDpr)},
        'Window.devicePixelRatio reflects the Engine DPR');
      assertGuest(['href','protocol','host','hostname','port','pathname','search','hash']
        .every(name => typeof Object.getOwnPropertyDescriptor(location, name)?.set === 'function'),
      'QuickJS Location exposes writable URL components');
      const firstPerformanceTime = window.performance.now();
      const secondPerformanceTime = performance.now();
      assertGuest(window.performance === performance && firstPerformanceTime >= 0 &&
        secondPerformanceTime >= firstPerformanceTime,
        'Window.performance shares the monotonic Performance surface');
      assertGuest(window.outerWidth === ${JSON.stringify(expectedViewportWidth)} &&
        window.outerHeight === ${JSON.stringify(expectedViewportHeight)},
        'Window.outerWidth and outerHeight reflect the Engine viewport');
      assertGuest(window.scrollX === ${JSON.stringify(expectedScrollX)} &&
        window.pageXOffset === ${JSON.stringify(expectedScrollX)} &&
        window.scrollY === ${JSON.stringify(expectedScrollY)} &&
        window.pageYOffset === ${JSON.stringify(expectedScrollY)},
        'Window scroll offsets and page offset aliases reflect the Engine root scroll');
      const liveClassListElement = document.createElement('div');
      const liveClassList = liveClassListElement.classList;
      liveClassList.add('first', 'second');
      assertGuest(liveClassListElement.className === 'first second' && liveClassList.length === 2 &&
        liveClassList === liveClassListElement.classList,
        'generated DOMTokenList.add preserves variadic calls, live length, and classList identity');
      liveClassListElement.className = 'from-className';
      assertGuest(liveClassList.length === 1 && liveClassList.value === 'from-className' &&
        liveClassList.item(0) === 'from-className',
        'held DOMTokenList stays live when className changes');
      assertGuest(liveClassList.toggle('forced-on', true) === true && liveClassList.contains('forced-on') &&
        liveClassList.toggle('forced-on', false) === false && !liveClassList.contains('forced-on'),
        'generated DOMTokenList.toggle honors its optional force argument');
      liveClassList.value = 'from-value setter';
      assertGuest(liveClassListElement.className === 'from-value setter' && liveClassList.length === 2,
        'generated DOMTokenList.value setter updates className and length');
      assertGuest(liveClassList.item(2) === null, 'DOMTokenList.item returns null outside the list');
      const styleElement = document.createElement('div');
      const styleDeclaration = styleElement.style;
      styleDeclaration.setProperty('color', 'red', 'important');
      styleDeclaration.setProperty('margin-left', '3px');
      assertGuest(styleElement.style === styleDeclaration && styleDeclaration.length === 2 &&
        styleDeclaration.item(0) === 'color' && styleDeclaration.getPropertyValue('color') === 'red' &&
        styleDeclaration.getPropertyPriority('color') === 'important',
        'generated CSSStyleDeclaration registry preserves style identity and declared operations');
      assertGuest(styleDeclaration.removeProperty('color') === 'red' &&
        styleDeclaration.getPropertyValue('color') === '' && styleDeclaration.length === 1,
        'CSSStyleDeclaration.removeProperty returns the removed value');
      styleDeclaration.cssText = 'width: 20px;';
      assertGuest(styleDeclaration.length === 1 && styleDeclaration.item(0) === 'width' &&
        styleDeclaration.getPropertyValue('width') === '20px',
        'generated CSSStyleDeclaration.cssText setter updates live attributes');
      assertGuest(document.ownerDocument === null, 'Document.ownerDocument is null');
      assertGuest(element.ownerDocument === document && textNode.ownerDocument === document,
        'detached Element and Text ownerDocument point to the creating Document');
      const nodeValueComment = document.createComment('comment before');
      assertGuest(textNode.nodeValue === 'text' && nodeValueComment.nodeValue === 'comment before' &&
        element.nodeValue === null && document.nodeValue === null && surfaceFragment.nodeValue === null,
        'Node.nodeValue reads CharacterData and returns null for other Node types');
      textNode.nodeValue = 42;
      nodeValueComment.nodeValue = null;
      const nodeValueTextAfterNumber = textNode.nodeValue;
      const nodeValueCommentAfterNull = nodeValueComment.nodeValue;
      assertGuest(nodeValueTextAfterNumber === '42' && nodeValueCommentAfterNull === '',
        'Node.nodeValue converts values to CharacterData data (' + String(nodeValueTextAfterNumber) + ', ' +
        String(nodeValueCommentAfterNull) + ')');
      nodeValueComment.nodeValue = undefined;
      assertGuest(nodeValueComment.nodeValue === '', 'undefined Node.nodeValue converts to empty CharacterData data');
      const nodeValueElement = document.createElement('div');
      const retainedNodeValueChild = document.createTextNode('retained');
      nodeValueElement.appendChild(retainedNodeValueChild);
      const nodeValueFragment = document.createDocumentFragment();
      const retainedFragmentNode = document.createTextNode('fragment child');
      nodeValueFragment.appendChild(retainedFragmentNode);
      nodeValueElement.nodeValue = 'ignored';
      nodeValueFragment.nodeValue = 'ignored';
      document.nodeValue = 'ignored';
      assertGuest(nodeValueElement.nodeValue === null && nodeValueElement.firstChild === retainedNodeValueChild &&
        nodeValueFragment.nodeValue === null && nodeValueFragment.firstChild === retainedFragmentNode &&
        document.nodeValue === null,
        'Node.nodeValue writes do not change Element, Document, or DocumentFragment');
      assertGuest(element.localName === 'div', 'Element.localName is available on HTML elements');
      assertGuest(leftSibling.previousElementSibling === null && leftSibling.nextElementSibling === middleSibling &&
        textGap.previousElementSibling === leftSibling && textGap.nextElementSibling === middleSibling &&
        rightSibling.previousElementSibling === middleSibling && rightSibling.nextElementSibling === null,
        'Node element-sibling navigation skips Text and Comment nodes and preserves endpoints');
      assertGuest(siblingParent.firstElementChild === leftSibling && siblingParent.lastElementChild === rightSibling &&
        element.firstElementChild === null && element.lastElementChild === null,
        'Element firstElementChild and lastElementChild skip non-elements and return null for empty children');
      const fragmentChildrenFixture = document.createDocumentFragment();
      if (fragmentChildrenFixture.children.length !== 0 || fragmentChildrenFixture.firstElementChild !== null ||
          fragmentChildrenFixture.lastElementChild !== null) throw new Error('Empty DocumentFragment children mismatch');
      const fragmentFirstElement = document.createElement('i');
      const fragmentTextGap = document.createTextNode('gap');
      const fragmentCommentGap = document.createComment('gap');
      const fragmentLastElement = document.createElement('b');
      fragmentChildrenFixture.appendChild(fragmentFirstElement);
      fragmentChildrenFixture.appendChild(fragmentTextGap);
      fragmentChildrenFixture.appendChild(fragmentCommentGap);
      fragmentChildrenFixture.appendChild(fragmentLastElement);
      const fragmentChildrenSnapshot = fragmentChildrenFixture.children;
      if (fragmentChildrenSnapshot.length !== 2 || fragmentChildrenSnapshot[0] !== fragmentFirstElement ||
          fragmentChildrenSnapshot[1] !== fragmentLastElement ||
          fragmentChildrenFixture.firstElementChild !== fragmentFirstElement ||
          fragmentChildrenFixture.lastElementChild !== fragmentLastElement) {
        throw new Error('DocumentFragment element children identity/order mismatch');
      }
      fragmentChildrenFixture.removeChild(fragmentFirstElement);
      if (fragmentChildrenSnapshot.length !== 2 || fragmentChildrenFixture.children.length !== 1 ||
          fragmentChildrenFixture.firstElementChild !== fragmentLastElement ||
          fragmentChildrenFixture.lastElementChild !== fragmentLastElement) {
        throw new Error('DocumentFragment children mutation/snapshot mismatch');
      }
      const siblingInsertParent = document.createElement('div');
      const siblingInsertTarget = document.createElement('i');
      const siblingInsertTail = document.createElement('u');
      siblingInsertParent.append(siblingInsertTarget, siblingInsertTail);
      const siblingSource = document.createElement('div');
      const beforeNodeA = document.createElement('b'), beforeNodeB = document.createElement('strong');
      const afterNodeA = document.createElement('em'), afterNodeB = document.createElement('small');
      siblingSource.append(beforeNodeA, beforeNodeB, afterNodeA, afterNodeB);
      siblingInsertTarget.before('before-a', beforeNodeA, 'before-b', beforeNodeB);
      siblingInsertTarget.after('after-a', afterNodeA, 'after-b', afterNodeB);
      const siblingOrder = siblingInsertParent.childNodes;
      assertGuest(siblingOrder.length === 10 && siblingOrder[0].textContent === 'before-a' &&
        siblingOrder[1] === beforeNodeA && siblingOrder[2].textContent === 'before-b' &&
        siblingOrder[3] === beforeNodeB && siblingOrder[4] === siblingInsertTarget &&
        siblingOrder[5].textContent === 'after-a' && siblingOrder[6] === afterNodeA &&
        siblingOrder[7].textContent === 'after-b' && siblingOrder[8] === afterNodeB &&
        siblingOrder[9] === siblingInsertTail && siblingSource.childNodes.length === 0,
        'Element.before and after preserve variadic Node/Text order while moving siblings');
      const disconnectedSiblingTarget = document.createElement('i');
      const disconnectedSibling = document.createTextNode('stays detached');
      disconnectedSiblingTarget.before('ignored', disconnectedSibling);
      disconnectedSiblingTarget.after('ignored', disconnectedSibling);
      let disconnectedDocumentNoOp = true;
      try {
        disconnectedSiblingTarget.before(document);
        disconnectedSiblingTarget.after(document);
      } catch { disconnectedDocumentNoOp = false; }
      assertGuest(disconnectedDocumentNoOp && disconnectedSiblingTarget.parentNode === null &&
        disconnectedSibling.parentNode === null,
        'Element.before and after on a disconnected target do not validate or move supplied Nodes');
      const siblingAtomicParent = document.createElement('div');
      const siblingAtomicTarget = document.createElement('i');
      const siblingAtomicTail = document.createElement('u');
      siblingAtomicParent.append(siblingAtomicTarget, siblingAtomicTail);
      const invalidSiblingNode = document.createTextNode('unmoved');
      let invalidBeforeRejected = false, invalidAfterRejected = false;
      try { siblingAtomicTarget.before(invalidSiblingNode, document); } catch { invalidBeforeRejected = true; }
      try { siblingAtomicTarget.after(invalidSiblingNode, document); } catch { invalidAfterRejected = true; }
      assertGuest(invalidBeforeRejected && invalidAfterRejected && siblingAtomicParent.childNodes.length === 2 &&
        siblingAtomicParent.firstChild === siblingAtomicTarget && siblingAtomicTarget.nextSibling === siblingAtomicTail &&
        invalidSiblingNode.parentNode === null,
        'Element.before and after reject invalid later nodes before moving earlier arguments');
      let earlierVariadicOperationsAtomic = true;
      try { siblingAtomicTarget.append('ignored', document); } catch { /* Expected preflight rejection. */ }
      if (siblingAtomicParent.childNodes.length !== 2 || siblingAtomicTarget.nextSibling !== siblingAtomicTail) {
        earlierVariadicOperationsAtomic = false;
      }
      try { siblingAtomicTarget.prepend('ignored', document); } catch { /* Expected preflight rejection. */ }
      if (siblingAtomicParent.childNodes.length !== 2 || siblingAtomicTarget.nextSibling !== siblingAtomicTail) {
        earlierVariadicOperationsAtomic = false;
      }
      try { siblingAtomicTarget.replaceChildren('ignored', document); } catch { /* Expected preflight rejection. */ }
      if (siblingAtomicParent.childNodes.length !== 2 || siblingAtomicTarget.nextSibling !== siblingAtomicTail) {
        earlierVariadicOperationsAtomic = false;
      }
      try { siblingAtomicTarget.replaceWith('ignored', document); } catch { /* Expected preflight rejection. */ }
      if (siblingAtomicParent.childNodes.length !== 2 || siblingAtomicTarget.nextSibling !== siblingAtomicTail) {
        earlierVariadicOperationsAtomic = false;
      }
      assertGuest(earlierVariadicOperationsAtomic,
        'QuickJS child/replacement variadic operations preflight invalid nodes before mutation');
      let variadicOverflowRejected = false;
      try { siblingAtomicTarget.after(...Array.from({ length: 4097 }, () => 'x')); }
      catch (error) { variadicOverflowRejected = String(error.message).includes('argument limit'); }
      assertGuest(variadicOverflowRejected && siblingAtomicParent.childNodes.length === 2,
        'Element.after rejects a variadic argument overflow before mutation');
      const svgNamespace = 'http://www.w3.org/2000/svg';
      const svgRoot = document.createElementNS(svgNamespace, 'svg');
      const svgCircle = document.createElementNS(svgNamespace, 'circle');
      const noNamespaceElement = document.createElementNS(null, 'custom-widget');
      assertGuest(svgRoot.namespaceURI === svgNamespace && svgCircle.namespaceURI === svgNamespace &&
        svgRoot.nodeName === 'svg' && svgCircle.nodeName === 'circle',
        'createElementNS preserves SVG namespace and case-sensitive node names');
      assertGuest(svgRoot.localName === 'svg' && svgCircle.localName === 'circle',
        'Element.localName is available on SVG elements');
      assertGuest(noNamespaceElement.namespaceURI === null && noNamespaceElement.nodeName === 'custom-widget',
        'createElementNS accepts a null namespace');
      assertGuest(noNamespaceElement.localName === 'custom-widget',
        'Element.localName is available when namespace is null');
      const associatedForm = document.createElement('form');
      const associatedControl = document.createElement('input');
      const unassociatedControl = document.createElement('button');
      associatedForm.id = 'js-associated-form';
      const associationRoot = document.createElement('div');
      associationRoot.appendChild(associatedForm);
      associatedForm.appendChild(associatedControl);
      const externalAssociatedControl = document.createElement('input');
      externalAssociatedControl.setAttribute('form', 'js-associated-form');
      associationRoot.appendChild(externalAssociatedControl);
      assertGuest(associatedControl.form === associatedForm && externalAssociatedControl.form === associatedForm
        && unassociatedControl.form === null,
        'Element.form identifies ancestor and explicitly associated forms for controls');
      associatedForm.id = 'js-renamed-form';
      assertGuest(externalAssociatedControl.form === null,
        'Element.form reflects form id changes without a stale association cache');
      const defaultsForm = document.createElement('form');
      const defaultInput = document.createElement('input');
      const defaultTextarea = document.createElement('textarea');
      const defaultCheckbox = document.createElement('input');
      defaultCheckbox.type = 'checkbox';
      defaultInput.defaultValue = 'initial input';
      defaultTextarea.defaultValue = 'initial textarea';
      defaultCheckbox.defaultChecked = true;
      defaultsForm.append(defaultInput, defaultTextarea, defaultCheckbox);
      const defaultsInitializeLiveValues = defaultInput.defaultValue === 'initial input' &&
        defaultInput.value === 'initial input' && defaultTextarea.defaultValue === 'initial textarea' &&
        defaultTextarea.value === 'initial textarea' && defaultCheckbox.defaultChecked && defaultCheckbox.checked;
      defaultInput.value = 'edited input';
      defaultInput.defaultValue = 'reset input';
      defaultTextarea.value = 'edited textarea';
      defaultTextarea.defaultValue = 'reset textarea';
      defaultCheckbox.checked = false;
      defaultCheckbox.defaultChecked = true;
      const defaultsPreserveLiveValues = defaultInput.value === 'edited input' &&
        defaultInput.defaultValue === 'reset input' && defaultTextarea.value === 'edited textarea' &&
        defaultTextarea.defaultValue === 'reset textarea' && !defaultCheckbox.checked && defaultCheckbox.defaultChecked;
      defaultsForm.reset();
      assertGuest(defaultsInitializeLiveValues && defaultsPreserveLiveValues &&
        defaultInput.value === 'reset input' && defaultTextarea.value === 'reset textarea' &&
        defaultCheckbox.checked && defaultCheckbox.defaultChecked,
      'defaultValue and defaultChecked keep live edits separate and form.reset restores defaults');
      defaultInput.defaultValue = 'updated after reset';
      defaultTextarea.defaultValue = 'updated after reset';
      defaultCheckbox.defaultChecked = false;
      assertGuest(defaultInput.value === 'updated after reset' && defaultTextarea.value === 'updated after reset' &&
        !defaultCheckbox.checked && !defaultCheckbox.defaultChecked,
      'form.reset clears dirty live-value state');
      const radioDefaultsForm = document.createElement('form');
      const firstDefaultRadio = document.createElement('input');
      const secondDefaultRadio = document.createElement('input');
      firstDefaultRadio.type = 'radio';
      secondDefaultRadio.type = 'radio';
      firstDefaultRadio.name = 'default-radio-group';
      secondDefaultRadio.name = 'default-radio-group';
      radioDefaultsForm.append(firstDefaultRadio, secondDefaultRadio);
      firstDefaultRadio.defaultChecked = true;
      secondDefaultRadio.defaultChecked = true;
      const defaultRadiosAreExclusive = firstDefaultRadio.defaultChecked && secondDefaultRadio.defaultChecked &&
        !firstDefaultRadio.checked && secondDefaultRadio.checked;
      firstDefaultRadio.checked = true;
      const liveRadiosAreExclusive = firstDefaultRadio.checked && !secondDefaultRadio.checked;
      radioDefaultsForm.reset();
      assertGuest(defaultRadiosAreExclusive && liveRadiosAreExclusive &&
        !firstDefaultRadio.checked && secondDefaultRadio.checked,
      'defaultChecked and form.reset preserve radio-group exclusivity');
      const requiredControl = document.createElement('input');
      const startsOptional = !requiredControl.required && requiredControl.checkValidity() &&
        requiredControl.validity.valid && !requiredControl.validity.valueMissing && requiredControl.willValidate;
      requiredControl.required = true;
      const rejectsEmptyRequired = requiredControl.required && requiredControl.hasAttribute('required') &&
        !requiredControl.checkValidity();
      const invalidEvents = [];
      requiredControl.addEventListener('invalid', (event) => {
        invalidEvents.push({
          type: event.type,
          target: event.target === requiredControl,
          currentTarget: event.currentTarget === requiredControl,
          phase: event.eventPhase,
          bubbles: event.bubbles,
          cancelable: event.cancelable,
        });
        event.preventDefault();
      });
      const checkValidityDispatchesInvalid = !requiredControl.checkValidity() && invalidEvents.length === 1;
      const reportValidityDispatchesInvalid = !requiredControl.reportValidity() && invalidEvents.length === 2;
      const invalidEventsHaveExpectedMetadata = invalidEvents.length === 2 && invalidEvents.every((event) =>
        event.type === 'invalid' && event.target && event.currentTarget && event.phase === 2 &&
        !event.bubbles && event.cancelable);
      const invalidValidity = requiredControl.validity;
      const invalidValidityDescriptor = Object.getOwnPropertyDescriptor(invalidValidity, 'valueMissing');
      invalidValidity.valueMissing = false;
      const exposesInvalidValidity = invalidValidity.valid === false && invalidValidity.valueMissing === true &&
        invalidValidity.typeMismatch === false && invalidValidity.patternMismatch === false &&
        invalidValidity.tooLong === false && invalidValidity.tooShort === false && invalidValidity.stepMismatch === false &&
        invalidValidity.rangeUnderflow === false &&
        invalidValidity.rangeOverflow === false && invalidValidity.badInput === false &&
        invalidValidity.customError === false &&
        invalidValidityDescriptor?.set === undefined;
      requiredControl.value = 'ready';
      const acceptsFilledRequired = requiredControl.checkValidity();
      requiredControl.required = false;
      assertGuest(startsOptional && rejectsEmptyRequired && acceptsFilledRequired &&
        !requiredControl.required && !requiredControl.hasAttribute('required') && requiredControl.checkValidity(),
      'Element.required reflects its attribute and basic constraint validation');
      requiredControl.value = '';
      requiredControl.required = true;
      requiredControl.readOnly = true;
      const readonlyExemptsRequired = requiredControl.readOnly && requiredControl.hasAttribute('readonly') &&
        !requiredControl.willValidate &&
        requiredControl.checkValidity() && requiredControl.validity.valid &&
        !requiredControl.validity.valueMissing && !invalidValidity.valid && invalidValidity.valueMissing;
      requiredControl.readOnly = false;
      assertGuest(checkValidityDispatchesInvalid && reportValidityDispatchesInvalid &&
        invalidEventsHaveExpectedMetadata && exposesInvalidValidity && readonlyExemptsRequired && !requiredControl.readOnly &&
        !requiredControl.hasAttribute('readonly') && !requiredControl.checkValidity(),
      'checkValidity and reportValidity dispatch cancelable non-bubbling invalid events; ValidityState snapshots are readonly');
      const disabledRequired = document.createElement('input');
      disabledRequired.required = true;
      disabledRequired.disabled = true;
      let barredInvalidEvents = 0;
      disabledRequired.setCustomValidity('disabled error');
      disabledRequired.addEventListener('invalid', () => barredInvalidEvents++);
      const barredDoesNotDispatchInvalid = disabledRequired.checkValidity() && disabledRequired.reportValidity() &&
        barredInvalidEvents === 0;
      assertGuest(!disabledRequired.willValidate && disabledRequired.validity.customError &&
        !disabledRequired.validity.valid && !disabledRequired.validity.valueMissing && barredDoesNotDispatchInvalid,
        'disabled controls expose no active validation flags');
      const barredInputTypes = ['hidden', 'button', 'reset', 'image'].map((type) => {
        const input = document.createElement('input');
        input.type = type;
        input.required = true;
        return input;
      });
      const submitInput = document.createElement('input');
      submitInput.type = 'submit';
      const submitButton = document.createElement('button');
      assertGuest(barredInputTypes.every((input) => !input.willValidate && input.checkValidity() &&
        !input.validity.valueMissing) && submitInput.willValidate && submitButton.willValidate,
      'willValidate excludes barred input types while submit and button controls remain candidates');
      const customValidityControl = document.createElement('input');
      customValidityControl.setCustomValidity('manual validation error');
      const customValiditySnapshot = customValidityControl.validity;
      const reportsCustomError = customValiditySnapshot.customError && !customValiditySnapshot.valid &&
        customValidityControl.validationMessage === 'manual validation error' && !customValidityControl.checkValidity();
      customValidityControl.setCustomValidity('');
      const clearsCustomError = customValidityControl.validity.valid && !customValidityControl.validity.customError &&
        customValidityControl.validationMessage === '' && customValiditySnapshot.customError;
      customValidityControl.setCustomValidity('disabled error');
      customValidityControl.disabled = true;
      const disabledCustomError = customValidityControl.validity.customError && !customValidityControl.validity.valid &&
        customValidityControl.checkValidity() && customValidityControl.validationMessage === '';
      assertGuest(reportsCustomError && clearsCustomError && disabledCustomError,
        'setCustomValidity reports and clears customError, preserves snapshots, and honors disabled validation');
      const hiddenCustomError = document.createElement('input');
      hiddenCustomError.type = 'hidden';
      hiddenCustomError.setCustomValidity('hidden error');
      let hiddenInvalidEvents = 0;
      hiddenCustomError.addEventListener('invalid', () => hiddenInvalidEvents++);
      assertGuest(!hiddenCustomError.willValidate && hiddenCustomError.validity.customError &&
        !hiddenCustomError.validity.valid && hiddenCustomError.checkValidity() &&
        hiddenCustomError.reportValidity() && hiddenInvalidEvents === 0 && hiddenCustomError.validationMessage === '',
      'barred controls retain customError while checkValidity bypasses them');
      const namespacedAttributes = document.createElementNS('http://www.w3.org/2000/svg', 'svg:use');
      const xlinkNamespace = 'http://www.w3.org/1999/xlink';
      const otherNamespace = 'urn:other-attributes';
      const namespacedObserver = new MutationObserver(() => {});
      namespacedObserver.observe(namespacedAttributes, { attributes: true, attributeOldValue: true });
      namespacedAttributes.setAttributeNS(xlinkNamespace, 'xlink:href', '#first');
      namespacedAttributes.setAttributeNS(xlinkNamespace, 'other:href', '#second');
      namespacedAttributes.setAttributeNS(otherNamespace, 'alt:href', '#other');
      namespacedAttributes.setAttributeNS(null, 'href', '#plain');
      const replacedNamespacePrefix = namespacedAttributes.getAttributeNS(xlinkNamespace, 'href') === '#second' &&
        !namespacedAttributes.hasAttribute('xlink:href') && namespacedAttributes.getAttribute('other:href') === '#second';
      const distinctNamespaces = namespacedAttributes.getAttributeNS(otherNamespace, 'href') === '#other' &&
        namespacedAttributes.getAttributeNS(null, 'href') === '#plain' &&
        namespacedAttributes.hasAttributeNS(null, 'href');
      namespacedAttributes.removeAttributeNS(xlinkNamespace, 'href');
      const namespaceRemovalIsScoped = namespacedAttributes.getAttributeNS(xlinkNamespace, 'href') === null &&
        namespacedAttributes.getAttributeNS(otherNamespace, 'href') === '#other' &&
        namespacedAttributes.getAttributeNS(null, 'href') === '#plain';
      const namespaceMutationRecords = namespacedObserver.takeRecords();
      const namespaceMutationObserved = namespaceMutationRecords.length === 5 &&
        namespaceMutationRecords[0].attributeName === 'xlink:href' &&
        namespaceMutationRecords[1].attributeName === 'other:href' &&
        namespaceMutationRecords[1].oldValue === '#first' &&
        namespaceMutationRecords[1].attributeNamespace === xlinkNamespace &&
        namespaceMutationRecords[4].attributeName === 'other:href';
      assertGuest(replacedNamespacePrefix && distinctNamespaces && namespaceRemovalIsScoped && namespaceMutationObserved,
        'namespace attribute bindings replace prefix aliases, isolate namespaces, and report mutation records');
      const emailValidity = document.createElement('input');
      emailValidity.type = 'email';
      emailValidity.value = 'not-an-email';
      const reportsTypeMismatch = emailValidity.validity.typeMismatch && !emailValidity.validity.valid;
      const patternValidity = document.createElement('input');
      patternValidity.setAttribute('pattern', '[0-9]+');
      patternValidity.value = 'abc';
      const reportsPatternMismatch = patternValidity.validity.patternMismatch && !patternValidity.validity.valid;
      const tooShortScriptValue = document.createElement('input');
      tooShortScriptValue.type = 'text';
      tooShortScriptValue.setAttribute('minlength', '3');
      tooShortScriptValue.value = 'ab';
      const minLengthDescriptor = Object.getOwnPropertyDescriptor(tooShortScriptValue, 'minLength');
      tooShortScriptValue.minLength = 4;
      const scriptedShortValueDoesNotMismatch = tooShortScriptValue.minLength === 3 &&
        minLengthDescriptor?.set === undefined &&
        !tooShortScriptValue.validity.tooShort;
      const numberValidity = document.createElement('input');
      numberValidity.type = 'number';
      numberValidity.value = 'abc';
      const reportsBadInput = numberValidity.validity.badInput;
      numberValidity.value = '1.5';
      const reportsDefaultStepMismatch = numberValidity.validity.stepMismatch && !numberValidity.validity.valid;
      numberValidity.setAttribute('step', 'any');
      const anyStepDisablesMismatch = !numberValidity.validity.stepMismatch && numberValidity.validity.valid;
      numberValidity.setAttribute('min', '0.1');
      numberValidity.setAttribute('step', '0.2');
      numberValidity.value = '0.3';
      const acceptsAlignedDecimalStep = !numberValidity.validity.stepMismatch;
      numberValidity.value = '0.4';
      const reportsDecimalStepMismatch = numberValidity.validity.stepMismatch;
      numberValidity.setAttribute('step', '0');
      const invalidStepUsesDefault = numberValidity.validity.stepMismatch;
      numberValidity.setAttribute('min', '5');
      numberValidity.value = '3';
      const reportsRangeUnderflow = numberValidity.validity.rangeUnderflow && !numberValidity.validity.rangeOverflow;
      numberValidity.setAttribute('max', '4');
      numberValidity.value = '6';
      const reportsRangeOverflow = numberValidity.validity.rangeOverflow && !numberValidity.validity.rangeUnderflow;
      const valueBaseValidity = document.createElement('input');
      valueBaseValidity.type = 'number';
      valueBaseValidity.setAttribute('value', '0.25');
      valueBaseValidity.setAttribute('step', '0.5');
      valueBaseValidity.value = '0.75';
      const usesValueAttributeAsStepBase = !valueBaseValidity.validity.stepMismatch;
      const tooLongValidity = document.createElement('input');
      tooLongValidity.setAttribute('maxlength', '2');
      tooLongValidity.value = 'long';
      assertGuest(reportsTypeMismatch && reportsPatternMismatch && scriptedShortValueDoesNotMismatch && reportsBadInput && reportsDefaultStepMismatch &&
        anyStepDisablesMismatch && acceptsAlignedDecimalStep && reportsDecimalStepMismatch && invalidStepUsesDefault &&
        usesValueAttributeAsStepBase && reportsRangeUnderflow && reportsRangeOverflow && !tooLongValidity.validity.tooLong,
      'ValidityState reports all supported validation failure flags');
      const replaceWithParent = document.createElement('div');
      const replaceWithTarget = document.createElement('i');
      const replaceWithTail = document.createElement('u');
      const replacementNode = document.createElement('b');
      replaceWithParent.append(replaceWithTarget, replaceWithTail);
      replaceWithTarget.replaceWith('before', replacementNode, 'after');
      assertGuest(replaceWithParent.childNodes.length === 4 &&
        replaceWithParent.childNodes[0].textContent === 'before' &&
        replaceWithParent.childNodes[1] === replacementNode &&
        replaceWithParent.childNodes[2].textContent === 'after' &&
        replaceWithParent.childNodes[3] === replaceWithTail && replaceWithTarget.parentNode === null,
      'Element.replaceWith replaces its target with ordered Text and Node arguments');
      const namedForm = document.createElement('form');
      const namedControl = document.createElement('input');
      namedControl.name = 'js-name';
      namedControl.value = 'Ada';
      namedForm.appendChild(namedControl);
      const namedData = new FormData(namedForm);
      assertGuest(namedControl.name === 'js-name' && namedControl.hasAttribute('name') &&
        namedData.get('js-name') === 'Ada',
      'Element.name reflects the name attribute and supplies the FormData key');
      const namesHost = document.createElement('div');
      const firstNamed = document.createElement('input');
      const wrongCaseNamed = document.createElement('input');
      const secondNamed = document.createElement('button');
      firstNamed.setAttribute('name', 'aurora-js-query-name');
      wrongCaseNamed.setAttribute('name', 'Aurora-js-query-name');
      secondNamed.setAttribute('name', 'aurora-js-query-name');
      namesHost.appendChild(firstNamed);
      namesHost.appendChild(wrongCaseNamed);
      namesHost.appendChild(secondNamed);
      document.body.appendChild(namesHost);
      const namedSnapshot = document.getElementsByName('aurora-js-query-name');
      firstNamed.setAttribute('name', 'changed-query-name');
      const currentNamed = document.getElementsByName('aurora-js-query-name');
      assertGuest(namedSnapshot.length === 2 && namedSnapshot[0] === firstNamed && namedSnapshot[1] === secondNamed &&
        currentNamed.length === 1 && currentNamed[0] === secondNamed,
      'Document.getElementsByName matches exact values in tree order and returns a stable snapshot');
      const formElementsHost = document.createElement('div');
      const formElementsForm = document.createElement('form');
      const formElementsInput = document.createElement('input');
      const formElementsButton = document.createElement('button');
      const formElementsOption = document.createElement('option');
      const externalFormControl = document.createElement('textarea');
      formElementsForm.id = 'js-form-elements';
      externalFormControl.setAttribute('form', 'js-form-elements');
      formElementsForm.appendChild(formElementsInput);
      formElementsForm.appendChild(formElementsOption);
      formElementsForm.appendChild(formElementsButton);
      formElementsHost.appendChild(formElementsForm);
      formElementsHost.appendChild(externalFormControl);
      document.body.appendChild(formElementsHost);
      const formElementsSnapshot = formElementsForm.elements;
      externalFormControl.setAttribute('form', 'other-form');
      const currentFormElements = formElementsForm.elements;
      assertGuest(formElementsSnapshot.length === 3 && formElementsSnapshot[0] === formElementsInput &&
        formElementsSnapshot[1] === formElementsButton && formElementsSnapshot[2] === externalFormControl &&
        currentFormElements.length === 2 && currentFormElements[0] === formElementsInput &&
        currentFormElements[1] === formElementsButton && formElementsHost.elements.length === 0,
      'form.elements snapshots supported controls in tree order and includes associated external controls');
      const typedControl = document.createElement('input');
      const inputTypeDefaultsToText = typedControl.type === 'text';
      typedControl.type = 'email';
      assertGuest(inputTypeDefaultsToText && typedControl.type === 'email' &&
        typedControl.getAttribute('type') === 'email',
      'Element.type reflects the type attribute and its input default');
      const maxLengthControl = document.createElement('input');
      maxLengthControl.setAttribute('maxlength', '3');
      maxLengthControl.value = 'ready';
      const acceptsScriptSetOverlongValue = maxLengthControl.maxLength === 3 && maxLengthControl.checkValidity();
      maxLengthControl.value = 'Ada';
      assertGuest(acceptsScriptSetOverlongValue && maxLengthControl.checkValidity(),
        'script-set values above Element.maxLength remain valid');
      const placeholderInput = document.createElement('input');
      const placeholderTextarea = document.createElement('textarea');
      const emptyPlaceholders = placeholderInput.placeholder === '' && placeholderTextarea.placeholder === '';
      placeholderInput.placeholder = 'Search';
      placeholderTextarea.placeholder = 'Write a note';
      assertGuest(emptyPlaceholders && placeholderInput.placeholder === 'Search' &&
        placeholderInput.getAttribute('placeholder') === 'Search' &&
        placeholderTextarea.placeholder === 'Write a note' &&
        placeholderTextarea.getAttribute('placeholder') === 'Write a note',
      'Element.placeholder reflects the attribute on input and textarea controls');
      const hiddenControl = document.createElement('div');
      const hiddenStartsFalse = !hiddenControl.hidden && !hiddenControl.hasAttribute('hidden');
      hiddenControl.hidden = true;
      const hiddenSetsAttribute = hiddenControl.hidden && hiddenControl.getAttribute('hidden') === '';
      hiddenControl.hidden = false;
      assertGuest(hiddenStartsFalse && hiddenSetsAttribute && !hiddenControl.hidden && !hiddenControl.hasAttribute('hidden'),
        'Element.hidden reflects and mutates its boolean attribute');
      assertGuest(typeof dialog.open === 'boolean' && dialog.open === false,
        'HTMLDialogElement.open is present and initially false');
      assertGuest(typeof dialog.returnValue === 'string' && dialog.returnValue === '',
        'HTMLDialogElement.returnValue is present and initially empty');
      dialog.returnValue = 'manual';
      assertGuest(dialog.returnValue === 'manual', 'HTMLDialogElement.returnValue is writable');
      dialog.returnValue = '';
      dialog.open = true;
      const dialogOpenReflects = dialog.open && dialog.hasAttribute('open');
      dialog.open = false;
      assertGuest(dialogOpenReflects && !dialog.open && !dialog.hasAttribute('open'),
        'HTMLDialogElement.open reflects and mutates its boolean attribute');
      const focusA = document.createElement('button');
      const focusB = document.createElement('button');
      document.body.append(focusA, focusB);
      focusA.focus();
      const focusesFirst = document.activeElement === focusA;
      focusB.focus();
      focusA.blur();
      const unrelatedBlurPreservesFocus = document.activeElement === focusB;
      focusB.blur();
      assertGuest(focusesFirst && unrelatedBlurPreservesFocus && document.activeElement === document.body,
        'Element.focus and blur update the active element without clearing another target');
      svgRoot.appendChild(svgCircle);
      const fragment = document.createDocumentFragment();
      const fragmentWidget = document.createElementNS(null, 'custom-widget');
      fragment.appendChild(svgRoot);
      fragment.appendChild(fragmentWidget);
      const fragmentParent = document.createElement('main');
      const beforeFragment = document.createElement('i');
      const afterFragment = document.createElement('b');
      fragmentParent.appendChild(beforeFragment);
      fragmentParent.appendChild(afterFragment);
      const fragmentObserver = new MutationObserver(() => {});
      fragmentObserver.observe(fragment, { childList: true });
      fragmentObserver.observe(fragmentParent, { childList: true });
      fragmentParent.insertBefore(fragment, afterFragment);
      const fragmentRecords = fragmentObserver.takeRecords();
      assertGuest(fragment.firstChild === null && fragmentParent.childNodes[1] === svgRoot &&
        fragmentParent.childNodes[2] === fragmentWidget,
        'inserting a DocumentFragment moves its children in order and empties it');
      assertGuest(fragmentRecords.length === 2 && fragmentRecords[0].target === fragment &&
        fragmentRecords[0].removedNodes.length === 2 && fragmentRecords[1].target === fragmentParent &&
        fragmentRecords[1].addedNodes.length === 2 && fragmentRecords[1].previousSibling === beforeFragment &&
        fragmentRecords[1].nextSibling === afterFragment,
        'DocumentFragment insertion queues grouped removal and addition records');
      fragmentObserver.disconnect();

      const root = document.createElement('div');
      const leadingEmpty = document.createTextNode('');
      const firstText = document.createTextNode('a');
      const middleEmpty = document.createTextNode('');
      const secondText = document.createTextNode('b');
      const marker = document.createComment('break');
      const thirdText = document.createTextNode('c');
      const fourthText = document.createTextNode('d');
      const nested = document.createElement('span');
      const nestedEmpty = document.createTextNode('');
      const nestedFirst = document.createTextNode('n');
      const nestedSecond = document.createTextNode('m');
      nested.appendChild(nestedEmpty);
      nested.appendChild(nestedFirst);
      nested.appendChild(nestedSecond);
      for (const child of [leadingEmpty, firstText, middleEmpty, secondText, marker, thirdText, fourthText, nested]) {
        root.appendChild(child);
      }
      const normalizerObserver = new MutationObserver(() => {});
      normalizerObserver.observe(root, { childList: true, characterData: true, characterDataOldValue: true, subtree: true });
      root.normalize();
      const normalizeRecords = normalizerObserver.takeRecords();
      assertGuest(root.firstChild === firstText && firstText.data === 'ab', 'normalize preserves and merges the first Text node');
      assertGuest(leadingEmpty.parentNode === null && middleEmpty.parentNode === null && secondText.parentNode === null,
        'normalize removes empty and merged Text nodes');
      assertGuest(firstText.nextSibling === marker && marker.nextSibling === thirdText && thirdText.data === 'cd',
        'normalize keeps Comment boundaries between Text runs');
      assertGuest(fourthText.parentNode === null && nestedEmpty.parentNode === null && nestedSecond.parentNode === null,
        'normalize handles nested and empty Text nodes');
      assertGuest(nested.firstChild === nestedFirst && nestedFirst.data === 'nm' && nestedFirst.nextSibling === null,
        'normalize merges nested Text siblings while preserving identity');
      assertGuest(normalizeRecords.length === 9 && normalizeRecords[0].type === 'childList' &&
        normalizeRecords[0].nextSibling === firstText && normalizeRecords[2].type === 'characterData' &&
        normalizeRecords[2].target === firstText && normalizeRecords[2].oldValue === 'a' &&
        normalizeRecords[3].type === 'childList' && normalizeRecords[3].removedNodes[0] === secondText,
        'normalize queues ordered childList and characterData records');
      normalizerObserver.disconnect();
      const loneText = document.createTextNode('unchanged');
      const loneComment = document.createComment('unchanged');
      loneText.normalize();
      loneComment.normalize();
      assertGuest(loneText.parentNode === null && loneText.data === 'unchanged' &&
        loneComment.parentNode === null && loneComment.data === 'unchanged', 'normalize is a no-op on Text and Comment');

      __normalizeNodeBoundary.normalize();
      assertGuest(!__normalizeNodeBoundary.hasChildNodes(), 'normalize accepts exactly 65,536 descendant nodes');
      const byteBoundaryText = __normalizeByteBoundary.firstChild;
      __normalizeByteBoundary.normalize();
      assertGuest(__normalizeByteBoundary.firstChild === byteBoundaryText, 'normalize accepts exactly 5 MiB of Text data');
      const nodeOverflowFirst = __normalizeNodeOverflow.firstChild;
      const nodeOverflowLast = __normalizeNodeOverflow.lastChild;
      let nodeOverflowRejected = false;
      try { __normalizeNodeOverflow.normalize(); } catch (error) { nodeOverflowRejected = String(error.message).includes('65536-node traversal limit'); }
      assertGuest(nodeOverflowRejected && __normalizeNodeOverflow.firstChild === nodeOverflowFirst &&
        __normalizeNodeOverflow.lastChild === nodeOverflowLast && nodeOverflowFirst.data === '',
        'node-count overflow is rejected atomically');
      const byteOverflowFirst = __normalizeByteOverflow.firstChild;
      const byteOverflowSecond = byteOverflowFirst.nextSibling;
      const byteOverflowLast = __normalizeByteOverflow.lastChild;
      let byteOverflowRejected = false;
      try { __normalizeByteOverflow.normalize(); } catch (error) { byteOverflowRejected = String(error.message).includes('byte text limit'); }
      assertGuest(byteOverflowRejected && __normalizeByteOverflow.firstChild === byteOverflowFirst &&
        byteOverflowFirst.nextSibling === byteOverflowSecond && byteOverflowSecond.nextSibling === byteOverflowLast &&
        byteOverflowFirst.data === 'left' && byteOverflowSecond.data === 'right',
        'Text-byte overflow is rejected before merging earlier siblings');

      const equalityLeft = document.createElement('article');
      const equalityRight = document.createElement('article');
      equalityLeft.setAttribute('data-z', 'last');
      equalityLeft.setAttribute('data-a', 'first');
      equalityRight.setAttribute('data-a', 'first');
      equalityRight.setAttribute('data-z', 'last');
      const equalityLeftNested = document.createElement('span');
      const equalityRightNested = document.createElement('span');
      equalityLeftNested.appendChild(document.createTextNode('same'));
      equalityLeftNested.appendChild(document.createComment('mark'));
      equalityRightNested.appendChild(document.createTextNode('same'));
      equalityRightNested.appendChild(document.createComment('mark'));
      equalityLeft.appendChild(equalityLeftNested);
      equalityRight.appendChild(equalityRightNested);
      assertGuest(equalityLeft !== equalityRight && equalityLeft.isEqualNode(equalityRight),
        'isEqualNode compares nested structure and unordered attributes');
      equalityRightNested.lastChild.data = 'different';
      assertGuest(!equalityLeft.isEqualNode(equalityRight), 'nested Comment data differences are detected');
      equalityRightNested.lastChild.data = 'mark';
      equalityRightNested.firstChild.data = 'different';
      assertGuest(!equalityLeft.isEqualNode(equalityRight), 'nested Text data differences are detected');
      equalityRightNested.firstChild.data = 'same';
      equalityRight.setAttribute('data-z', 'changed');
      assertGuest(!equalityLeft.isEqualNode(equalityRight), 'attribute value differences are detected');
      equalityRight.setAttribute('data-z', 'last');
      assertGuest(!equalityLeft.isEqualNode(null), 'isEqualNode(null) is false');
      assertGuest(__equalityAttributePrefixLeft.isEqualNode(__equalityAttributePrefixRight),
        'attribute prefixes are ignored when namespace and local name match');
      assertGuest(!__equalityAttributePrefixLeft.isEqualNode(__equalityAttributeNamespaceMismatch),
        'attribute namespace differences are detected');
      assertGuest(__equalityDuplicateAttributesLeft.isEqualNode(__equalityDuplicateAttributesRight),
        'attribute equality compares duplicate namespace/local-name values as a multiset');
      const sameText = document.createTextNode('text');
      const otherText = document.createTextNode('text');
      const differentText = document.createTextNode('other');
      const sameComment = document.createComment('text');
      assertGuest(sameText.isEqualNode(otherText) && !sameText.isEqualNode(differentText),
        'Text data equality is checked');
      assertGuest(!sameText.isEqualNode(sameComment), 'different node types are unequal');
      assertGuest(__equalityNodeBoundaryLeft.isEqualNode(__equalityNodeBoundaryRight),
        'exactly 65,536 nodes are accepted');
      assertGuest(__equalityByteBoundaryLeft.isEqualNode(__equalityByteBoundaryRight),
        'exactly 5 MiB of compared UTF-8 strings are accepted');
      let nodeEqualityOverflowRejected = false;
      try { __equalityNodeOverflow.isEqualNode(document.createElement('div')); }
      catch (error) { nodeEqualityOverflowRejected = String(error.message).includes('item work limit'); }
      assertGuest(nodeEqualityOverflowRejected, '65,537 nodes exceed the equality work budget');
      let attributeEqualityOverflowRejected = false;
      try { __equalityAttributeOverflow.isEqualNode(document.createElement('div')); }
      catch (error) { attributeEqualityOverflowRejected = String(error.message).includes('item work limit'); }
      assertGuest(attributeEqualityOverflowRejected, 'attributes count toward the equality work budget');
      let byteEqualityOverflowRejected = false;
      try { __equalityByteOverflow.isEqualNode(document.createTextNode('')); }
      catch (error) { byteEqualityOverflowRejected = String(error.message).includes('UTF-8 string limit'); }
      assertGuest(byteEqualityOverflowRejected, 'more than 5 MiB of compared strings are rejected');

      const cloneSource = document.createElement('div');
      cloneSource.setAttribute('data-root', 'before');
      cloneSource.style.setProperty('color', 'red');
      const cloneSourceChild = document.createElement('span');
      cloneSourceChild.setAttribute('data-child', 'original');
      cloneSourceChild.appendChild(document.createTextNode('nested text'));
      cloneSource.appendChild(cloneSourceChild);
      let clonedListenerCalls = 0;
      cloneSource.addEventListener('clone-test', () => clonedListenerCalls++);
      const cloneObserver = new MutationObserver(() => {});
      cloneObserver.observe(cloneSource, {
        attributes: true, childList: true, characterData: true, subtree: true,
      });
      const shallowClone = cloneSource.cloneNode();
      assertGuest(shallowClone !== cloneSource && shallowClone.getAttribute('data-root') === 'before' &&
        shallowClone.firstChild === null, 'cloneNode() is shallow by default');
      const deepClone = cloneSource.cloneNode(true);
      assertGuest(deepClone !== cloneSource && deepClone.firstChild !== cloneSourceChild &&
        deepClone.firstChild.firstChild !== cloneSourceChild.firstChild &&
        deepClone.firstChild.firstChild.data === 'nested text', 'deep clone preserves structure with new identities');
      assertGuest(deepClone.ownerDocument === document && deepClone.firstChild.ownerDocument === document,
        'Element and descendants retain their original ownerDocument');
      deepClone.setAttribute('data-root', 'copy');
      deepClone.firstChild.setAttribute('data-child', 'copy');
      deepClone.firstChild.firstChild.data = 'clone text';
      deepClone.style.setProperty('color', 'blue');
      deepClone.dispatchEvent(new Event('clone-test'));
      assertGuest(cloneSource.getAttribute('data-root') === 'before' && cloneSourceChild.getAttribute('data-child') === 'original' &&
        cloneSourceChild.firstChild.data === 'nested text' && cloneSource.style.getPropertyValue('color') === 'red' &&
        clonedListenerCalls === 0, 'clone mutations are independent and listeners are not copied');
      assertGuest(cloneObserver.takeRecords().length === 0, 'cloning does not queue mutation records');
      cloneObserver.disconnect();

      const clonedText = __cloneTextFixture.cloneNode();
      const clonedComment = __cloneCommentFixture.cloneNode();
      const clonedFragment = __cloneFragmentFixture.cloneNode(true);
      const clonedDoctype = __cloneDoctypeFixture.cloneNode();
      const detachedCreatedText = document.createTextNode('detached text');
      const detachedCreatedComment = document.createComment('detached comment');
      const detachedCreatedTextClone = detachedCreatedText.cloneNode();
      const detachedCreatedCommentClone = detachedCreatedComment.cloneNode();
      assertGuest(detachedCreatedText.ownerDocument === document && detachedCreatedTextClone.ownerDocument === document &&
        detachedCreatedComment.ownerDocument === document && detachedCreatedCommentClone.ownerDocument === document,
        'detached CharacterData nodes and their clones retain the creating Document');
      assertGuest(clonedText !== __cloneTextFixture && clonedText.nodeType === 3 && clonedText.data === 'text source' &&
        clonedText.ownerDocument === document, 'Text clone preserves data and ownerDocument');
      assertGuest(clonedComment !== __cloneCommentFixture && clonedComment.nodeType === 8 &&
        clonedComment.data === 'comment source' && clonedComment.ownerDocument === document,
        'Comment clone preserves data and ownerDocument');
      assertGuest(__cloneFragmentFixture.ownerDocument === document && clonedFragment.ownerDocument === document &&
        clonedFragment.firstChild.ownerDocument === document,
        'detached and cloned DocumentFragment trees retain the owner Document');
      assertGuest(clonedFragment !== __cloneFragmentFixture && clonedFragment.firstChild !== __cloneFragmentFixture.firstChild &&
        clonedFragment.firstChild.data === 'fragment text', 'DocumentFragment deep clone is independent');
      clonedFragment.firstChild.data = 'changed fragment copy';
      assertGuest(__cloneFragmentFixture.firstChild.data === 'fragment text', 'DocumentFragment clone data is independent');
      assertGuest(clonedDoctype !== __cloneDoctypeFixture && clonedDoctype.nodeType === 10 &&
        clonedDoctype.ownerDocument === document && clonedDoctype.isEqualNode(__cloneDoctypeFixture),
        'DocumentType clone preserves modeled data and ownerDocument');

      const shallowDocument = __cloneDocumentFixture.cloneNode();
      const deepDocument = __cloneDocumentFixture.cloneNode(true);
      assertGuest(document.ownerDocument === null && __cloneDocumentFixture.ownerDocument === null &&
        shallowDocument.ownerDocument === null && deepDocument.ownerDocument === null,
        'source and cloned Documents expose null ownerDocument');
      assertGuest(shallowDocument.nodeType === 9 && !shallowDocument.hasChildNodes() &&
        shallowDocument.documentElement === null && shallowDocument.head === null && shallowDocument.body === null,
        'shallow Document clone has no copied child pointers');
      assertGuest(deepDocument !== __cloneDocumentFixture && deepDocument.documentElement !== __cloneDocumentFixture.documentElement &&
        deepDocument.head.parentNode === deepDocument.documentElement && deepDocument.body.parentNode === deepDocument.documentElement &&
        deepDocument.documentElement.ownerDocument === deepDocument && deepDocument.doctype.ownerDocument === deepDocument,
        'deep Document clone remaps documentElement, head, body, doctype, and ownerDocument');
      assertGuest(deepDocument.title === 'cloned document title' && deepDocument.readyState === 'complete' &&
        deepDocument.compatMode === 'BackCompat', 'Document clone preserves modeled document state');

      globalThis.__cloneCacheResult = __cloneCacheFixture.cloneNode();
      assertGuest(__cloneCacheResult.value === 'live value' && !__cloneCacheResult.checked && __cloneCacheResult.disabled &&
        __cloneCacheResult.style.getPropertyValue('color') === 'red', 'Element clone retains form and style state');
      __cloneCacheResult.style.setProperty('color', 'blue');
      __cloneCacheResult.value = 'changed copy';
      assertGuest(__cloneCacheFixture.style.getPropertyValue('color') === 'red' &&
        __cloneCacheFixture.value === 'live value', 'cloned style and form state are independent');

      const nodeBoundaryClone = __equalityNodeBoundaryLeft.cloneNode(true);
      assertGuest(nodeBoundaryClone.hasChildNodes() &&
        nodeBoundaryClone.firstChild !== __equalityNodeBoundaryLeft.firstChild,
        'exactly 65,536 cloned nodes are accepted');
      const firstNodeOverflow = __equalityNodeOverflow.firstChild;
      const lastNodeOverflow = __equalityNodeOverflow.lastChild;
      let nodeCloneOverflowRejected = false;
      try { __equalityNodeOverflow.cloneNode(true); }
      catch (error) { nodeCloneOverflowRejected = String(error.message).includes('item work limit'); }
      assertGuest(nodeCloneOverflowRejected && __equalityNodeOverflow.firstChild === firstNodeOverflow &&
        __equalityNodeOverflow.lastChild === lastNodeOverflow, 'node overflow is rejected before copying');
      assertGuest(!__equalityNodeOverflow.cloneNode().hasChildNodes(), 'shallow clone skips over-limit descendants');
      let attributeCloneOverflowRejected = false;
      try { __equalityAttributeOverflow.cloneNode(); }
      catch (error) { attributeCloneOverflowRejected = String(error.message).includes('item work limit'); }
      assertGuest(attributeCloneOverflowRejected, 'attributes count toward the clone work budget');
      let classCloneOverflowRejected = false;
      try { __cloneClassOverflowFixture.cloneNode(); }
      catch (error) { classCloneOverflowRejected = String(error.message).includes('item work limit'); }
      assertGuest(classCloneOverflowRejected, 'class tokens count toward the clone work budget');
      let styleCloneOverflowRejected = false;
      try { __cloneStyleOverflowFixture.cloneNode(); }
      catch (error) { styleCloneOverflowRejected = String(error.message).includes('item work limit'); }
      assertGuest(styleCloneOverflowRejected, 'style entries count toward the clone work budget before listing them');
      assertGuest(__cloneByteBoundaryFixture.cloneNode().data.length === 5 * 1024 * 1024,
        'exactly 5 MiB of clone data is accepted');
      let byteCloneOverflowRejected = false;
      try { __cloneByteOverflowText.cloneNode(); }
      catch (error) { byteCloneOverflowRejected = String(error.message).includes('UTF-8 clone data limit'); }
      assertGuest(byteCloneOverflowRejected, 'more than 5 MiB of clone data is rejected');
      assertGuest(!__cloneByteOverflowParent.cloneNode().hasChildNodes(),
        'shallow clone omits over-limit descendant data');
      let deepByteCloneOverflowRejected = false;
      try { __cloneByteOverflowParent.cloneNode(true); }
      catch (error) { deepByteCloneOverflowRejected = String(error.message).includes('UTF-8 clone data limit'); }
      assertGuest(deepByteCloneOverflowRejected, 'deep clone preflights descendant data before copying');

      assertGuest('children' in document, 'Document.children is present');
      assertGuest('children' in element, 'Element.children is present');
      assertGuest(!('children' in textNode), 'TextNode.children is absent');
      assertGuest(typeof element.remove === 'function', 'Element.remove is present');
      assertGuest(!('remove' in document), 'Document.remove is absent');
      for (const [name, declared] of Object.entries(expected)) {
        const candidates = surfaces[name] ?? [];
        if (candidates.length === 0) {
          missing.push(name + ' (no QuickJS sample)');
          continue;
        }
        for (const member of declared.attributes) {
          if (!candidates.some(candidate => member in candidate)) missing.push(name + '.' + member + ' attribute');
        }
        for (const member of declared.operations) {
          if (!candidates.some(candidate => typeof candidate[member] === 'function')) missing.push(name + '.' + member + ' operation');
        }
      }
      observer.disconnect();
      return JSON.stringify(missing);
    })()`;
    const guestResult = engine.scriptRuntime.evalScript(source, 'web-idl-surface-check.js');
    if (typeof guestResult !== 'string') {
      const errors = engine.consoleEntries
        .filter(entry => entry.level === 'error')
        .slice(-5)
        .map(entry => entry.parts.map(String).join(' '));
      return JSON.stringify(errors.length ? errors : ['QuickJS API probe did not return a string']);
    }
    const missing = JSON.parse(guestResult);
    const context = engine.scriptRuntime.ctx;
    const global = context.global;
    const cloneHandle = context.getProp(global, '__cloneCacheResult');
    try {
      const clonedCacheNode = engine.scriptRuntime.nodeFromWrapper(cloneHandle);
      if (clonedCacheNode?._engine !== null || clonedCacheNode?._listeners !== null ||
          clonedCacheNode?._computedStyle !== undefined || clonedCacheNode?._boxes !== undefined) {
        missing.push('cloneNode omits engine, listener, and layout caches');
      }
    } finally {
      cloneHandle.dispose();
      global.dispose();
    }
    return JSON.stringify(missing);
  }, expected);

  assert.equal(actual, '[]', `QuickJS is missing AURORA_WEB_IDL members: ${String(actual)}`);
  console.log('QuickJS exposes AURORA_WEB_IDL members on representative guest wrappers');
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
