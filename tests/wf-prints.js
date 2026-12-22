// Acceptance (Codex audit 12 Dec 2026, findings 2 and 7): what is actually PRINTED. Compares the printed prescription with
// the stored drug orders, checks the hospital's own name on prescription and registration card, checks every picture on
// them loads, and checks that a visit without medicines gets a clear answer, not a server error. Exit 1 on any failure.
// Run: run-test.sh wf-prints.js PATIENT=<uuid with medicines in the open visit> EMPTY=<uuid whose last visit has none>
const { browser, login, shot, BASE } = require('./lib');
let failed = 0;
const ok = (step, pass, note = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };
// on a hospital's own server the papers carry its name (HOSPITAL, with _ for spaces)
const NAME = (process.env.HOSPITAL || 'VIPERS HOSPITAL').replace(/_/g, ' ');
const FOREIGN = /Bahmni Hospital|Ganiyari|Bilaspur|Tehsil|\(Registered\)/i;
(async () => {
  const { PATIENT, EMPTY } = process.env;
  if (!PATIENT || !EMPTY) { console.log('FAIL | needs PATIENT and EMPTY'); process.exit(1); }
  const { b, page, errors } = await browser({ width: 1366, height: 768 });
  await page.addInitScript(() => { window.print = () => { (window.top.__prints = window.top.__prints || []).push(document.body ? document.body.innerText : ''); }; });
  const get = u => page.evaluate(x => fetch(x, { headers: { Accept: 'application/json' } }).then(r => r.json()), u);
  const render = (templateId, context) => page.evaluate(b => fetch('/openmrs/ws/rest/v1/bahmnicore/template/api/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
    .then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) })), { templateId, format: 'html', locale: 'en', context: { ...context, timeZone: 'Africa/Kampala' } });
  const pictures = html => page.evaluate(async h => {
    const d = new DOMParser().parseFromString(h, 'text/html'), bad = [];
    for (const i of d.querySelectorAll('img')) { const src = i.getAttribute('src'); if (/patientImage/.test(src)) continue; const r = await fetch(src); if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) bad.push(r.status + ' ' + src); }
    return bad;
  }, html);
  const open = async p => {
    await page.goto(`${BASE}/bahmni-v2/clinical/${p}`, { waitUntil: 'domcontentloaded' });
    const btn = page.locator('button:has-text("Print latest medications")'); await btn.waitFor({ timeout: 60000 });
    await page.waitForTimeout(2500); await page.evaluate(() => { window.__prints = []; });
    return btn;
  };
  try {
    await login(page, 'demo.doctor', 'arsenal');
    // 1. the prescription, through the real button
    const btn = await open(PATIENT);
    const person = await get(`/openmrs/ws/rest/v1/patient/${PATIENT}?v=custom:(identifiers:(identifier),person:(display))`);
    const sent = page.waitForRequest(r => /template\/api\/render/.test(r.url()), { timeout: 20000 });
    await btn.click();
    const visit = JSON.parse((await sent).postData()).context.visitUuid;
    await page.waitForFunction(() => (window.__prints || []).length > 0, null, { timeout: 20000 }).catch(() => {});
    const prints = await page.evaluate(() => window.__prints || []), text = (prints[0] || '').replace(/\s+/g, ' ');
    ok('Prescription: the print window opened once', prints.length === 1, `${prints.length} print call(s)`);
    ok('Prescription: the right patient', text.includes(person.identifiers[0].identifier) && text.includes(person.person.display), text.slice(0, 120));
    const enc = await get(`/openmrs/ws/rest/v1/visit/${visit}?v=custom:(encounters:(uuid))`);
    const want = [];
    for (const e of enc.encounters || []) {
      const x = await get(`/openmrs/ws/rest/v1/encounter/${e.uuid}?v=custom:(uuid,orders:full)`);
      for (const o of x.orders || []) if ((o.drug || o.drugNonCoded) && !o.voided && !o.dateStopped && o.action !== 'DISCONTINUE') want.push({ n: (o.drug && (o.drug.name || o.drug.display)) || o.drugNonCoded, dose: o.dose });
    }
    const missing = want.filter(d => !text.toLowerCase().includes(d.n.toLowerCase()) || (d.dose && !text.includes(`${d.dose} `))).map(d => d.n);
    ok('Prescription: every medicine ordered in this visit is on the paper', want.length > 0 && !missing.length, want.length ? `ordered: ${want.map(d => d.n + ' x ' + d.dose).join(', ')}; missing: ${missing.join(', ') || 'none'}` : 'the visit has no stored drug order: choose another PATIENT');
    ok(`Prescription: headed ${NAME}, nothing from another hospital`, text.toLowerCase().includes(NAME.toLowerCase()) && !FOREIGN.test(text), text.slice(0, 60));
    const rx = await render('PRESCRIPTION_V1', { patientUUID: PATIENT, visitUuid: visit });
    const badRx = await pictures(rx.j.html || '');
    ok('Prescription: every picture loads', rx.status === 200 && !badRx.length, badRx.join(', ') || 'all load');

    // 2. the registration card
    const card = await render('REG_CARD_V1', { patientUuid: PATIENT });
    const ct = await page.evaluate(h => new DOMParser().parseFromString(h, 'text/html').body.innerText.replace(/\s+/g, ' '), card.j.html || '');
    ok('Registration card: prints this patient', card.status === 200 && ct.includes(person.identifiers[0].identifier), `HTTP ${card.status}; ${ct.slice(0, 90)}`);
    ok(`Registration card: ${NAME}, nothing from another hospital`, ct.replace(/&#0?39;|&#x27;|&apos;/g, "'").toLowerCase().includes(NAME.toLowerCase()) && !FOREIGN.test(ct), (FOREIGN.exec(ct) || ['clean'])[0]);
    const badCard = await pictures(card.j.html || '');
    ok('Registration card: every picture loads', !badCard.length, badCard.join(', ') || 'all load');

    // 3. a visit with no medicines: a clear answer, no error, nothing printed
    if (EMPTY === 'none') throw new Error('EMPTY=none: the no-medicines case was NOT tested');
    const btn2 = await open(EMPTY);
    await btn2.click();
    const said = await page.waitForSelector('#vp-print-none', { timeout: 15000 }).then(x => x.innerText(), () => '');
    ok('No medicines: the screen says there is nothing to print', /Nothing to print/.test(said), said || 'no message');
    await page.waitForTimeout(1500);
    ok('No medicines: no "server error" on the screen', !(await page.locator('text=/server encountered an error/i').first().isVisible().catch(() => false)));
    ok('No medicines: nothing was sent to the printer', (await page.evaluate(() => (window.__prints || []).length)) === 0);
    await shot(page, 'wf-prints-empty');
  } catch (e) { ok('Unexpected error', false, e.message.split('\n')[0]); await shot(page, 'wf-prints-error').catch(() => {}); }
  const bad = [...new Set(errors)];
  ok('no uncaught page errors or 5xx', bad.length === 0, bad.slice(0, 4).join(' || ') || 'none');
  await b.close();
  console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED');
  process.exitCode = failed ? 1 : 0;
})();
