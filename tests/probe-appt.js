// Read-only probe of the Appointments app structure (for the redesign): list view, calendar view, filters, buttons.
const { browser, BASE, OUT } = require('./lib');
(async () => {
  const { b, page } = await browser({ width: 1440, height: 900 });
  await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
  await page.click('#vp-cards .vp-card:has(.vp-card-title:text-is("Reception"))');
  await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
  for (const [name, url] of [['list', '/appointments/#/home/manage/appointments/list'], ['calendar', '/appointments/#/home/manage/appointments/calendar']]) {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(5000);
    await page.screenshot({ path: `${OUT}/appt-${name}.png` });
    console.log(`\n===== ${name} ${page.url().replace(BASE, '')}`);
    console.log(await page.evaluate(() => {
      const d = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 4).join('.') : '');
      const out = [];
      // structure: ancestors of key texts
      for (const t of ['Show selected', 'General Medicine', 'Today', 'List view', 'Calendar', 'Check-in', 'No appointments found', 'Provider', 'Add new appointment', 'Add']) {
        const el = [...document.querySelectorAll('body *')].find(e => e.children.length <= 1 && (e.textContent || '').trim() === t);
        if (!el) { out.push(`"${t}": not found`); continue; }
        let chain = [], x = el; for (let i = 0; i < 5 && x && x !== document.body; i++, x = x.parentElement) chain.push(d(x));
        out.push(`"${t}": ${chain.join(' < ')}`);
      }
      out.push('buttons: ' + [...document.querySelectorAll('button, a.button, .btn')].filter(e => e.offsetParent).map(e => `${(e.innerText || e.title || '').trim().slice(0, 22)}{${d(e)}}`).slice(0, 30).join(' | '));
      out.push('links with new/add: ' + [...document.querySelectorAll('a[href*="new"], a[ui-sref*="new"], [ng-click*="new" i], [ng-click*="create" i]')].map(e => `${(e.innerText || '').trim().slice(0, 25)} hidden=${!e.offsetParent} {${d(e)}}`).join(' | '));
      return out.join('\n');
    }));
  }
  await b.close();
})();
