// Unit test: Biostatistics data endpoint and page routes of the add-on (edge/addons/server.js), and the statistics
// context Ask Vipers AI receives. Fake OpenMRS session service and fake AI provider; no network, no patient data.
//   APP=<edge/addons> node tests/unit-stats-api.js
'use strict';
const http = require('http');
const { spawn } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');

const APP = process.env.APP || '/app';
let pass = 0, fail = 0;
const ok = (step, cond, note = '') => { if (cond) pass++; else fail++; console.log(`${cond ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };
const PORT = 18090, OM = 19990, AI = 19991;

// fake OpenMRS: JSESSIONID=doctor (has the privilege), =clerk (signed in, no privilege), =dev (System Developer); else anonymous
let sessionCalls = 0;
let revoked = false;   // the administrator removes the doctor's Biostatistics privilege
const openmrs = http.createServer((req, res) => {
  sessionCalls++;
  const c = req.headers.cookie || '', u = /JSESSIONID=doctor\b/.test(c) ? { username: 'demo.doctor', privileges: revoked ? [] : [{ name: 'app:vipers-biostatistics' }], roles: [{ name: 'VIPERS Doctor' }] }
    : /JSESSIONID=clerk\b/.test(c) ? { username: 'demo.cashier', privileges: [{ name: 'app:billing' }], roles: [{ name: 'VIPERS Cashier' }] }
    : /JSESSIONID=dev\b/.test(c) ? { username: 'superman', privileges: [], roles: [{ name: 'System Developer' }] } : null;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(u ? { authenticated: true, user: u } : { authenticated: false }));
});
const sent = [];
const provider = http.createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    sent.push(JSON.parse(b));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'Positivity is the share of tests that were positive.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
  });
});
const call = (method, p, headers = {}, body) => new Promise(done => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.1.0.' + (1 + Math.floor(Math.random() * 200)), ...headers } }, res => {
    let s = ''; res.on('data', d => s += d); res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: s }));
  });
  req.on('error', e => done({ status: 0, error: e.message }));
  if (body !== undefined) req.write(JSON.stringify(body)); req.end();
});
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await new Promise(r => openmrs.listen(OM, r));
  await new Promise(r => provider.listen(AI, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-'));
  const file = path.join(dir, 'stats.json');
  const srv = spawn('node', [path.join(APP, 'server.js')], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dir, STATS_FILE: file,
    OPENMRS_URL: `http://127.0.0.1:${OM}`, AI_URL: `http://127.0.0.1:${AI}/v1`, AI_API_KEY: 'test-key', AI_ALLOW_FREE_TEXT: 'true',
    GATE_ENABLED: 'false', TRIAL_PORTAL: 'false', AI_IP_PER_MINUTE: '100', AI_IP_PER_DAY: '1000' }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (let i = 0; i < 50 && (await call('GET', '/healthz')).status !== 200; i++) await wait(100);

  const data = '/openmrs/vipers-stats/data';
  let r = await call('GET', data);
  ok('no session cookie: 401, no-store', r.status === 401 && r.headers['cache-control'] === 'no-store', `status ${r.status}`);
  r = await call('GET', data, { Cookie: 'JSESSIONID=stranger' });
  ok('unknown session: 401', r.status === 401, `status ${r.status}`);
  r = await call('GET', data, { Cookie: 'JSESSIONID=clerk' });
  ok('signed in without the privilege: 403', r.status === 403, `status ${r.status}`);
  r = await call('GET', data, { Cookie: 'JSESSIONID=doctor' });
  ok('privileged, file not built yet: 503', r.status === 503, `status ${r.status}`);
  fs.writeFileSync(file, JSON.stringify({ v: 1, days: 1, first: '2026-12-11', last: '2026-12-11', d: { visits: [3] } }));
  r = await call('GET', data, { Cookie: 'JSESSIONID=doctor' });
  ok('privileged: 200 with the file, private + ETag', r.status === 200 && JSON.parse(r.body).d.visits[0] === 3 && /private/.test(r.headers['cache-control']) && !!r.headers.etag, `status ${r.status}`);
  const etag = r.headers.etag;
  r = await call('GET', data, { Cookie: 'JSESSIONID=doctor', 'If-None-Match': etag });
  ok('unchanged file: 304', r.status === 304, `status ${r.status}`);
  r = await call('GET', data, { Cookie: 'JSESSIONID=dev' });
  ok('System Developer role: 200', r.status === 200, `status ${r.status}`);
  const before = sessionCalls;
  r = await call('GET', data, { Cookie: 'JSESSIONID=doctor' });
  ok('every request asks OpenMRS (no cached access decision)', r.status === 200 && sessionCalls === before + 1, `${sessionCalls - before} call(s)`);
  revoked = true;
  r = await call('GET', data, { Cookie: 'JSESSIONID=doctor' });
  ok('privilege removed: the same session is refused at once (403)', r.status === 403, `status ${r.status}`);
  revoked = false;
  r = await call('GET', data, { Cookie: 'other=1; JSESSIONID=bad value' });
  ok('malformed session cookie is never forwarded: 401', r.status === 401, `status ${r.status}`);

  r = await call('GET', '/vipers-stats');
  ok('/vipers-stats redirects to /vipers-stats/', r.status === 301 && r.headers.location === '/vipers-stats/');
  r = await call('GET', '/vipers-stats/');
  ok('page is served', r.status === 200 && /Biostatistics/.test(r.body) && /text\/html/.test(r.headers['content-type']));
  r = await call('GET', '/vipers-stats/stats-core.js');
  ok('calculation core is served', r.status === 200 && /VStats/.test(r.body));
  r = await call('GET', '/vipers-stats/..%2f..%2fserver.js');
  ok('no path escape from the page folder', r.status === 404, `status ${r.status}`);

  // Ask Vipers AI on the Biostatistics screen
  const lines = ['Period shown: Monthly', 'Malaria: Test positivity: 38.0% in Nov 2026 (95 of 250 tests positive; 95% CI 32.2%-44.2%).',
    'Patient John Okello visited 3 times.', 'Phone 0772 123 456'];
  r = await call('POST', '/vipers-ai/api/chat', {}, { question: 'What does the confidence interval mean?', page: 'biostatistics', role: 'Doctor', stats: lines });
  ok('standard statistics question: answered from the verified help', r.status === 200 && JSON.parse(r.body).source === 'help', r.body.slice(0, 60));
  r = await call('POST', '/vipers-ai/api/chat', {}, { question: 'Why could positivity be higher this month than last month, and how do I interpret that?', page: 'biostatistics', role: 'Doctor', stats: lines });
  const ctx = JSON.stringify(sent[sent.length - 1] || {});
  ok('statistics question on Biostatistics goes to the AI (not refused as clinical)', r.status === 200 && JSON.parse(r.body).source === 'ai', r.body.slice(0, 80));
  ok('on-screen figures reach the AI context', /38\.0% in Nov 2026/.test(ctx));
  ok('lines with names or phone numbers are dropped', !/Okello|0772/.test(ctx));
  const n = sent.length;
  r = await call('POST', '/vipers-ai/api/chat', {}, { question: 'What does the trend in visits mean?', page: 'home', role: 'Doctor', stats: lines });
  ok('figures are ignored on other screens', sent.length === n + 1 && !/38\.0%/.test(JSON.stringify(sent[sent.length - 1])));
  r = await call('POST', '/vipers-ai/api/chat', {}, { question: 'What dose of artemether should I give for this rate?', page: 'biostatistics', role: 'Doctor', stats: lines });
  ok('dosing questions are still refused on Biostatistics', JSON.parse(r.body).source === 'policy', r.body.slice(0, 60));
  r = await call('POST', '/vipers-ai/api/chat', {}, { question: 'How do I interpret the result for my patient?', page: 'lab-results', role: 'Doctor' });
  ok('result interpretation still refused elsewhere', JSON.parse(r.body).source === 'policy');

  srv.kill(); openmrs.close(); provider.close();
  console.log(`unit-stats-api: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
