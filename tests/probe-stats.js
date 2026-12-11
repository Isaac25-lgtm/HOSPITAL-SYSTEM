const { browser, login, BASE } = require('./lib');
(async () => {
  const { b, page } = await browser({ width: 1366, height: 900 });
  await login(page, 'demo.doctor', 'arsenal');
  await page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(6000);
  console.log('V2HOME', page.url(), await page.locator('#vp-stats-tile').count(), (await page.evaluate(() => [...document.querySelectorAll('a')].map(a => a.getAttribute('href')).filter(Boolean).slice(0, 30).join(' '))));
  await page.goto(BASE + '/vipers-stats/', { waitUntil: 'domcontentloaded' });
  await page.locator('.bs-sec').nth(8).waitFor({ timeout: 60000 });
  console.log('EMPTY', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.bs-empty')].map(e => e.textContent))));
  await b.close();
})();
