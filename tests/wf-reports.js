// Run every configured report (as demo.admin) and check what comes back, not just HTTP 200. Exit 1 on any failure.
// (Printing of prescriptions and registration cards: wf-prints.js.)
const { browser, login, BASE } = require('./lib');
let failed = 0;
const ok = (step, pass, note = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };
const day = back => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(Date.now() - back * 86400e3));   // yyyy-mm-dd in Kampala
(async () => {
  const { b, page, errors } = await browser({ width: 1366, height: 768 });
  try {
    await login(page, 'demo.admin', 'fulham');
    await page.goto(BASE + '/bahmni/reports/#/dashboard/reports', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4000);
    const cfg = await page.evaluate(() => fetch('/bahmni_config/openmrs/apps/reports/reports.json').then(r => r.json()).catch(() => ({})));
    const names = Object.values(cfg).map(r => r.name).filter(Boolean);
    ok('reports are configured', names.length > 0, `${names.length}`);
    const screen = await page.evaluate(() => document.body.innerText);
    ok('every configured report is listed on the Reports screen', names.every(n => screen.includes(n)), names.filter(n => !screen.includes(n)).join(', ') || 'all listed');
    const from = day(30), to = day(0);
    for (const n of names) {
      const t = Date.now();
      const r = await page.request.get(`${BASE}/bahmnireports/report?name=${encodeURIComponent(n)}&startDate=${from}&endDate=${to}&responseType=text/html&paperSize=A4&appName=reports`, { timeout: 120000 }).catch(e => ({ status: () => 0, text: async () => e.message }));
      const body = await r.text(), plain = body.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
      const good = r.status() === 200 && /<table/i.test(body) && plain.length > 20 && !/Internal Server Error|Exception|Could not authenticate/i.test(plain);
      ok(`report "${n}": a real report comes back`, good, `HTTP ${r.status()} ${Date.now() - t} ms; ${plain.length} characters; ${plain.slice(0, 110)}`);
    }
  } catch (e) { ok('Unexpected error', false, e.message.split('\n')[0]); }
  const bad = [...new Set(errors)];
  ok('no uncaught page errors or 5xx', bad.length === 0, bad.slice(0, 4).join(' || ') || 'none');
  await b.close();
  console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED');
  process.exitCode = failed ? 1 : 0;
})();
