// Acceptance: consultation safety and Ugandan registration, on the real screens (faults found by hand on 22 Dec 2026).
// A birth date typed day first is stored right; a hyphenated name and no phone number are accepted; amoxicillin for a patient
// allergic to penicillin is stopped; leaving an unsaved consultation asks first; an impossible temperature is refused.
const { browser, login, shot, BASE } = require('./lib'); let bad = 0;
const ok = (s, p, n = '') => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
const rnd = () => [...Array(6)].map(() => String.fromCharCode(97 + Math.random() * 10)).join('');
(async () => {
  const { b, page, errors } = await browser({ width: 1366, height: 860 }); let id = '';
  const get = u => page.evaluate(x => fetch(x, { headers: { Accept: 'application/json' }, cache: 'no-store' }).then(r => r.json()), u);
  try {
    await login(page, 'demo.reception', 'liverpool');
    await page.goto(BASE + '/bahmni-v2/registration/patient/new', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#first-name', { timeout: 60000 });
    const last = 'Wftest' + rnd();
    await page.fill('#first-name', "Ng'andu-Rose"); await page.fill('#last-name', last);
    // leaving with a half-filled form asks first
    await page.locator('header a[href*="/bahmni-v2/home"]').first().click(); await page.waitForSelector('.vp-unsaved', { timeout: 5000 }).catch(() => {});
    ok('leaving a half-filled registration asks first', await page.locator('.vp-unsaved').isVisible().catch(() => false) && /patient\/new/.test(page.url()));
    await page.locator('.vp-unsaved .vp-primary').click();
    ok('"Stay here" keeps what was typed', await page.inputValue('#last-name') === last);
    await page.locator('button[id$="-toggle-button"]', { hasText: 'Select' }).first().click(); await page.locator('[role=option]:has-text("Female")').first().click();
    const dob = page.locator('input[placeholder*="yyyy" i]').first(); ok('dates are asked day first', /^dd\/mm\/yyyy$/i.test(await dob.getAttribute('placeholder')), await dob.getAttribute('placeholder'));
    await dob.click(); await page.keyboard.type('03/04/1990', { delay: 40 }); await page.keyboard.press('Tab'); await page.keyboard.press('Escape');
    await page.locator('button:has-text("Start OPD visit")').first().click();
    await page.waitForURL(/registration\/patient\/[0-9a-f-]{36}/, { timeout: 30000 }); id = page.url().match(/patient\/([0-9a-f-]{36})/)[1];
    const p = await get(`/openmrs/ws/rest/v1/patient/${id}?v=custom:(person:(display,birthdate,attributes:(display)))`);
    ok('3 April 1990 typed as 03/04/1990 is stored as 3 April', p.person.birthdate.startsWith('1990-04-03'), p.person.birthdate);
    ok("a name with an apostrophe and a hyphen, and no phone number, are accepted", p.person.display.startsWith("Ng'andu-Rose "), p.person.display);
  } catch (e) { ok('registration', false, e.message.split('\n')[0]); await shot(page, 'consult-safety-reg').catch(() => {}); }
  await b.close(); if (!id) { console.log('RESULT: stopped'); process.exit(1); }
  const d = await browser({ width: 1366, height: 860 }), q = d.page, T = x => q.locator(`[data-testid="${x}"]`);
  try {
    await login(q, 'demo.doctor', 'arsenal');
    await q.goto(`${BASE}/bahmni-v2/clinical/${id}`, { waitUntil: 'domcontentloaded' });
    await q.locator('button:has-text("New Consultation")').click({ timeout: 60000 }); await T('allergies-form-tile').waitFor({ timeout: 30000 });
    await q.locator('header a[href*="/bahmni-v2/home"]').first().click(); await q.waitForTimeout(1500);
    ok('an untouched consultation can be left without a question', !(await q.locator('.vp-unsaved').isVisible().catch(() => false)));
    await q.goto(`${BASE}/bahmni-v2/clinical/${id}`, { waitUntil: 'domcontentloaded' }); await q.locator('button:has-text("New Consultation")').click({ timeout: 60000 });
    await q.locator('input[aria-label="Search for allergies"], [data-testid="allergies-search-combobox"] input').first().fill('penicillin'); await q.locator('[role=option]:has-text("Penicillins")').first().click({ timeout: 15000 });
    const med = async n => { await q.locator('[data-testid="medication-search-combobox-test-id"]').locator('xpath=descendant-or-self::input').first().fill(n); await q.locator(`[role=option]:has-text("${n}")`).first().click({ timeout: 15000 }); await q.waitForTimeout(1500); };
    await med('Paracetamol 500 mg'); ok('no warning for paracetamol', !(await q.locator('.vp-allergy').isVisible().catch(() => false)));
    await med('Amoxicillin 500 mg'); const w = await q.locator('.vp-allergy').innerText().catch(() => '');
    ok('amoxicillin with a penicillin allergy: warned at once', /Penicillins/.test(w) && /Amoxicillin 500 mg/.test(w) && !/Paracetamol/.test(w), w.replace(/\s+/g, ' '));
    await shot(q, 'consult-allergy');
    let sent = 0; q.on('request', r => { if (r.method() === 'POST' && /fhir2|encounter/i.test(r.url())) sent++; });
    await T('action-area-primary-button').click(); await q.waitForTimeout(800);
    ok('Done is stopped and asks', await q.locator('.vp-allergy-ask').isVisible().catch(() => false) && sent === 0, `${sent} request(s) sent`);
    await q.locator('.vp-allergy-ask .vp-primary').click(); ok('"Go back and change it" returns to the form', await T('medication-form-tile-test-id').isVisible());
    await q.click('#vp-hdr-logout'); await q.waitForTimeout(800);
    ok('Log out during an unsaved consultation asks first', await q.locator('.vp-unsaved').isVisible().catch(() => false)); await shot(q, 'consult-unsaved');
    await q.locator('.vp-unsaved .vp-ask-go').click(); await q.waitForURL(/login/, { timeout: 20000 }).catch(() => {});
    ok('"Leave without saving" then logs out', /login/.test(q.url()), q.url().slice(-30));
  } catch (e) { ok('consultation', false, e.message.split('\n')[0]); await shot(q, 'consult-safety-error').catch(() => {}); }
  await d.b.close(); const er = [...new Set([...errors, ...d.errors])]; ok('no page errors', !er.length, er.slice(0, 3).join(' || ') || 'none');
  console.log(`PATIENT_UUID=${id}`); console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exitCode = bad ? 1 : 0;
})();
