// Biostatistics after a refusal: no figure read before may come back on screen (Codex audit 23 Dec 2026). The page's own loading code
// runs here with an imitated server, clock and screen.  node tests/unit-stats-refusal.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(process.env.APP || path.join(__dirname, '..', 'edge', 'addons'), 'public', 'stats', 'stats.js'), 'utf8').replace(/\r/g, '');
const a = src.indexOf('  function load(first) {'), b = src.indexOf('  function start() {'); if (a < 0 || b < a) throw Error('stats.js changed: look at this test again');
let bad = 0; const ok = (s, p) => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}`); };
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
const report = n => ({ status: 200, ok: true, json: async () => ({ d: {}, days: 5, generated: new Date(1e12 + n * 1e3).toISOString() }) }), answer = s => ({ status: s, ok: false });
function page() {
  const on = {}, timers = []; let next; const box = { closest: () => box };
  const c = { Date: class extends Date { static now() { return c.clock; } }, clock: 5e5, location: { pathname: '/' }, window: {}, console, DATA_URL: '/', D: null, SUMMARY: [], RENDER: [], drawn: 0, shown: '',
    fetch: () => Promise.resolve(next), setTimeout: f => timers.push(f), document: { hidden: false, activeElement: null, addEventListener: (k, f) => { on[k] = f; }, querySelectorAll: () => [], getElementById: () => null },
    render() { c.drawn++; c.shown = 'report'; c.RENDER = [() => c.redrawn++]; c.window.VIPERS_STATS = { lines: ['secret'] }; }, redrawn: 0, status(t) { c.shown = t; } };
  vm.createContext(c); vm.runInContext(src.slice(a, b) + '\nthis.api = { load, flush, get PENDING() { return PENDING; }, get SHOWING() { return SHOWING; } };', c);
  return { c, on, timers, box, get: async (r, first) => { next = r; c.api.load(first); await tick(); }, run: () => { const t = timers.splice(0); t.forEach(f => f()); } };
}
(async () => {
  for (const code of [401, 403]) {
    const p = page(); await p.get(report(1), true); ok(`${code}: figures shown while allowed`, p.c.shown === 'report');
    p.c.document.activeElement = p.box; p.on.input({ target: p.box }); await p.get(report(2)); ok(`${code}: new figures wait while a date is being chosen`, !!p.c.api.PENDING && p.c.drawn === 1);
    await p.get(answer(code)); const text = p.c.shown; ok(`${code}: the refusal is shown`, text !== 'report');
    p.c.clock += 60000; p.c.document.activeElement = null; p.on.focusout({}); p.run(); p.run(); p.c.api.flush();
    ok(`${code}: the waiting figures never come back`, p.c.shown === text && p.c.drawn === 1);
    ok(`${code}: nothing is left for a resize or for the AI's key figures`, p.c.D === null && p.c.RENDER.length === 0 && !p.c.window.VIPERS_STATS);
    await p.get(answer(500)); ok(`${code}: a server fault afterwards shows no figures`, p.c.shown !== 'report' && p.c.drawn === 1);
    await p.get(report(2)); ok(`${code}: a new permitted answer shows them again`, p.c.shown === 'report' && p.c.drawn === 2);
  }
  console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exitCode = bad ? 1 : 0;
})();
