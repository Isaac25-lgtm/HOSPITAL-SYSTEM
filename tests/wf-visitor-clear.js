// Acceptance: "Clear my patients" removes only the patients registered from the same browser. Two visitors (the tickets and
// patients of two wf-reception.js runs): the first clears, the second must lose nothing. Then the second clears too.
// Run: run-test.sh wf-visitor-clear.js T1=<VISITOR of run 1> P1=<PATIENT_UUID of run 1> T2=... P2=...      (visitor-clear-check.sh does all)
const { browser, login, shot, BASE, BILLING } = require('./lib');
let failed = 0;
const ok = (s, p, n = '') => { if (!p) failed++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
const { T1, P1, T2, P2 } = process.env;
(async () => {
  if (![T1, T2].every(t => /^[0-9a-f]{48}$/.test(t || '')) || !P1 || !P2 || T1 === T2) { console.log('FAIL | needs T1 P1 T2 P2'); process.exit(1); }
  const as = async t => { const x = await browser({ width: 1366, height: 900 }); await x.ctx.addCookies([{ name: 'vp_visitor', value: t, url: BASE, httpOnly: true, secure: true }]); await login(x.page, 'demo.reception', 'liverpool'); return x; };
  const there = (page, u) => page.evaluate(x => fetch(`/openmrs/ws/rest/v1/patient/${x}?v=custom:(voided,identifiers:(identifier))`).then(r => r.json()).then(j => j.voided === false ? j.identifiers[0].identifier : ''), u);
  const mine = page => page.evaluate(() => fetch('/vipers-gate/my-data', { cache: 'no-store' }).then(r => r.json()));
  const clear = async (page, no, name) => {
    await page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const x = document.getElementById('vp-reset'); return !!(x && x.closest('header')); }, null, { timeout: 30000 });
    const b = page.locator('#vp-reset'); ok(`${name}: the header button says "Clear my patients"`, (await b.innerText()).trim() === 'Clear my patients');
    await b.click(); const d = page.locator('.vp-reset-dialog'); await d.locator('button.vp-del-go:not([disabled])').waitFor({ timeout: 15000 });
    const t = (await d.innerText()).replace(/\s+/g, ' ');
    ok(`${name}: the question lists only this visitor's patient`, t.includes('1 patient: ' + no + '.') && (t.match(/ABC\d+/g) || []).length === 1, t.slice(0, 120));
    await shot(page, 'visitor-clear-' + name.replace(/\W+/g, '-'));
    const t0 = Date.now(); await d.locator('button.vp-del-go').click();
    const done = await page.waitForFunction(() => /has been cleared|have been cleared|could NOT/.test((document.querySelector('.vp-reset-dialog') || {}).innerText || ''), null, { timeout: 120000 }).then(() => true, () => false);
    ok(`${name}: the screen confirms it`, done && /Your patient has been cleared/.test(await d.innerText()), `${Math.round((Date.now() - t0) / 1000)} s; ${(await d.innerText()).replace(/\s+/g, ' ').slice(0, 90)}`);
  };
  const A = await as(T1), B = await as(T2);
  try {
    const n1 = await there(A.page, P1), n2 = await there(B.page, P2);
    ok('both patients exist before', !!n1 && !!n2, `${n1} and ${n2}`);
    const m1 = await mine(A.page), m2 = await mine(B.page);
    ok('each browser owns only the patient it registered on the real form', m1.patients.join() === n1 && m2.patients.join() === n2, `${m1.patients} / ${m2.patients}`);
    await clear(A.page, n1, 'visitor 1');
    ok('visitor 1: the patient is gone', !(await there(B.page, P1)));
    ok("visitor 2's patient is untouched", (await there(B.page, P2)) === n2 && (await mine(B.page)).patients.join() === n2, n2);
    const find = await B.page.evaluate(q => fetch('/openmrs/ws/rest/v1/patient?q=' + q + '&v=custom:(uuid)').then(r => r.json()).then(j => j.results.length), n1);
    ok('visitor 1: the patient is no longer found in a search', find === 0, find + ' found');
    const still = await B.page.evaluate(() => fetch('/openmrs/ws/rest/v1/patient?q=Nakato&v=custom:(uuid)').then(r => r.json()).then(j => j.results.length));
    ok('the demo hospital is untouched', still > 0, still + ' patients called Nakato');
    if (process.env.KEEP2 !== '1') await clear(B.page, n2, 'visitor 2');
    await A.page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' }); await A.page.waitForTimeout(3000); await A.page.locator('#vp-reset').click();
    await A.page.waitForFunction(() => /nothing to clear/.test((document.querySelector('.vp-reset-dialog') || {}).innerText || ''), null, { timeout: 15000 }).catch(() => {});
    ok('nothing left: the screen says so and the button is off', /nothing to clear/.test(await A.page.locator('.vp-reset-dialog').innerText()) && await A.page.locator('.vp-reset-dialog .vp-del-go').isDisabled());
    const full = await A.page.evaluate(() => fetch('/vipers-gate/demo-reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(r => r.status));
    ok('the full reset can not be started from the public page', full === 404, 'HTTP ' + full);
  } catch (e) { ok('Unexpected error', false, e.message.split('\n')[0]); await shot(A.page, 'visitor-clear-error').catch(() => {}); }
  const bad = [...new Set([...A.errors, ...B.errors])]; ok('no uncaught page errors or 5xx', !bad.length, bad.slice(0, 3).join(' || ') || 'none');
  await A.b.close(); await B.b.close();
  console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED'); process.exitCode = failed ? 1 : 0;
})();
