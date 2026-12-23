// Run with node docs/audit-support/dec12-resilience.js. Fixtures only, no network or hospital data.
'use strict';
const fs = require('fs'),
  vm = require('vm'),
  path = require('path');
const src = (f) => fs.readFileSync(path.join(__dirname, '../../edge/addons/public', f), 'utf8');
const overlay = src('vipers.js'),
  stats = src('stats/stats.js');
function between(s, a, b) {
  const i = s.indexOf(a),
    j = s.indexOf(b, i + 1);
  if (i < 0 || j < 0) throw Error('Source changed. Recheck extraction: ' + a);
  return s.slice(i, j);
}
let failed = 0;
function check(label, ok) {
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + label);
  if (!ok) failed++;
}
const tick = () => new Promise((r) => setImmediate(r));
async function testBilling() {
  class X {
    open() {}
    setRequestHeader() {}
    addEventListener(k, f) {
      this[k] = f;
    }
    send() {
      this.status = 200;
      this.loadend?.();
      this.onloadend?.();
    }
  }
  const c = {
    XMLHttpRequest: X,
    location: new URL('https://billing.example.test/admin/'),
    URL,
    window: { fetch: async () => ({ status: 200 }), addEventListener() {} },
    document: { cookie: '', addEventListener() {} },
    root: null,
    store: { set() {} },
    setTimeout: (fn) => queueMicrotask(fn),
    signOutFailed() {
      c.warned = true;
    },
  };
  vm.runInNewContext(
    'var BILLING=true;' + between(overlay, 'var signingOut =', 'function signOutFailed()'),
    c,
  );
  c.billingSignOut();
  let settled = false,
    ended = false;
  c.window.fetch('/api/v1/invoices').then(
    () => (settled = true),
    () => (settled = true),
  );
  const x = new X();
  x.open('GET', '/api/v1/customers');
  x.onloadend = () => (ended = true);
  x.send();
  await tick();
  check('Billing warns and unlocks on unconfirmed logout', c.warned && !c.signingOut);
  check('Fetch started during unsuccessful sign-out completes or rejects', settled);
  check('XHR started during unsuccessful sign-out signals completion', ended);
}
async function testStats() {
  const c = {
    DATA_URL: 'fixture',
    document: { activeElement: null, querySelectorAll: () => [] },
    D: null,
    render() {
      c.view = c.D.generated;
    },
    status(msg) {
      c.view = msg;
    },
    setTimeout() {},
    window: {},
    Date,
  };
  vm.runInNewContext(
    between(stats, 'function load(first)', "['input', 'change', 'keydown', 'pointerdown']"),
    c,
  );
  async function response(generated, code = 200) {
    c.fetch = async () => ({
      status: code,
      ok: code === 200,
      json: async () => ({ generated, d: {}, days: 1 }),
    });
    c.load(!c.D);
    await tick();
  }
  await response('v1');
  c.document.activeElement = { closest: () => true };
  c.lastPick = Date.now();
  await response('v2');
  check('Custom date interaction holds refresh', c.view === 'v1' && c.PENDING?.generated === 'v2');
  c.document.activeElement = null;
  c.flush();
  check('Date selection releases held refresh', c.view === 'v2');
  await response('2026-12-12T04:00:30+03:00');
  await response('2026-12-12T04:00:00+03:00');
  check('A late response cannot reverse a newer refresh', c.view === '2026-12-12T04:00:30+03:00');
  await response(null, 503);
  // Claude 12 Dec: the figures stay on screen and the Live label is marked "Not updating" (LIVE_ERR drives paintLive)
  check('Failed refresh replaces or marks previous display', !String(c.view).startsWith('2026') || !!c.LIVE_ERR);
  check('Marked display names the failure', /503/.test(String(c.LIVE_ERR)));
  // since 23 Dec a refusal forgets every figure; the same build must still show again after signing in
  const build = c.D.generated;
  await response(null, 401);
  check('A refusal forgets the figures', c.D === null && c.view !== build);
  await response(build);
  check('Successful refresh of the same build after sign-in renders again', c.view === build);
}
async function testLogout() {
  let timeout;
  const c = {
    fetch: async () => ({ ok: true, json: () => new Promise(() => {}) }),
    AbortController,
    setTimeout(fn) {
      timeout = fn;
      return 1;
    },
    clearTimeout() {
      timeout = null;
    },
  };
  vm.runInNewContext(between(overlay, 'function timedFetch', 'function openmrsSignOut'), c);
  const r = await c.timedFetch('/fixture', {}, 8000);
  r.json();
  check('Sign-out response deadline stays active until the session JSON completes', !!timeout);
}
(async () => {
  await testBilling();
  await testStats();
  await testLogout();
  process.exitCode = failed ? 1 : 0;
})().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
