// Shared public demo: reset notice (no automatic erase since 11 Dec 2026) on the sign-in cards (desktop + phone) and the "Reset demo" button in the
// app header and on Billing. Opens the reset dialog and CANCELS it - this test never resets the demo.
const { browser, shot, BASE, BILLING } = require('./lib');
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${detail}`); };

(async () => {
  for (const [label, size] of [['desktop', { width: 1366, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const { b, page } = await browser(size);
    try {
      await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
      const note = page.locator('#vp-cards .vp-cards-wipe');
      await note.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      const text = (await note.textContent().catch(() => '')) || '';
      ok(`${label}: sign-in page shows the reset notice (made-up names, Reset demo, history stays; no nightly erase)`, /Reset demo/.test(text) && /made-up names/i.test(text) && /history/.test(text) && !/3:00 am|every night|nightly/i.test(text), text);
      await shot(page, `reset-notice-${label}`);
    } catch (e) { ok(`${label}: notice`, false, e.message.split('\n')[0]); }
    await b.close();
  }

  const { b, page } = await browser({ width: 1366, height: 900 });
  try {
    await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
    await page.click('#vp-cards .vp-card:has(.vp-card-title:text-is("Reception"))');
    await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
    // a new browser gets the welcome tour on Home first (it covers the page): skip it, as a visitor would
    const skip = page.locator('#vipers-root .vp-tour button:has-text("Skip")');
    await skip.waitFor({ state: 'visible', timeout: 8000 }).then(() => skip.click()).catch(() => {});
    const btn = page.locator('#vp-reset');
    // the button starts in the bottom badge and moves into the app header once that has rendered
    await page.waitForFunction(() => { const x = document.getElementById('vp-reset'); return !!(x && x.closest('header')); }, null, { timeout: 20000 }).catch(() => {});
    const inHeader = await page.evaluate(() => { const x = document.getElementById('vp-reset'); return !!(x && x.closest('header')); });
    ok('signed in: "Reset demo" button next to DEMO ENVIRONMENT in the header', await btn.isVisible() && inHeader, `in header: ${inHeader}`);
    await btn.click();
    const dlg = page.locator('.vp-reset-dialog');
    await dlg.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    const t = (await dlg.textContent().catch(() => '')) || '';
    ok('dialog explains what is removed, that the history stays, the downtime, and that nothing is erased automatically', /anyone else/.test(t) && /history stay/.test(t) && /5 to 10 minutes/.test(t) && /Nothing is erased automatically/.test(t) && !/3:00 am/.test(t), t.slice(0, 160));
    await shot(page, 'reset-dialog');
    await dlg.locator('button:has-text("Cancel")').click();
    ok('Cancel closes the dialog (no reset requested)', !(await dlg.isVisible().catch(() => false)));
    const st = await page.evaluate(() => fetch('/vipers-gate/demo-reset', { cache: 'no-store' }).then(r => r.json()));
    ok('server: reset enabled and idle after Cancel', st.enabled === true && st.state === 'idle', JSON.stringify(st));
  } catch (e) { ok('header button', false, e.message.split('\n')[0]); }
  await b.close();

  const x = await browser({ width: 1366, height: 900 });
  try {
    await x.page.goto(BILLING + '/', { waitUntil: 'domcontentloaded' });
    await x.page.waitForSelector('#vp-bcards .vp-card', { timeout: 60000 });
    // the notice is added by the overlay's 0.7 s tick after the cards appear
    await x.page.locator('#vp-bcards .vp-cards-wipe').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const n = await x.page.locator('#vp-bcards .vp-cards-wipe').isVisible().catch(() => false);
    const r = await x.page.locator('#vp-reset').isVisible().catch(() => false);
    ok('Billing sign-in: notice and Reset demo button shown', n && r, `notice ${n}, button ${r}`);
    await shot(x.page, 'reset-billing');
  } catch (e) { ok('billing', false, e.message.split('\n')[0]); }
  await x.b.close();

  console.log('RESULTS ' + JSON.stringify(results.map(r => ({ step: r.name, pass: r.pass, note: r.detail }))));
  console.log(results.every(r => r.pass) ? 'ALL PASSED' : `${results.filter(r => !r.pass).length} FAILED`);
})();
