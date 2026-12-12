// Unit test of "Clear my patients" in edge/addons/server.js: who owns which patient, with a fake OpenMRS and a fake host.
// No network. Locally: APP=<edge/addons> node tests/unit-visitor.js
const http = require('http'), { spawn } = require('child_process'), os = require('os'), fs = require('fs'), path = require('path');
let failed = 0, n = 0, seen = null;
const ok = (s, p, x = '') => { if (!p) failed++; console.log(`${p ? 'PASS' : 'FAIL'} | ${s}${x ? ' | ' + x : ''}`); };
const id = k => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;
const omrs = http.createServer((q, r) => { const c = []; q.on('data', d => c.push(d)); q.on('end', () => {
  seen = { url: q.url, h: q.headers, body: Buffer.concat(c) };
  if (/bad/.test(q.url)) { r.writeHead(400, { 'Content-Type': 'application/json' }); return r.end('{"error":{"message":"no name"}}'); }
  if (/fhir2/.test(q.url)) { n++; r.writeHead(201, { 'Content-Type': 'application/fhir+json', Location: 'http://127.0.0.1:19996/openmrs/ws/fhir2/R4/Patient/' + id(n) + '/_history/1' }); return r.end(/empty/.test(q.url) ? '' : JSON.stringify({ resourceType: 'Patient', id: id(n), identifier: [{ value: 'ABC' + (201000 + n) }] })); }
  n++; r.writeHead(200, { 'Content-Type': 'application/json;charset=UTF-8', 'Set-Cookie': 'JSESSIONID=abc; Path=/openmrs' }); r.end(JSON.stringify({ patient: { uuid: id(n), identifiers: [{ identifier: 'ABC' + (201000 + n) }] } })); }); });
