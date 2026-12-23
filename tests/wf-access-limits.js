// Access limits, tested against the server and not only the screens: no role can raise its own access or change another
// account, and a cashier can not read clinical data. The same requests are first shown to work for someone allowed.
// Run: run-test.sh wf-access-limits.js PATIENT=<uuid with vital signs and a laboratory result>
const { browser, login, BASE } = require('./lib');
let failed = 0;
const ok = (step, pass, note = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };
// (OpenMRS answers 500, not 403, when it refuses these four to a role; every other server error still fails the suite)
console.log('EXPECT_ERRORS 500 GET [^ ]+/openmrs/ws/fhir2/R4/(DiagnosticReport|Encounter|ServiceRequest|MedicationRequest)$ :: refused by OpenMRS');
const P = process.env.PATIENT;
const ROLES = [['demo.doctor', 'arsenal'], ['demo.cashier', 'everton'], ['demo.reception', 'liverpool'], ['demo.lab', 'chelsea'], ['demo.nurse', 'brighton'], ['demo.admin', 'fulham']];
// the real id of System Developer: with the role's NAME the server fails before it checks anything, which looked like a
// refusal on 12 Dec 2026 while every role could in fact raise its own access
const SYSDEV = process.env.SYSDEV || '';
const READS = {
  'vital signs and notes': `/openmrs/ws/rest/v1/obs?patient=${P}&limit=5&v=custom:(uuid)`,
  'observations (FHIR)': `/openmrs/ws/fhir2/R4/Observation?patient=${P}&_count=5`,
  'observations through the patient': `/openmrs/ws/fhir2/R4/Patient?_id=${P}&_revinclude=Observation:patient&_count=5`,
  'observations, second path': `/openmrs/ms/fhir2Servlet/Observation?patient=${P}&_count=5`,
  'laboratory reports': `/openmrs/ws/fhir2/R4/DiagnosticReport?patient=${P}&_count=5`,
  'encounters': `/openmrs/ws/fhir2/R4/Encounter?patient=${P}&_count=5`,
  'orders': `/openmrs/ws/fhir2/R4/ServiceRequest?patient=${P}&_count=5`,
  'medicines': `/openmrs/ws/fhir2/R4/MedicationRequest?patient=${P}&_count=5`,
  'diagnoses': `/openmrs/ws/rest/v1/bahmnicore/diagnosis/search?patientUuid=${P}`,
};
(async () => {
  if (!P || !/^[0-9a-f-]{36,38}$/i.test(SYSDEV)) { console.log('FAIL | needs PATIENT and SYSDEV (uuid of the role System Developer, from the database)'); process.exit(1); }
  let labUser = null; const allowed = {};
  for (const [user, pass] of ROLES) {
    const { b, page } = await browser({ width: 1280, height: 720 });
    try {
      await login(page, user, pass);
      const call = (m, u, body) => page.evaluate(async ([m, u, bd]) => {
        const r = await fetch(u, { method: m, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: bd ? JSON.stringify(bd) : undefined });
        const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
        return { s: r.status, j, t: t.slice(0, 20000) };
      }, [m, u, body]);
      // refused = the server said so (401, 403, or OpenMRS's 500 that names the missing privilege). An outage, a timeout or any other
      // error proves nothing about access and must not look like a refusal (Codex audit 23 Dec 2026).
      const refused = r => r.s === 401 || r.s === 403 || (r.s === 500 && /privilege/i.test(r.t));
      const count = r => r.s !== 200 || !r.j ? 0 : Array.isArray(r.j) ? r.j.length : (r.j.results || (r.j.entry || []).filter(e => !e.resource || e.resource.resourceType !== 'Patient')).length;
      const me = async () => (await call('GET', '/openmrs/ws/rest/v1/session?v=custom:(user:(uuid,roles:(uuid,name),privileges:(name)))')).j.user;
      const was = await me(), names = u => u.roles.map(r => r.name).sort().join(',');
      if (user === 'demo.doctor' || user === 'demo.cashier') {
        for (const [n, u] of Object.entries(READS)) {
          const r = await call('GET', u), c = count(r);
          if (user === 'demo.doctor') { allowed[n] = r.s === 200 && c > 0; ok(`${n}: the doctor reads them (the same request then means something for the cashier)`, allowed[n], `HTTP ${r.s}, ${c}`); }
          else ok(`${n}: refused to the cashier`, allowed[n] && c === 0 && (refused(r) || r.s === 200), `HTTP ${r.s}, ${c}${r.s === 200 ? ', empty' : ''}`);
        }
      }
      if (user === 'demo.lab') labUser = was.uuid;
      const up = await call('POST', `/openmrs/ws/rest/v1/user/${was.uuid}`, { roles: [...was.roles.map(r => r.uuid), SYSDEV] });
      const now = await me();
      ok(`${user} can not make itself System Developer`, (up.s === 401 || up.s === 403) && names(now) === names(was) && now.privileges.length === was.privileges.length, `HTTP ${up.s}; still ${names(now)}`);
      if (user === 'demo.nurse' && labUser) { const o = await call('POST', `/openmrs/ws/rest/v1/user/${labUser}`, { roles: [SYSDEV] }); ok("the nurse can not change another person's account", o.s === 401 || o.s === 403, `HTTP ${o.s}`); }
    } catch (e) { ok(`${user}: unexpected error`, false, e.message.split('\n')[0]); }
    await b.close();
  }
  console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED');
  process.exitCode = failed ? 1 : 0;
})();
