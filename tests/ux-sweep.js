// Usability sweep: every role, every Home tile, the main deeper screens and Billing. For each screen it checks what a
// person needs, not only that the screen works:
//   way back   - a visible way to Home (or, in Billing, back to the hospital system)
//   covered    - buttons, links or fields hidden under the VIPERS buttons / demo bar
//   cut off    - controls that cannot be scrolled into view
//   sideways   - the page is wider than the screen
//   AI         - Ask Vipers AI on screen, not faded, not covered, with its label (never icon-only)
//   on photo   - text with no background of its own, drawn straight on the background picture (listed for the
//                visual check of the screenshots, with its colour)
// Read-only: it opens screens, never saves anything.   run-test.sh ux-sweep.js [MOBILE=1]
const { browser, BASE, BILLING, OUT } = require('./lib');
const fs = require('fs'), path = require('path');
const PHONE = process.env.MOBILE === '1';
const VIEW = PHONE ? { width: 390, height: 844 } : { width: 1440, height: 860 };
const DIR = path.join(OUT, 'ux' + (PHONE ? '-phone' : ''));
fs.mkdirSync(DIR, { recursive: true });
const ROLES = [['Reception', 'reception'], ['Doctor', 'doctor'], ['Ward Nurse', 'nurse'], ['Laboratory', 'lab'], ['Administrator', 'admin'], ['Cashier', 'cashier']];
// a patient who is in clinic now: a consultation can only be opened on an open visit (the first Nakato had none)
const patientUuid = page => page.evaluate(async () => {
  const get = u => fetch(u, { headers: { Accept: 'application/json' } }).then(r => r.json());
  for (const n of ['Nakato', 'Wftest', 'Mobtest', 'Okello', 'Namu']) {
    for (const p of (await get(`/openmrs/ws/rest/v1/patient?q=${n}&limit=30&v=custom:(uuid)`)).results || []) {
      const v = await get(`/openmrs/ws/rest/v1/visit?patient=${p.uuid}&includeInactive=false&v=custom:(uuid)`);
      if ((v.results || []).length) return p.uuid;
    }
  }
  return null;
}).catch(() => null);
const DEEP = {
  doctor: async (page, go) => {
    const uuid = await patientUuid(page);
    if (!uuid) throw new Error('no patient with an open visit: the chart screens were NOT checked');
    await go('patient-dashboard', `/bahmni/clinical/#/default/patient/${uuid}/dashboard`);
    await go('consultation-orders', `/bahmni/clinical/#/default/patient/${uuid}/dashboard/orders?encounterUuid=active`);
    await go('consultation-meds', `/bahmni/clinical/#/default/patient/${uuid}/dashboard/treatment?encounterUuid=active&tabConfigName=allMedicationTabConfig`);
    await go('consultation-observations', `/bahmni/clinical/#/default/patient/${uuid}/dashboard/concept-set-group/observations?encounterUuid=active`);
  },
  reception: async (page, go) => {
    const uuid = await patientUuid(page);
    await go('registration-new', '/bahmni/registration/#/patient/new');
    if (uuid) await go('registration-edit', `/bahmni/registration/#/patient/${uuid}`);
  },
  nurse: async (page, go) => { await go('adt-search', '/bahmni/adt/#/patient/search'); },
  lab: async (page, go) => { await go('lab-home', '/lab/home'); },
};

