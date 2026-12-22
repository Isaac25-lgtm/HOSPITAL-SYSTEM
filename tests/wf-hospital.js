// Acceptance of an offline hospital server, from another computer on its network. LAN=1 IP=... HOSTMAP=vipers.local=...,vipers-billing.local=...
// HOSPITAL=<name with _ for spaces> STAFF=<see lib.js>. Nothing may look like a demo, no demo or default account may work.
const { browser, login, shot } = require('./lib'); let bad = 0;
const ok = (s, p, n = '') => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
const IP = process.env.IP, NAME = (process.env.HOSPITAL || '').replace(/_/g, ' '), H = 'https://vipers.local', B = 'https://vipers-billing.local', S = JSON.parse(process.env.STAFF);
console.log('EXPECT_ERRORS refused sign-ins are part of this test');
(async () => {
  const { b, page } = await browser({ width: 1366, height: 860 }); const words = () => page.evaluate(() => document.body.innerText);
  const outside = new Set(); const left = r => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && !['vipers.local', 'vipers-billing.local', IP].includes(u.hostname)) outside.add(u.hostname); }; page.on('response', r => left(r.request())); page.on('requestfailed', r => { if (!/csp/i.test((r.failure() || {}).errorText || '')) left(r); });
  try {
    await page.goto(`http://${IP}/setup/`); const t = await words();
    ok('the page for setting up a computer opens without a certificate', /Set up this computer/.test(t) && t.includes(H) && t.includes(`https://${IP}`) && /([0-9A-F]{2}:){31}[0-9A-F]{2}/.test(t)); await shot(page, 'hospital-setup');
    await page.goto(`http://vipers.local/`, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('#username', { state: 'attached', timeout: 60000 }); await page.waitForTimeout(4000);
    const l = await words(); await shot(page, 'hospital-login');
    ok('the plain address leads to the secure sign-in', page.url().startsWith(H), page.url());
    ok('sign-in asks for a name and password: no role cards', await page.locator('#username').isVisible() && !(await page.locator('.vp-card').count()));
    ok('nothing says demo, fictional or trial', !/demo|fictional|trial|made-up/i.test(l), (/.{0,30}(demo|fictional|trial|made-up).{0,30}/i.exec(l) || ['clean'])[0]);
    ok("the hospital's own name is on the page", l.includes(NAME), NAME);
    for (const [u, p] of [['demo.doctor', 'arsenal'], ['superman', 'Admin123'], ['admin', 'Admin123'], ['demo.admin', 'fulham']]) { const r = await page.evaluate(async ([a, c]) => (await fetch('/openmrs/ws/rest/v1/session', { headers: { Authorization: 'Basic ' + btoa(a + ':' + c) }, cache: 'no-store' }).then(r => r.json())).authenticated, [u, p]); ok(`${u} with its public password is refused`, r === false, String(r)); }
    for (const role of Object.keys(S)) {
      await page.context().clearCookies(); await page.goto(H + '/bahmni/home/index.html#/login', { waitUntil: 'domcontentloaded' });
      await page.fill('#username', S[role][0], { timeout: 60000 }); await page.fill('#password', S[role][1]); await page.click('button[type=submit], button:has-text("Login")');
      await page.waitForURL(/bahmni-v2\/home|loginLocation/, { timeout: 60000 }).catch(() => {}); if (/loginLocation/.test(page.url())) { const s = page.locator('select').last(); await s.selectOption({ index: 1 }).catch(() => {}); await page.click('button:has-text("Continue")').catch(() => {}); }
      await page.waitForSelector('a[class*="AppTile_tile"]', { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500); const h = await words(), n = await page.locator('a[class*="AppTile_tile"]').count();
      ok(`${S[role][0]} signs in by name and sees ${n} sections, nothing says demo`, n > 0 && !/\bdemo\b|Clear my patients|fictional|made-up/i.test(h) && h.includes(NAME), (/.{0,20}(\bdemo\b|Clear my|fictional|made-up).{0,20}/i.exec(h) || [''])[0]);
      const w = await page.locator('.vp-welcome p').textContent().catch(() => ''); ok('  greeted by role', /workspace/.test(w) && !/demo/i.test(w), w);
      if (process.env.BACKUP) { const n = await page.locator('#vp-backup-note').textContent({ timeout: 3000 }).catch(() => ''), want = role === 'demo.admin' && process.env.BACKUP === 'late'; ok(want ? '  the administrator is told that the second backup is late' : '  no backup notice here', !!n === want, n); }
      if (/doctor|admin/.test(role)) await shot(page, 'hospital-home-' + role);
    }
    await page.goto(H + '/vipers-gate/to-billing', { waitUntil: 'domcontentloaded' }); await page.waitForSelector('input[type=email]', { state: 'attached', timeout: 60000 }); await page.waitForTimeout(3000);
    ok('the way to Billing keeps the hospital names', page.url().startsWith(B), page.url()); const bl = await words(); await shot(page, 'hospital-billing');
    ok('Billing asks for a password, no cashier card', await page.locator('input[type=email]').isVisible() && !/No password|Enter Billing as|demo|fictional/i.test(bl), (/.{0,30}(No password|Enter Billing as|demo|fictional).{0,30}/i.exec(bl) || ['clean'])[0]);
    ok('no page asked for anything on the internet', outside.size === 0, [...outside].join(', ') || 'none');
  } catch (e) { ok('unexpected error', false, e.message.split('\n')[0]); await shot(page, 'hospital-error').catch(() => {}); }
  await b.close(); console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exitCode = bad ? 1 : 0;
})();
