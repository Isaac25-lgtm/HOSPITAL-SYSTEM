// Reception: start a new OPD visit for a returning patient through the Registration screen (as a receptionist would).
//   run-test.sh wf-start-visit.js PATIENT=<uuid>
const { browser, BASE } = require('./lib');
const R = [];
const ok = (step, pass, note = '') => { R.push({ step, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'} | ${step} | ${note}`); };
const PATIENT = process.env.PATIENT;

(async () => {
  const { b, page } = await browser({ width: 1440, height: 900 });
  try {
    await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
    await page.click('#vp-cards .vp-card:has(.vp-card-title:text-is("Reception"))');
    await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
    const active = () => page.evaluate(u => fetch(`/openmrs/ws/rest/v1/visit?patient=${u}&includeInactive=false&v=custom:(uuid)`, { headers: { Accept: 'application/json' } })
      .then(r => r.json()).then(j => j.results.length), PATIENT);
    ok('returning patient has no open visit before the new one', (await active()) === 0);
    await page.goto(BASE + `/bahmni-v2/registration/patient/${PATIENT}`, { waitUntil: 'domcontentloaded' });
    const start = page.locator('button:has-text("Start OPD visit"):visible').first();
    await start.waitFor({ timeout: 60000 });
    const t0 = Date.now();
    await start.click();
    await page.locator('button:has-text("Patient Dashboard"):visible').first().waitFor({ timeout: 30000 });
    ok('Start OPD visit from the patient record', (await active()) === 1, `${Date.now() - t0} ms`);
  } catch (e) { ok('start visit flow', false, e.message.split('\n')[0]); }
  console.log('RESULTS', JSON.stringify(R));
  await b.close();
})();
