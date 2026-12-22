// Lab Entry in a browser that has been there before: the old background worker's saved copy must go, the page must reload once
// (not for ever) and carry the VIPERS layer. Fresh test browsers never had the old copy, so no other test could see this.
const { browser, login, BASE } = require('./lib'); let bad = 0;
const ok = (s, p, n = '') => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
(async () => {
  const { b, page } = await browser({ width: 1280, height: 800 });
  await login(page, 'demo.lab', 'chelsea');
  // the state left by the old worker: its cache with a page without our layer
  await page.evaluate(async () => { const c = await caches.open('omrs-spa-cache-v1'); await c.put('/lab/index.html', new Response('<html><body>old saved page</body></html>', { headers: { 'Content-Type': 'text/html' } })); });
  let loads = 0; page.on('framenavigated', f => { if (f === page.mainFrame()) loads++; });
  await page.goto(BASE + '/lab/home', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(15000);
  const first = loads, s = await page.evaluate(async () => ({ layer: !!window.__vipers, caches: await caches.keys(), text: document.body.innerText.slice(0, 80), sw: ((await navigator.serviceWorker.getRegistrations())[0] || {}).scope || '' }));
  ok('the old saved copy is gone', !s.caches.includes('omrs-spa-cache-v1'), JSON.stringify(s.caches));
  ok('the page carries the VIPERS layer', s.layer, s.text.replace(/\s+/g, ' '));
  ok('it reloaded at most once, no loop', first <= 3, `${first} navigation(s) in 15 s`);
  loads = 0; await page.goto(BASE + '/lab/home', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(8000);
  ok('the next visit loads once', loads <= 2, `${loads} navigation(s)`);
  ok('one clear Log out on Lab Entry', await page.locator('#vp-hdr-logout, #vp-legacy-logout').first().isVisible().catch(() => false));
  ok('the active patient list shows', await page.locator('text=Active Patient List').first().isVisible().catch(() => false));
  await b.close(); console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exitCode = bad ? 1 : 0;
})();
