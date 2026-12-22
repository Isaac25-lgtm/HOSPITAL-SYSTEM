// Acceptance (Codex audit 12 Dec 2026, finding 1): an appointment is stored with exactly the date, start, end, service and
// status entered on the form, in Kampala time, however quickly AM/PM is chosen. Each case books through the real form as
// Reception, reads the stored appointment back from the server and compares, then cancels it (fictional test patient only).
// Also checks the save guard live: a request whose time differs from the form never leaves the browser.
// Run: run-test.sh wf-appt-time.js PATIENT=<uuid> LAST=<family name of a fictional Wftest patient>
const { browser, login, shot, BASE } = require('./lib');
let failed = 0;
const ok = (step, pass, note = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };

const P = process.env.PATIENT, LAST = process.env.LAST;
if (!P || !LAST || !/^Wftest|^Mobtest/.test(LAST)) { console.log('FAIL | needs PATIENT and LAST of a fictional Wftest/Mobtest patient'); process.exit(1); }
const SERVICE = 'General Medicine OPD Consultation';
// the calendar day N days ahead IN KAMPALA (not in the test machine's own zone)
function kampalaDay(daysAhead) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit' });
  const [mm, dd, yyyy] = f.format(new Date(Date.now() + daysAhead * 86400e3)).split('/');
  return { mm, dd, yyyy, typed: `${mm}/${dd}/${yyyy}` };
}
const eat = (day, hhmm) => { const [h, m] = hhmm.split(':').map(Number); return Date.UTC(+day.yyyy, +day.mm - 1, +day.dd, h - 3, m); };   // EAT = UTC+3, no DST
const show = ms => new Date(ms).toLocaleString('en-GB', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' });
const twelve = hhmm => { const [h, m] = hhmm.split(':').map(Number); return { t: `${String(((h + 11) % 12) + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`, ap: h >= 12 ? 'PM' : 'AM' }; };

(async () => {
  const { b, page, errors } = await browser({ width: 1366, height: 900 });
  const made = []; let why = '', step = 'sign-in';
  // what happened on the wire and in the page, printed only when something fails
  const trail = [], note = x => { trail.push(new Date().toISOString().slice(17, 23) + ' [' + step + '] ' + x); if (trail.length > 400) trail.shift(); };
  page.on('pageerror', e => note('PAGE ERROR ' + (e.stack || e.message).split('\n').slice(0, 5).join(' <- ').slice(0, 700)));
  const api1 = r => /\/openmrs\/ws\/rest/.test(r.url()) && !/auditlog/.test(r.url());
  page.on('request', r => { if (api1(r)) note('> ' + r.method() + ' ' + r.url().replace(BASE, '').slice(0, 110)); });
  page.on('requestfailed', r => { if (api1(r)) note('FAILED ' + r.url().replace(BASE, '').slice(0, 80) + ' ' + (r.failure() || {}).errorText); });
  page.on('response', r => { if (api1(r)) note('< ' + r.status() + ' ' + r.url().replace(BASE, '').slice(0, 80)); });
  async function api(method, url, body) {
    return page.evaluate(async ([m, u, bd]) => {
      const r = await fetch(u, { method: m, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: bd ? JSON.stringify(bd) : undefined });
      let j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, j };
    }, [method, url, body]);
  }
  async function openForm() {
    // a full page load each time: going to the same #/new address again only changes the hash and keeps the old form
    await page.goto('about:blank');
    await page.goto(BASE + '/appointments/#/home/manage/appointments/list/new', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#PatientSearch', { timeout: 30000 });
    // the form rebuilds itself just after it appears, and text typed in that instant is wiped: look and retype, as a person would
    for (let i = 0; i < 4; i++) {
      await page.fill('#PatientSearch', LAST); await page.waitForTimeout(600);
      if ((await page.inputValue('#PatientSearch').catch(() => '')).includes(LAST)) break;
      note('the patient box was wiped while the form loaded: typed again');
    }
    await page.locator('[role=option]', { hasText: LAST }).first().click({ timeout: 20000 });
    const svc = page.locator('input#combo-box').nth(1); await svc.click(); await svc.fill('General Medicine OPD');
    await page.locator('[role=option]', { hasText: SERVICE }).first().click();
    await page.locator('label:has-text("Scheduled")').first().click();
  }
  async function setDate(day) {
    const date = page.locator('input[id="Appointment Date"]'); await date.click();
    ok.dayFirst = /^dd/i.test(await date.getAttribute('placeholder'));
    await page.keyboard.type(ok.dayFirst ? `${day.dd}/${day.mm}/${day.yyyy}` : day.typed, { delay: 30 }); await page.keyboard.press('Escape');
  }
  // fast = Codex's sequence (fill, then choose AM/PM at once, focus still in the time box); slow = a person pausing
  async function setTimes(start, end, fast) {
    const times = page.locator('input#time-selector'), ampm = page.locator('select[id^="time-picker-select"]');
    for (const [i, v] of [[0, start], [1, end]]) {
      const x = twelve(v);
      if (fast) { await times.nth(i).click(); await page.keyboard.press('Control+a'); await page.keyboard.type(x.t, { delay: 20 }); await ampm.nth(i).selectOption(x.ap); }
      else { await times.nth(i).click(); await times.nth(i).fill(''); await page.keyboard.type(x.t, { delay: 80 }); await page.keyboard.press('Tab'); await page.waitForTimeout(700); await ampm.nth(i).selectOption(x.ap); await page.waitForTimeout(700); }
    }
  }
  async function save() {
    const resp = page.waitForResponse(r => r.request().method() === 'POST' && /\/openmrs\/ws\/rest\/v1\/appointment(\?|$)/.test(r.url()), { timeout: 30000 }).catch(() => null);
    await page.click('button:has-text("Check and Save")');
    await page.waitForTimeout(2500);
    const confirm = page.locator('[role=dialog] button:has-text("Save"), [role=dialog] button:has-text("Yes"), button:has-text("Confirm")').last();
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    const r = await resp;
    if (r) return await r.json().catch(() => null);
    why = await page.evaluate(() => [...document.querySelectorAll('[role=dialog], .bx--inline-notification, [class*=onflict], [class*=rror]')].filter(x => x.offsetParent).map(x => x.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' / ').slice(0, 200));
    return null;
  }
  try {
    await login(page, 'demo.reception', 'liverpool');
    const day = kampalaDay(5);
    const before = await api('POST', '/openmrs/ws/rest/v1/appointments/search', { startDate: new Date(eat(day, '00:00')).toISOString(), endDate: new Date(eat(day, '23:59')).toISOString() });
    const busy = Array.isArray(before.j) ? before.j.filter(a => a.patient && a.patient.uuid === P && !/Cancelled|Missed|Completed/.test(a.status)) : null;
    ok('the test day is free for this patient before booking', busy && busy.length === 0, busy ? busy.map(a => a.uuid.slice(0, 8) + ' ' + show(a.startDateTime) + ' ' + a.status).join(', ') || 'free' : 'search failed: HTTP ' + before.status);
    if (!busy || busy.length) throw new Error('leftover bookings on the test day: cancel them first');
    const cases = [
      { name: 'afternoon, AM/PM chosen instantly (Codex sequence)', start: '14:30', end: '15:00', fast: true },
      { name: 'morning, AM/PM chosen instantly', start: '09:15', end: '09:45', fast: true },
      { name: 'noon, with human pauses', start: '12:00', end: '12:30', fast: false },
      { name: 'start corrected from PM to AM after the end was chosen: the end follows', start: '10:30', end: '10:45', custom: async () => {
        await setTimes('22:30', '22:45', true);
        await page.locator('select[id^="time-picker-select"]').nth(0).selectOption('AM'); await page.waitForTimeout(500); } },
      { name: 'keyboard only, quick typist', start: '13:15', end: '13:50', custom: async () => {
        await page.locator('input#time-selector').nth(0).click();
        for (const k of ['0115', 'Tab', 'p', 'Tab', '0150', 'Tab', 'p']) { if (k.length === 4) { await page.keyboard.press('Control+a'); await page.keyboard.type(k, { delay: 60 }); } else await page.keyboard.press(k); } } },
      { name: 'late afternoon, with human pauses, end not the service default', start: '16:10', end: '16:50', fast: false },
    ];
    for (const c of cases) {
      step = c.name.slice(0, 40);
      await openForm(); await setDate(day); if (c.custom) await c.custom(); else await setTimes(c.start, c.end, c.fast);
      const shown = await page.evaluate(() => [...document.querySelectorAll('input#time-selector')].map((t, i) => t.value + ' ' + document.querySelectorAll('select[id^="time-picker-select"]')[i].value).join(' - '));
      const saved = await save();
      const blocked = await page.locator('#vp-appt-fail').isVisible().catch(() => false);
      if (!saved || !saved.uuid) {
        ok(`${c.name}: stored`, false, blocked ? 'save stopped by the guard: ' + (await page.locator('#vp-appt-fail').innerText()) : 'no saved appointment returned; form showed ' + shown + '; screen says: ' + (why || 'nothing'));
        await shot(page, 'wf-appt-time-fail'); continue;
      }
      made.push(saved.uuid);
      const g = await api('GET', `/openmrs/ws/rest/v1/appointment?uuid=${saved.uuid}`);
      const a = g.j || {};
      const wantS = eat(day, c.start), wantE = eat(day, c.end);
      ok(`${c.name}: start stored as entered`, a.startDateTime === wantS, `stored ${show(a.startDateTime)}, wanted ${show(wantS)}; form showed ${shown}`);
      ok(`${c.name}: end stored as entered`, a.endDateTime === wantE, `stored ${show(a.endDateTime)}, wanted ${show(wantE)}`);
      ok(`${c.name}: service, patient and status`, a.service && a.service.name === SERVICE && a.patient && a.patient.uuid === P && a.status === 'Scheduled',
        `${a.service && a.service.name}; ${a.patient && a.patient.uuid === P ? 'right patient' : 'WRONG patient'}; ${a.status}`);
    }
    // the guard, live: a save whose time differs from the form must not leave the browser
    await openForm(); await setDate(day); await setTimes('14:30', '15:00', false);
    let leaked = false;
    const watch = r => { if (r.method() === 'POST' && /appointment/.test(r.url()) && /"startDateTime":"[^"]*T23:30/.test(r.postData() || '')) leaked = true; };
    page.on('request', watch);
    const res = await page.evaluate(d => new Promise(res => {
      const x = new XMLHttpRequest(); x.open('POST', '/openmrs/ws/rest/v1/appointment');
      x.setRequestHeader('Content-Type', 'application/json');
      x.onerror = () => res('error'); x.onload = () => res('sent ' + x.status);
      x.send(JSON.stringify({ startDateTime: `${d.yyyy}-${d.mm}-${String(+d.dd - 1).padStart(2, '0')}T23:30:00.000Z`, endDateTime: `${d.yyyy}-${d.mm}-${d.dd}T12:00:00.000Z` }));
    }), day);
    await page.waitForTimeout(800);
    page.off('request', watch);
    const warn = await page.locator('#vp-appt-fail').innerText().catch(() => '');
    ok('guard: a 2:30 AM request from a 2:30 PM form is stopped in the browser', res === 'error' && !leaked, res);
    ok('guard: the receptionist is told what differs and that nothing was saved', /NOT saved/.test(warn) && /2:30 am/i.test(warn) && /2:30 pm/i.test(warn), warn.slice(0, 160));
  } catch (e) {
    ok('Unexpected error', false, e.message.split('\n')[0]);
    await shot(page, 'wf-appt-time-error').catch(() => {});
  } finally {
    for (const u of made) {
      let r = { status: 0 };
      for (const url of [`/openmrs/ws/rest/v1/appointments/${u}/status-change`, `/openmrs/ws/rest/v1/appointment/${u}/changeStatus`]) {
        r = await api('POST', url, { toStatus: 'Cancelled' }).catch(() => ({ status: 0 }));
        if (r.status >= 200 && r.status < 300) break;
      }
      const after = await api('GET', `/openmrs/ws/rest/v1/appointment?uuid=${u}`).catch(() => ({ j: {} }));
      ok(`cleanup: test appointment ${u.slice(0, 8)} cancelled`, after.j && after.j.status === 'Cancelled', `HTTP ${r.status}, now ${after.j && after.j.status}`);
    }
    const bad = errors.filter(e => /pageerror/.test(e));
    ok('no uncaught page errors', bad.length === 0, bad.length ? [...new Set(bad)].slice(0, 4).join(' || ').slice(0, 500) : 'none');
    if (failed) console.log('  trail:\n    ' + trail.join('\n    '));
    await b.close();
    console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED');
    process.exitCode = failed ? 1 : 0;
  }
})();
