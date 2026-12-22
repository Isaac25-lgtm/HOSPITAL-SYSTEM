// Acceptance: receptionist books an appointment and uploads a patient document.
const { browser, login, shot, BASE } = require('./lib');
const R = [];
const ok = (step, pass, note = '') => { R.push({ step, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };

(async () => {
  const P = process.env.PATIENT, LAST = process.env.LAST;
  const { b, page, errors } = await browser({ width: 1366, height: 900 });
  page.on('response', r => { if (r.request().method() !== 'GET' && /openmrs\/ws/.test(r.url()) && !/auditlog|session|\/user\//.test(r.url())) console.log('  API', r.request().method(), r.status(), r.url().replace(BASE, '').slice(0, 90)); });
  try {
    await login(page, 'demo.reception', 'liverpool');
    // ---------- appointment ----------
    if (!process.env.SKIP_APPT) {
    await page.goto(BASE + '/appointments/#/home/manage/appointments/list/new', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#PatientSearch', { timeout: 30000 });
    for (let i = 0; i < 4; i++) {   // (the form wipes text typed in the instant it loads)
      await page.fill('#PatientSearch', LAST); await page.waitForTimeout(600);
      if ((await page.inputValue('#PatientSearch').catch(() => '')).includes(LAST)) break;
    }
    await page.locator('[role=option]', { hasText: LAST }).first().click({ timeout: 20000 });
    const combos = page.locator('label:has-text("Service") ~ * input#combo-box, input#combo-box');
    // Service is the 2nd combo (Speciality, Service, Provider, Location, Reason)
    const service = page.locator('input#combo-box').nth(1);
    await service.click(); await service.fill('General Medicine OPD');
    await page.locator('[role=option]', { hasText: 'General Medicine OPD Consultation' }).first().click();
    // two days ahead on the hospital's calendar (Kampala), not on the test machine's
    const [yyyy, mm, dd] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(Date.now() + 2 * 86400e3)).split('-');
    const mmddyyyy = `${mm}/${dd}/${yyyy}`;
    const date = page.locator('input[id="Appointment Date"]');
    await date.click(); await page.keyboard.type(/^dd/i.test(await date.getAttribute('placeholder')) ? `${dd}/${mm}/${yyyy}` : mmddyyyy, { delay: 30 }); await page.keyboard.press('Escape');
    const times = page.locator('input#time-selector');
    const ampm = page.locator('select[id^="time-picker-select"]');
    // real keystrokes: text dropped into both boxes within milliseconds lets the form overwrite the end (no person can)
    for (const [i, t] of [[0, '10:00'], [1, '10:30']]) {
      await times.nth(i).click(); await page.keyboard.press('Control+a'); await page.keyboard.type(t, { delay: 40 });
      await ampm.nth(i).selectOption('AM'); await page.waitForTimeout(300);
    }
    await page.locator('label:has-text("Scheduled")').first().click();
    await page.fill('textarea', 'Follow-up review after malaria treatment (demo).');
    await shot(page, 'wf-appt-1-form');
    const reply = page.waitForResponse(r => r.request().method() === 'POST' && /\/openmrs\/ws\/rest\/v1\/appointment(\?|$)/.test(r.url()), { timeout: 30000 }).catch(() => null);
    await page.click('button:has-text("Check and Save")');
    // a confirmation dialog may appear (e.g. outside service hours / overlap)
    await page.waitForTimeout(2500);
    const confirm = page.locator('button:has-text("Save"), button:has-text("Yes"), button:has-text("Confirm")').last();
    if (await confirm.isVisible().catch(() => false)) { console.log('  confirm dialog:', (await page.locator('[role=dialog], .modal').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)); await confirm.click(); }
    await page.waitForTimeout(3000);
    await shot(page, 'wf-appt-2-saved');
    const fhirAppts = () => page.evaluate(p => fetch(`/openmrs/ws/fhir2/R4/Appointment?patient=${p}`, { headers: { Accept: 'application/fhir+json' } }).then(r => r.json()).then(j => (j.entry || []).map(e => ({ id: e.resource.id, status: e.resource.status, start: e.resource.start, svc: JSON.stringify(e.resource.serviceType || e.resource.appointmentType || '') }))).catch(() => []), P);
    let list = await fhirAppts();
    // the appointment THIS run made (the uuid the server answered), read back from the server and compared field by field
    const r1 = await reply, made = r1 && r1.ok() ? await r1.json().catch(() => null) : null;
    const got = made && made.uuid ? await page.evaluate(u => fetch(`/openmrs/ws/rest/v1/appointment?uuid=${u}`).then(r => r.json()), made.uuid) : null;
    const eat = h => Date.UTC(+yyyy, +mm - 1, +dd, Math.floor(h) - 3, (h % 1) * 60), say = t => new Date(t).toLocaleString('en-GB', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' });
    const right = got && got.startDateTime === eat(10) && got.endDateTime === eat(10.5) && got.patient.uuid === P && got.service.name === 'General Medicine OPD Consultation' && got.status === 'Scheduled';
    ok('Create appointment: stored exactly as entered (General Medicine OPD, in 2 days, 10:00-10:30, this patient, Scheduled)', right,
      got ? `${say(got.startDateTime)} to ${say(got.endDateTime)}; ${got.service.name}; ${got.status}` : 'no appointment was saved');
    const a = made && list.find(x => x.id === made.uuid);
    ok('The new appointment is in the patient record', !!a, a ? a.status : 'not found via FHIR');
    if (a) {
      // update through the UI: open that day's list, select the appointment, Check-in
      const yyyy_mm_dd = `${yyyy}-${mm}-${dd}`;
      await page.goto(`${BASE}/appointments/#/home/manage/appointments/list?viewDate=${yyyy_mm_dd}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(4000);
      const dateBox = page.locator('input[type=date]').first();
      if ((await dateBox.inputValue()) !== yyyy_mm_dd) { await dateBox.fill(yyyy_mm_dd); await dateBox.press('Enter'); await page.waitForTimeout(3000); }
      await page.locator(`text=${LAST}`).first().click();
      await page.waitForTimeout(800);
      await page.locator('button:has-text("Check-in")').first().click();
      await page.waitForTimeout(1200);
      const yes = page.locator('button:has-text("Yes"), button:has-text("Confirm"), button:has-text("Check-in")').last();
      if (await yes.isVisible().catch(() => false)) await yes.click();
      await page.waitForTimeout(3000);
      await shot(page, 'wf-appt-3-checkin');
      list = await fhirAppts();
      const a2 = list.find(x => x.id === a.id);
      const g2 = await page.evaluate(u => fetch(`/openmrs/ws/rest/v1/appointment?uuid=${u}`).then(r => r.json()), made.uuid);
      ok('Check-in on the screen is stored, time unchanged', a2 && g2.status === 'CheckedIn' && g2.startDateTime === eat(10), `${a.status} -> ${g2.status}`);
    }
    }
    // ---------- patient document ----------
    const img = await page.context().newPage();
    await img.setContent('<div style="font:20px Arial;padding:30px;width:560px;border:2px solid #0f766e"><b>DEMO REFERRAL LETTER</b><br><br>Fictional document for the VIPERS HOSPITAL demonstration.<br>No real patient information.</div>');
    await img.locator('div').screenshot({ path: '/t/out/demo-referral.png' }); await img.close();
    // the documents already attached, so the check below finds exactly the new one (Codex hospital review 2026-12-11:
    // an older document must not satisfy it)
    // Bahmni 2.0 stores an upload as a FHIR DocumentReference whose content points at the file under /document_images/
    const docList = () => page.evaluate(p => fetch(`/openmrs/ws/fhir2/R4/DocumentReference?patient=${p}&_count=100`,
      { headers: { Accept: 'application/fhir+json' } }).then(r => r.json()).then(j => (j.entry || []).map(e => e.resource)).catch(() => []), P);
    const docPaths = list => list.flatMap(d => (d.content || []).map(c => c.attachment && c.attachment.url)).filter(v => typeof v === 'string' && v);
    const before = new Set(docPaths(await docList()));
    await page.goto(`${BASE}/bahmni-v2/patient-documents/${P}?encounterType=Patient%20Document&topLevelConcept=Patient%20Document&defaultOption=Patient%20file`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('button:has-text("Upload")', { timeout: 30000 });
    await page.click('button:has-text("Upload")');
    await page.waitForTimeout(1500);
    await shot(page, 'wf-doc-up-1');
    const fileInput = page.locator('input[type=file]').first();
    await fileInput.setInputFiles('/t/out/demo-referral.png');
    await page.waitForTimeout(2500);
    await shot(page, 'wf-doc-up-2');
    const save = page.getByRole('button', { name: 'Save', exact: true }).first();
    await save.click();
    await page.waitForTimeout(4000);
    await shot(page, 'wf-doc-up-3');
    const added = docPaths(await docList()).filter(v => !before.has(v));
    ok('Upload patient document (fictional referral letter): exactly one new document on the record', added.length === 1, JSON.stringify(added).slice(0, 160));
    if (added.length === 1) {
      // fetch the stored file back and compare its picture with the one uploaded.
      // Bahmni re-encodes the PNG on save (smaller file, same image), so the bytes
      // differ by design: decode both and compare size and every pixel instead.
      const upB64 = require('fs').readFileSync('/t/out/demo-referral.png').toString('base64');
      const got = await page.evaluate(async ([u, b64]) => {
        const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) return { status: r.status };
        const stored = await r.blob();
        const upBytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        const pix = async blob => {
          const bm = await createImageBitmap(blob); const c = document.createElement('canvas');
          c.width = bm.width; c.height = bm.height; const x = c.getContext('2d'); x.drawImage(bm, 0, 0);
          return { w: bm.width, h: bm.height, d: x.getImageData(0, 0, bm.width, bm.height).data };
        };
        let a, b;
        try { a = await pix(stored); } catch (e) { return { status: r.status, size: stored.size, err: 'stored file is not an image' }; }
        b = await pix(new Blob([upBytes], { type: 'image/png' }));
        let diff = 0;
        if (a.w === b.w && a.h === b.h) for (let i = 0; i < a.d.length; i += 4) {
          if (Math.abs(a.d[i] - b.d[i]) > 2 || Math.abs(a.d[i + 1] - b.d[i + 1]) > 2 || Math.abs(a.d[i + 2] - b.d[i + 2]) > 2) diff++;
        }
        return { status: r.status, size: stored.size, dims: `${a.w}x${a.h} vs ${b.w}x${b.h}`, same: a.w === b.w && a.h === b.h && diff === 0, diff };
      }, [/^(\/|https?:)/.test(added[0]) ? added[0] : '/document_images/' + added[0], upB64]);
      ok('Stored document opens and shows the same picture that was uploaded', got.same === true,
        `${added[0]}: HTTP ${got.status}, ${got.size} bytes, ${got.err || got.dims + ', ' + got.diff + ' pixel(s) differ'}`);
    }
  } catch (e) {
    ok('Unexpected error', false, e.message.split('\n')[0]);
    await shot(page, 'wf-appt-fail');
  }
  console.log('ERRORS', errors.slice(0, 6).join(' || '));
  console.log('RESULTS', JSON.stringify(R));
  await b.close();
})();
