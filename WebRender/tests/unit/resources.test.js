import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument } from '../../src/engine/dom.js';
import { ResourceManager } from '../../src/engine/resources.js';

test('ResourceManager solo descarga enlaces stylesheet', async () => {
  const previousLocation = globalThis.location;
  globalThis.location = { href: 'http://localhost/target.html', origin: 'http://localhost' };
  try {
    const document = parseDocument('<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/assets/site.css">');
    const resources = new ResourceManager('http://localhost/target.html');
    const fetched = [];
    resources.fetchText = async (url) => { fetched.push(url); return 'body { color: red; }'; };
    const sheets = [];
    await resources.loadStylesheets({ addStylesheet(element, css) { sheets.push([element.getAttribute('href'), css]); } }, [...document.querySelectorAll('link')]);
    assert.deepEqual(fetched, ['/assets/site.css']);
    assert.equal(sheets.length, 1);
  } finally {
    if (previousLocation === undefined) delete globalThis.location;
    else globalThis.location = previousLocation;
  }
});
