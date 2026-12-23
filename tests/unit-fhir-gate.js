// Unit test of the FHIR observation gate in edge/addons/server.js, against a fake OpenMRS. No network, no patient data.
//   docker run --rm --network none -v /opt/vipers/tests:/t:ro vipers/addons:1 node /t/unit-fhir-gate.js      (locally: APP=<edge/addons>)
const http = require('http'), { spawn } = require('child_process'), os = require('os'), fs = require('fs'), path = require('path');
let failed = 0, lookups = 0, down = false;
const ok = (s, p, n = '') => { if (!p) failed++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${n ? ' | ' + n : ''}`); };
const USERS = { doc: ['Get Observations', 'Get Patients'], cash: ['Get Patients'], boss: ['Get Patients', 'Get Observations', 'app:admin'] };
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
  // ws/rest: clinical records inside another answer
  const V = '/openmrs/ws/rest/v1/visit?patient=1&v=', nested = { 'visits in full': V + 'full', 'one visit in full': '/openmrs/ws/rest/v1/visit/abc?v=full', 'observations inside visits': V + 'custom:(uuid,encounters:(uuid,obs:(uuid,display)))', 'encoded': V + 'custom%3A%28uuid%2Cencounters%3A%28obs%29%29', 'name of the setting encoded': '/openmrs/ws/rest/v1/visit?%76=full',
    'double encoded': V + '%2566ull', 'encounters in their usual form': V + 'custom:(uuid,encounters)', 'encounters in full': V + 'custom:(encounters:full)', 'orders': V + 'custom:(encounters:(orders:(display)))', 'diagnoses': V + 'custom:(encounters:(uuid,diagnoses:(display)))', 'second v': V + 'ref&v=full', 'second slash': '/openmrs//ws/rest/v1/visit?v=full', 'beds in full': '/openmrs/ws/rest/v1/admissionLocation/abc?v=full' };
  for (const [n, u] of Object.entries(nested)) { const s = await ask(u, 'cash'); ok(`the cashier is refused: ${n}`, s === 403, 'HTTP ' + s); }
  for (const u of Object.values(nested)) if (await ask(u, 'doc') !== 204) ok('a doctor gets ' + u, false);
  ok('the cashier is refused: the form in a request body', await ask('/openmrs/ws/rest/v1/visit', 'cash', 'POST', { 'Content-Type': 'application/x-www-form-urlencoded' }) === 403);
  for (const r of ['DiagnosticReport', 'Encounter', 'ServiceRequest', 'MedicationRequest', 'Condition', 'AllergyIntolerance']) ok(`the cashier is refused: ${r}`, await ask(`${F}/${r}?patient=1`, 'cash') === 403 && await ask(`${F}/${r}?patient=1`, 'doc') === 204);
  for (const u of ['bahmnicore/observations?patientUuid=1&concept=Pulse', 'bahmnicore/observations/flowSheet?patientUuid=1', 'bahmnicore/drugOrders/drugOrderDetails?patientUuid=1', 'bahmnicore/drugOGram/regimen?patientUuid=1', 'bahmnicore/diseaseSummaryData?patientUuid=1', 'bahmnicore/bahmniencounter/find', 'emrapi/encounter/active?patientUuid=1', 'bahmnicore/somethingNew', 'bahmni/somethingNew'])
    ok('the cashier is refused: ' + u.split('?')[0], await ask('/openmrs/ws/rest/v1/' + u, 'cash') === 403 && await ask('/openmrs/ws/rest/v1/' + u, 'doc') === 204);
  ok('the audit log is read by the administrator only, and written by every screen', await ask('/openmrs/ws/rest/v1/auditlog?limit=5', 'doc') === 403 && await ask('/openmrs/ws/rest/v1/auditlog', 'boss') === 204 && await ask('/openmrs/ws/rest/v1/auditlog', 'cash', 'POST') === 204);
  const reg = await new Promise(done => http.get({ host: '127.0.0.1', port: 18081, path: '/vipers-gate/fhir', headers: { 'X-Forwarded-Uri': '/openmrs/ws/rest/v1/encounter?encounterType=2&patient=1&v=custom:(uuid,obs:(uuid))', 'X-Forwarded-Method': 'GET', Cookie: 'JSESSIONID=cash' } }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => done({ s: r.statusCode, e: r.headers['x-vipers-empty'], b })); }));
  ok("registration's question for its notes is answered with none; refusals have OpenMRS's form", reg.s === 403 && reg.e === '1' && /relevant privilege/.test(JSON.parse(reg.b).error.message));
  const more = await new Promise(done => http.get({ host: '127.0.0.1', port: 18081, path: '/vipers-gate/fhir', headers: { 'X-Forwarded-Uri': '/openmrs/ws/rest/v1/encounter?patient=1&v=custom:(uuid,obs:(uuid,display))', 'X-Forwarded-Method': 'GET', Cookie: 'JSESSIONID=cash' } }, r => { r.resume(); done(r.headers['x-vipers-empty']); }));
  ok('any other question of that kind stays a plain refusal', more === undefined);
  lookups = 0; const plain = ['/openmrs/ws/rest/v1/bahmnicore/sql/globalproperty?property=x', '/openmrs/ws/rest/v1/bahmnicore/config/bahmniencounter?callerContext=x', '/openmrs/ws/rest/v1/bahmnicore/visitLocation/abc', '/openmrs/ws/rest/v1/bahmni/app/setting?module=x', '/openmrs/ws/rest/v1/bahmni/search/patient/lucene?q=a', '/openmrs/ws/rest/v1/visit?includeInactive=false&v=custom:(uuid)&limit=100', V + 'custom:(uuid,visitType,startDatetime,stopDatetime,location,encounters:(uuid))', '/openmrs/ws/rest/v1/patient/abc?v=full', '/openmrs/ws/rest/v1/visittype?v=full', '/openmrs/ws/rest/v1/concept?q=obstetric', '/openmrs/ws/rest/v1/appointments/search'];
  for (const u of plain) if (await ask(u, 'cash') !== 204) ok('the cashier may ask ' + u, false); ok("the cashier's own work passes without a look-up", lookups === 0, lookups + ' look-ups');
  down = true;
  ok('no answer from OpenMRS: no data', await ask(F + '/Observation', 'newperson') === 503);
  srv.kill(); omrs.close();
  console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
