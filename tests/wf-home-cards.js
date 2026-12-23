// The figures at the top of Home ("Patients in clinic now", ...) are links. For every role each must open a screen that role may
// use; until 23 Dec 2026 the first one led Reception, Laboratory and Cashier to "doesn't have the relevant privilege" without a way
// back. The last check opens such a page on purpose: Home and Log out must be there and Home must work.
const { browser, login, shot, BASE } = require('./lib'); let bad = 0;
const ok = (s, p, n = '') => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
const WHO = { 'demo.reception': 'liverpool', 'demo.doctor': 'arsenal', 'demo.lab': 'chelsea', 'demo.cashier': 'everton', 'demo.admin': 'fulham', 'demo.nurse': 'brighton' };
const denied = page => page.evaluate(() => /have the relevant privilege/.test(document.body.textContent));
async function role(user) {
  const { b, page } = await browser();
  try {
    await login(page, user, WHO[user]); await page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.vp-stat:not(.vp-loading)', { timeout: 60000 }); await page.waitForTimeout(3500);
    const cards = await page.$$eval('.vp-stat', a => a.map(x => [x.querySelector('.vp-stat-label').textContent, x.href]));
    ok(`${user}: figures shown`, cards.length >= 2, cards.map(c => c[0]).join(', '));
    for (const [label, href] of cards) {
      await page.goto('about:blank'); await page.goto(href, { waitUntil: 'domcontentloaded' });
      const seen = await page.waitForFunction(() => /have the relevant privilege/.test(document.body.textContent) || [...document.querySelectorAll('input, button, [role=tab]')].some(e => !e.closest('#vipers-root') && !/^vp-/.test(e.id) && e.getBoundingClientRect().width > 20), null, { timeout: 45000 }).then(() => true, () => false);
      await page.waitForTimeout(2500); const d = await denied(page);
      ok(`${user}: "${label}" opens a screen this role may use`, seen && !d, new URL(href).pathname + (d ? ' refused' : seen ? '' : ' stayed empty'));
    }
    // a patient opened in Registration, as after a search: the page and no red box (Bahmni shows one for every refused question)
    const id = await page.evaluate(() => fetch('/openmrs/ws/rest/v1/visit?includeInactive=false&v=custom:(uuid,patient:(uuid))&limit=1', { headers: { Accept: 'application/json' } }).then(r => r.json()).then(j => (j.results[0] || { patient: {} }).patient.uuid));
    if (id) {
      await page.goto('about:blank'); await page.goto(`${BASE}/bahmni/registration/#/patient/${id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => [...document.querySelectorAll('input')].some(e => e.value && /given|first/i.test(e.id + e.name)), null, { timeout: 45000 }).catch(() => {}); await page.waitForTimeout(3500);
      const red = await page.evaluate(() => [...document.querySelectorAll('div, p, span')].filter(e => e.children.length < 4 && e.getBoundingClientRect().height > 5 && /TypeError|Cannot read prop|relevant privilege|unexpected issue|does not exist/i.test(e.textContent)).map(e => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 120))[0] || '');
      const opened = await page.evaluate(() => [...document.querySelectorAll('input')].some(e => e.value && e.getBoundingClientRect().width > 20));
      ok(`${user}: a patient opens in Registration without an error message`, opened && !red, red || (opened ? '' : 'page stayed empty'));
    }
    if (user === 'demo.reception') {
      await page.goto('about:blank'); await page.goto(BASE + '/bahmni/clinical/#/default/patient/search', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => /have the relevant privilege/.test(document.body.textContent), null, { timeout: 45000 }).catch(() => {});
      const both = await page.waitForSelector('#vp-legacy-home', { state: 'visible', timeout: 8000 }).then(() => page.isVisible('#vp-legacy-logout'), () => false);
      await shot(page, 'home-cards-refused'); ok('a refused page offers Home and Log out', both);
      if (both) { await page.click('#vp-legacy-home'); ok('its Home button works', await page.waitForSelector('.vp-stat', { timeout: 45000 }).then(() => true, () => false)); }
    }
  } catch (e) { ok(`${user}: unexpected error`, false, e.message.split('\n')[0]); }
  await b.close();
}
(async () => { const u = Object.keys(WHO); await Promise.all(u.slice(0, 3).map(role)); await Promise.all(u.slice(3).map(role)); console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exitCode = bad ? 1 : 0; })();
