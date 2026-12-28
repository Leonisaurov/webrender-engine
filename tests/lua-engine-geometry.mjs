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
      <main id="host" style="width:320px;column-count:2;column-gap:24px;column-height:72px;column-wrap:wrap;column-fill:auto;height:180px">
        <div id="block" style="width:48px;height:180px;background:#246"></div>
        <span id="inline">one two three four five six seven eight nine ten eleven twelve</span>
      </main>
      <div id="snapshot-target" style="width:36px;height:36px"></div>
      <div id="hidden-target" style="display:none;width:30px;height:20px"></div>
      <div id="transform-parent" style="position:absolute;left:28px;top:32px;width:120px;height:80px;transform:translate(12px,8px)">
        <div id="transform-target" style="position:absolute;left:5px;top:6px;width:20px;height:14px;transform:scale(1.5);transform-origin:0 0"></div>
      </div>
      <div id="perspective-parent" style="position:absolute;left:360px;top:180px;width:100px;height:80px;perspective:420px;transform-style:flat">
        <div id="perspective-target" style="position:absolute;left:8px;top:12px;width:40px;height:30px;transform:rotateY(25deg) translateZ(20px);transform-origin:center"></div>
      </div>
      <div id="fixed-containing-parent" style="position:absolute;left:420px;top:250px;width:120px;height:80px;transform:translate(8px,6px)">
        <div id="fixed-contained" style="position:fixed;left:10px;top:12px;width:24px;height:18px"></div>
      </div>
      <div id="scrollport" style="position:absolute;left:80px;top:120px;width:60px;height:40px;overflow:auto">
        <div style="position:relative;width:200px;height:140px">
          <div id="scroll-target" style="position:absolute;left:100px;top:80px;width:20px;height:16px"></div>
        </div>
      </div>
      <div id="fixed-target" style="position:fixed;left:130px;top:70px;width:32px;height:18px"></div>
      <div id="clipport" style="position:absolute;left:230px;top:120px;width:40px;height:30px;overflow:hidden">
        <div id="clip-target" style="position:absolute;left:30px;top:20px;width:30px;height:20px"></div>
      </div>
      <div id="scroll-spacer" style="height:900px"></div>
      <script>
        const encode = (rects) => Array.from(rects, r => [r.x,r.y,r.width,r.height].join(',')).join(';');
        document.getElementById('block').setAttribute('data-js-block', encode(document.getElementById('block').getClientRects()));
        document.getElementById('inline').setAttribute('data-js-inline', encode(document.getElementById('inline').getClientRects()));
        const block = document.getElementById('block');
        const exchange = document.createElement('div');
        exchange.id = 'cross-runtime';
        exchange.style.width = '30px';
        exchange.style.height = '20px';
        document.body.appendChild(exchange);
        exchange.setAttribute('data-js-ready', 'yes');
        const hidden = document.getElementById('hidden-target');
        hidden.setAttribute('data-js-hidden-empty', hidden.getClientRects().length === 0 ? 'yes' : 'no');
        const detached = document.createElement('div');
        block.setAttribute('data-js-detached-empty', detached.getClientRects().length === 0 ? 'yes' : 'no');
        const b = block.getBoundingClientRect();
        document.getElementById('block').setAttribute('data-js-union', [b.x,b.y,b.width,b.height].join(','));
        const snapshotTarget = document.getElementById('snapshot-target');
        const snapshot = snapshotTarget.getBoundingClientRect();
        const snapshotX = snapshot.x;
        try { snapshot.x = snapshotX + 1000; } catch {}
        snapshotTarget.style.height = '40px';
        block.setAttribute('data-js-snapshot', snapshot.x === snapshotX ? 'stable' : 'mutable');
        const empty = document.createElement('div').getBoundingClientRect();
        block.setAttribute('data-js-empty', [empty.x,empty.y,empty.width,empty.height].join(','));
        block.setAttribute('data-js-centers', Array.from(block.getClientRects(), r => {
          const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return target && target.id;
        }).join(','));
        const identify = element => element && (element.id || element.tagName.toLowerCase());
        block.setAttribute('data-js-stacks', Array.from(block.getClientRects(), r =>
          Array.from(document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2), identify).join('>')).join('|'));
        const hostRect = document.getElementById('host').getBoundingClientRect();
        const gapX = hostRect.x + (hostRect.width - 24) / 2 + 12;
        const gapY = hostRect.y + 36;
        block.setAttribute('data-js-gap', identify(document.elementFromPoint(gapX, gapY)) || '');
        block.setAttribute('data-js-gap-stack', Array.from(document.elementsFromPoint(gapX, gapY), identify).join('>'));
        const formatRect = rect => [rect.x, rect.y, rect.width, rect.height].join(',');
        const transformed = document.getElementById('transform-target');
        transformed.setAttribute('data-js-transform', formatRect(transformed.getBoundingClientRect()));
        const perspectiveTarget = document.getElementById('perspective-target');
        perspectiveTarget.setAttribute('data-js-perspective', formatRect(perspectiveTarget.getBoundingClientRect()));
        const fixedContained = document.getElementById('fixed-contained');
        fixedContained.setAttribute('data-js-fixed-contained-before', formatRect(fixedContained.getBoundingClientRect()));
        const scrollport = document.getElementById('scrollport');
        scrollport.scrollLeft = 35;
        scrollport.scrollTop = 45;
        const scrollTarget = document.getElementById('scroll-target');
        scrollTarget.setAttribute('data-js-nested-scroll', formatRect(scrollTarget.getBoundingClientRect()));
        const clipped = document.getElementById('clip-target');
        clipped.setAttribute('data-js-clip-geometry', formatRect(clipped.getBoundingClientRect()));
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
        local function formatRect(rect)
          return table.concat({tostring(rect.x), tostring(rect.y), tostring(rect.width), tostring(rect.height)}, ",")
        end
        local transformed = document:getElementById("transform-target")
        transformed:setAttribute("data-lua-transform", formatRect(transformed:getBoundingClientRect()))
        local perspectiveTarget = document:getElementById("perspective-target")
        perspectiveTarget:setAttribute("data-lua-perspective", formatRect(perspectiveTarget:getBoundingClientRect()))
        local fixedContained = document:getElementById("fixed-contained")
        fixedContained:setAttribute("data-lua-fixed-contained-before", formatRect(fixedContained:getBoundingClientRect()))
        local scrollport = document:getElementById("scrollport")
        assert(scrollport.scrollLeft == 35 and scrollport.scrollTop == 45,
          "Lua observes nested scrolling state set by QuickJS")
        local scrollTarget = document:getElementById("scroll-target")
        scrollTarget:setAttribute("data-lua-nested-scroll", formatRect(scrollTarget:getBoundingClientRect()))
        local clipped = document:getElementById("clip-target")
        clipped:setAttribute("data-lua-clip-geometry", formatRect(clipped:getBoundingClientRect()))
        local exchange = document:getElementById("cross-runtime")
        local exchangeRect = exchange:getBoundingClientRect()
        assert(exchange:getAttribute("data-js-ready") == "yes" and exchangeRect.width == 30,
          "Lua observes the JavaScript-created node, attribute, and geometry")
        exchange.style.width = "44px"
        exchange:setAttribute("data-lua-ready", "yes")
        local inserted = document:createElement("div")
        inserted.id = "lua-inserted-child"
        inserted.style.width = "12px"
        inserted.style.height = "9px"
        exchange:appendChild(inserted)
        assert(inserted:getBoundingClientRect().width == 12, "Lua insertion has shared-engine geometry")
        exchange:removeChild(inserted)
        local removedRects = inserted:getClientRects()
        local removedBounds = inserted:getBoundingClientRect()
        assert(#removedRects == 0 and removedBounds.width == 0 and removedBounds.height == 0,
          "removed Lua node geometry: connected=" .. tostring(inserted.isConnected)
          .. " parent=" .. tostring(inserted.parentNode ~= nil) .. " rects=" .. tostring(#removedRects)
          .. " bounds=" .. tostring(removedBounds.width) .. "x" .. tostring(removedBounds.height))
        exchange:setAttribute("data-lua-insert-remove", "yes")
        local hidden = document:getElementById("hidden-target")
        local hiddenRects = hidden:getClientRects()
        assert(#hiddenRects == 0, "display:none has no client rectangles in Lua")
        local detached = document:createElement("div")
        local detachedRects = detached:getClientRects()
        assert(#detachedRects == 0, "detached nodes have no client rectangles in Lua")
        block:setAttribute("data-lua-block", encode(block:getClientRects()))
        inline:setAttribute("data-lua-inline", encode(inline:getClientRects()))
        local b = block:getBoundingClientRect()
        block:setAttribute("data-lua-union", table.concat({tostring(b.x), tostring(b.y), tostring(b.width), tostring(b.height)}, ","))
        local snapshotTarget = document:getElementById("snapshot-target")
        local snapshot = snapshotTarget:getBoundingClientRect()
        local snapshotX = snapshot.x
        local assigned = pcall(function() snapshot.x = snapshotX + 1000 end)
        snapshotTarget.style.height = "44px"
        block:setAttribute("data-lua-snapshot", snapshot.x == snapshotX and (not assigned and "readonly-stable" or "stable") or "mutable")
        local empty = document:createElement("div"):getBoundingClientRect()
        block:setAttribute("data-lua-empty", table.concat({tostring(empty.x), tostring(empty.y), tostring(empty.width), tostring(empty.height)}, ","))
        local centers = {}
        for index, rect in ipairs(block:getClientRects()) do
          local target = document:elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          centers[index] = target and target.id or ""
        end
        block:setAttribute("data-lua-centers", table.concat(centers, ","))
        local stacks = {}
        for index, rect in ipairs(block:getClientRects()) do
          local hits = {}
          for hitIndex, hit in ipairs(document:elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) do
            hits[hitIndex] = (hit.id ~= "" and hit.id or string.lower(hit.tagName))
          end
          stacks[index] = table.concat(hits, ">")
        end
        block:setAttribute("data-lua-stacks", table.concat(stacks, "|"))
        local hostRect = document:getElementById("host"):getBoundingClientRect()
        local gapX, gapY = hostRect.x + (hostRect.width - 24) / 2 + 12, hostRect.y + 36
        local gap = document:elementFromPoint(gapX, gapY)
        block:setAttribute("data-lua-gap", gap and gap.id or "")
        local gapHits = {}
        for index, hit in ipairs(document:elementsFromPoint(gapX, gapY)) do
          gapHits[index] = (hit.id ~= "" and hit.id or string.lower(hit.tagName))
        end
        block:setAttribute("data-lua-gap-stack", table.concat(gapHits, ">"))
        block:setAttribute("data-lua-ran", "yes")
      </script>
      <script>
        const exchangeAfterLua = document.getElementById('cross-runtime');
        const rectAfterLua = exchangeAfterLua.getBoundingClientRect();
        exchangeAfterLua.setAttribute('data-js-observed-lua',
          exchangeAfterLua.getAttribute('data-lua-ready') === 'yes' && rectAfterLua.width === 44 ? 'yes' : 'no');
        exchangeAfterLua.setAttribute('data-js-observed-lua-insert-remove',
          exchangeAfterLua.getAttribute('data-lua-insert-remove') === 'yes' &&
          document.getElementById('lua-inserted-child') === null ? 'yes' : 'no');
      </script>
      <script>
        window.scrollTo(0, 50);
        const fixedAfterRootScroll = document.getElementById('fixed-target').getBoundingClientRect();
        document.getElementById('fixed-target').setAttribute('data-js-fixed-root-scroll',
          [fixedAfterRootScroll.x, fixedAfterRootScroll.y, fixedAfterRootScroll.width, fixedAfterRootScroll.height].join(','));
        const fixedContainedAfterScroll = document.getElementById('fixed-contained').getBoundingClientRect();
        document.getElementById('fixed-contained').setAttribute('data-js-fixed-contained-after',
          [fixedContainedAfterScroll.x, fixedContainedAfterScroll.y, fixedContainedAfterScroll.width, fixedContainedAfterScroll.height].join(','));
      </script>
      <script type="text/lua">
        local fixed = document:getElementById("fixed-target")
        local rect = fixed:getBoundingClientRect()
        fixed:setAttribute("data-lua-fixed-root-scroll",
          table.concat({tostring(rect.x), tostring(rect.y), tostring(rect.width), tostring(rect.height)}, ","))
        local contained = document:getElementById("fixed-contained")
        local containedRect = contained:getBoundingClientRect()
        contained:setAttribute("data-lua-fixed-contained-after",
          table.concat({tostring(containedRect.x), tostring(containedRect.y), tostring(containedRect.width), tostring(containedRect.height)}, ","))
      </script>
      <script>
        const fixedFinal = document.getElementById('fixed-target');
        const fixedRectFinal = fixedFinal.getBoundingClientRect();
        fixedFinal.setAttribute('data-js-observed-lua-fixed',
          fixedFinal.getAttribute('data-js-fixed-root-scroll') === fixedFinal.getAttribute('data-lua-fixed-root-scroll') &&
          Math.abs(fixedRectFinal.y - 70) < 0.01 ? 'yes' : 'no');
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
      jsSnapshot: block.getAttribute('data-js-snapshot'),
      luaSnapshot: block.getAttribute('data-lua-snapshot'),
      jsEmpty: block.getAttribute('data-js-empty'),
      luaEmpty: block.getAttribute('data-lua-empty'),
      jsCenters: block.getAttribute('data-js-centers'),
      luaCenters: block.getAttribute('data-lua-centers'),
      jsStacks: block.getAttribute('data-js-stacks'),
      luaStacks: block.getAttribute('data-lua-stacks'),
      jsGap: block.getAttribute('data-js-gap'),
      luaGap: block.getAttribute('data-lua-gap'),
      jsGapStack: block.getAttribute('data-js-gap-stack'),
      luaGapStack: block.getAttribute('data-lua-gap-stack'),
      hasQuickJS: engine.scriptRuntime !== null,
      hasLua: engine.luaRuntime !== null,
      jsObservedLua: engine.document.getElementById('cross-runtime')?.getAttribute('data-js-observed-lua'),
      jsObservedLuaInsertRemove: engine.document.getElementById('cross-runtime')?.getAttribute('data-js-observed-lua-insert-remove'),
      jsHiddenEmpty: engine.document.getElementById('hidden-target')?.getAttribute('data-js-hidden-empty'),
      jsDetachedEmpty: block.getAttribute('data-js-detached-empty'),
      jsTransform: engine.document.getElementById('transform-target')?.getAttribute('data-js-transform'),
      luaTransform: engine.document.getElementById('transform-target')?.getAttribute('data-lua-transform'),
      jsPerspective: engine.document.getElementById('perspective-target')?.getAttribute('data-js-perspective'),
      luaPerspective: engine.document.getElementById('perspective-target')?.getAttribute('data-lua-perspective'),
      jsFixedContainedBefore: engine.document.getElementById('fixed-contained')?.getAttribute('data-js-fixed-contained-before'),
      luaFixedContainedBefore: engine.document.getElementById('fixed-contained')?.getAttribute('data-lua-fixed-contained-before'),
      jsFixedContainedAfter: engine.document.getElementById('fixed-contained')?.getAttribute('data-js-fixed-contained-after'),
      luaFixedContainedAfter: engine.document.getElementById('fixed-contained')?.getAttribute('data-lua-fixed-contained-after'),
      jsNestedScroll: engine.document.getElementById('scroll-target')?.getAttribute('data-js-nested-scroll'),
      luaNestedScroll: engine.document.getElementById('scroll-target')?.getAttribute('data-lua-nested-scroll'),
      jsClipGeometry: engine.document.getElementById('clip-target')?.getAttribute('data-js-clip-geometry'),
      luaClipGeometry: engine.document.getElementById('clip-target')?.getAttribute('data-lua-clip-geometry'),
      jsFixedRootScroll: engine.document.getElementById('fixed-target')?.getAttribute('data-js-fixed-root-scroll'),
      luaFixedRootScroll: engine.document.getElementById('fixed-target')?.getAttribute('data-lua-fixed-root-scroll'),
      jsObservedLuaFixed: engine.document.getElementById('fixed-target')?.getAttribute('data-js-observed-lua-fixed'),
      errors: engine.consoleEntries.filter(entry => entry.level === 'error').map(entry => entry.parts.map(String).join(' ')),
    };
  });

  assert.equal(result.hasQuickJS, true, 'QuickJS must initialize for the fixture');
  assert.equal(result.hasLua, true, 'Lua must initialize for the fixture');
  assert.deepEqual(result.errors, [], 'no unexpected runtime errors are permitted');
  assert.equal(result.luaRan, 'yes', 'Lua script must execute through RenderEngine.loadDocument');
  assert.equal(result.jsObservedLua, 'yes', 'QuickJS observes Lua DOM, style, and geometry mutations');
  assert.equal(result.jsObservedLuaInsertRemove, 'yes', 'QuickJS observes Lua insertion and removal of a node');
  assert.equal(result.jsHiddenEmpty, 'yes', 'display:none produces no QuickJS client rectangles');
  assert.equal(result.jsDetachedEmpty, 'yes', 'detached nodes produce no QuickJS client rectangles');
  assert.equal(result.luaTransform, result.jsTransform, 'Lua and QuickJS agree on transformed ancestor geometry');
  const luaPerspectiveRect = result.luaPerspective.split(',').map(Number);
  const jsPerspectiveRect = result.jsPerspective.split(',').map(Number);
  assert.equal(luaPerspectiveRect.length, 4, 'Lua perspective geometry has four ordered components');
  assert.equal(jsPerspectiveRect.length, 4, 'QuickJS perspective geometry has four ordered components');
  assert.ok(luaPerspectiveRect.every((value, index) => Number.isFinite(value) && Math.abs(value - jsPerspectiveRect[index]) <= 0.01),
    `Lua and QuickJS perspective geometry agrees within 0.01px: Lua=${result.luaPerspective} QuickJS=${result.jsPerspective}`);
  assert.equal(result.luaFixedContainedBefore, result.jsFixedContainedBefore, 'Lua and QuickJS agree on fixed geometry inside a transformed containing block');
  assert.equal(result.luaFixedContainedAfter, result.jsFixedContainedAfter, 'Lua and QuickJS agree on fixed containing-block geometry after root scroll');
  assert.equal(result.luaNestedScroll, result.jsNestedScroll, 'Lua and QuickJS agree on nested-scroll geometry');
  assert.equal(result.luaClipGeometry, result.jsClipGeometry, 'Lua and QuickJS agree on unclipped DOM geometry');
  assert.equal(result.jsFixedRootScroll, result.luaFixedRootScroll, 'Lua and QuickJS agree on fixed geometry after root scrolling');
  assert.equal(result.jsObservedLuaFixed, 'yes', 'QuickJS observes Lua fixed geometry after root scroll');
  const transformedRect = result.jsTransform.split(',').map(Number);
  assert.ok(Math.abs(transformedRect[2] - 30) < 0.01 && Math.abs(transformedRect[3] - 21) < 0.01,
    `scale transform is reflected in client geometry: ${result.jsTransform}`);
  const clippedRect = result.jsClipGeometry.split(',').map(Number);
  assert.ok(clippedRect[2] === 30 && clippedRect[3] === 20,
    `overflow clipping does not truncate DOM client geometry: ${result.jsClipGeometry}`);
  const fixedRect = result.jsFixedRootScroll.split(',').map(Number);
  assert.ok(Math.abs(fixedRect[1] - 70) < 0.01,
    `fixed geometry remains viewport-relative after root scroll: ${result.jsFixedRootScroll}`);
  const perspectiveRect = result.jsPerspective.split(',').map(Number);
  assert.ok(perspectiveRect[2] > 0 && perspectiveRect[3] > 0 && perspectiveRect.every(Number.isFinite),
    `perspective and flat-context geometry remain finite and non-empty: ${result.jsPerspective}`);
  const fixedContainedBefore = result.jsFixedContainedBefore.split(',').map(Number);
  const fixedContainedAfter = result.jsFixedContainedAfter.split(',').map(Number);
  assert.ok(Math.abs(fixedContainedAfter[1] - (fixedContainedBefore[1] - 50)) < 0.01,
    `transformed containing-block fixed geometry follows root scrolling: before=${result.jsFixedContainedBefore} after=${result.jsFixedContainedAfter}`);
  assert.ok(result.jsBlock, `QuickJS block geometry must be observable: ${JSON.stringify(result)}`);
  assert.ok(result.jsInline, `QuickJS inline geometry must be observable: ${JSON.stringify(result)}`);
  assert.ok(result.luaBlock, `Lua block geometry must be observable: ${JSON.stringify(result)}`);
  assert.ok(result.luaInline, `Lua inline geometry must be observable: ${JSON.stringify(result)}`);
  assert.equal(result.luaBlock, result.jsBlock, 'Lua and QuickJS must return the same ordered block rectangles');
  assert.equal(result.luaInline, result.jsInline, 'Lua and QuickJS must return the same ordered inline rectangles');
  assert.equal(result.luaUnion, result.jsUnion, 'Lua and QuickJS must return the same bounding union');
  assert.equal(result.jsSnapshot, 'stable', 'QuickJS rectangle snapshots are read-only and remain stable after style mutation');
  assert.ok(['stable', 'readonly-stable'].includes(result.luaSnapshot), 'Lua rectangle snapshots remain stable after style mutation');
  assert.equal(result.jsEmpty, '0,0,0,0', 'QuickJS detached geometry follows empty DOMRect behavior');
  assert.equal(result.luaEmpty, result.jsEmpty, 'Lua preserves the detached empty rectangle value');
  assert.equal(result.luaCenters, result.jsCenters, 'Lua and QuickJS use the same fragment-aware hit-test targets');
  const blockRects = result.jsBlock.split(';').filter(Boolean);
  assert.ok(blockRects.length >= 2, 'fixture must produce at least two physical block fragments');
  assert.ok(new Set(blockRects).size >= 2, 'physical block fragments must be geometrically distinct');
  assert.ok(result.jsInline.split(';').filter(Boolean).length >= 2, 'inline fixture must produce multiple line fragments');
  assert.ok(result.jsCenters.split(',').every(id => id === 'block'), 'each physical fragment center targets the fragmented block');
  assert.equal(result.luaStacks, result.jsStacks, 'elementsFromPoint preserves the same ordered hit stack in Lua and QuickJS');
  assert.ok(result.jsStacks.split('|').every(stack => stack.split('>')[0] === 'block'),
    'the fragmented element is first in paint-order hit results at each fragment center');
  assert.equal(result.luaGap, result.jsGap, 'Lua and QuickJS agree on the actual inter-column gap target');
  assert.notEqual(result.jsGap, 'block', 'a physical column gap is not hit-testable as the fragmented block');
  assert.equal(result.luaGapStack, result.jsGapStack, 'ordered hit stacks agree in the physical fragment gap');
  const budgetMatrix = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const runtime = engine.luaRuntime;
    const target = engine.document.getElementById('block');
    const previous = runtime.geometryBudget;
    const cases = [];
    try {
      for (const method of ['getClientRects', 'getBoundingClientRect']) {
        for (const resource of ['work', 'results']) {
          const limit = 0;
          runtime.geometryBudget = resource === 'work'
            ? { maxWork: limit, maxResults: 4096 }
            : { maxWork: 65536, maxResults: limit };
          const call = method === 'getClientRects' ? 'target:getClientRects()' : 'target:getBoundingClientRect()';
          const marker = 'data-budget-' + method + '-' + resource;
          const luaSource = [
            'local target = document:getElementById("block")',
            'local ok, value = pcall(function() return ' + call + ' end)',
            'assert(not ok, "budget failure must not return partial geometry")',
            'local message = tostring(value)',
            'assert(message:find("Element.' + method + '", 1, true))',
            'assert(message:find("' + resource + '", 1, true))',
            'assert(message:find("(0)", 1, true))',
            'target:setAttribute("' + marker + '", "caught")',
          ].join('\n');
          const executed = await runtime.execute(luaSource, 'geometry-budget-' + method + '-' + resource + '.lua');
          if (!executed) throw new Error('guest budget assertion failed: ' + method + '/' + resource);
          const caught = target.getAttribute(marker);
          runtime.geometryBudget = { maxWork: 65536, maxResults: 4096 };
          const recoveryCall = method === 'getClientRects'
            ? 'assert(#document:getElementById("block"):getClientRects() >= 2)'
            : 'local rect = document:getElementById("block"):getBoundingClientRect(); assert(rect.width > 0 and rect.height > 0)';
          const recovered = await runtime.execute(recoveryCall, 'geometry-recovery-' + method + '-' + resource + '.lua');
          if (!recovered) throw new Error('runtime recovery failed: ' + method + '/' + resource);
          cases.push({ method, resource, caught, recovered });
        }
      }
      runtime.geometryBudget = { maxWork: 65536, maxResults: 4096 };
      const repeated = await runtime.execute(
        'local target = document:getElementById("block"); local a,b=target:getClientRects(),target:getClientRects(); ' +
        'local c,d=target:getBoundingClientRect(),target:getBoundingClientRect(); ' +
        'assert(#a >= 2 and #a == #b and c.width == d.width and c.height == d.height)',
        'geometry-independent-operation-budgets.lua');
      if (!repeated) throw new Error('repeated operations did not receive fresh accounting contexts');
      const errors = engine.consoleEntries.filter(entry => entry.level === 'error');
      return { cases, repeated, errors: errors.map(entry => entry.parts.map(String).join(' ')) };
    } finally {
      runtime.geometryBudget = previous;
    }
  });
  assert.equal(budgetMatrix.cases.length, 4, 'both Lua methods are tested against both budget resources');
  assert.ok(budgetMatrix.cases.every(item => item.caught === 'caught' && item.recovered),
    'budget errors are catchable and every failed operation recovers on a subsequent valid query');
  assert.equal(budgetMatrix.repeated, true, 'each Lua geometry call owns fresh budget accounting');
  assert.deepEqual(budgetMatrix.errors, [], 'caught Lua geometry budget errors do not become unexpected engine errors');

  const replacement = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const oldDocument = engine.document;
    const oldQuickJS = engine.scriptRuntime;
    const oldLua = engine.luaRuntime;
    oldQuickJS.evalScript('globalThis.staleGeometryWrapper = document.getElementById("block")', 'save-stale-geometry.js');
    const savedOldLuaWrapper = await oldLua.execute(
      'stale_geometry_wrapper = document:getElementById("block")', 'save-stale-geometry.lua');
    await engine.loadDocument(`<!doctype html><html><body>
      <div id="replacement-target" style="position:absolute;left:24px;top:18px;width:24px;height:16px"></div>
      <script>
        const target = document.getElementById('replacement-target');
        const rect = target.getBoundingClientRect();
        target.setAttribute('data-js-replacement-rect', [rect.x, rect.y, rect.width, rect.height].join(','));
      </script>
      <script type="text/lua">
        local target = document:getElementById("replacement-target")
        local rect = target:getBoundingClientRect()
        target:setAttribute("data-lua-replacement-rect",
          table.concat({tostring(rect.x), tostring(rect.y), tostring(rect.width), tostring(rect.height)}, ","))
      </script>
    </body></html>`, 'https://aurora.test/lua-geometry-replacement.html');
    const target = engine.document.getElementById('replacement-target');
    return {
      replaced: engine.document !== oldDocument,
      oldLuaDisposed: await oldLua.execute('assert(stale_geometry_wrapper)', 'stale-after-replacement.lua') === false,
      oldQuickJSDisposed: oldQuickJS.evalScript('staleGeometryWrapper.getClientRects().length', 'stale-after-replacement.js') === undefined,
      savedOldLuaWrapper,
      hasQuickJS: engine.scriptRuntime !== null,
      hasLua: engine.luaRuntime !== null,
      jsRect: target?.getAttribute('data-js-replacement-rect'),
      luaRect: target?.getAttribute('data-lua-replacement-rect'),
      errors: engine.consoleEntries.filter(entry => entry.level === 'error').map(entry => entry.parts.map(String).join(' ')),
    };
  });
  assert.equal(replacement.replaced, true, 'loading a new document replaces the old DOM');
  assert.equal(replacement.savedOldLuaWrapper, true, 'the old Lua runtime held a geometry wrapper before replacement');
  assert.equal(replacement.oldLuaDisposed, true, 'a disposed Lua runtime cannot reuse its stale geometry wrapper');
  assert.equal(replacement.oldQuickJSDisposed, true, 'a disposed QuickJS runtime cannot reuse its stale geometry wrapper');
  assert.equal(replacement.hasQuickJS, true, 'QuickJS initializes for the replacement document');
  assert.equal(replacement.hasLua, true, 'Lua initializes for the replacement document');
  assert.equal(replacement.luaRect, replacement.jsRect, 'replacement document geometry agrees across fresh runtimes');
  const replacementRect = replacement.jsRect.split(',').map(Number);
  assert.ok(replacementRect[2] === 24 && replacementRect[3] === 16,
    `replacement document exposes fresh physical geometry: ${replacement.jsRect}`);
  assert.deepEqual(replacement.errors, [], 'document replacement and stale wrapper checks produce no engine errors');
  console.log('PASS real Lua and QuickJS document geometry parity');
} finally {
  await browser.close();
}
