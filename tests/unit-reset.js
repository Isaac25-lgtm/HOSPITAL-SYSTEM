// Unit test for the shared demo's visitor "Reset demo" endpoint (edge/addons/server.js /vipers-gate/demo-reset).
// The service may only drop a request file for the host (scripts/demo-wipe.sh does the reset); checks same-origin,
// one request at a time, the cool-down, and that it is off by default and on hospital (site.json) servers.
//   docker run --rm -v /opt/vipers/edge/addons:/app -v /opt/vipers/tests:/t node:22-alpine node /t/unit-reset.js
//   (locally: APP=<absolute path to edge/addons> node tests/unit-reset.js)
const http = require('http');
const { spawn } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');

const R = [];
const ok = (step, pass, note = '') => { R.push({ step, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };
const APP = process.env.APP || '/app';
const HOST = 'demo.example.test';
const call = (port, method, headers = {}, body = '{}') => new Promise(done => {
  const req = http.request({ host: '127.0.0.1', port, path: '/vipers-gate/demo-reset', method, headers: { Host: HOST, 'Content-Type': 'application/json', ...headers } }, res => {
    let s = ''; res.on('data', c => s += c); res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch {} done({ status: res.statusCode, json: j }); });
  });
  req.on('error', e => done({ status: 0, error: e.message }));
  if (method === 'POST') req.write(body); req.end();
});
const wait = ms => new Promise(r => setTimeout(r, ms));
async function start(port, env, app = APP) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-data-'));
  const srv = spawn('node', [path.join(app, 'server.js')], { env: { ...process.env, PORT: String(port), DATA_DIR: data, GATE_ENABLED: 'false', AI_ENABLED: 'false', TRIAL_PORTAL: 'false', ...env }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { if ((await call(port, 'GET')).status) break; await wait(100); }
  return srv;
}
const same = { Origin: `https://${HOST}` };

(async () => {
  const req = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-req-'));
  const stat = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-status-'));   // host-owned status dir (read-only in the add-on)
  const file = path.join(req, 'reset'), status = path.join(stat, 'status.json');

  // off unless switched on
  let srv = await start(18091, { DEMO_REQUEST_DIR: req, DEMO_STATUS_DIR: stat });
  let r = await call(18091, 'GET');
  ok('off by default: status says disabled', r.status === 200 && r.json && r.json.enabled === false);
  r = await call(18091, 'POST', same);
  ok('off by default: POST refused, no request file', r.status === 404 && !fs.existsSync(file), 'status ' + r.status);
  // the administrator's Home page: do new patients reach Billing? (written by "vipers settle"; silence is not good news)
  const now = Math.floor(Date.now() / 1e3), sync = async j => { const f = path.join(stat, 'billing-sync.json'); if (j) fs.writeFileSync(f, JSON.stringify(j)); else fs.rmSync(f, { force: true }); return (await (await fetch('http://127.0.0.1:18091/vipers-gate/backup-status')).json()).sync; };
  ok('Billing sync: good, late after 6 minutes, unknown when nobody checks', await sync({ state: 'ok', since: null, at: now }) === 'ok' && await sync({ state: 'behind 2 200', since: now - 60, at: now }) === 'ok' &&
    await sync({ state: 'behind 2 900', since: now - 600, at: now }) === 'late' && await sync({ state: 'ok', since: null, at: now - 1200 }) === 'unknown' && await sync(null) === 'unknown');
  srv.kill();

  srv = await start(18092, { DEMO_RESET_ENABLED: 'true', DEMO_PUBLIC_RESET: 'true', DEMO_REQUEST_DIR: req, DEMO_STATUS_DIR: stat, DEMO_RESET_COOLDOWN_MINUTES: '30' });
  r = await call(18092, 'GET');
  ok('on: status enabled + idle', r.json && r.json.enabled === true && r.json.state === 'idle' && r.json.waitMinutes === 0);
  r = await call(18092, 'POST');
  ok('POST without Origin is refused (403)', r.status === 403 && !fs.existsSync(file), 'status ' + r.status);
  r = await call(18092, 'POST', { Origin: 'https://evil.example.org' });
  ok('POST from another site is refused (403)', r.status === 403 && !fs.existsSync(file), 'status ' + r.status);
  r = await call(18092, 'POST', same);
  ok('same-origin POST queues a reset (202 + request file)', r.status === 202 && fs.existsSync(file) && r.json.state === 'queued', 'status ' + r.status);
  r = await call(18092, 'POST', same);
  ok('second request while one is queued is refused (409)', r.status === 409, 'status ' + r.status);
  // host picks it up: removes the file, reports running
  fs.unlinkSync(file); fs.writeFileSync(status, JSON.stringify({ state: 'running', lastReset: '' }));
  r = await call(18092, 'POST', same);
  ok('request while the host is resetting is refused (409)', r.status === 409 && !fs.existsSync(file), 'status ' + r.status);
  // host finished a moment ago: cool-down
  fs.writeFileSync(status, JSON.stringify({ state: 'idle', lastReset: new Date(Date.now() - 5 * 60e3).toISOString() }));
  r = await call(18092, 'POST', same);
  ok('within the cool-down a reset is refused (429) with the minutes to wait', r.status === 429 && r.json.waitMinutes === 25 && /25 minutes/.test(r.json.error), `status ${r.status} wait ${r.json && r.json.waitMinutes}`);
  // a failed reset (restore not confirmed) reports failed and allows a new attempt
  fs.writeFileSync(status, JSON.stringify({ state: 'failed', lastReset: new Date(Date.now() - 31 * 60e3).toISOString() }));
  r = await call(18092, 'GET');
  ok('a failed reset is reported as failed', r.json && r.json.state === 'failed', JSON.stringify(r.json));
  fs.writeFileSync(status, JSON.stringify({ state: 'idle', lastReset: new Date(Date.now() - 31 * 60e3).toISOString() }));
  r = await call(18092, 'POST', same);
  ok('after the cool-down a reset is accepted again', r.status === 202 && fs.existsSync(file), 'status ' + r.status);
  ok('the request names the default start (the demo with history)', JSON.parse(fs.readFileSync(file, 'utf8')).start === 'history');
  // starting points: only those the host publishes
  const old = new Date(Date.now() - 31 * 60e3).toISOString();
  fs.unlinkSync(file); fs.writeFileSync(status, JSON.stringify({ state: 'idle', lastReset: old }));
  r = await call(18092, 'POST', same, '{"start":"empty"}');
  ok('empty start refused while the host offers only the history start', r.status === 400 && !fs.existsSync(file), 'status ' + r.status);
  fs.writeFileSync(status, JSON.stringify({ state: 'idle', lastReset: old, starts: ['history', 'empty'] }));
  r = await call(18092, 'GET');
  ok('status lists the starting points the host offers', r.json && JSON.stringify(r.json.starts) === '["history","empty"]', JSON.stringify(r.json && r.json.starts));
  r = await call(18092, 'POST', same, '{"start":"../../etc"}');
  ok('unknown start refused (400), no request file', r.status === 400 && !fs.existsSync(file), 'status ' + r.status);
  r = await call(18092, 'POST', same, '{"start":"empty"}');
  ok('empty start accepted when offered; the request file says so', r.status === 202 && JSON.parse(fs.readFileSync(file, 'utf8')).start === 'empty', 'status ' + r.status);
  fs.unlinkSync(file);
  r = await call(18092, 'POST', same, 'not json');
  ok('malformed body refused (400)', r.status === 400 && !fs.existsSync(file), 'status ' + r.status);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  srv.kill();

  // a hospital's own trial server (site.json present) never offers the shared-demo reset
  const app2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-app-'));
  for (const f of ['server.js', 'help.js', 'trial.js', 'hospital-text.js']) fs.copyFileSync(path.join(APP, f), path.join(app2, f));
  fs.mkdirSync(path.join(app2, 'public')); fs.writeFileSync(path.join(app2, 'public', 'site.json'), '{"mode":"hospital"}');
  srv = await start(18093, { DEMO_RESET_ENABLED: 'true', DEMO_PUBLIC_RESET: 'true', DEMO_REQUEST_DIR: req, DEMO_STATUS_DIR: stat }, app2);
  r = await call(18093, 'POST', same);
  ok('hospital server (site.json): reset not available', r.status === 404 && !fs.existsSync(file), 'status ' + r.status);
  srv.kill();

  console.log('RESULTS ' + JSON.stringify(R));
  const bad = R.filter(x => !x.pass).length;
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
  process.exit(bad ? 1 : 0);
})();
