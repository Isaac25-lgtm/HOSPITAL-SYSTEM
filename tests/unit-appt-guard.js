// Unit: the appointment save guard in vipers.js (apptFormTimes / apptMismatch). Fixtures only, no network.
// Run: node tests/unit-appt-guard.js  (any time zone: expected payloads are built in the same local time as the guard)
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../edge/addons/public/vipers.js'), 'utf8');
const a = src.indexOf('  function apptFormTimes()'), b = src.indexOf('  function apptWarn(');
if (a < 0 || b < 0) throw Error('guard functions not found in vipers.js');
let failed = 0, n = 0;
const ok = (name, pass, note = '') => { n++; if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} | ${name}${note ? ' | ' + note : ''}`); };
function form(date, s, sap, e, eap) {
  const inputs = { date: { value: date }, t: [{ value: s }, { value: e }], p: [{ value: sap }, { value: eap }] };
  return {
    querySelector: q => (/Appointment Date/.test(q) ? inputs.date : null),
    querySelectorAll: q => (/time-selector/.test(q) ? inputs.t : /time-picker-select/.test(q) ? inputs.p : []),
  };
}
function guard(doc) { const c = { document: doc, JSON, Date, Math }; vm.runInNewContext(src.slice(a, b), c); return c; }
const iso = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).toISOString();
const body = (s, e) => JSON.stringify({ startDateTime: s, endDateTime: e, appointmentKind: 'Scheduled' });

let g = guard(form('12/17/2026', '2:30', 'PM', '2:45', 'PM'));
ok('2:30 PM on the form, 2:30 PM sent: allowed', g.apptMismatch(body(iso(2026, 12, 17, 14, 30), iso(2026, 12, 17, 14, 45))) === null);
let m = g.apptMismatch(body(iso(2026, 12, 17, 2, 30), iso(2026, 12, 17, 14, 45)));
ok('2:30 PM on the form, 2:30 AM sent (Codex case): stopped', !!m && /start/.test(m), m);
m = g.apptMismatch(body(iso(2026, 12, 16, 14, 30), iso(2026, 12, 16, 14, 45)));
ok('right time, previous day sent: stopped', !!m, m);
m = g.apptMismatch(body(iso(2026, 12, 17, 14, 30), iso(2026, 12, 17, 14, 15)));
ok('end differs from the form (10:30 shown, 10:15 sent pattern): stopped', !!m && /end/.test(m), m);
g = guard(form('12/17/2026', '12:00', 'PM', '12:30', 'PM'));
ok('12:00 PM is noon', g.apptMismatch(body(iso(2026, 12, 17, 12, 0), iso(2026, 12, 17, 12, 30))) === null);
g = guard(form('12/17/2026', '12:15', 'AM', '12:45', 'AM'));
ok('12:15 AM is just after midnight', g.apptMismatch(body(iso(2026, 12, 17, 0, 15), iso(2026, 12, 17, 0, 45))) === null);
g = guard(form('', '2:30', 'PM', '2:45', 'PM'));
ok('a form the guard cannot read is left alone', g.apptMismatch(body(iso(2026, 12, 17, 2, 30))) === null);
g = guard(form('12/17/2026', '2:30', 'PM', '2:45', 'PM'));
ok('a request without a time (e.g. status change) is left alone', g.apptMismatch(JSON.stringify({ toStatus: 'CheckedIn' })) === null);
ok('one minute of rounding is tolerated', g.apptMismatch(body(new Date(new Date(2026, 11, 17, 14, 30).getTime() + 30000).toISOString())) === null);
g = guard(form('12/17/2026', '2:30', 'PM', '2:450', 'PM'));
m = g.apptMismatch(body(iso(2026, 12, 17, 14, 30), iso(2026, 12, 17, 14, 45)));
ok('a garbled end time on the form ("2:450", seen live) stops the save', !!m && /end time/.test(m) && /2:450/.test(m), m);
console.log(`unit-appt-guard: ${n - failed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