const FAILS = [];
function evaluateScreen(isBilling) {
  const vis = e => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const mine = e => !!e.closest('#vipers-root');
  const label = e => (e.innerText || e.value || e.getAttribute('aria-label') || e.getAttribute('title') || e.getAttribute('placeholder') || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
  // the hospital's own name only (Crater's copyright line stays: its licence requires it): no name of the software it is built on, in text, titles, tips or picture descriptions
  const NAMES = /\b(bahmni|openmrs|crater|thoughtworks|openelis|odoo)\b/i, names = new Set();
  if (NAMES.test(document.title)) names.add('title: ' + document.title.slice(0, 60));
  for (const e of document.querySelectorAll('body *')) {
    for (const a of ['alt', 'title', 'placeholder', 'aria-label']) { const t = e.getAttribute(a); if (t && NAMES.test(t)) names.add(a + ': ' + t.slice(0, 60)); }
    for (const c of e.childNodes) if (c.nodeType === 3 && NAMES.test(c.nodeValue) && !/copyright/i.test(c.nodeValue) && !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName)) names.add((vis(e) ? 'text: ' : 'hidden text: ') + c.nodeValue.trim().replace(/\s+/g, ' ').slice(0, 80));
  }
  const out = { names: [...names].slice(0, 5), wayBack: 0, covered: [], cutoff: [], sideways: 0, onPhoto: [], ai: '' };
  // Ask Vipers AI must be clearly visible on every screen: on screen, fully opaque, not covered, label showing
  const aiB = document.querySelector('#vipers-root .vp-ai-btn');
  if (!aiB || !vis(aiB)) out.ai = 'missing';
  else {
    const r = aiB.getBoundingClientRect();
    let op = 1; for (let x = aiB; x; x = x.parentElement) op *= +getComputedStyle(x).opacity;
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) out.ai = 'off screen';
    else if (op < 0.9) out.ai = 'faded (opacity ' + op.toFixed(2) + ')';
    else if (!top || !aiB.contains(top) && top !== aiB) out.ai = 'covered by ' + (top ? (String(top.className).split(' ')[0] || top.tagName) : 'nothing');
    else if (!/Ask Vipers AI/.test(aiB.innerText)) out.ai = 'label hidden (icon only)';
  }
  // way back
  const homeSel = isBilling ? '#vipers-root .vp-home-btn' :
    'a[href*="/home"], a[href*="#/dashboard"], [aria-label*="Home" i], [title*="Home" i], .fa-home, #vp-brand, a.back-btn, .back-btn, [aria-label*="Back" i], [title*="Back" i], .cds--header__name, a.brand-main';
  out.wayBack = [...document.querySelectorAll(homeSel)].filter(vis).length;
  // covered by our fixed controls, and cut off (cannot be scrolled into view)
  const H = innerHeight, W = innerWidth;
  const ctrls = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab]')]
    .filter(e => !mine(e) && vis(e) && !e.closest('[aria-hidden=true], .cds--side-nav:not(.cds--side-nav--expanded), .ngdialog-content[style*="display: none"]')).slice(0, 400);
  // remember every scroll position we may change (the page and any scrolling panel), to put them back afterwards
  const scrolled = new Map();
  const keep = e => { for (let x = e.parentElement; x; x = x.parentElement) if (!scrolled.has(x) && (x.scrollTop || x.scrollLeft || x.scrollHeight > x.clientHeight)) scrolled.set(x, [x.scrollLeft, x.scrollTop]); };
  const sx = scrollX, sy = scrollY;
  // 'instant': pages with CSS smooth scrolling would otherwise still be at the old position when we measure
  const bring = e => { keep(e); try { e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (x) {} return e.getBoundingClientRect(); };
  const hitAt = r => document.elementFromPoint(Math.min(W - 1, Math.max(0, r.left + r.width / 2)), Math.min(H - 1, Math.max(0, r.top + r.height / 2)));
  for (const e of ctrls) {
    let r = e.getBoundingClientRect();
    if (r.bottom > H || r.top < 0 || r.right > W || r.left < 0) {
      r = bring(e);
      // parked beside the screen on a page that does not scroll sideways: a closed slide-in menu (the menu drawer),
      // opened by its own button - not cut off
      if ((r.left >= W - 4 || r.right <= 4) && document.documentElement.scrollWidth <= W + 4) continue;
      const inView = r.bottom > 4 && r.top < H - 4 && r.right > 4 && r.left < W - 4;
      if (!inView && out.cutoff.length < 8) out.cutoff.push(`${e.tagName.toLowerCase()} "${label(e)}" at y${Math.round(r.top)}`);
      if (!inView) continue;
    }
    let hit = hitAt(r);
    // under our buttons only at this scroll position: a person can scroll it clear, so try that before reporting it
    if (hit && mine(hit)) { r = bring(e); hit = hitAt(r); }
    if (hit && mine(hit) && out.covered.length < 8) out.covered.push(`${e.tagName.toLowerCase()} "${label(e)}" under ${hit.className && String(hit.className).split(' ')[0] || hit.tagName}`);
  }
  scrolled.forEach((p, x) => { x.scrollLeft = p[0]; x.scrollTop = p[1]; });
  scrollTo({ left: sx, top: sy, behavior: 'instant' });
  out.sideways = Math.max(0, document.documentElement.scrollWidth - W);
  // text drawn straight on the background picture
  const bgPic = document.getElementById('vp-bg');
  if (bgPic && vis(bgPic)) {
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let t = tw.nextNode(); t && out.onPhoto.length < 6; t = tw.nextNode()) {
      const p = t.parentElement;
      if (!p || mine(p) || seen.has(p) || !t.nodeValue.trim() || !vis(p)) continue;
      seen.add(p);
      const r = p.getBoundingClientRect();
      if (r.bottom < 0 || r.top > H) continue;
      let bare = true;
      for (let x = p; x && x !== document.documentElement; x = x.parentElement) {
        const cs = getComputedStyle(x);
        if ((cs.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor) && !/,\s*0(\.0\d*)?\)$/.test(cs.backgroundColor)) || cs.backgroundImage !== 'none' || /blur/.test(cs.backdropFilter || '')) { bare = false; break; }
      }
      if (bare) out.onPhoto.push(`"${t.nodeValue.trim().slice(0, 40)}" colour ${getComputedStyle(p).color}`);
    }
  }
  return out;
}

