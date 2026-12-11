// Read-only: markup of the Appointments service filter tree and the search / add-button row (for styling).
const { browser, BASE } = require('./lib');
(async () => {
  const { b, page } = await browser({ width: 1440, height: 900 });
  await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
  await page.click('#vp-cards .vp-card:has(.vp-card-title:text-is("Reception"))');
  await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
  await page.goto(BASE + '/appointments/#/home/manage/appointments/list', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(5000);
  console.log(await page.evaluate(() => {
    const li = document.querySelector('ul.ivh-treeview li.ivh-treeview-node');
    const tidy = h => h.replace(/<!--.*?-->/g, '').replace(/\s(ng-[a-z-]+|ivh-[a-z-]+|aria-[a-z-]+|title)="[^"]*"/g, '').replace(/\s+/g, ' ');
    const btn = document.querySelector('a.add-app-btn'), srch = document.querySelector('input[placeholder*="Patient Name"]');
    const r = e => e && JSON.stringify(e.getBoundingClientRect().toJSON(), (k, v) => typeof v === 'number' ? Math.round(v) : v);
    const chain = e => { const o = []; for (let x = e, i = 0; x && i < 4; x = x.parentElement, i++) o.push(x.tagName.toLowerCase() + '.' + String(x.className).trim().split(/\s+/).slice(0, 3).join('.') + ' pos=' + getComputedStyle(x).position + ' disp=' + getComputedStyle(x).display); return o.join(' < '); };
    return 'TREE NODE:\n' + tidy(li.outerHTML).slice(0, 1600) + '\n\nADD BUTTON ' + r(btn) + '\n  ' + chain(btn) + '\nSEARCH ' + r(srch) + '\n  ' + chain(srch);
  }));
  await b.close();
})();
