// Unit test of the FHIR observation gate in edge/addons/server.js, against a fake OpenMRS. No network, no patient data.
//   docker run --rm --network none -v /opt/vipers/tests:/t:ro vipers/addons:1 node /t/unit-fhir-gate.js      (locally: APP=<edge/addons>)
const http = require('http'), { spawn } = require('child_process'), os = require('os'), fs = require('fs'), path = require('path');
let failed = 0, lookups = 0, down = false;
const ok = (s, p, n = '') => { if (!p) failed++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
const USERS = { doc: ['Get Observations', 'Get Patients'], cash: ['Get Patients'] };
const omrs = http.createServer((q, r) => {
  lookups++; if (down) return q.socket.destroy();
  const c = (/JSESSIONID=(\w+)/.exec(q.headers.cookie || '') || [])[1] || (q.headers.authorization === 'Basic Y2FzaA==' ? 'cash' : '');
  r.writeHead(200, { 'Content-Type': 'application/json' });
  r.end(JSON.stringify(USERS[c] ? { authenticated: true, user: { username: c, privileges: USERS[c].map(name => ({ name })), roles: [] } } : { authenticated: false }));
});
const ask = (uri, who, method = 'GET', extra = {}) => new Promise(done => http.get({ host: '127.0.0.1', port: 18081, path: '/vipers-gate/fhir', headers: { 'X-Forwarded-Uri': uri, 'X-Forwarded-Method': method, ...(who ? { Cookie: 'JSESSIONID=' + who } : {}), ...extra } }, r => { r.resume(); r.on('end', () => done(r.statusCode)); }).on('error', () => done(0)));
const F = '/openmrs/ws/fhir2/R4';
(async () => {
  await new Promise(r => omrs.listen(19998, '127.0.0.1', r));
  const srv = spawn('node', [path.join(process.env.APP || '/app', 'server.js')], { env: { ...process.env, PORT: '18081', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'fg-')), OPENMRS_URL: 'http://127.0.0.1:19998', GATE_ENABLED: 'false', TRIAL_PORTAL: 'false', AI_ENABLED: 'false' }, stdio: 'ignore' });
  for (let i = 0; i < 50 && await ask(F + '/Patient', '') !== 204; i++) await new Promise(r => setTimeout(r, 100));
  lookups = 0;
  ok('ordinary requests pass without a look-up', await ask(F + '/Patient?name=a', 'cash') === 204 && await ask(F + '/Location', 'cash') === 204 && lookups === 0, lookups + ' look-ups');
  ok('a doctor reads observations; a second request needs no second look-up', await ask(F + '/Observation?patient=1', 'doc') === 204 && await ask(F + '/Observation?patient=2', 'doc') === 204 && lookups === 1, lookups + ' look-up');
  const tricks = { 'plain': F + '/Observation?patient=1', 'one observation': F + '/Observation/abc', 'lower case': F + '/observation?patient=1', 'encoded': F + '/%4fbservation?patient=1', 'double encoded': F + '/%254fbservation', 'through the patient': F + '/Patient?_id=1&_revinclude=Observation:patient', 'encoded parameter': F + '/Patient?_id=1&%5frevinclude=%4fbservation:patient', 'everything': F + '/Patient/1/$everything', 'chained': F + '/Patient?_has:Observation:patient:code=1', 'second path': '/openmrs/ms/fhir2Servlet/Observation', 'broken encoding': F + '/%zzObs' };
  for (const [n, u] of Object.entries(tricks)) { const s = await ask(u, 'cash'); ok(`the cashier is refused: ${n}`, s === 403, 'HTTP ' + s); }
  ok('the cashier is refused: search by POST', await ask(F + '/Observation/_search', 'cash', 'POST') === 403);
  ok('the cashier is refused: a bundle of requests', await ask(F, 'cash', 'POST') === 403 && await ask(F + '/', 'cash', 'POST') === 403);
  ok('the cashier is refused: name and password instead of a session', await ask(F + '/Observation', '', 'GET', { Authorization: 'Basic Y2FzaA==' }) === 403);
  ok('not signed in: left to OpenMRS, which answers 401', await ask(F + '/Observation', 'nobody') === 204);
  down = true;
  ok('no answer from OpenMRS: no data', await ask(F + '/Observation', 'newperson') === 503);
  srv.kill(); omrs.close();
  console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