async function settle(page) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForTimeout(2500);
  for (let i = 0; i < 20; i++) {
    const busy = await page.evaluate(() => [...document.querySelectorAll('#overlay, .loader, .cds--loading, .bx--loading')].some(e => e.offsetParent !== null) ||
      /Loading VIPERS/.test(document.body.innerText.slice(0, 400))).catch(() => false);
    if (!busy) break; await page.waitForTimeout(1000);
  }
  for (const txt of ['Skip', 'Got it']) {
    const b = page.locator(`#vipers-root button:has-text("${txt}")`).first();
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
  }
}

(async () => {
  let screens = 0;
  for (const [title, role] of ROLES) {
    const { b, page } = await browser(VIEW);
    let n = 0;
    const go = async (name, url) => {
      await page.goto(url.startsWith('http') ? url : BASE + url, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await settle(page);
      const isBilling = /\/\/billing\./.test(page.url());
      const f = `${role}-${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40)}.png`;
      await page.screenshot({ path: path.join(DIR, f) }).catch(() => {});
      const u = await page.evaluate(evaluateScreen, isBilling).catch(e => ({ error: e.message }));
      screens++;
      const where = `${role} | ${name}`;
      const home = /\/bahmni-v2\/home\/?$/.test(new URL(page.url()).pathname);
      const problems = [];
      if (u.error) problems.push('check failed: ' + u.error.slice(0, 80));
      else {
        if (!u.wayBack && !home && name !== 'hospital-sign-in') problems.push('no visible way back');
        if (u.covered.length) problems.push('covered: ' + u.covered.join('; '));
        if (u.cutoff.length) problems.push('cut off: ' + u.cutoff.join('; '));
        if (u.sideways > 4) problems.push(`sideways scrolling ${u.sideways}px`);
        if (u.ai) problems.push('Ask Vipers AI ' + u.ai);
        const shown = (u.names || []).filter(x => !/^hidden/.test(x)); if (shown.length) problems.push('other name: ' + shown.join('; '));
      }
      problems.forEach(p => FAILS.push(`${where}: ${p}`));
      console.log(`${problems.length ? 'FAIL' : 'PASS'} | ${where} | ${f}${problems.length ? ' | ' + problems.join(' | ') : ''}`);
      (u.onPhoto || []).forEach(t => console.log(`   ON PHOTO ${t}`));
    };
    try {
      await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#vp-cards .vp-card', { timeout: 60000 });
      if (role === 'reception') await go('hospital-sign-in', BASE + '/bahmni/home/');
      if (role === 'cashier') {
        await go('billing-sign-in', BILLING + '/login');
        await page.click('#vp-bcards .vp-card');
        await page.waitForURL(/\/admin/, { timeout: 60000 }).catch(() => {});
        for (const [nm, u] of [['billing-dashboard', '/admin/dashboard'], ['billing-customers', '/admin/customers'], ['billing-items', '/admin/items'],
          ['billing-invoices', '/admin/invoices'], ['billing-invoice-new', '/admin/invoices/create'], ['billing-payments', '/admin/payments'],
          ['billing-payment-new', '/admin/payments/create'], ['billing-reports', '/admin/reports'], ['billing-settings', '/admin/settings/account-settings']])
          await go(nm, BILLING + u);
      } else {
        await page.click(`#vp-cards .vp-card:has(.vp-card-title:text-is("${title}"))`);
        await page.waitForURL(/bahmni-v2\/home|dashboard/, { timeout: 90000 }).catch(() => {});
        await go('home', '/bahmni-v2/home/');
        const tiles = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => ({ t: (a.innerText || a.getAttribute('aria-label') || '').trim().split('\n')[0], h: a.href }))
          .filter(x => x.t && /\/(bahmni|bahmni-v2|lab|appointments|implementer-interface|metabase|openmrs|vipers-stats)\//.test(x.h) && !/home\/?$|#\/login|logout/i.test(x.h)));
        const seen = new Set();
        for (const t of tiles) { if (seen.has(t.h)) continue; seen.add(t.h); await go('tile-' + t.t, t.h); }
        if (DEEP[role]) await DEEP[role](page, go);
      }
    } catch (e) { FAILS.push(`${role}: flow error ${e.message.split('\n')[0]}`); console.log(`FAIL | ${role} | flow error | ${e.message.split('\n')[0]}`); }
    await b.close();
  }
  console.log(`=== ux-sweep (${PHONE ? 'phone' : 'desktop'}): ${screens} screens, ${FAILS.length} problems`);
  process.exit(FAILS.length ? 1 : 0);
})();
