// Read the figures the dashboards DISPLAY (Home "today at a glance" as Administrator and Ward Nurse; Billing dashboard as
// Cashier) and print them as JSON for scripts/journey-multi.sh to compare with the databases.   run-test.sh dash-check.js
const { browser, BASE, BILLING } = require('./lib');
async function home(title) {
  const { b, page } = await browser({ width: 1440, height: 900 });
  try {
    await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
    await page.click(`#vp-cards .vp-card:has(.vp-card-title:text-is("${title}"))`);
    await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
    await page.waitForSelector('.vp-dash .vp-stat', { timeout: 30000 });
    await page.waitForFunction(() => !document.querySelector('.vp-dash .vp-stat.vp-loading'), null, { timeout: 30000 }).catch(() => {});
    return await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.vp-dash .vp-stat')].map(s =>
      [s.querySelector('.vp-stat-label').textContent.trim(), s.querySelector('.vp-stat-num').textContent.trim()])));
  } finally { await b.close(); }
}
async function billing() {
  const { b, page } = await browser({ width: 1440, height: 900 });
  try {
    await page.goto(BILLING + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#vp-bcards .vp-card', { timeout: 60000 });
    await page.click('#vp-bcards .vp-card');
    await page.waitForURL(/\/admin/, { timeout: 60000 });
    await page.goto(BILLING + '/admin/dashboard', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    const text = await page.evaluate(() => document.body.innerText);
    const grab = label => { const m = text.match(new RegExp('([\\d,.]+|USh\\s*[\\d,.]+)\\s*\\n\\s*' + label, 'i')); return m ? m[1].replace(/[^\d.]/g, '') : null; };
    return { 'Amount Due': grab('Amount Due'), Customers: grab('Customers'), Invoices: grab('Invoices') };
  } finally { await b.close(); }
}
(async () => {
  const out = {};
  for (const [k, f] of [['admin', () => home('Administrator')], ['nurse', () => home('Ward Nurse')], ['billing', billing]]) {
    try { out[k] = await f(); } catch (e) { out[k] = { error: e.message.split('\n')[0] }; }
  }
  console.log('DASH ' + JSON.stringify(out));
})();
