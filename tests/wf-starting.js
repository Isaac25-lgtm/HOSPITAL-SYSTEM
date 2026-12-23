// The notice while the hospital system is still starting (after a power cut): shown when OpenMRS does not answer yet, gone by
// itself when it does, never shown for one odd answer. The start-up is imitated in the browser; the server is not touched.
const { browser, shot, BASE } = require('./lib'); let bad = 0;
const ok = (s, p, n = '') => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
console.log('EXPECT_ERRORS 503 GET [^ ]+/openmrs/ws/rest/v1/session$ :: the start-up is imitated');
(async () => {
  const { b, page } = await browser(); let mode = 'starting', asked = 0;
  await page.route('**/openmrs/ws/rest/v1/session', r => { asked++; if (mode === 'starting' || (mode === 'once' && asked === 1)) return r.fulfill({ status: 503, body: 'starting' }); return r.continue(); });
  try {
    await page.goto(BASE + '/bahmni/home/index.html#/login', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#vp-starting', { timeout: 20000 }); ok('the notice appears while the system starts', /starting/.test(await page.locator('#vp-starting').innerText())); await shot(page, 'starting');
    mode = 'up'; await page.waitForSelector('#vp-starting', { state: 'detached', timeout: 25000 }); await page.waitForSelector('form[name=loginForm]', { state: 'attached', timeout: 45000 }); ok('it goes away by itself and the sign-in is there', true);
    mode = 'once'; asked = 0; await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(6000); ok('one odd answer shows nothing', asked > 0 && !(await page.locator('#vp-starting').count()), asked + ' questions');
  } catch (e) { ok('unexpected error', false, e.message.split('\n')[0]); await shot(page, 'starting-error').catch(() => {}); }
  await b.close(); console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exitCode = bad ? 1 : 0;
})();
