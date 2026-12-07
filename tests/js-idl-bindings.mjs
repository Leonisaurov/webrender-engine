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
    setQuickGlobal('__normalizeNodeBoundary', nodeBoundary);
    setQuickGlobal('__normalizeNodeOverflow', nodeOverflow);
    setQuickGlobal('__normalizeByteBoundary', byteBoundary);
    setQuickGlobal('__normalizeByteOverflow', byteOverflow);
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
