// The sign-in page's two questions ("who is signed in?" and its settings) asked at the same moment as a sign-out: OpenMRS itself answers some of these with error 500 (the sign-out
// wipes a temporary permission the question needs). The web server asks once more. (401 = "session timed out",
// asked with the session that was just signed out: correct, the screens then show the sign-in.)
const { browser, BASE } = require('./lib'); let bad = 0;
const ok = (s, p, n = '') => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
(async () => {
  const { b, page } = await browser();
  try {
    await page.goto(BASE + '/bahmni/home/index.html#/login', { waitUntil: 'domcontentloaded' }); await page.waitForSelector('form[name=loginForm]', { state: 'attached', timeout: 45000 });
    const settings = '/openmrs/ws/rest/v1/bahmnicore/sql/globalproperty?property=locale.allowed.list';
    const c = await page.evaluate(async settings => { const n = {}; for (let i = 0; i < 120; i++) { const q = Array.from({ length: 6 }, (x, k) => fetch(k % 2 ? settings : '/openmrs/ws/rest/v1/session', { cache: 'no-store' })); q.splice(i % 6, 0, fetch('/openmrs/ws/rest/v1/session', { method: 'DELETE' }).then(() => null)); for (const r of await Promise.all(q)) if (r) n[r.status] = (n[r.status] || 0) + 1; } return n; }, settings);
    ok('720 questions during 120 sign-outs, never a server error', c[200] + (c[401] || 0) === 720 && c[200] > 300, JSON.stringify(c));
  } catch (e) { ok('unexpected error', false, e.message.split('\n')[0]); }
  await b.close(); console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exitCode = bad ? 1 : 0;
})();
