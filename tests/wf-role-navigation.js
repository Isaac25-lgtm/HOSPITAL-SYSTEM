// Read-only browser acceptance. Run beside tests/lib.js in the Playwright container.
// Block requests outside the two hospital origins. This models a working LAN without WAN at the browser only.
const { browser, BASE, BILLING } = require('./lib');
const titles = [
  'Registration',
  'Clinical',
  'Lab Entry',
  'In-Patient',
  'Billing',
  'Appointment Scheduling',
  'Patient Documents',
  'Reports',
  'Admin',
  'Form Builder',
  'Biostatistics',
];
// the next section on a tile; Patient Documents points to Reports only for people who have Reports (Reception does not)
let has = [];
const wants = (id, next) => (id >= 7 || (id === 6 && !has.includes(7)) ? !next : next === titles[id + 1]);
const urls = [
  /registration/,
  /clinical/,
  /^\/lab\/?$/,
  /adt/,
  /to-billing/,
  /appointments/,
  /document-upload/,
  /reports/,
  /admin/,
  /implementer-interface/,
  /vipers-stats/,
];
if (!/^https:\/\/demo\.34-35-35-53\.sslip\.io$/.test(BASE))
  throw Error('Only the fictional public demo may run this test');
const roles = {
  Administrator: ['admin', 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  Laboratory: ['lab', 0, 2],
  'Ward Nurse': ['nurse', 0, 1, 3],
  Reception: ['reception', 0, 5, 6],
  Doctor: ['doctor', 0, 1, 3, 5, 6, 7, 10],
  Cashier: ['cashier', 0, 4],
};
let failed = 0;
function check(msg, pass, note = '') {
  console.log((pass ? 'PASS' : 'FAIL') + ' | ' + msg + ' | ' + note);
  if (!pass) failed++;
}
(async () => {
  for (const [role, [user, ...needs]] of Object.entries(roles)) {
    const { b, page, ctx, errors } = await browser();
    const external = new Set();
    try {
      await ctx.route('**/*', (route) => {
        const u = new URL(route.request().url());
        if ([BASE, BILLING].includes(u.origin)) return route.continue();
        external.add(u.hostname);
        return route.abort();
      });
      await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
      const card = page.locator('#vp-cards .vp-card').filter({ has: page.getByText(role, { exact: true }) });
      await card.waitFor();
      const t = Date.now();
      await card.click();
      const tile = 'a[class*="AppTile_tile"][data-testid]';
      await page.locator(tile).first().waitFor({ timeout: 50000 });
      const login = Date.now() - t;
      const skip = page.locator('#vipers-root .vp-tour button:has-text("Skip")');
      if (await skip.isVisible()) await skip.click();
      await page.waitForTimeout(2100);
      const who = await page.evaluate(() =>
        fetch('/openmrs/ws/rest/v1/session?v=custom:(user:(username))', {
          headers: { Accept: 'application/json' },
        })
          .then((r) => r.json())
          .then((j) => j.user?.username),
      );
      check(role + ' session', who === 'demo.' + user, login + 'ms to first tile');
      await page.mouse.move(1, 1);
      await page.waitForTimeout(500);
      const data = await page.$$eval(tile, (els) =>
        els
          .map((a) => {
            const r = a.getBoundingClientRect();
            return {
              name: a.querySelector('h2')?.innerText.trim(),
              path: new URL(a.href).pathname,
              brief: !!a.querySelector('.vp-tile-brief'),
              next: a.querySelector('.vp-tile-next')?.textContent.slice(7),
              x: r.x,
              y: r.y,
              w: r.width,
              h: r.height,
            };
          })
          .filter((x) => x.w && x.h)
          .sort((a, b) => (Math.abs(a.y - b.y) < 12 ? a.x - b.x : a.y - b.y)),
      );
      console.log(
        'LAYOUT',
        role,
        data.map((d) => [d.name, d.path, Math.round(d.x), Math.round(d.y)].join(' ')).join('|'),
      );
      const ids = data.map((d) => titles.indexOf(d.name));
      has = ids;
      check(
        role + ' visible order and required tiles',
        JSON.stringify(ids) === JSON.stringify(needs) &&
          ids.every((x, i) => x >= 0 && (!i || ids[i - 1] < x)),
        data.map((d) => d.name).join(' > '),
      );
      check(
        role + ' links and next section',
        data.every(
          (d, i) =>
            urls[ids[i]]?.test(d.path) && d.brief && wants(ids[i], d.next),
        ),
        data
          .filter(
            (d, i) =>
              !d.brief || !urls[ids[i]]?.test(d.path) || !wants(ids[i], d.next),
          )
          .map((d) => JSON.stringify(d))
          .join(),
      );
      check(role + ' stats visibility', ids.includes(10) === ['admin', 'doctor'].includes(user));
      if (['admin', 'lab'].includes(user)) {
        const link = page.locator(tile).filter({ has: page.getByText('Lab Entry', { exact: true }) });
        const start = Date.now();
        const target = await link.getAttribute('target', { timeout: 3000 });
        const dest = target === '_blank' ? ctx.waitForEvent('page') : Promise.resolve(page);
        await link.click({ timeout: 6000 });
        const p = await dest;
        await p.getByText('Active Patient List', { exact: false }).first().waitFor({ timeout: 45000 });
        check(
          role + ' opens Lab Entry',
          new URL(p.url()).pathname.startsWith('/lab'),
          Date.now() - start + 'ms',
        );
      }
      if (needs.includes(6)) {
        if (!page.url().includes('/bahmni-v2/home/'))
          await page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' });
        const link = page.locator(tile).filter({ has: page.getByText('Patient Documents', { exact: true }) });
        await link.waitFor();
        await link.click({ timeout: 8000 });
        const marker = page
          .getByText(/Active Patients|All Patients|relevant privilege|Page not found/i)
          .first();
        await marker.waitFor({ timeout: 20000 }).catch(() => {});
        const body = await page.innerText('body');
        check(
          role + ' Patient Documents opens the patient list',
          /Active Patients|All Patients/i.test(body) && !/relevant privilege|Page not found/i.test(body),
        );
      }
      check(role + ' uncaught errors and 5xx', errors.length === 0, errors.length + ' errors');
      if (errors.length) console.log('ERRORS', role, [...new Set(errors)].slice(0, 6).join(' | ').slice(0, 900));   // Claude: show what they are
    } catch (e) {
      check(role + ' navigation', false, e.message.split('\n')[0]);
    } finally {
      console.log('BLOCKED', role, [...external].join(','));
      await b.close();
    }
  }
  console.log('END failures=' + failed);
  process.exitCode = failed ? 1 : 0;
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
