// Read-only DOM probe for styling: classes and colours of elements on screens that need visual fixes.
const { browser, BASE } = require('./lib');
async function cardLogin(page, title) {
  await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
  await page.click(`#vp-cards .vp-card:has(.vp-card-title:text-is("${title}"))`);
  await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
}
const dump = (sel, n = 12) => `[...document.querySelectorAll(${JSON.stringify(sel)})].slice(0,${n}).map(e=>{const c=getComputedStyle(e);return e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+' .'+String(e.className).trim().split(/\\s+/).join('.')+' | bg '+c.backgroundColor+' | color '+c.color+' | "'+(e.innerText||e.getAttribute('src')||'').trim().replace(/\\s+/g,' ').slice(0,40)+'"'}).join('\\n')`;
(async () => {
  const { b, page } = await browser({ width: 1440, height: 900 });
  await cardLogin(page, 'Doctor');
  const uuid = await page.evaluate(() => fetch('/openmrs/ws/rest/v1/patient?q=Nakato&v=custom:(uuid)', { headers: { Accept: 'application/json' } }).then(r => r.json()).then(j => j.results[0].uuid));
  const probes = [
    ['clinical dashboard header buttons', `/bahmni/clinical/#/default/patient/${uuid}/dashboard`, ['.opd-header-wrapper button, .opd-header-wrapper a, .opd-header-wrapper .btn', '.patient-header, .patient-info, [class*=patient-header]', '.dashboard-section h2, .section-title a, .section-title']],
    ['clinical patient list', '/bahmni/clinical/#/default/patient/search', ['li.active-patient img', 'li.active-patient', '.tabs li, .tab-item']],
    ['lab home', '/lab/home', ['h1, h2, h3, h4, p', 'table, th, td a', '.bx--header *[class*=header__]', 'img']],
    ['appointments', '/appointments/#/home/manage/summary', ['.app-tabs li, [class*=tab] a, [class*=tab] li, ul li a', '.app-header *, header *']],
    ['registration v2 search', '/bahmni-v2/registration/search', ['main *[class*=search], main [class*=Search], main [class*=container]', 'main button']],
    ['documents', '/bahmni/document-upload/?encounterType=Patient%20Document&topLevelConcept=Patient%20Document&defaultOption=Patient%20file#/search', ['body > div *[class], h1, h2, table, input, button']],
    ['reports', '/bahmni/reports/#/dashboard/reports', ['table, th, button, select, .reports-wrapper *[class]']],
  ];
  for (const [name, url, sels] of probes) {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(4500);
    console.log(`\n===== ${name}  (${page.url().replace(BASE, '')})`);
    for (const s of sels) { console.log(`--- ${s}`); console.log(await page.evaluate(dump(s)).catch(e => 'ERR ' + e.message.slice(0, 80))); }
  }
  await b.close();
})();
