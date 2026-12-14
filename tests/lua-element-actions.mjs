import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`${BASE}/?vw=800&vh=600`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const sourceUrl = 'https://virtual.test/lua-element-actions.html';
    engine.pageScripting = { javascript: false, lua: true };
    await engine.loadDocument(`<!doctype html><html style="width:1200px;margin:0"><body>
      <input id="required-field" required>
      <input id="choice" type="checkbox">
      <dialog id="lua-dialog"></dialog>
      <dialog id="lua-modal-first"></dialog>
      <dialog id="lua-modal-second"></dialog>
      <div id="scrollport" style="width:100px;height:80px;overflow:auto"><div style="width:400px;height:300px"><i id="scroll-target" style="display:block;margin-top:260px;width:20px;height:20px"></i></div></div>
      <div id="clipport" style="width:100px;height:80px;overflow:clip"><div style="width:400px;height:300px"></div></div>
      <section id="offset-host" style="position:relative"><div id="offset-child" style="width:20px;height:20px"></div></section>
      <div id="static-offset-child" style="width:20px;height:20px"></div>
      <div id="fixed-offset-child" style="position:fixed;width:20px;height:20px"></div>
      <div id="hidden-offset-child" style="display:none"></div>
      <div style="width:1200px;height:1200px"></div>
      <div id="result"></div>
      <script type="text/lua">
        local field = document:getElementById("required-field")
        assert(not field:checkValidity(), "required empty field should be invalid")
        field.value = "ready"
        assert(field:checkValidity(), "filled required field should be valid")

        local result = document:getElementById("result")
        local dialog = document:getElementById("lua-dialog")
        assert(dialog and not dialog.open and not dialog:hasAttribute("open"), "dialog starts closed")
        assert(dialog.returnValue == "", "dialog returnValue starts empty")
        dialog.returnValue = "manual"
        assert(dialog.returnValue == "manual", "Element.returnValue is writable")
        dialog.open = true
        assert(dialog.open and dialog:hasAttribute("open"), "Element.open opens a dialog and reflects its boolean attribute")
        dialog.open = false
        assert(not dialog.open and not dialog:hasAttribute("open"), "Element.open closes a dialog and removes its attribute")
        dialog:show()
        assert(dialog.open and dialog:hasAttribute("open") and not dialog:matches(":modal"),
          "Element.show opens a dialog without making it modal")
        local closeEvents = 0
        dialog:addEventListener("close", function(event)
          assert(not event.bubbles and not event.cancelable, "close event is non-bubbling and non-cancelable")
          closeEvents = closeEvents + 1
          result:setAttribute("data-dialog-close-events", tostring(closeEvents))
        end)
        dialog:close("accepted")
        assert(not dialog.open and not dialog:hasAttribute("open") and dialog.returnValue == "accepted" and closeEvents == 0,
          "Element.close closes an open dialog and queues its close event")
        dialog:close("ignored")
        assert(closeEvents == 0, "Element.close does nothing when a dialog is already closed")
        dialog:show()
        assert(dialog.open and dialog:hasAttribute("open") and not dialog:matches(":modal"),
          "Element.show leaves an already-open dialog non-modal")
        dialog:showModal()
        assert(not dialog:matches(":modal"), "showModal does not upgrade an already-open dialog")
        local modalFirst = document:getElementById("lua-modal-first")
        local modalSecond = document:getElementById("lua-modal-second")
        modalFirst:showModal()
        modalSecond:showModal()
        modalFirst:showModal()
        assert(modalFirst.open and modalFirst:matches(":modal") and
          modalSecond.open and modalSecond:matches(":modal"), "showModal opens dialogs as modal")
        document:getElementById("choice"):addEventListener("click", function()
          result:setAttribute("data-click-event", "yes")
        end)
        result:setAttribute("data-validity", "yes")
      </script>
    </body>`, sourceUrl);

    engine.flushLayout();
    const scrollingWorks = engine.luaRuntime?.execute(`
      local scrollport = document:getElementById("scrollport")
      assert(scrollport.offsetWidth > 0 and scrollport.offsetHeight > 0,
        "Element offset dimensions expose the laid out border box")
      assert(scrollport.scrollHeight > scrollport.clientHeight
        and scrollport.scrollWidth > scrollport.clientWidth,
        "Element scroll and client dimensions expose the laid out viewport and content sizes")
      scrollport.scrollTop = 40
      scrollport.scrollLeft = 60
      scrollport:scrollTo(0, 0)
      assert(scrollport.scrollTop == 0 and scrollport.scrollLeft == 0,
        "Element.scrollTo resets both nested scroll axes")
      scrollport:scrollBy(60, 40)
      assert(scrollport.scrollTop == 40 and scrollport.scrollLeft == 60,
        "Element.scrollBy adds numeric deltas on both axes")
      scrollport:scroll(20, 10)
      assert(scrollport.scrollTop == 10 and scrollport.scrollLeft == 20,
        "Element.scroll uses the absolute coordinate behavior of scrollTo")
      scrollport:scroll(5)
      assert(scrollport.scrollTop == 10 and scrollport.scrollLeft == 5,
        "Element.scroll preserves an omitted coordinate")
      scrollport:scroll()
      assert(scrollport.scrollTop == 10 and scrollport.scrollLeft == 5,
        "Element.scroll with no coordinates preserves the current position")
      assert(scrollport.scrollTop == 10 and scrollport.scrollLeft == 5,
        "Element.scroll offsets read back the values set from Lua")
      local root = document.documentElement
      root.scrollTop = 100
      root.scrollLeft = 60
      assert(root.scrollTop == 100 and root.scrollLeft == 60
        and document.body.scrollTop == 100 and document.body.scrollLeft == 60,
        "root and body scroll offsets use the Engine scroll position: "
          .. tostring(root.scrollTop) .. "/" .. tostring(root.scrollLeft) .. "/"
          .. tostring(document.body.scrollTop) .. "/" .. tostring(document.body.scrollLeft))
      window:scrollTo(50, 70)
      assert(window.scrollX == 50 and window.scrollY == 70,
        "Window.scrollTo sets root scroll coordinates from Lua")
      window:scrollBy(20, -10)
      assert(window.scrollX == 70 and window.scrollY == 60,
        "Window.scrollBy adds relative root scroll coordinates from Lua")
      scrollport.scrollTop = 0
      document:getElementById("scroll-target"):scrollIntoView()
      assert(scrollport.scrollTop > 0,
        "Element.scrollIntoView scrolls nested ancestors through the Engine")
      local clipport = document:getElementById("clipport")
      clipport.scrollTop = 40
      clipport.scrollLeft = 60
      assert(clipport.scrollTop == 0 and clipport.scrollLeft == 0,
        "overflow:clip elements do not retain scroll offsets")
      local hiddenNoScrollBox = document:getElementById("hidden-offset-child")
      hiddenNoScrollBox:scroll(40, 40)
      assert(hiddenNoScrollBox.scrollTop == 0 and hiddenNoScrollBox.scrollLeft == 0,
        "Element.scroll on an element without a layout box is a no-op")
      assert(document:getElementById("offset-child").offsetParent == document:getElementById("offset-host"),
        "Element.offsetParent finds the nearest positioned ancestor")
      assert(document:getElementById("static-offset-child").offsetParent == document.body,
        "Element.offsetParent falls back to body")
      assert(document:getElementById("fixed-offset-child").offsetParent == nil
        and document:getElementById("hidden-offset-child").offsetParent == nil
        and document.body.offsetParent == nil,
        "Element.offsetParent is nil for fixed, hidden, and root elements")
    `, sourceUrl) ?? false;

    const clickAccepted = engine.luaRuntime?.execute(
      'document:getElementById("choice"):click()', sourceUrl,
    ) ?? false;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const result = engine.document.getElementById('result');
    return {
      clickAccepted,
      scrollingWorks,
      valid: result?.getAttribute('data-validity') === 'yes',
      clickEvent: result?.getAttribute('data-click-event') === 'yes',
      checked: engine.document.getElementById('choice')?.checked === true,
      scriptRuntime: engine.scriptRuntime,
      dialogReturnValue: engine.document.getElementById('lua-dialog')?._state.returnValue,
      dialogCloseEvents: result?.getAttribute('data-dialog-close-events'),
      dialogModalStates: ['lua-modal-first', 'lua-modal-second'].every((id) => {
        const dialog = engine.document.getElementById(id);
        return dialog?.hasAttribute('open') && dialog?._state.modal === true;
      }),
      dialogModalOrderIncreasing: engine.document.getElementById('lua-modal-second')?._state.modalOrder >
        engine.document.getElementById('lua-modal-first')?._state.modalOrder,
      luaRuntime: engine.luaRuntime !== null,
      errors: engine.consoleEntries.filter((entry) => entry.level === 'error')
        .map((entry) => entry.parts.map(String).join(' ')),
    };
  });

  assert.equal(result.clickAccepted, true, JSON.stringify(result));
  assert.equal(result.scrollingWorks, true, JSON.stringify(result));
  assert.equal(result.valid, true, JSON.stringify(result));
  assert.equal(result.clickEvent, true, JSON.stringify(result));
  assert.equal(result.checked, true, JSON.stringify(result));
  assert.equal(result.dialogReturnValue, 'accepted', JSON.stringify(result));
  assert.equal(result.dialogCloseEvents, '1', JSON.stringify(result));
  assert.equal(result.dialogModalStates, true, JSON.stringify(result));
  assert.equal(result.dialogModalOrderIncreasing, true, JSON.stringify(result));
  assert.equal(result.scriptRuntime, null, 'the test runs without QuickJS');
  assert.equal(result.luaRuntime, true);
  assert.deepEqual(result.errors, []);
  console.log('Lua Element actions: validation, click activation, and root/nested scroll passed');
} finally {
  await browser.close();
}
