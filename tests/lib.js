// Shared Playwright helpers for VIPERS HOSPITAL acceptance tests (run on the VM in the Playwright container).
const { chromium } = require('playwright');
const fs = require('fs');

const BASE = process.env.BASE || 'https://demo.34-35-35-53.sslip.io';
const BILLING = process.env.BILLING || BASE.replace('://demo.', '://billing.');
const OUT = process.env.OUT || '/t/out';
fs.mkdirSync(OUT, { recursive: true });

async function browser(viewport = { width: 1366, height: 768 }) {
  const map = (process.env.HOSTMAP || '').split(',').filter(Boolean).map(x => 'MAP ' + x.replace('=', ' ')).join(',');
  const b = await chromium.launch(map ? { args: ['--host-resolver-rules=' + map] } : {});
  // MOBILE=1 runs any test as a phone (390x844, touch, mobile user agent)
  const mobile = process.env.MOBILE === '1';
  const ctx = await b.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, ignoreHTTPSErrors: !!process.env.LAN, locale: 'en-GB', timezoneId: 'Africa/Kampala',
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' }
    : { viewport, ignoreHTTPSErrors: !!process.env.LAN,   // LAN=1: a hospital's own certificate (whether it is trusted is tested with curl)
        locale: 'en-GB', timezoneId: 'Africa/Kampala' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(45000);
  // a hospital has no internet: no page may ask for anything outside its own server (run-test.sh fails on OUTSIDE)
  if (process.env.LAN) {
    const own = new Set([process.env.IP, ...(process.env.HOSTMAP || '').split(',').map(x => x.split('=')[0])]), told = new Set();
    // (a request the page's own rule blocks never leaves the computer: the tool reports it as failed with "csp")
    const left = r => { let u; try { u = new URL(r.url()); } catch { return; } if (!/^(https?|wss?):$/.test(u.protocol) || own.has(u.hostname) || told.has(u.hostname)) return; told.add(u.hostname); console.log(`OUTSIDE | ${u.hostname}${u.pathname.slice(0, 60)} | asked for by ${page.url().slice(0, 120)}`); };
    ctx.on('response', r => left(r.request())); ctx.on('requestfailed', r => { if (!/csp/i.test((r.failure() || {}).errorText || '')) left(r); });
  }
  const errors = [];
  page.on('pageerror', e => { errors.push('pageerror: ' + e.message); console.log('PAGEERROR | ' + e.message.split('\n')[0].slice(0, 200)); });
  // the older screens catch their own script errors and only report them to /log
  page.on('request', r => { if (r.method() === 'POST' && /\/log$/.test(r.url())) { let m = ''; try { m = r.postDataJSON().errorMessage; } catch (e) {} errors.push('pageerror: reported by the app: ' + m); console.log('PAGEERROR | reported by the app: ' + String(m).slice(0, 200) + ' | on ' + page.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 90)); } });
  page.on('response', r => { if (r.status() >= 500) { errors.push(`${r.status()} ${r.url()}`); console.log(`SERVERERROR | ${r.status()} ${r.request().method()} ${r.url().split('?')[0].slice(0, 160)}`); console.log(`  on ${page.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 120)}; sent: ${(r.request().postData() || '-').slice(0, 600)}`); } });
  // CAPTURE=1: print every data-changing request the screens send (method, path, body) - how the demo-history
  // generator learns the exact calls each screen makes. Test data only; never used on a hospital's server.
  if (process.env.CAPTURE === '1') page.on('request', q => {
    if (q.method() === 'GET' || !/\/openmrs\/ws\/|\/api\/v1\//.test(q.url()) || /auditlog|\/session/.test(q.url())) return;
    console.log('CAPTURE ' + JSON.stringify({ m: q.method(), u: q.url().replace(/^https?:\/\/[^/]+/, ''), b: (q.postData() || '').slice(0, 60000) }));
  });
  // TRACE=1: which data services do the screens of this suite use? (method, answer, address; ids shortened) - the basis for what each
  // role may ask (server.js, clinicalGate)
  if (process.env.TRACE === '1') page.on('response', r => { const x = new URL(r.url()); if (/^\/openmrs\/ws\//.test(x.pathname)) console.log('TRACE ' + r.request().method() + ' ' + r.status() + ' ' + (x.pathname + decodeURIComponent(x.search)).replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, 'ID').replace('/openmrs/ws/', '').slice(0, 420)); });
  return { b, ctx, page, errors };
}

async function passGate(page, next = BASE + '/bahmni/home/') {
  await page.goto(next, { waitUntil: 'domcontentloaded' });
  if (page.url().includes('/vipers-gate/')) {
    await page.fill('#code', process.env.GATE_CODE);
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('button[type=submit]')]);
  }
}

// Login pages show one-click role cards and hide the stock form; reveal it (as the
// "Sign in with a username and password instead" link does) so tests can type credentials.
async function showPasswordForm(page) {
  await page.waitForSelector('#username, input[type=email]', { state: 'attached', timeout: 90000 });
  await page.waitForTimeout(800); // cards are added by vipers.js shortly after the form renders
  await page.evaluate(() => document.querySelectorAll('form.vp-cards-mode').forEach(f => f.classList.add('vp-manual')));
}

// On a hospital's own server the demo accounts do not exist: STAFF={"demo.doctor":["dr.test","password"],...} names the staff
// account that plays each role (HOSTMAP=name:number,... finds the server by its hospital names).
const STAFF = JSON.parse(process.env.STAFF || '{}');
const BILL_USER = STAFF['demo.cashier'] ? [STAFF['demo.cashier'][0] + '@hospital.local', STAFF['demo.cashier'][1]] : ['demo.cashier@vipers.demo', 'everton'];
async function login(page, user, pass) {
  if (STAFF[user]) [user, pass] = STAFF[user];
  await passGate(page);
  await showPasswordForm(page);
  await page.waitForSelector('#username, input[name=username], input[type=text]', { timeout: 90000 });
  await page.fill('#username, input[name=username]', user);
  await page.fill('#password, input[name=password], input[type=password]', pass);
  const loc = page.locator('select#location, select[name=location]');
  if (await loc.count()) { const opts = await loc.locator('option').allTextContents(); const o = opts.find(t => t.trim() && !/select/i.test(t)); if (o) await loc.selectOption({ label: o.trim() }); }
  const t0 = Date.now();
  await page.click('button[type=submit], button:has-text("Login"), input[type=submit]');
  await page.waitForURL(/dashboard|loginLocation|bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
  if (page.url().includes('loginLocation')) {
    const sel = page.locator('select').last();
    await sel.waitFor();
    const vals = await sel.locator('option').evaluateAll(os => os.map(o => o.value).filter(v => v && !/^\?|^$/.test(v)));
    if (vals.length) await sel.selectOption(vals[0]);
    await page.click('button:has-text("Continue")');
    await page.waitForURL(/dashboard|bahmni-v2\/home/, { timeout: 90000 }).catch(() => {});
  }
  await page.waitForLoadState('networkidle').catch(() => {});
  const ms = Date.now() - t0;
  // first-login walkthrough: skip it unless the test wants to see it
  if (!process.env.KEEP_TOUR) {
    const skip = page.locator('#vipers-root .vp-tour button:has-text("Skip")');
    if (await skip.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await skip.click();
  }
  return ms;
}

async function shot(page, name) { await page.screenshot({ path: `${OUT}/${name}.png` }); return `${name}.png`; }

// The words on a PDF made by Crater (dompdf): unpack its streams and read the text operators (UTF-16 strings).
function pdfText(buf) {
  const zlib = require('zlib'), raw = buf.toString('latin1'), out = [];
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const a = m.index + m[0].length, z = raw.indexOf('endstream', a); let s;
    try { s = zlib.inflateSync(buf.subarray(a, z), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'); } catch (e) { s = raw.slice(a, z); }
    if (!/T[jJ]/.test(s)) continue;
    for (const g of s.matchAll(/\((?:\\[\s\S]|[^\\()])*\)/g)) {
      const b = Buffer.from(g[0].slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (x, c) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[c] || (/^[0-7]/.test(c) ? String.fromCharCode(parseInt(c, 8)) : c))), 'latin1');
      out.push(b.length > 1 && b.length % 2 === 0 && b[0] === 0 ? b.swap16().toString('utf16le') : b.toString('latin1'));
    }
  }
  return out.join(' ').replace(/\s+/g, ' ');
}

module.exports = { BILL_USER, pdfText, browser, passGate, showPasswordForm, login, shot, BASE, BILLING, OUT };
