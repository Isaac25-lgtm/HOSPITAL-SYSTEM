// Unit test of the account gate in edge/addons/server.js, against a fake OpenMRS that (like the real one) would accept
// everything: whatever reaches it has got through. No network. Locally: APP=<edge/addons> node tests/unit-account-gate.js
const http = require('http'), { spawn } = require('child_process'), os = require('os'), fs = require('fs'), path = require('path');
let failed = 0; const got = [];
const ok = (s, p, n = '') => { if (!p) failed++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
const ME = '11111111-1111-1111-1111-111111111111', OTHER = '22222222-2222-2222-2222-222222222222', SD = '8d94f852-c2cc-11de-8d13-0010c6dffd0f';
const omrs = http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
  r.writeHead(200, { 'Content-Type': 'application/json' });
  if (q.url.includes('/session')) return r.end(JSON.stringify(/JSESSIONID=me/.test(q.headers.cookie || '') ? { authenticated: true, user: { uuid: ME } } : { authenticated: false }));
  got.push({ m: q.method, u: q.url, b }); r.end('{}'); }); });
const send = (method, p, body, cookie = 'JSESSIONID=me') => new Promise(done => { const q = http.request({ host: '127.0.0.1', port: 18082, path: p, method, headers: { 'Content-Type': 'application/json', Cookie: cookie } }, r => { r.resume(); r.on('end', () => done(r.statusCode)); }); q.on('error', () => done(0)); q.end(typeof body === 'string' ? body : JSON.stringify(body)); });
const U = '/openmrs/ws/rest/v1/user/';
(async () => {
  await new Promise(r => omrs.listen(19997, '127.0.0.1', r));
  const srv = spawn('node', [path.join(process.env.APP || '/app', 'server.js')], { env: { ...process.env, PORT: '18082', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ag-')), OPENMRS_URL: 'http://127.0.0.1:19997', GATE_ENABLED: 'false', TRIAL_PORTAL: 'false', AI_ENABLED: 'false' }, stdio: 'ignore' });
  for (let i = 0; i < 50 && await send('GET', '/healthz', '') !== 200; i++) await new Promise(r => setTimeout(r, 100));
  const prefs = { uuid: ME, userProperties: { defaultLocale: 'en', recentlyViewedPatients: '[]' } };
  ok('own preferences are saved', await send('POST', U + ME, prefs) === 200 && got.length === 1 && got[0].b === JSON.stringify({ userProperties: prefs.userProperties }), got[0] && got[0].b);
  got.length = 0;
  const tries = {
    'System Developer': [U + ME, { roles: [SD] }], 'a role hidden among preferences': [U + ME, { userProperties: {}, roles: [SD] }], 'a role inside the preferences': [U + ME, { userProperties: { roles: { uuid: SD } } }],
    'a repeated field': [U + ME, '{"userProperties":{},"roles":["' + SD + '"],"roles":null}'], 'a new password': [U + ME, { password: 'x' }], "another person's preferences": [U + OTHER, { userProperties: { a: '1' } }],
    'another id in the body': [U + ME, { uuid: OTHER, userProperties: { a: '1' } }], 'a new account': ['/openmrs/ws/rest/v1/user', { username: 'x', roles: [SD] }], 'a role that inherits everything': ['/openmrs/ws/rest/v1/role/' + OTHER, { inheritedRoles: [SD] }],
    'a privilege': ['/openmrs/ws/rest/v1/privilege', { name: 'x' }], 'double slash': ['/openmrs/ws/rest/v1//user/' + ME, { roles: [SD] }], 'dot in the address': ['/openmrs/ws/rest/v1/./user/' + ME, { roles: [SD] }],
    'path parameter': ['/openmrs/ws;a=b/rest/v1/user/' + ME, { roles: [SD] }], 'encoded address': ['/openmrs/ws/rest/v1/%75ser/' + ME, { roles: [SD] }], 'a list': [U + ME, [{ roles: [SD] }]], 'not JSON': [U + ME, 'roles=' + SD],
  };
  for (const [n, [p, b]] of Object.entries(tries)) { const s = await send('POST', p, b); ok(`refused: ${n}`, s >= 400 && s < 500 && got.length === 0, 'HTTP ' + s); got.length = 0; }
  for (const m of ['PUT', 'PATCH', 'DELETE']) { const s = await send(m, U + ME, prefs); ok(`refused: ${m}`, s >= 400 && s < 500 && got.length === 0, 'HTTP ' + s); got.length = 0; }
  ok('refused: not signed in', await send('POST', U + ME, prefs, '') === 401 && got.length === 0);
  srv.kill(); omrs.close(); console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
