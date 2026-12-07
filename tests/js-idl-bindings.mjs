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
