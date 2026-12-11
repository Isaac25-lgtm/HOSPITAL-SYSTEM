// Read-only: why a VIPERS rule does not apply - is it parsed, does it match, which upstream rule wins?
const { browser, BASE } = require('./lib');
(async () => {
  const { b, page } = await browser({ width: 1440, height: 900 });
  await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
  await page.click('#vp-cards .vp-card:has(.vp-card-title:text-is("Doctor"))');
  await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
  const uuid = await page.evaluate(() => fetch('/openmrs/ws/rest/v1/patient?q=Nakato&v=custom:(uuid)', { headers: { Accept: 'application/json' } }).then(r => r.json()).then(j => j.results[0].uuid));
  await page.goto(BASE + `/bahmni/clinical/#/default/patient/${uuid}/dashboard`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(5000);
  console.log(await page.evaluate(() => {
    const out = [];
    const sheets = [...document.styleSheets];
    const vp = sheets.find(s => /vipers\.css/.test(s.href || ''));
    out.push('vipers.css loaded: ' + !!vp + (vp ? ' rules=' + vp.cssRules.length : ''));
    if (vp) out.push('parsed rules mentioning consultation-btn: ' + [...vp.cssRules].filter(r => /consultation-btn/.test(r.cssText)).map(r => r.selectorText).join(' || '));
    const byText = t => [...document.querySelectorAll("button, a")].filter(x => (x.textContent || "").trim() === t && x.getClientRects().length);
    out.push("elements with text Consultation: " + byText("Consultation").map(x => x.outerHTML.slice(0, 160)).join(" ## "));
    for (const sel of ["Consultation", "btn-icon"]) {
      const e = sel === "btn-icon" ? [...document.querySelectorAll(".btn-icon")].find(x => x.getClientRects().length && getComputedStyle(x).color === "rgb(136, 175, 40)") : byText(sel)[0];
      if (!e) { out.push(sel + ': not visible'); continue; }
      const cs = getComputedStyle(e);
      out.push(`${sel}: classes="${e.className}" bg=${cs.backgroundColor} img=${cs.backgroundImage.slice(0, 60)} | ancestors: ` +
        (() => { const a = []; for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) a.push(x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + '.' + String(x.className).trim().split(/\s+/).slice(0, 2).join('.')); return a.slice(0, 6).join(' < '); })());
      // upstream rules that set its background with !important
      const hits = [];
      for (const s of sheets) { let rs; try { rs = s.cssRules; } catch { continue; }
        for (const r of rs) if (r.selectorText && r.style && /background/.test(r.style.cssText) && (() => { try { return e.matches(r.selectorText); } catch { return false; } })())
          hits.push(`[${(s.href || 'inline').split('/').pop()}] ${r.selectorText} { ${r.style.cssText.match(/background[^;]*;/g).join(' ')} }`); }
      out.push('  matching background rules:\n    ' + hits.slice(-8).join('\n    '));
    }
    return out.join('\n');
  }));
  await b.close();
})();
