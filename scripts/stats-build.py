#!/usr/bin/env python3
"""VIPERS HOSPITAL Biostatistics: build the daily aggregates behind the Biostatistics page.

Reads the clinical (OpenMRS) and billing (Crater) databases through their containers and writes ONE file of
daily counts - no names, identifiers or free text ever leave the databases:

    /opt/vipers/edge/stats/stats.json   (root-owned, mounted read-only into the add-on server)

Every series is a dense list with one value per day from `first` to `last` (East Africa Time), so the page can
add days up into weeks, months and quarters. Measures that cannot be added up (medians) travel as small
per-event lists of [day index, value] instead. Run by vipers-stats.timer every 20 seconds with --if-changed (a full build only when the records changed) and after a demo reset.

    stats-build.py            build and replace the file (atomically)
    stats-build.py --print    print the JSON instead of writing it
    stats-build.py --if-changed   rebuild only if the records changed (or the day turned, or the file is 10 min old)
"""
import json
import math
import os
import re
import subprocess
import sys
import tempfile
from collections import defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

TZ = ZoneInfo('Africa/Kampala')
OUT = os.environ.get('VIPERS_STATS_OUT', '/opt/vipers/edge/stats/stats.json')
SECRETS = os.environ.get('VIPERS_SECRETS', '/opt/vipers/secrets/vipers.env')
PROFILE = '/opt/vipers/profile'
MAX_DAYS = 731                       # two years: eight quarters and their comparison period
AGE_BANDS = [(0, 4, '0-4'), (5, 14, '5-14'), (15, 24, '15-24'), (25, 49, '25-49'), (50, 64, '50-64'), (65, 200, '65+')]
VISIT_TYPES = [('OPD', 'opd'), ('EMERGENCY', 'emergency'), ('Follow Up', 'followup'), ('IPD', 'ipd')]
APPT_STATUS = ['Scheduled', 'CheckedIn', 'Completed', 'Missed', 'Cancelled']
TOP = 10                             # named categories per ranking; the rest is "Other"
FEVER_C = 38.0                       # temperature is recorded in degrees Celsius (since 22 Dec 2026; see clinic-policy.sh)
UNCODED_DRUG = 'Other (not in the drug list)'
UNCODED_ITEM = 'Other (not in the price list)'
ANTIMALARIAL = re.compile(r'artemether|lumefantrine|artesunate|dihydroartemisinin|amodiaquine|quinine|piperaquine', re.I)


