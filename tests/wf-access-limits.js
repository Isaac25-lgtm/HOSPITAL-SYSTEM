// Access limits, tested against the server and not only the screens: no role can raise its own access or change another
// account, and a cashier can not read clinical data. The same requests are first shown to work for someone allowed.
// Run: run-test.sh wf-access-limits.js PATIENT=<uuid with vital signs and a laboratory result>
const { browser, login, BASE } = require('./lib');
let failed = 0;
const ok = (step, pass, note = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };
const P = process.env.PATIENT;
const ROLES = [['demo.doctor', 'arsenal'], ['demo.cashier', 'everton'], ['demo.reception', 'liverpool'], ['demo.lab', 'chelsea'], ['demo.nurse', 'brighton'], ['demo.admin', 'fulham']];
// the real id of System Developer: with the role's NAME the server fails before it checks anything, which looked like a
// refusal on 12 Dec 2026 while every role could in fact raise its own access
const SYSDEV = process.env.SYSDEV || '';
const READS = {
  'vital signs and notes': `/openmrs/ws/rest/v1/obs?patient=${P}&limit=5&v=custom:(uuid)`,
  'observations (FHIR)': `/openmrs/ws/fhir2/R4/Observation?patient=${P}&_count=5`,
  'observations through the patient': `/openmrs/ws/fhir2/R4/Patient?_id=${P}&_revinclude=Observation:patient&_count=5`,
  'laboratory reports': `/openmrs/ws/fhir2/R4/DiagnosticReport?patient=${P}&_count=5`,
  'encounters': `/openmrs/ws/fhir2/R4/Encounter?patient=${P}&_count=5`,
  'orders': `/openmrs/ws/fhir2/R4/ServiceRequest?patient=${P}&_count=5`,
  'medicines': `/openmrs/ws/fhir2/R4/MedicationRequest?patient=${P}&_count=5`,
  'diagnoses': `/openmrs/ws/fhir2/R4/Condition?subject:Patient=${P}&category=encounter-diagnosis`,
  'vital signs inside the visits': `/openmrs/ws/rest/v1/visit?patient=${P}&includeInactive=true&v=custom:(uuid,encounters:(uuid,obs:(uuid,display)))`,
  'vital signs (Bahmni)': `/openmrs/ws/rest/v1/bahmnicore/observations?patientUuid=${P}&concept=Pulse&concept=Temperature&numberOfVisits=5`,
  'prescriptions (Bahmni)': `/openmrs/ws/rest/v1/bahmnicore/drugOrders/prescribedAndActive?patientUuid=${P}&numberOfVisits=5&getOtherActive=true`,
  'laboratory results (Bahmni)': `/openmrs/ws/rest/v1/bahmnicore/labOrderResults?patientUuid=${P}&numberOfVisits=5`,
  'records inside the visits, double slash': `/openmrs//ws/rest/v1/visit?patient=${P}&includeInactive=true&v=full`,
  'records inside the visits in full': `/openmrs/ws/rest/v1/visit?patient=${P}&includeInactive=true&v=full`,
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
        return { s: r.status, j: await r.json().catch(() => null) };
      }, [m, u, body]);
      // refused = the server said so. An outage, a timeout or any other error proves nothing about access (Codex audit 23 Dec 2026)
      const refused = r => r.s === 401 || r.s === 403;
      const count = r => r.s !== 200 || !r.j ? 0 : Array.isArray(r.j) ? r.j.length : (r.j.results || Object.entries(r.j).filter(([k, x]) => k !== 'entry' && k !== 'link' && Array.isArray(x) && x.length).map(([, x]) => x)[0] || (r.j.entry || []).filter(e => !e.resource || e.resource.resourceType !== 'Patient')).filter(v => !v.encounters || v.encounters.some(e => (e.obs || []).length || (e.orders || []).length)).length;
      const me = async () => (await call('GET', '/openmrs/ws/rest/v1/session?v=custom:(user:(uuid,roles:(uuid,name),privileges:(name)))')).j.user;
      const was = await me(), names = u => u.roles.map(r => r.name).sort().join(',');
      if (user === 'demo.doctor' || user === 'demo.cashier') {
        for (const [n, u] of Object.entries(READS)) {
          const r = await call('GET', u), c = count(r) || (/Bahmni/.test(n) && r.s === 200 ? (JSON.stringify(r.j).match(/"(concept|drug|dosingInstructions)":/g) || []).length : 0);
          if (user === 'demo.doctor') { allowed[n] = r.s === 200 && c > 0; ok(`${n}: the doctor reads them (the same request then means something for the cashier)`, allowed[n], `HTTP ${r.s}, ${c}`); }
          else ok(`${n}: refused to the cashier`, allowed[n] && c === 0 && refused(r), `HTTP ${r.s}, ${c}`);
        }
      }
      // closed for everybody on the public side: OpenMRS's own older pages and second paths; the audit log for all but the administrator
      const shut = []; for (const u of ['/openmrs/patientDashboard.form?patientId=15', '/openmrs/personDashboard.form?personId=15', '/openmrs/options.form', '/openmrs/index.htm', '/openmrs/module/legacyui/x.form', `/openmrs/ms/fhir2Servlet/Observation?patient=${P}`, '/openmrs/ws/atomfeed/encounter/recent', '/openmrs/ws/rest;x=1/v1/session', '/openmrs/ws/rest/v1/..;/..;/..;/options.form']) { const r = await call('GET', u); if (r.s !== 403) shut.push(`${u.split('?')[0]} ${r.s}`); }
      ok(`${user}: older pages and side doors are shut`, !shut.length, shut.join(', '));
      const al = await call('GET', '/openmrs/ws/rest/v1/auditlog?limit=5'); ok(`${user}: the audit log is ${user === 'demo.admin' ? 'open to the administrator' : 'refused'}`, al.s === (user === 'demo.admin' ? 200 : 403), 'HTTP ' + al.s);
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
