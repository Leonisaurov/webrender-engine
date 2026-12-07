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
    for (const operation of iface.operations) operations.add(operation.name);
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
    const source = `(() => {
      const element = document.createElement('div');
      const input = document.createElement('input');
      const scriptElement = document.createElement('script');
      const textNode = document.createTextNode('text');
      const recordTarget = document.createElement('div');
      const observer = new MutationObserver(() => {});
      observer.observe(recordTarget, { attributes: true, attributeOldValue: true });
      recordTarget.setAttribute('data-idl-check', 'yes');
      const record = observer.takeRecords()[0];
      if (!record) return JSON.stringify(['MutationRecord (no QuickJS sample)']);
      const event = new Event('idl-check');
      const keyboardEvent = new KeyboardEvent('keydown', { key: 'x' });
      const mouseEvent = new MouseEvent('click', { clientX: 1, clientY: 2 });
      const surfaces = {
        EventTarget: [window],
        Node: [element],
        Document: [document],
        Element: [element, input, scriptElement],
        DOMTokenList: [element.classList],
        CSSStyleDeclaration: [element.style],
        Storage: [localStorage],
        Location: [location],
        URL: [new URL('https://aurora.test/path?x=1#h')],
        URLSearchParams: [new URLSearchParams('x=1')],
        FormData: [new FormData()],
        Event: [event, keyboardEvent, mouseEvent],
        MutationObserver: [observer],
        MutationRecord: [record],
        Window: [window],
        Console: [console],
      };
      const expected = ${JSON.stringify(members)};
      const missing = [];
      const assertGuest = (condition, message) => { if (!condition) missing.push(message); };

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
    return engine.scriptRuntime.evalScript(source, 'web-idl-surface-check.js');
  }, expected);

  assert.equal(actual, '[]', `QuickJS is missing AURORA_WEB_IDL members: ${String(actual)}`);
  console.log('QuickJS exposes AURORA_WEB_IDL members on representative guest wrappers');
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