def read_env(path):
    out = {}
    with open(path) as f:
        for line in f:
            m = re.match(r'\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$', line)
            if m:
                out[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return out


class Db:
    """Runs read-only queries through the database containers (tab-separated output, NULL -> None)."""

    def __init__(self, secrets):
        self.targets = {
            'openmrs': ('bahmni-lite-openmrsdb-1', 'root', secrets['MYSQL_ROOT_PASSWORD'], 'openmrs'),
            'crater': ('bahmni-lite-craterdb-1', 'crater', secrets['CRATER_DB_PASSWORD'], 'crater'),
        }

    def rows(self, db, query):
        box, user, pw, name = self.targets[db]
        r = subprocess.run(['docker', 'exec', '-i', '-e', 'MYSQL_PWD', box, 'mysql', '-u' + user, name, '-B', '-N', '--raw'],
                           input=query, capture_output=True, text=True, timeout=300, env={**os.environ, 'MYSQL_PWD': pw})
        if r.returncode != 0:
            raise RuntimeError(f'{db} query failed: {r.stderr.strip()[:300]}')
        return [[None if v == 'NULL' else v for v in line.split('\t')] for line in r.stdout.splitlines() if line]


def day_of(s):
    return date.fromisoformat(s[:10])


def band_of(age):
    if age is None:
        return None
    a = int(age)
    for lo, hi, name in AGE_BANDS:
        if lo <= a <= hi:
            return name
    return None


class Series:
    """Dense daily series over the window [first, last]."""

    def __init__(self, first, last):
        self.first, self.n = first, (last - first).days + 1
        self.d = {}

    def idx(self, day):
        i = (day - self.first).days
        return i if 0 <= i < self.n else None

    def add(self, key, day, v=1):
        i = self.idx(day)
        if i is None:
            return False
        arr = self.d.setdefault(key, [0] * self.n)
        arr[i] += v
        return True

    def ensure(self, *keys):
        for k in keys:
            self.d.setdefault(k, [0] * self.n)


def ranking(series, prefix, counts_by_name, label_key):
    """Keep the TOP names (by count in the window) as their own series; fold the rest into Other."""
    totals = sorted(((sum(v), k) for k, v in counts_by_name.items()), reverse=True)
    names = [k for t, k in totals[:TOP] if t > 0]
    other = [0] * series.n
    for t, k in totals[TOP:]:
        other = [a + b for a, b in zip(other, counts_by_name[k])]
    return {'names': names, 'series': [counts_by_name[k] for k in names], 'other': other, 'label': label_key}


def collect(db, today):
    O = lambda q: db.rows('openmrs', q)
    C = lambda q: db.rows('crater', q)
    cid = {}
    for name in ['Temperature', 'Systolic blood pressure', 'Diastolic blood pressure', 'Rapid test for malaria', 'Malarial smear']:
        r = O(f"select concept_id from concept_name where name='{name}' and locale='en' and concept_name_type='FULLY_SPECIFIED' and voided=0 limit 1")
        cid[name] = int(r[0][0]) if r else -1

    visits = O("""select v.visit_id, v.patient_id, v.date_started, t.name, p.gender, timestampdiff(YEAR, p.birthdate, v.date_started)
                  from visit v join visit_type t on t.visit_type_id=v.visit_type_id join person p on p.person_id=v.patient_id
                  where v.voided=0 order by v.date_started, v.visit_id""")
    if visits:
        first = max(day_of(visits[0][2]), today - timedelta(days=MAX_DAYS - 1))
    else:
        first = today - timedelta(days=29)
    first = min(first, today - timedelta(days=29))            # at least a month on screen
    S = Series(first, today)
    keys = [f'visits_{k}' for _, k in VISIT_TYPES] + ['visits', 'patients_new', 'patients_return', 'consultations',
            'mal_tests', 'mal_pos', 'mal_neg', 'mal_other', 'lab_orders', 'lab_done', 'lab_results',
            'temp_n', 'fever_n', 'bp_n', 'htn_n', 'adm', 'dis', 'bed_days', 'drug_orders', 'rx_visits',
            'mal_pos_visits', 'mal_pos_treated', 'am_visits', 'am_confirmed', 'am_untested',
            'inv_n', 'inv_amt', 'pay_n', 'pay_amt']
    keys += [f'appt_{s}' for s in APPT_STATUS] + ['appt_due', 'appt_attended']
    keys += [f'age_{b}_{g}' for _, _, b in AGE_BANDS for g in 'MF']
    keys += [f'malt_{b}' for _, _, b in AGE_BANDS] + [f'malp_{b}' for _, _, b in AGE_BANDS]
    S.ensure(*keys)

    seen_patient = set()
    vstart = {}
    quality = defaultdict(int)
    for vid, pid, started, tname, gender, age in visits:
        day = day_of(started)
        vstart[vid] = day
        new = pid not in seen_patient
        seen_patient.add(pid)
        key = dict(VISIT_TYPES).get(tname)
        if not S.add(f'visits_{key}' if key else 'visits_opd', day):
            continue
        if tname == 'IPD':
            continue                                          # admissions are counted on the ward; attendances below are outpatient
        S.add('visits', day)
        S.add('patients_new' if new else 'patients_return', day)
        b, g = band_of(age), (gender or '').upper()[:1]
        if b and g in ('M', 'F'):
            S.add(f'age_{b}_{g}', day)
        else:
            quality['visits_without_age_or_sex'] += 1

    for d, n in O("""select date(e.encounter_datetime), count(*) from encounter e join encounter_type t on t.encounter_type_id=e.encounter_type
                     where t.name='Consultation' and e.voided=0 group by 1"""):
        S.add('consultations', day_of(d), int(n))

    # diagnoses: one count per visit and diagnosis (a re-saved consultation does not count twice)
    dx_rows = O("""select min(date(e.encounter_datetime)), d.diagnosis_coded, max(d.certainty)
                   from encounter_diagnosis d join encounter e on e.encounter_id=d.encounter_id
                   where d.voided=0 and e.voided=0 and d.diagnosis_coded is not null group by e.visit_id, d.diagnosis_coded""")
    names = concept_names(O, {r[1] for r in dx_rows})
    dx = defaultdict(lambda: [0] * S.n)
    dx_conf = defaultdict(lambda: [0] * S.n)
    for d, c, cert in dx_rows:
        i = S.idx(day_of(d))
        if i is None:
            continue
        nm = names.get(c, f'Concept {c}')
        dx[nm][i] += 1
        if cert == 'CONFIRMED':
            dx_conf[nm][i] += 1

    # malaria tests (coded results in lab result encounters)
    mal = O(f"""select e.visit_id, date(e.encounter_datetime), lower(coalesce(a.name, '')), timestampdiff(YEAR, p.birthdate, e.encounter_datetime)
                from obs o join encounter e on e.encounter_id=o.encounter_id join encounter_type t on t.encounter_type_id=e.encounter_type
                join person p on p.person_id=o.person_id
                left join concept_name a on a.concept_id=o.value_coded and a.locale='en' and a.concept_name_type='FULLY_SPECIFIED' and a.voided=0
                where t.name='LAB_RESULT' and o.voided=0 and e.voided=0 and o.value_coded is not null
                and o.concept_id in ({cid['Rapid test for malaria']}, {cid['Malarial smear']})""")
    pos_visits, tested_visits = set(), set()
    for vid, d, ans, age in mal:
        day = day_of(d)
        tested_visits.add(vid)
        res = 'pos' if ans.startswith('positive') else 'neg' if ans.startswith('negative') else 'other'
        if res == 'pos':
            pos_visits.add(vid)
        if S.idx(day) is None:
            continue
        S.add('mal_tests', day)
        S.add(f'mal_{res}', day)
        b = band_of(age)
        if b and res != 'other':
            S.add(f'malt_{b}', day)
            if res == 'pos':
                S.add(f'malp_{b}', day)

    # lab orders and results: a result is not linked to its order, so an order counts as done when a result for the
    # same test (or a member of it) is recorded in the same visit; turnaround = order -> first such result entered
    orders = O("""select o.order_id, o.concept_id, e.visit_id, o.date_activated from orders o
                  join order_type t on t.order_type_id=o.order_type_id join encounter e on e.encounter_id=o.encounter_id
                  where t.name='Lab Order' and o.voided=0 and o.order_action='NEW'
                  and not exists (select 1 from orders x where x.previous_order_id=o.order_id and x.order_action='DISCONTINUE' and x.voided=0)""")
    # (the lab screen stores the report DATE as the encounter time; when the result was entered is date_created)
    results = O("""select e.visit_id, o.concept_id, g.concept_id, e.date_created from obs o
                   join encounter e on e.encounter_id=o.encounter_id join encounter_type t on t.encounter_type_id=e.encounter_type
                   left join obs g on g.obs_id=o.obs_group_id
                   where t.name='LAB_RESULT' and o.voided=0 and e.voided=0""")
    # result entry times per (visit, test); the members of one panel result share one entry time, so it counts once
    result_times = defaultdict(set)
    for vid, c, gc, when in results:
        for k in {c, gc} - {None}:
            result_times[(vid, k)].add(when[:19])
    result_times = {k: sorted(v) for k, v in result_times.items()}
    used = set()
    for d, n in O("""select date(e.encounter_datetime), count(*) from encounter e join encounter_type t on t.encounter_type_id=e.encounter_type
                     where t.name='LAB_RESULT' and e.voided=0 group by 1"""):
        S.add('lab_results', day_of(d), int(n))
    tests = defaultdict(lambda: [0] * S.n)
    test_names = concept_names(O, {r[1] for r in orders})
    tat = []
    # each order is matched to ONE result of the same test in the same visit, entered at or after the order and not
    # already used by an earlier order; an order without such a result is not done (a repeat order never borrows the
    # result of the first one, and turnaround is never negative)
    for oid, c, vid, when in sorted(orders, key=lambda r: (r[3][:19], int(r[0]))):
        day = day_of(when)
        i = S.idx(day)
        match = next((t for t in result_times.get((vid, c), []) if t >= when[:19] and (vid, c, t) not in used), None)
        if match:
            used.add((vid, c, match))
        if i is None:
            continue
        S.add('lab_orders', day)
        tests[test_names.get(c, f'Concept {c}')][i] += 1
        if match:
            S.add('lab_done', day)
            hours = (datetime.fromisoformat(match) - datetime.fromisoformat(when[:19])).total_seconds() / 3600
            tat.append([i, round(hours, 2)])

    # vital signs: fever per temperature reading; raised blood pressure per encounter with both readings
    vit = O(f"""select o.encounter_id, date(o.obs_datetime), o.concept_id, o.value_numeric from obs o
                where o.voided=0 and o.value_numeric is not null
                and o.concept_id in ({cid['Temperature']}, {cid['Systolic blood pressure']}, {cid['Diastolic blood pressure']})""")
    bp = defaultdict(dict)
    for enc, d, c, v in vit:
        c, v, day = int(c), float(v), day_of(d)
        if c == cid['Temperature']:
            S.add('temp_n', day)
            if (v if v < 50 else (v - 32) * 5 / 9) >= FEVER_C - 0.001:   # (an old Fahrenheit reading still counts rightly)
                S.add('fever_n', day)
        else:
            bp[enc]['s' if c == cid['Systolic blood pressure'] else 'd'] = v
            bp[enc]['day'] = day
    for r in bp.values():
        if 's' in r and 'd' in r:
            S.add('bp_n', r['day'])
            if r['s'] >= 140 or r['d'] >= 90:
                S.add('htn_n', r['day'])

    # wards: admissions, discharges, length of stay (discharge minus the patient's latest earlier admission)
    adt = O("""select e.patient_id, t.name, e.encounter_datetime from encounter e join encounter_type t on t.encounter_type_id=e.encounter_type
               where t.name in ('ADMISSION','DISCHARGE') and e.voided=0 order by e.patient_id, e.encounter_datetime""")
    los, open_adm = [], {}
    for pid, kind, when in adt:
        day = day_of(when)
        if kind == 'ADMISSION':
            S.add('adm', day)
            open_adm[pid] = when
        else:
            S.add('dis', day)
            a = open_adm.pop(pid, None)
            i = S.idx(day)
            if a and i is not None:
                los.append([i, round((datetime.fromisoformat(when[:19]) - datetime.fromisoformat(a[:19])).total_seconds() / 86400, 2)])
    beds = O("""select l.name, count(*) from bed b join bed_location_map m on m.bed_id=b.bed_id join location l on l.location_id=m.location_id
                where b.voided=0 group by 1 order by 1""")
    wards = {w: int(n) for w, n in beds}
    ward_names = list(wards)
    S.ensure(*[f'bd_{k}' for k in range(len(ward_names))])
    now = datetime.now(TZ).replace(tzinfo=None)
    for ward, start, stop in O("""select l.name, a.date_started, a.date_stopped from bed_patient_assignment_map a
                                  join bed_location_map m on m.bed_id=a.bed_id join location l on l.location_id=m.location_id
                                  where a.voided=0"""):
        t0 = datetime.fromisoformat(start[:19])
        t1 = datetime.fromisoformat(stop[:19]) if stop else now
        k = ward_names.index(ward) if ward in wards else None
        day = max(t0.date(), first)
        while day <= min(t1.date(), today):
            lo = max(t0, datetime.combine(day, datetime.min.time()))
            hi = min(t1, datetime.combine(day + timedelta(days=1), datetime.min.time()))
            frac = max((hi - lo).total_seconds(), 0) / 86400
            S.add('bed_days', day, frac)
            if k is not None:
                S.add(f'bd_{k}', day, frac)
            day += timedelta(days=1)
    for key in ['bed_days'] + [f'bd_{k}' for k in range(len(ward_names))]:
        S.d[key] = [round(v, 3) for v in S.d[key]]

    # appointments: by appointment date; attendance = checked in or completed, among non-cancelled appointments now past
    services = defaultdict(lambda: [0] * S.n)
    for d, status, svc, past in O("""select a.start_date_time, a.status, s.name, a.start_date_time < now() from patient_appointment a
                                     left join appointment_service s on s.appointment_service_id=a.appointment_service_id where a.voided=0"""):
        day = day_of(d)
        i = S.idx(day)
        if i is None:
            continue
        S.add(f'appt_{status}' if status in APPT_STATUS else 'appt_Scheduled', day)
        if status != 'Cancelled':
            services[svc or 'Unspecified'][i] += 1
            if past == '1':
                S.add('appt_due', day)
                if status in ('CheckedIn', 'Completed'):
                    S.add('appt_attended', day)

    # prescriptions, and the test-treat link for malaria (per outpatient visit)
    drugs = defaultdict(lambda: [0] * S.n)
    am_visit, visit_day = set(), {}
    rx_visit = set()
    # medicine labels come from the drug catalogue only: text typed on an order (a non-catalogue medicine) can hold
    # anything, so those orders are counted under one fixed label and their text never leaves the database
    for d, vid, name in O("""select o.date_activated, e.visit_id, dr.name from orders o
                             join drug_order x on x.order_id=o.order_id left join drug dr on dr.drug_id=x.drug_inventory_id
                             join encounter e on e.encounter_id=o.encounter_id where o.voided=0 and o.order_action='NEW'"""):
        day = day_of(d)
        i = S.idx(day)
        visit_day.setdefault(vid, day)
        if i is not None:
            S.add('drug_orders', day)
            drugs[name or UNCODED_DRUG][i] += 1
            if vid not in rx_visit:
                rx_visit.add(vid)
                S.add('rx_visits', day)
        if name and ANTIMALARIAL.search(name):
            am_visit.add(vid)
    for vid in pos_visits:
        day = vstart.get(vid) or visit_day.get(vid)
        if day:
            S.add('mal_pos_visits', day)
            if vid in am_visit:
                S.add('mal_pos_treated', day)
    for vid in am_visit:
        day = vstart.get(vid) or visit_day[vid]
        S.add('am_visits', day)
        if vid in pos_visits:
            S.add('am_confirmed', day)
        elif vid not in tested_visits:
            S.add('am_untested', day)

    # billing (amounts are stored in cents)
    for d, n, amt in C("select invoice_date, count(*), coalesce(sum(total),0) from invoices group by 1"):
        S.add('inv_n', day_of(d), int(n)); S.add('inv_amt', day_of(d), round(int(amt) / 100))
    for d, n, amt in C("select payment_date, count(*), coalesce(sum(amount),0) from payments group by 1"):
        S.add('pay_n', day_of(d), int(n)); S.add('pay_amt', day_of(d), round(int(amt) / 100))
    items = defaultdict(lambda: [0] * S.n)
    # billed item labels come from the price list (items); a line typed by hand has free text, so it is counted as one
    # fixed label
    for d, name, amt in C("""select i.invoice_date, m.name, coalesce(sum(it.price * it.quantity),0) from invoice_items it
                            join invoices i on i.id=it.invoice_id left join items m on m.id=it.item_id group by 1,2"""):
        i = S.idx(day_of(d))
        if i is not None:
            items[name or UNCODED_ITEM][i] += round(int(float(amt)) / 100)
    due = C('select coalesce(sum(due_amount),0) from invoices')
    open_visits = O('select count(*) from visit where voided=0 and date_stopped is null')
    in_beds = O('select count(*) from bed_patient_assignment_map where voided=0 and date_stopped is null')

    demo = False
    try:
        demo = open(PROFILE).read().strip() == 'public-demo'
    except OSError:
        pass
    return {
        'v': 1,
        'generated': datetime.now(TZ).isoformat(timespec='seconds'),
        'first': first.isoformat(), 'last': today.isoformat(), 'days': S.n,
        'demo': demo,
        'units': {'temperature': 'C', 'money': 'UGX'},
        'bands': [b for _, _, b in AGE_BANDS],
        'wards': [{'name': w, 'beds': wards[w]} for w in ward_names],
        'now': {'open_visits': int(open_visits[0][0]), 'in_beds': int(in_beds[0][0]), 'due': round(int(due[0][0]) / 100)},
        'd': S.d,
        'rank': {
            'dx': ranking(S, 'dx', dx, 'diagnoses'),
            'dx_confirmed': {k: dx_conf[k] for k in ranking(S, 'dx', dx, '')['names']},
            'tests': ranking(S, 'tests', tests, 'lab tests'),
            'drugs': ranking(S, 'drugs', drugs, 'medicines'),
            'items': ranking(S, 'items', items, 'billed items'),
            'services': ranking(S, 'services', services, 'appointment services'),
        },
        'events': {'tat': tat, 'los': los},
        'quality': dict(quality),
    }


def concept_names(O, ids):
    ids = [str(int(i)) for i in ids if i is not None]
    if not ids:
        return {}
    out = {}
    for c, kind, name in O(f"""select concept_id, concept_name_type, name from concept_name where voided=0 and locale='en'
                               and concept_id in ({','.join(ids)}) and (locale_preferred=1 or concept_name_type='FULLY_SPECIFIED')"""):
        if c not in out or kind == 'FULLY_SPECIFIED':
            out[c] = re.sub(r'\s*\([^)]*\)$', '', name)       # drop unit suffixes such as "(mg/dL)"
    return out


STATE = os.environ.get('VIPERS_STATS_STATE', '/var/lib/vipers/stats-fingerprint')
MAX_AGE_S = 120                      # rebuild at least every 2 minutes even when nothing seems to have changed: the
                                     # fingerprint is a cheap summary and cannot see every edit (Codex audit 12 Dec 2026)


def fingerprint(db, today):
    """A cheap summary of everything the page counts: row counts, newest ids and newest change times of the clinical
    and billing tables (a new visit, a saved consultation, a lab result, an admission, a cancelled appointment, an
    invoice or a payment all move it). Two small queries, a fraction of a second; the full build takes seconds.
    Diagnoses are counted separately (count, voided, confirmed): an edited or removed diagnosis need not move any
    other id or time. Anything still unseen is picked up by the rebuild every MAX_AGE_S."""
    o = db.rows('openmrs', """select concat_ws('|',
        (select count(*) from visit), (select max(date_changed) from visit), (select max(date_voided) from visit),
        (select max(encounter_id) from encounter), (select max(date_changed) from encounter), (select max(date_voided) from encounter),
        (select max(obs_id) from obs), (select max(date_voided) from obs),
        (select count(*) from encounter_diagnosis), (select sum(voided) from encounter_diagnosis),
        (select sum(certainty = 'CONFIRMED') from encounter_diagnosis),
        (select max(order_id) from orders), (select max(date_stopped) from orders), (select max(date_voided) from orders),
        (select count(*) from patient_appointment), (select max(date_changed) from patient_appointment),
        (select count(*) from bed_patient_assignment_map), (select max(date_changed) from bed_patient_assignment_map),
        (select max(date_stopped) from bed_patient_assignment_map),
        (select max(patient_id) from patient), (select max(date_changed) from person), (select max(date_voided) from patient));""")
    c = db.rows('crater', """select concat_ws('|',
        (select count(*) from invoices), (select max(updated_at) from invoices),
        (select count(*) from payments), (select max(updated_at) from payments),
        (select count(*) from invoice_items), (select max(updated_at) from invoice_items),
        (select count(*) from customers), (select max(updated_at) from customers));""")
    return f"{today.isoformat()}#{o[0][0] if o else ''}#{c[0][0] if c else ''}"


def main():
    today = datetime.now(TZ).date()
    db = Db(read_env(SECRETS))
    fp = None
    if '--if-changed' in sys.argv:
        # live mode (vipers-stats.timer, every 20 seconds): rebuild only when the records changed, the day turned, or
        # the file is older than MAX_AGE_S (2 min) - so the page follows the staff's work within about half a minute
        fp = fingerprint(db, today)
        try:
            same = open(STATE).read() == fp
            fresh = (datetime.now().timestamp() - os.stat(OUT).st_mtime) < MAX_AGE_S
        except OSError:
            same = fresh = False
        if same and fresh:
            return
    data = collect(db, today)
    text = json.dumps(data, separators=(',', ':'))
    if '--print' in sys.argv:
        print(text)
        return
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(OUT), prefix='.stats.')
    with os.fdopen(fd, 'w') as f:
        f.write(text)
    os.chmod(tmp, 0o644)
    os.replace(tmp, OUT)
    if fp is not None:
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        with open(STATE + '.tmp', 'w') as f:
            f.write(fp)
        os.replace(STATE + '.tmp', STATE)
    print(f'stats: {data["days"]} days ({data["first"]} to {data["last"]}), {sum(data["d"]["visits"])} outpatient visits, '
          f'{len(text) // 1024} KB -> {OUT}')


if __name__ == '__main__':
    main()
