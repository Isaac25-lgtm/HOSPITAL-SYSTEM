// Billing: a readable sign-in and an obvious way back to the hospital system (owner feedback 11 Dec 2026)
const { browser, BASE, BILLING, shot } = require('./lib');
const R = [];
const ok = (name, pass, note = '') => { R.push({ name, pass }); console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${note}`); };
const HOSP = new URL(BASE).host;

(async () => {
  const { b, page } = await browser({ width: 1440, height: 820 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BILLING + '/login', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vp-bcards .vp-card', { timeout: 60000 });
  await page.waitForTimeout(1200);

  const look = await page.evaluate(() => {
    const rgba = s => (s.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= .03928 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4); }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
    const panel = document.querySelector('.vp-billing-login-logo').parentElement;
    const bg = rgba(getComputedStyle(panel).backgroundColor), head = rgba(getComputedStyle(document.querySelector('#vp-bcards .vp-cards-head')).color);
    const L1 = lum(bg), L2 = lum(head);
    const back = document.querySelector('#vp-bcards .vp-cards-back');
    return { bg: bg.join(','), alpha: bg.length > 3 ? bg[3] : 1, contrast: +((Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05)).toFixed(1),
             back: back && back.href, fab: (document.querySelector('#vipers-root .vp-home-btn') || {}).href };
  });
  ok('sign-in panel is a light surface over the photo', look.alpha >= .9 && look.bg.startsWith('255,255,255'), `rgba(${look.bg})`);
  ok('heading is readable on the panel (contrast >= 7)', look.contrast >= 7, `${look.contrast}:1`);
  ok('sign-in page links back to the hospital', !!look.back && new URL(look.back).host === HOSP && /\/bahmni-v2\/home\/$/.test(look.back), look.back);
  ok('"Hospital" button on the sign-in page', !!look.fab && new URL(look.fab).host === HOSP, look.fab);

  // every link on the panel can be reached (Crater's column was taller than the screen and could not scroll)
  const manual = page.locator('#vp-bcards .vp-cards-manual');
  await manual.scrollIntoViewIfNeeded();
  const box = await manual.boundingBox();
  ok('last link on the panel can be reached', !!box && box.y >= 0 && box.y + box.height <= 820, box ? `y ${Math.round(box.y)}` : 'none');
  // nothing of ours covers the card
  const covered = await page.evaluate(() => {
    const c = document.querySelector('#vp-bcards .vp-card').getBoundingClientRect();
    const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    return !hit || !hit.closest('#vp-bcards');
  });
  ok('the Cashier card is not covered', !covered);
  await shot(page, 'billing-login-panel');

  // inside Billing the button stays on every page and lands in the hospital system
  await page.click('#vp-bcards .vp-card');
  await page.waitForURL(/\/admin\//, { timeout: 90000 });
  for (const path of ['/admin/dashboard', '/admin/invoices', '/admin/customers']) {
    await page.goto(BILLING + path, { waitUntil: 'domcontentloaded' });
    const btn = page.locator('#vipers-root .vp-home-btn');
    await btn.waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    const vis = await btn.isVisible();
    const free = vis && await page.evaluate(() => {
      const r = document.querySelector('#vipers-root .vp-home-btn').getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && !!hit.closest('.vp-home-btn');
    });
    ok(`"Hospital" button visible and clickable on ${path}`, vis && free);
  }
  await shot(page, 'billing-inside-hospital-button');
  // the header's company name is readable, and the overlay files carry a version (browsers cannot reuse an old copy)
  const hdr = await page.evaluate(() => {
    const pill = document.querySelector('header .bg-white.bg-opacity-20');
    const cs = pill && getComputedStyle(pill), a = cs ? (cs.backgroundColor.match(/[\d.]+/g) || []).map(Number) : [];
    return { alpha: a.length > 3 ? a[3] : 1, color: cs && cs.color, versioned: [...document.scripts].some(x => /vipers\.js\?v=/.test(x.src)) };
  });
  ok('header company name readable (white on a see-through pill)', hdr.alpha <= 0.3 && hdr.color === 'rgb(255, 255, 255)', JSON.stringify(hdr));
  ok('overlay files are versioned in the page', hdr.versioned);
  // a visible Sign out (Crater hides it in the user picture's menu)
  const logoutAnswers = [];
  page.on('response', r => { if (/\/auth\/logout$/.test(new URL(r.url()).pathname)) logoutAnswers.push(r.status()); });
  const out = page.locator('#vipers-root .vp-signout-btn');
  ok('"Sign out" button visible inside Billing', await out.isVisible());
  await out.click();
  await page.waitForURL(/\/login/, { timeout: 30000 }).catch(() => {});
  await page.waitForSelector('#vp-bcards', { timeout: 30000 }).catch(() => {});
  const so = await page.evaluate(() => ({ note: !!document.querySelector('#vp-bcards .vp-cards-ended'), btn: !!document.querySelector('#vipers-root .vp-signout-btn') && getComputedStyle(document.querySelector('#vipers-root .vp-signout-btn')).display !== 'none' }));
  ok('"Sign out" signs out to the Billing sign-in (no "session ended" note, no Sign out button there)', /\/login/.test(page.url()) && !so.note && !so.btn, JSON.stringify(so));
  // asked from the page itself, as the app asks (Sanctum recognises the page's own requests)
  const chk = await page.evaluate(() => fetch('/api/v1/auth/check', { headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } })
    .then(async r => ({ status: r.status, url: r.url.replace(location.origin, ''), body: (await r.text()).slice(0, 80) })));
  ok('after Sign out the server no longer accepts the session', chk.status === 401, `${JSON.stringify(chk)}; sign-out request answered ${logoutAnswers.join(',') || 'nothing'}; page ${page.url().replace(/^https?:\/\/[^/]+/, '')}`);
  await page.click('#vp-bcards .vp-card');
  await page.waitForURL(/\/admin\//, { timeout: 90000 }).catch(() => {});
  await page.click('#vipers-root .vp-home-btn');
  await page.waitForURL(u => new URL(u).host === HOSP, { timeout: 60000 }).catch(() => {});
  ok('"Hospital" button opens the hospital system', new URL(page.url()).host === HOSP, page.url().replace(/\?.*/, ''));

  // an ended session (nightly reset, or 24 minutes without use) leads to the sign-in, not to "Unauthenticated"
  const ctx = page.context();
  const dropSession = async host => {
    const all = await ctx.cookies();
    const keep = all.filter(c => !(c.domain.replace(/^\./, '') === host && /session|JSESSIONID/i.test(c.name)));
    await ctx.clearCookies(); await ctx.addCookies(keep);
    return all.length - keep.length;
  };
  await page.goto(BILLING + '/admin/dashboard', { waitUntil: 'domcontentloaded' });     // still signed in from above
  await page.waitForTimeout(3000);
  ok('Billing: signed in before the session is ended', /\/admin\//.test(page.url()), page.url().replace(/^https?:\/\/[^/]+/, ''));
  const dropped = await dropSession(new URL(BILLING).host);
  await page.goto(BILLING + '/admin/dashboard', { waitUntil: 'domcontentloaded' });
  await page.waitForURL(/\/login/, { timeout: 30000 }).catch(() => {});
  await page.waitForSelector('#vp-bcards', { timeout: 30000 }).catch(() => {});
  const after = await page.evaluate(() => ({ note: !!document.querySelector('#vp-bcards .vp-cards-ended'), unauth: /Unauthenticated/i.test(document.body.innerText) }));
  ok('Billing: ended session goes to the sign-in with an explanation', /\/login/.test(page.url()) && after.note && !after.unauth,
    `${dropped} cookie(s) dropped; ${page.url().replace(/^https?:\/\/[^/]+/, '')}; note ${after.note}; "Unauthenticated" ${after.unauth}`);
  await shot(page, 'billing-session-ended');
  await page.click('#vp-bcards .vp-card');
  await page.waitForURL(/\/admin\//, { timeout: 90000 }).catch(() => {});
  ok('Billing: signing in again works', /\/admin\//.test(page.url()));
  // Crater's own Logout (in the user picture's menu) also signs out for good
  await page.waitForTimeout(2500);
  const pic = page.locator('header button:has(img)').last();
  let menuInfo = 'no user picture in the header';
  if (await pic.count()) {
    await pic.click();
    const item = page.locator('text=/^\\s*Log\\s?out\\s*$/i').first();
    await item.waitFor({ timeout: 10000 }).catch(() => {});
    menuInfo = (await item.count()) ? 'menu opened' : 'no Logout item';
    if (await item.count()) await item.click();
    await page.waitForURL(/\/login/, { timeout: 30000 }).catch(() => {});
    await page.waitForSelector('#vp-bcards', { timeout: 30000 }).catch(() => {});
  }
  const mo = await page.evaluate(() => fetch('/api/v1/auth/check', { headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } })
    .then(r => ({ status: r.status, note: !!document.querySelector('#vp-bcards .vp-cards-ended') })));
  ok('Billing: the Logout in the user menu signs out for good (no "session ended" note)', /\/login/.test(page.url()) && mo.status === 401 && !mo.note,
    `${menuInfo}; ${page.url().replace(/^https?:\/\/[^/]+/, '')}; check ${mo.status}; note ${mo.note}`);
  // the hospital side: an ended OpenMRS session leads to the hospital sign-in
  await page.goto(BASE + '/bahmni/home/', { waitUntil: 'domcontentloaded' });
  const doctor = page.locator('#vp-cards .vp-card:has(.vp-card-title:text-is("Doctor"))');
  await doctor.waitFor({ timeout: 30000 }).catch(() => {});
  if (await doctor.isVisible().catch(() => false)) await doctor.click();
  await page.waitForURL(/bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
  ok('Hospital: signed in before the session is ended', /bahmni-v2\/home/.test(page.url()));
  await page.waitForTimeout(2000);
  await dropSession(new URL(BASE).host);
  await page.goto(BASE + '/bahmni-v2/home/', { waitUntil: 'domcontentloaded' });
  await page.waitForURL(/login/, { timeout: 30000 }).catch(() => {});
  ok('Hospital: ended session goes to the sign-in', /login/.test(page.url()), page.url().replace(/^https?:\/\/[^/]+/, ''));

  // our buttons never overlap Crater's header controls, at any desktop width (sign in again first)
  await page.goto(BILLING + '/login', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vp-bcards .vp-card', { timeout: 30000 }).catch(() => {});
  if (await page.locator('#vp-bcards .vp-card').count()) await page.click('#vp-bcards .vp-card');
  await page.waitForURL(/\/admin\//, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(3000);
  for (const w of [1000, 1100, 1179, 1180, 1239, 1240, 1280, 1440]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.waitForTimeout(800);
    const hit = await page.evaluate(() => {
      const f = document.querySelector('#vipers-root .vp-fabs').getBoundingClientRect();
      const meet = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
      const hdr = [...document.querySelectorAll('header a, header button, header input, header img, header [class*=cursor-pointer]')]
        .filter(e => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden');
      const badge = document.querySelector('#vipers-root .vp-badge');
      const out = hdr.filter(e => meet(f, e.getBoundingClientRect())).map(e => (e.innerText || e.getAttribute('placeholder') || e.tagName).trim().slice(0, 20));
      if (badge && meet(f, badge.getBoundingClientRect())) out.push('DEMO bar');
      return out;
    });
    ok(`width ${w}: VIPERS buttons clear of Billing's header controls and the DEMO bar`, hit.length === 0, hit.join(', '));
  }
  await page.setViewportSize({ width: 1440, height: 820 });

  // phone: the panel fits and the button is there
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(BILLING + '/admin/dashboard', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  ok('phone: "Hospital" button shown', await page.locator('#vipers-root .vp-home-btn').isVisible());
  const clash = await page.evaluate(() => {
    const a = document.querySelector('#vipers-root .vp-fabs').getBoundingClientRect(), b = document.querySelector('#vipers-root .vp-badge').getBoundingClientRect();
    return !(a.bottom <= b.top || b.bottom <= a.top || a.right <= b.left || b.right <= a.left);
  });
  ok('phone: buttons do not cover the DEMO bar', !clash);
  await shot(page, 'billing-phone-hospital-button');

  ok('no script errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  console.log('RESULTS ' + JSON.stringify(R));
  await b.close();
  process.exit(R.every(r => r.pass) ? 0 : 1);
})().catch(e => { console.log('ERRORS ' + e.message); process.exit(1); });
