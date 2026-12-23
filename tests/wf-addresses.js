// The addresses without the base software's name: enter at /hospital/home/, open every tile of every role, come back Home and log out.
// The address bar may never show the old name, every screen must carry the VIPERS layer, and nothing may fail to load.
const { browser, login, passGate, shot, BASE } = require('./lib'); let bad = 0;
const ok = (s, p, n = '') => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
const WHO = [['Reception', 'demo.reception'], ['Doctor', 'demo.doctor'], ['Laboratory', 'demo.lab'], ['Ward Nurse', 'demo.nurse'], ['Cashier', 'demo.cashier'], ['Administrator', 'demo.admin']];
async function role([card, user]) {
  const { b, page } = await browser(); const lost = new Set(), seen = [];
  page.on('response', r => { const u = new URL(r.url()); if (r.status() === 404 && /\.(js|css|html)$|\/$/.test(u.pathname) && /^\/(hospital|app|bahmni)/.test(u.pathname)) lost.add(u.pathname); });
  page.on('framenavigated', f => { if (f === page.mainFrame()) seen.push(new URL(f.url()).pathname + new URL(f.url()).hash.slice(0, 40)); });
  try {
    await page.goto(BASE + '/hospital/home/', { waitUntil: 'domcontentloaded' }); await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
    await page.click(`#vp-cards .vp-card:has(.vp-card-title:text-is("${card}"))`); await page.waitForURL(/\/app\/home/, { timeout: 60000 });
    await page.waitForSelector('a[class*="AppTile_tile"]', { timeout: 60000 }); await page.waitForTimeout(2500);
    const skip = page.locator('#vipers-root .vp-tour button:has-text("Skip")'); if (await skip.isVisible().catch(() => false)) await skip.click();      // (the welcome of a first visit)
    const tiles = await page.$$eval('a[class*="AppTile_tile"], .vp-stat', a => a.map(x => [(x.querySelector('h2, .vp-stat-label') || x).textContent.trim(), x.getAttribute('href'), x.href])), fail = [];
    for (const [name, href, full] of tiles) {
      if (/to-billing/.test(href)) continue;
      await page.goto(full, { waitUntil: 'domcontentloaded' });
      const outs = () => page.evaluate(() => [...document.querySelectorAll('a, button')].filter(e => { const q = e.getBoundingClientRect(); return /^\s*log\s?out\s*$/i.test(e.textContent) && q.width > 4 && q.height > 4 && q.top >= 0 && q.top < 90 && q.right > 0 && q.left < innerWidth; }).length);
      const up = await page.waitForFunction(() => document.querySelector('#vipers-root') && [...document.querySelectorAll('input, button, a, [role=tab]')].some(e => !e.closest('#vipers-root') && !/^vp-/.test(e.id) && e.getBoundingClientRect().width > 15), null, { timeout: 45000 }).then(() => true, () => false);
      await page.waitForTimeout(1500); const refused = await page.evaluate(() => /have the relevant privilege|TypeError/.test(document.body.innerText));
      if (/^\/(hospital|appointments)\//.test(new URL(page.url()).pathname)) { const n = await outs(); if (n !== 1) fail.push(`${name}: ${n} Log out buttons`); }
      if (!up || refused || /bahmni/i.test(new URL(page.url()).pathname)) fail.push(`${name}: ${new URL(page.url()).pathname}${up ? '' : ' empty'}${refused ? ' refused' : ''}`);
    }
    const named = tiles.filter(t => /bahmni/i.test(t[1])); ok(`${card}: no link on Home names the old address`, !named.length, named.map(t => t[1]).join(', '));
    ok(`${card}: ${tiles.length} tiles and figures open under the new addresses`, !fail.length, fail.join('; '));
    await page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' }); ok(`${card}: an old address leads to the new one`, /\/app\/home/.test(page.url()), new URL(page.url()).pathname);
    await page.goto(BASE + '/hospital/home/', { waitUntil: 'domcontentloaded' }); ok(`${card}: the sign-in address, opened while signed in, leads to Home`, await page.waitForURL(/\/app\/home/, { timeout: 30000 }).then(() => true, () => false), new URL(page.url()).pathname);
    await page.waitForTimeout(3500); const out = page.locator('#vp-hdr-logout, button:has-text("Log out"):visible').first(); await out.click(); await page.waitForURL(/\/hospital\/home/, { timeout: 45000 }).catch(() => {});
    ok(`${card}: Log out leads to the sign-in page under its new address`, /\/hospital\/home/.test(page.url()), new URL(page.url()).pathname);
    const old = [...new Set(seen.filter(x => /^\/bahmni/.test(x)))]; ok(`${card}: the old name never stood in the address bar, nothing missing`, !old.length && !lost.size, [...old, ...lost].slice(0, 5).join(', '));
  } catch (e) { ok(`${card}: unexpected error`, false, e.message.split('\n')[0] + ' at ' + page.url()); await shot(page, 'addr-' + user); }
  await b.close();
}
(async () => { await Promise.all(WHO.slice(0, 3).map(role)); await Promise.all(WHO.slice(3).map(role)); console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exitCode = bad ? 1 : 0; })();
