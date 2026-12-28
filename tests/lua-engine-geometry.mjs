import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${BASE}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    await engine.loadDocument(`<!doctype html><html><body>
      <main id="host" style="width:320px;column-count:2;column-gap:24px;height:72px;column-fill:auto">
        <div id="block" style="width:48px;height:180px;background:#246"></div>
        <span id="inline">one two three four five six seven eight nine ten eleven twelve</span>
      </main>
      <script>
        const encode = (rects) => Array.from(rects, r => [r.x,r.y,r.width,r.height].join(',')).join(';');
        document.getElementById('block').setAttribute('data-js-block', encode(document.getElementById('block').getClientRects()));
        document.getElementById('inline').setAttribute('data-js-inline', encode(document.getElementById('inline').getClientRects()));
        const b = document.getElementById('block').getBoundingClientRect();
        document.getElementById('block').setAttribute('data-js-union', [b.x,b.y,b.width,b.height].join(','));
      </script>
      <script type="text/lua">
        local function encode(rects)
          local parts = {}
          for i, r in ipairs(rects) do
            parts[i] = tostring(r.x) .. "," .. tostring(r.y) .. "," .. tostring(r.width) .. "," .. tostring(r.height)
          end
          return table.concat(parts, ";")
        end
        local block = document:getElementById("block")
        local inline = document:getElementById("inline")
        block:setAttribute("data-lua-block", encode(block:getClientRects()))
        inline:setAttribute("data-lua-inline", encode(inline:getClientRects()))
        local b = block:getBoundingClientRect()
        block:setAttribute("data-lua-union", table.concat({tostring(b.x), tostring(b.y), tostring(b.width), tostring(b.height)}, ","))
        block:setAttribute("data-lua-ran", "yes")
      </script>
    </body></html>`, 'https://aurora.test/lua-geometry.html');
    const block = engine.document.getElementById('block');
    const inline = engine.document.getElementById('inline');
    return {
      luaRan: block.getAttribute('data-lua-ran'),
      jsBlock: block.getAttribute('data-js-block'),
      luaBlock: block.getAttribute('data-lua-block'),
      jsInline: inline.getAttribute('data-js-inline'),
      luaInline: inline.getAttribute('data-lua-inline'),
      jsUnion: block.getAttribute('data-js-union'),
      luaUnion: block.getAttribute('data-lua-union'),
      hasQuickJS: engine.scriptRuntime !== null,
      hasLua: engine.luaRuntime !== null,
      errors: engine.consoleEntries.filter(entry => entry.level === 'error').map(entry => entry.parts.map(String).join(' ')),
    };
  });

  assert.equal(result.luaRan, 'yes', 'Lua script must execute through RenderEngine.loadDocument');
  assert.ok(result.jsBlock, `QuickJS block geometry must be observable: ${JSON.stringify(result)}`);
  assert.ok(result.jsInline, `QuickJS inline geometry must be observable: ${JSON.stringify(result)}`);
  assert.ok(result.luaBlock, `Lua block geometry must be observable: ${JSON.stringify(result)}`);
  assert.ok(result.luaInline, `Lua inline geometry must be observable: ${JSON.stringify(result)}`);
  assert.equal(result.luaBlock, result.jsBlock, 'Lua and QuickJS must return the same ordered block rectangles');
  assert.equal(result.luaInline, result.jsInline, 'Lua and QuickJS must return the same ordered inline rectangles');
  assert.equal(result.luaUnion, result.jsUnion, 'Lua and QuickJS must return the same bounding union');
  console.log('PASS real Lua and QuickJS document geometry parity');
} finally {
  await browser.close();
}
