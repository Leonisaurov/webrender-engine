import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    await engine.loadDocument(`<!doctype html><style>
      html,body{margin:0}
      html{scroll-snap-type:y mandatory;scroll-padding-top:20px}
      section{height:300px;scroll-snap-align:start}
    </style>
      <section id="first"></section><section id="second"></section>
      <section id="snap target" style="scroll-margin-top:15px"></section><section id="fourth"></section><section id="fifth"></section>`,
    'https://example.test/page#snap%20target');
    const snapTarget = engine.document.getElementById('snap target');
    const snap = { scrollY: engine.rootScroll.y, targetY: snapTarget?._primaryBox?.y };

    await engine.loadDocument(`<!doctype html><style>html,body{margin:0}section{height:300px}</style>
      <section></section><section></section><section></section>
      <section><a name="legacy" style="display:block;height:80px"></a></section>`,
    'https://example.test/page#legacy');
    const legacy = engine.document.getElementsByTagName('a')[0];
    return { snap, legacy: { scrollY: engine.rootScroll.y, targetY: legacy?._primaryBox?.y } };
  });
  const snapOk = result.snap.targetY === 600 && Math.abs(result.snap.scrollY - 565) <= 1;
  const legacyOk = result.legacy.targetY === 900 && Math.abs(result.legacy.scrollY - 500) <= 1;
  const pass = snapOk && legacyOk;
  console.log(`${pass ? 'PASS' : 'FAIL'} initial fragment navigation uses snap areas, padding and margins (${JSON.stringify(result)})`);
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
