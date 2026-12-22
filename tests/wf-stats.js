// Biostatistics page in a real browser: access by role, every section renders, period switching, tables, a finite page
// that ends, night mode and phone layout (screenshots in /t/out: stats-desktop, stats-dark, stats-phone, stats-denied).
const { browser, login, shot, BASE } = require('./lib');
const R = [];
const ok = (name, pass, note = '') => { R.push({ name, pass }); console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${note}`); };
const errors = [];

async function open(page) {
  page.on('pageerror', e => errors.push('pageerror ' + e.message.slice(0, 120)));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|patientImage/.test(m.text())) errors.push('console ' + m.text().slice(0, 120)); });
  const t = Date.now();
  await page.goto(BASE + '/vipers-stats/', { waitUntil: 'domcontentloaded' });
  await page.locator('.bs-sec').nth(8).waitFor({ timeout: 60000 });
  return Date.now() - t;
}

(async () => {
  let { b, page } = await browser({ width: 1366, height: 900 });
  try {
    await login(page, 'demo.doctor', 'arsenal');
    // Home tile for a role with the privilege
    await page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' });
    const tile = await page.locator('#vp-stats-tile').waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
    ok('Home shows the Biostatistics tile to a doctor', tile);
    const ms = await open(page);
    ok('Biostatistics opens and renders', true, `${ms} ms`);
    const s = await page.evaluate(() => ({
      sections: document.querySelectorAll('.bs-sec').length,
      figs: document.querySelectorAll('.bs-fig').length,
      svgs: document.querySelectorAll('.bs-fig svg').length,
      kpis: document.querySelectorAll('.bs-kpi').length,
      empty: [...document.querySelectorAll('.bs-empty')].map(e => e.textContent.slice(0, 80)),
      broken: [...document.querySelectorAll('.bs-sec .bs-empty')].filter(e => /could not be prepared/.test(e.textContent)).length,
      demo: !!document.querySelector('.bs-demo'),
      end: (document.querySelector('.bs-end') || {}).textContent || '',
      lines: (window.VIPERS_STATS && window.VIPERS_STATS.lines || []).length,
      nan: /NaN|undefined|Infinity/.test(document.getElementById('bs').innerText),
    }));
    ok('all twelve sections render', s.sections >= 12 && s.broken === 0, `${s.sections} sections, ${s.broken} failed`);
    ok('charts drawn', s.svgs >= (process.env.LAN ? 10 : 20), `${s.figs} figures, ${s.svgs} charts`);
    ok('six headline figures', s.kpis === 6, `${s.kpis}`);
    ok('no NaN / undefined / Infinity on the page', !s.nan);
    if (process.env.LAN) ok("a hospital's figures are not called fictional", !s.demo); else ok('marked as fictional demo data', s.demo);
    ok('page ends with "End of report"', /End of report/.test(s.end), s.end.slice(0, 60));
    ok('figures shared with Ask Vipers AI', s.lines >= (process.env.LAN ? 1 : 8), `${s.lines} lines`);
    // finite page: scrolling to the bottom does not load more
    const h1 = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let i = 0; i < 3; i++) { await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(800); }
    const h2 = await page.evaluate(() => document.documentElement.scrollHeight);
    ok('the page has an end (no endless scrolling)', h2 === h1, `${h1} -> ${h2} px`);
    await page.evaluate(() => window.scrollTo(0, 0));
    // a table view for the first chart
    await page.locator('.bs-tbtn').first().click();
    const rows = await page.locator('.bs-tablewrap').first().locator('tr').count();
    ok('Table view lists the chart values', rows >= (process.env.LAN ? 1 : 5), `${rows} rows`);
    // periods
    for (const name of ['Daily', 'Weekly', 'Monthly', 'Quarterly']) {
      const btn = page.locator(`.bs-seg button:has-text("${name}")`);
      if (!(await btn.count())) { ok(`period ${name}`, false, 'button missing'); continue; }
      await btn.click();
      await page.waitForTimeout(700);
      const st = await page.evaluate(n => ({ on: [...document.querySelectorAll('.bs-seg button')].find(x => x.textContent.includes(n)).getAttribute('aria-checked'),
        secs: document.querySelectorAll('.bs-sec').length, bad: [...document.querySelectorAll('.bs-empty')].filter(e => /could not be prepared/.test(e.textContent)).length,
        nan: /NaN|undefined|Infinity/.test(document.getElementById('bs').innerText) }), name);
      ok(`period ${name}: renders`, st.on === 'true' && st.secs >= 12 && !st.bad && !st.nan, JSON.stringify(st));
    }
    await page.locator('.bs-seg button:has-text("Monthly")').click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: '/t/out/stats-desktop.png', fullPage: true });
    // night mode
    await page.evaluate(() => localStorage.setItem('vipers.theme', 'evening'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.bs-sec').nth(8).waitFor({ timeout: 60000 });
    const dark = await page.evaluate(() => ({ on: document.documentElement.classList.contains('vp-dark'), bg: getComputedStyle(document.querySelector('.bs-sec') || document.body).backgroundColor }));
    ok('night mode applies to Biostatistics', dark.on, JSON.stringify(dark));
    await page.screenshot({ path: '/t/out/stats-dark.png', fullPage: false });
    await page.evaluate(() => localStorage.removeItem('vipers.theme'));
    await b.close();

    // phone
    ({ b, page } = await browser({ width: 390, height: 844 }));
    await login(page, 'demo.doctor', 'arsenal');
    await open(page);
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok('phone: no sideways scrolling', ov <= 1, `${ov}px wider than the screen`);
    await page.screenshot({ path: '/t/out/stats-phone.png', fullPage: false });
    await b.close();

    // a role without the privilege
    ({ b, page } = await browser({ width: 1366, height: 900 }));
    await login(page, 'demo.reception', 'liverpool');
    await page.goto(BASE + '/vipers-stats/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4000);
    const denied = await page.evaluate(() => ({ text: document.getElementById('bs').innerText.slice(0, 200), secs: document.querySelectorAll('.bs-sec').length }));
    const api = await page.evaluate(() => fetch('/openmrs/vipers-stats/data').then(r => r.status));
    ok('reception: figures refused (403) and no sections shown', api === 403 && denied.secs === 0, `HTTP ${api}; "${denied.text.replace(/\s+/g, ' ').slice(0, 90)}"`);
    await shot(page, 'stats-denied');
    const anon = await (await browser()).page;
    const r = await anon.request.get(BASE + '/openmrs/vipers-stats/data').catch(() => null);
    ok('signed out: figures refused', r && (r.status() === 401 || r.status() === 302 || r.status() === 403), `HTTP ${r && r.status()}`);
  } catch (e) {
    ok('Unexpected error', false, e.message.split('\n')[0]);
    await shot(page, 'wf-stats-fail').catch(() => {});
  }
  console.log('ERRORS', errors.slice(0, 8).join(' || '));
  ok('no script errors in the page', errors.filter(e => /pageerror/.test(e)).length === 0, errors.length + ' logged');
  console.log('RESULTS', JSON.stringify(R));
  await b.close();
  process.exit(0);
})();
