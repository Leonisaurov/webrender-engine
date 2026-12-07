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
    await engine.loadDocument(`<!doctype html><body>
      <input id="required-field" required>
      <input id="choice" type="checkbox">
      <div id="result"></div>
      <script type="text/lua">
        local field = document:getElementById("required-field")
        assert(not field:checkValidity(), "required empty field should be invalid")
        field.value = "ready"
        assert(field:checkValidity(), "filled required field should be valid")

        local result = document:getElementById("result")
        document:getElementById("choice"):addEventListener("click", function()
          result:setAttribute("data-click-event", "yes")
        end)
        result:setAttribute("data-validity", "yes")
      </script>
    </body>`, sourceUrl);

    const clickAccepted = engine.luaRuntime?.execute(
      'document:getElementById("choice"):click()', sourceUrl,
    ) ?? false;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const result = engine.document.getElementById('result');
    return {
      clickAccepted,
      valid: result?.getAttribute('data-validity') === 'yes',
      clickEvent: result?.getAttribute('data-click-event') === 'yes',
      checked: engine.document.getElementById('choice')?.checked === true,
      scriptRuntime: engine.scriptRuntime,
      luaRuntime: engine.luaRuntime !== null,
      errors: engine.consoleEntries.filter((entry) => entry.level === 'error')
        .map((entry) => entry.parts.map(String).join(' ')),
    };
  });

  assert.equal(result.clickAccepted, true, JSON.stringify(result));
  assert.equal(result.valid, true, JSON.stringify(result));
  assert.equal(result.clickEvent, true, JSON.stringify(result));
  assert.equal(result.checked, true, JSON.stringify(result));
  assert.equal(result.scriptRuntime, null, 'the test runs without QuickJS');
  assert.equal(result.luaRuntime, true);
  assert.deepEqual(result.errors, []);
  console.log('Lua Element actions: checkValidity and click default activation passed');
} finally {
  await browser.close();
}
