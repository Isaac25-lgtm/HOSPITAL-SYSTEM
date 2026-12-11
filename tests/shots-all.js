// Visual audit: sign in with every role card, open every Home tile and the main deeper screens, and save a
// screenshot of each (out/audit/<role>-<n>-<name>.png) plus console errors / failed requests per screen.
// Read-only: it opens screens, never saves anything.   run-test.sh shots-all.js [MOBILE=1]
const { browser, BASE, BILLING, OUT } = require('./lib');
const fs = require('fs'), path = require('path');
const DIR = path.join(OUT, 'audit' + (process.env.MOBILE === '1' ? '-phone' : ''));
fs.mkdirSync(DIR, { recursive: true });
const report = [];
const ROLES = [['Reception', 'reception'], ['Doctor', 'doctor'], ['Ward Nurse', 'nurse'], ['Laboratory', 'lab'], ['Administrator', 'admin'], ['Cashier', 'cashier']];
const DEEP = {
  doctor: async (page, go) => {
    const uuid = await page.evaluate(() => fetch('/openmrs/ws/rest/v1/patient?q=Nakato&v=custom:(uuid)', { headers: { Accept: 'application/json' } }).then(r => r.json()).then(j => j.results[0] && j.results[0].uuid));
    if (uuid) {
      await go('patient-dashboard', `/bahmni/clinical/#/default/patient/${uuid}/dashboard`);
      await go('consultation-orders', `/bahmni/clinical/#/default/patient/${uuid}/dashboard/orders?encounterUuid=active`);
      await go('consultation-meds', `/bahmni/clinical/#/default/patient/${uuid}/dashboard/treatment?encounterUuid=active&tabConfigName=allMedicationTabConfig`);
      await go('consultation-observations', `/bahmni/clinical/#/default/patient/${uuid}/dashboard/concept-set-group/observations?encounterUuid=active`);
    }
  },
  reception: async (page, go) => {
    const uuid = await page.evaluate(() => fetch('/openmrs/ws/rest/v1/patient?q=Nakato&v=custom:(uuid)', { headers: { Accept: 'application/json' } }).then(r => r.json()).then(j => j.results[0] && j.results[0].uuid));
    await go('registration-new', '/bahmni/registration/#/patient/new');
    if (uuid) await go('registration-edit', `/bahmni/registration/#/patient/${uuid}`);
  },
  nurse: async (page, go) => { await go('adt-search', '/bahmni/adt/#/patient/search'); },
  lab: async (page, go) => { await go('lab-home', '/lab/home'); },
};

async function shot(page, role, n, name) {
  const f = `${role}-${String(n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40)}.png`;
  await page.screenshot({ path: path.join(DIR, f), fullPage: false }).catch(() => {});
  return f;
}
async function settle(page) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForTimeout(2500);
  // wait for loaders to go (max 20 s)
  for (let i = 0; i < 20; i++) {
    const busy = await page.evaluate(() => [...document.querySelectorAll('#overlay, .loader, .cds--loading, .bx--loading')].some(e => e.offsetParent !== null)).catch(() => false);
    if (!busy) break; await page.waitForTimeout(1000);
  }
  const skip = page.locator('#vipers-root .vp-tour button:has-text("Skip")');
  if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => {});
}

(async () => {
  for (const [title, role] of ROLES) {
    const { b, page } = await browser({ width: 1440, height: 900 });
    let n = 0, errs = [], bad = [];
    page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
    page.on('response', r => { if (r.status() >= 400 && !/favicon|s81c/.test(r.url())) bad.push(`${r.status()} ${r.url().replace(BASE, '').slice(0, 120)}`); });
    const go = async (name, url) => {
      errs = []; bad = [];
      const t0 = Date.now();
      await page.goto(url.startsWith('http') ? url : BASE + url, { waitUntil: 'domcontentloaded' }).catch(e => errs.push('goto ' + e.message.slice(0, 80)));
      await settle(page);
      const f = await shot(page, role, ++n, name);
      // upstream product names that users must not see (VIPERS HOSPITAL is the product): tab title, visible text,
      // image alt text and tooltips
      const traces = await page.evaluate(() => {
        const re = /\b(bahmni|openmrs|crater|carbon design|ibm plex|atomfeed|implementer interface)\b/i, hits = new Set();
        const take = (where, s) => { if (s && re.test(s)) hits.add(where + ': ' + s.trim().replace(/\s+/g, ' ').slice(0, 90)); };
        take('title', document.title);
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let t = w.nextNode(); t; t = w.nextNode()) { const p = t.parentElement; if (p && p.offsetParent !== null && !p.closest('#vipers-root .vp-panel')) take('text', t.nodeValue); }
        document.querySelectorAll('img[alt], [title], [aria-label]').forEach(e => { if (e.offsetParent !== null) { take('alt', e.getAttribute('alt')); take('tooltip', e.getAttribute('title')); take('label', e.getAttribute('aria-label')); } });
        return [...hits].slice(0, 8);
      }).catch(() => []);
      report.push({ role, name, url: page.url().replace(BASE, ''), ms: Date.now() - t0, file: f, errors: errs.slice(0, 5), failed: [...new Set(bad)].slice(0, 6), traces });
      console.log(`${role} | ${name} | ${Date.now() - t0} ms | ${page.url().replace(BASE, '')} | err ${errs.length} | failed ${bad.length} | traces ${traces.length}`);
      traces.forEach(t => console.log(`   TRACE ${t}`));
    };
    try {
      await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
      if (role === 'reception') { await page.waitForTimeout(1500); await shot(page, 'login', 1, 'bahmni-login'); }
      if (role === 'cashier') {
        // Billing: its own sign-in card on the billing host
        await go('billing-login', BILLING + '/');
        await page.waitForSelector('#vp-bcards .vp-card', { timeout: 60000 });
        await page.click('#vp-bcards .vp-card');
        await page.waitForURL(/\/admin/, { timeout: 60000 }).catch(() => {});
        for (const [nm, u] of [['billing-dashboard', '/admin/dashboard'], ['billing-customers', '/admin/customers'], ['billing-items', '/admin/items'], ['billing-invoices', '/admin/invoices'], ['billing-invoice-new', '/admin/invoices/create'], ['billing-payments', '/admin/payments']])
          await go(nm, BILLING + u);
      } else {
        await page.click(`#vp-cards .vp-card:has(.vp-card-title:text-is("${title}"))`);
        await page.waitForURL(/bahmni-v2\/home|dashboard/, { timeout: 90000 }).catch(() => {});
        await go('home', '/bahmni-v2/home/');
        // every tile on Home
        const tiles = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => ({ t: (a.innerText || a.getAttribute('aria-label') || '').trim().split('\n')[0], h: a.href }))
          .filter(x => x.t && /\/(bahmni|bahmni-v2|lab|appointments|implementer-interface|metabase|openmrs)\//.test(x.h) && !/home\/?$|#\/login|logout/i.test(x.h)));
        const seen = new Set();
        for (const t of tiles) { if (seen.has(t.h)) continue; seen.add(t.h); await go('tile-' + t.t, t.h); }
        if (DEEP[role]) await DEEP[role](page, go);
      }
    } catch (e) { console.log(`${role} | FLOW ERROR | ${e.message.split('\n')[0]}`); }
    await b.close();
  }
  fs.writeFileSync(path.join(DIR, 'report.json'), JSON.stringify(report, null, 1));
  console.log('screens: ' + report.length);
})();