const H = 'demo.example.test', tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));
const call = (method, p, cookie = '', body = '', h = {}) => new Promise(done => { const q = http.request({ host: '127.0.0.1', port: 18083, path: p, method, headers: { Host: H, ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json', ...h } }, r => { let s = ''; r.on('data', d => s += d); r.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (e) {} done({ s: r.statusCode, j, t: s, loc: r.headers.location, c: r.headers['set-cookie'] || [] }); }); }); q.on('error', () => done({ s: 0 })); q.end(body); });
const REG = '/openmrs/ws/rest/v1/bahmnicore/patientprofile', MY = '/vipers-gate/my-data', same = { Origin: `https://${H}` };
const ticket = r => (/vp_visitor=[0-9a-f]{48}/.exec(r.c.join(';')) || [''])[0];
(async () => {
  await new Promise(r => omrs.listen(19996, '127.0.0.1', r));
  const data = tmp('vd-'), req = tmp('vr-'), st = tmp('vs-');
  const start = async (extra = {}) => { const s = spawn('node', [path.join(process.env.APP || '/app', 'server.js')], { env: { ...process.env, PORT: '18083', DATA_DIR: data, OPENMRS_URL: 'http://127.0.0.1:19996', GATE_ENABLED: 'false', TRIAL_PORTAL: 'false', AI_ENABLED: 'false', DEMO_RESET_ENABLED: 'true', DEMO_REQUEST_DIR: req, DEMO_STATUS_DIR: st, ...extra }, stdio: 'ignore' }); for (let i = 0; i < 50 && (await call('GET', '/healthz')).s !== 200; i++) await new Promise(r => setTimeout(r, 100)); return s; };
  let srv = await start();
  const g = await call('GET', '/vipers-gate/my-data'), gulu = ticket(g);
  ok('a new browser gets a ticket its scripts can not read', !!gulu && /HttpOnly/.test(g.c[0]) && /Secure/.test(g.c[0]) && g.j.patients.length === 0);
  const photo = JSON.stringify({ patient: { person: { names: [{ givenName: 'Tiémokó' }] } }, image: 'x'.repeat(3e6) });
  const r1 = await call('POST', REG + '?x=1', gulu + '; JSESSIONID=s1', photo, { 'Jump-Accepted': 'true' });
  ok('a registration is passed on unchanged, and its answer back unchanged', r1.s === 200 && seen.url === REG + '?x=1' && seen.body.toString() === photo && seen.h['jump-accepted'] === 'true' && /JSESSIONID=s1/.test(seen.h.cookie) && r1.j.patient.uuid === id(1) && /JSESSIONID=abc/.test(r1.c.join()));
  // the 2.0 form registers through FHIR
  const fh = await call('POST', '/openmrs/ws/fhir2/R4/Patient', gulu, '{"resourceType":"Patient"}');
  ok('a FHIR registration is passed on, and its address is the public one', fh.s === 201 && fh.j.id === id(2) && fh.loc === `https://${H}/openmrs/ws/fhir2/R4/Patient/${id(2)}/_history/1`, fh.loc);
  const k = await call('POST', REG, '', '{}'), kampala = ticket(k);
  ok('a browser without a ticket gets one when it registers a patient', !!kampala && kampala !== gulu);
  const before = n; const bad = await call('POST', REG + '/?bad=1', gulu, '{}');
  ok('a refused registration is not noted', bad.s === 400 && bad.j.error.message === 'no name' && n === before);
  let a = (await call('GET', MY, gulu)).j, b = (await call('GET', MY, kampala)).j;
  ok('each browser sees only its own patients', a.patients.join() === 'ABC201001,ABC201002' && b.patients.join() === 'ABC201003', `${a.patients} / ${b.patients}`);
  ok('another site can not start it', (await call('POST', MY, gulu, '', { Origin: 'https://evil.example' })).s === 403 && (await call('POST', MY, gulu)).s === 403 && !fs.readdirSync(req).length);
  const c = await call('POST', MY, gulu, JSON.stringify({ patients: [id(3)] }), same), f = fs.readdirSync(req);
  const asked = f.length === 1 && JSON.parse(fs.readFileSync(path.join(req, f[0]), 'utf8')).patients;
  ok('clearing asks for exactly the visitor\'s own patients, whatever the page sends', c.s === 202 && asked && asked.join() === [id(1), id(2)].join(), JSON.stringify(asked));
  ok('a second press while it runs is refused', (await call('POST', MY, gulu, '', same)).s === 409);
  ok('the other visitor is not affected while it runs', (await call('GET', MY, kampala)).j.state === 'idle' && (await call('GET', MY, kampala)).j.patients.length === 1);
  fs.writeFileSync(path.join(st, f[0]), JSON.stringify({ removed: [id(1)], failed: [id(2)] })); fs.unlinkSync(path.join(req, f[0]));
  a = (await call('GET', MY, gulu)).j;
  ok('what was removed is forgotten, what failed is kept and reported', a.state === 'idle' && a.patients.join() === 'ABC201002' && a.last.removed === 1 && a.last.failed === 1, JSON.stringify(a));
  srv.kill(); await new Promise(r => setTimeout(r, 300)); srv = await start();
  ok('the lists survive a restart', (await call('GET', MY, kampala)).j.patients.join() === 'ABC201003');
  ok('a made-up ticket owns nothing', (await call('GET', MY, 'vp_visitor=' + 'a'.repeat(48))).j.patients.length === 0 && (await call('GET', MY, 'vp_visitor=__proto__')).j.patients.length === 0);
  ok('the public page can not start the full reset', (await call('POST', '/vipers-gate/demo-reset', gulu, '{}', same)).s === 404 && !fs.existsSync(path.join(req, 'reset')));
  fs.writeFileSync(path.join(st, 'status.json'), JSON.stringify({ state: 'idle', lastReset: new Date(Date.now() + 1000).toISOString() }));
  ok('after a full reset the old lists are empty', (await call('GET', MY, kampala)).j.patients.length === 0);
  srv.kill(); await new Promise(r => setTimeout(r, 300)); srv = await start({ DEMO_RESET_ENABLED: 'false' });
  const off = await call('GET', MY, gulu), reg = await call('POST', REG, '', '{}');
  ok('on a hospital\'s server: off, no ticket, registration still works', off.j.enabled === false && !off.c.length && reg.s === 200 && !ticket(reg));
  srv.kill(); omrs.close(); console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
