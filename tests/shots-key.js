// Quick visual check of key screens after a design change (read-only): sign-in, Home (Reception), Appointments list +
// calendar, Ask Vipers AI panel. Saves out/key-*.png.   run-test.sh shots-key.js [MOBILE=1]
const { browser, BASE, OUT } = require('./lib');
(async () => {
  const { b, page } = await browser({ width: 1440, height: 900 });
  const snap = async (n) => { await page.waitForTimeout(2500); await page.screenshot({ path: `${OUT}/key-${n}.png` }); console.log('saved key-' + n); };
  await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 }); await snap('1-login');
  await page.click('#vp-cards .vp-card:has(.vp-card-title:text-is("Reception"))');
  await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
  const skip = page.locator('#vipers-root .vp-tour button:has-text("Skip")');
  await skip.waitFor({ state: 'visible', timeout: 6000 }).then(() => skip.click()).catch(() => {});
  await page.waitForTimeout(3000); await snap('2-home');
  await page.click('#vipers-root .vp-ai-btn'); await page.waitForTimeout(800);
  await page.fill('#vipers-root .vp-ai input', 'How do I register a patient?'); await page.press('#vipers-root .vp-ai input', 'Enter');
  await snap('3-ai');
  await page.goto(BASE + '/appointments/#/home/manage/appointments/list', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3000);
  const got = page.locator('#vipers-root .vp-toast button:has-text("Got it")'); if (await got.isVisible().catch(() => false)) await got.click();
  await snap('4-appt-list');
  await page.goto(BASE + '/appointments/#/home/manage/appointments/calendar', { waitUntil: 'domcontentloaded' }); await snap('5-appt-calendar');
  await page.goto(BASE + '/bahmni-v2/registration/search', { waitUntil: 'domcontentloaded' }); await snap('6-registration');
  // night mode (the switch stores vipers.theme=evening): the same screens must still read well
  await page.evaluate(() => localStorage.setItem('vipers.theme', 'evening'));
  await page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2500); await snap('7-night-home');
  await page.goto(BASE + '/appointments/#/home/manage/appointments/list', { waitUntil: 'domcontentloaded' }); await snap('8-night-appt');
  await page.click('#vipers-root .vp-ai-btn').catch(() => {}); await snap('9-night-ai');
  await b.close();
  // clinical screens as the Doctor (Reception may not open Clinical), night mode
  const d = await browser({ width: 1440, height: 900 });
  await d.page.addInitScript(() => localStorage.setItem('vipers.theme', 'evening'));   // set before any page script runs
  await d.page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
  await d.page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
  await d.page.click('#vp-cards .vp-card:has(.vp-card-title:text-is("Doctor"))');
  await d.page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
  const uuid = await d.page.evaluate(() => fetch('/openmrs/ws/rest/v1/patient?q=Nakato&v=custom:(uuid)', { headers: { Accept: 'application/json' } }).then(r => r.json()).then(j => j.results[0].uuid));
  for (const [n, u] of [['10-night-clinical-list', '/bahmni/clinical/#/default/patient/search'], ['11-night-dashboard', `/bahmni/clinical/#/default/patient/${uuid}/dashboard`]]) {
    await d.page.goto(BASE + u, { waitUntil: 'domcontentloaded' }); await d.page.waitForTimeout(3500);
    await d.page.screenshot({ path: `${OUT}/key-${n}.png` }); console.log('saved key-' + n);
  }
  await d.page.evaluate(() => localStorage.setItem('vipers.theme', 'day'));
  await d.page.goto(BASE + `/bahmni/clinical/#/default/patient/${uuid}/dashboard`, { waitUntil: 'domcontentloaded' });
  await d.page.evaluate(() => { localStorage.setItem('vipers.theme', 'day'); document.documentElement.classList.remove('vp-dark'); });
  await d.page.waitForTimeout(3500); await d.page.screenshot({ path: `${OUT}/key-12-day-dashboard.png` }); console.log('saved key-12-day-dashboard');
  await d.b.close();
})();
