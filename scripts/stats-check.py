#!/usr/bin/env python3
"""Cross-check the Biostatistics figures against the databases (acceptance test; read-only).

    stats-check.py [--file /opt/vipers/edge/stats/stats.json]

Rebuilds the figures with stats-build.py --print (or reads --file), then recounts the same things with separate,
plain SQL over the same window and compares: visits by type, outpatient attendances, consultations, lab results,
admissions and discharges, appointments, invoices and payments (count and amount), patients in beds, open visits,
amount due, and the internal identities (age/sex groups add up to attendances, malaria results add up to tests,
new + returning = attendances). Prints PASS/FAIL lines; exits 1 on any failure.
"""
import importlib.util
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('stats_build', os.path.join(HERE, 'stats-build.py'))
sb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sb)

FAILS = 0


def check(name, ok, note):
    global FAILS
    print(f"{'PASS' if ok else 'FAIL'} | {name} | {note}")
    FAILS += 0 if ok else 1


def main():
    if '--file' in sys.argv:
        data = json.load(open(sys.argv[sys.argv.index('--file') + 1]))
    else:
        out = subprocess.run([sys.executable, os.path.join(HERE, 'stats-build.py'), '--print'], capture_output=True, text=True, check=True)
        data = json.loads(out.stdout)
    db = sb.Db(sb.read_env(sb.SECRETS))
    O = lambda q: db.rows('openmrs', q)
    C = lambda q: db.rows('crater', q)
    one = lambda rows: rows[0][0] if rows and rows[0][0] is not None else '0'
    d, a, b = data['d'], data['first'], data['last']
    win = f"between '{a}' and '{b}'"
    total = lambda k: sum(d[k])
    print(f"window {a} .. {b} ({data['days']} days)")

    # visits by type and outpatient attendances
    by_type = {t: int(n) for t, n in O(f"""select t.name, count(*) from visit v join visit_type t on t.visit_type_id=v.visit_type_id
                                           where v.voided=0 and date(v.date_started) {win} group by 1""")}
    for name, key in sb.VISIT_TYPES:
        check(f'visits: {name}', total(f'visits_{key}') == by_type.get(name, 0) + (sum(n for t, n in by_type.items() if t not in dict(sb.VISIT_TYPES)) if key == 'opd' else 0),
              f"figures {total(f'visits_{key}')}, database {by_type.get(name, 0)}")
    outp = sum(n for t, n in by_type.items() if t != 'IPD')
    check('outpatient attendances = all visits except IPD', total('visits') == outp, f"figures {total('visits')}, database {outp}")
    check('new + returning patients = attendances', total('patients_new') + total('patients_return') == total('visits'),
          f"{total('patients_new')} + {total('patients_return')} vs {total('visits')}")
    ages = sum(total(k) for k in d if k.startswith('age_'))
    missing = data.get('quality', {}).get('visits_without_age_or_sex', 0)
    check('age and sex groups add up to attendances', ages + missing >= total('visits') and ages <= total('visits'),
          f"{ages} in groups (+{missing} without age or sex) of {total('visits')}")

    # encounters
    enc = {t: int(n) for t, n in O(f"""select t.name, count(*) from encounter e join encounter_type t on t.encounter_type_id=e.encounter_type
                                       where e.voided=0 and date(e.encounter_datetime) {win} group by 1""")}
    check('consultations', total('consultations') == enc.get('Consultation', 0), f"figures {total('consultations')}, database {enc.get('Consultation', 0)}")
    check('lab result entries', total('lab_results') == enc.get('LAB_RESULT', 0), f"figures {total('lab_results')}, database {enc.get('LAB_RESULT', 0)}")
    check('admissions', total('adm') == enc.get('ADMISSION', 0), f"figures {total('adm')}, database {enc.get('ADMISSION', 0)}")
    check('discharges', total('dis') == enc.get('DISCHARGE', 0), f"figures {total('dis')}, database {enc.get('DISCHARGE', 0)}")
    check('malaria results: positive + negative + other = tests', total('mal_pos') + total('mal_neg') + total('mal_other') == total('mal_tests'),
          f"{total('mal_pos')} + {total('mal_neg')} + {total('mal_other')} vs {total('mal_tests')}")
    check('lab orders completed <= ordered', total('lab_done') <= total('lab_orders'), f"{total('lab_done')} of {total('lab_orders')}")
    check('antimalarial visits: confirmed + untested <= all', total('am_confirmed') + total('am_untested') <= total('am_visits'),
          f"{total('am_confirmed')} + {total('am_untested')} of {total('am_visits')}")

    # appointments
    appts = int(one(O(f"select count(*) from patient_appointment where voided=0 and date(start_date_time) {win}")))
    shown = sum(total(f'appt_{s}') for s in sb.APPT_STATUS)
    check('appointments (all statuses)', shown == appts, f"figures {shown}, database {appts}")
    check('attended <= due', total('appt_attended') <= total('appt_due'), f"{total('appt_attended')} of {total('appt_due')}")

    # billing
    inv = C(f"select count(*), coalesce(sum(total),0) from invoices where invoice_date {win}")[0]
    pay = C(f"select count(*), coalesce(sum(amount),0) from payments where payment_date {win}")[0]
    check('invoices: count', total('inv_n') == int(inv[0]), f"figures {total('inv_n')}, database {inv[0]}")
    check('invoices: amount (UGX)', abs(total('inv_amt') - round(int(inv[1]) / 100)) <= len(d['inv_amt']), f"figures {total('inv_amt')}, database {round(int(inv[1]) / 100)}")
    check('payments: count', total('pay_n') == int(pay[0]), f"figures {total('pay_n')}, database {pay[0]}")
    check('payments: amount (UGX)', abs(total('pay_amt') - round(int(pay[1]) / 100)) <= len(d['pay_amt']), f"figures {total('pay_amt')}, database {round(int(pay[1]) / 100)}")
    due = round(int(one(C('select coalesce(sum(due_amount),0) from invoices'))) / 100)
    check('amount due now', data['now']['due'] == due, f"figures {data['now']['due']}, database {due}")

    # right now
    beds = int(one(O('select count(*) from bed_patient_assignment_map where voided=0 and date_stopped is null')))
    occupied = int(one(O("select count(*) from bed where voided=0 and status='OCCUPIED'")))
    check('patients in beds now', data['now']['in_beds'] == beds, f"figures {data['now']['in_beds']}, database {beds} (beds marked occupied: {occupied})")
    openv = int(one(O('select count(*) from visit where voided=0 and date_stopped is null')))
    check('open visits now', data['now']['open_visits'] == openv, f"figures {data['now']['open_visits']}, database {openv}")
    nbeds = sum(w['beds'] for w in data['wards'])
    peak = max(d['bed_days']) if d['bed_days'] else 0
    check('bed occupancy never above capacity', peak <= nbeds + 1e-6, f"peak {peak:.1f} bed-days in a day, {nbeds} beds")

    # demo history marker (public demo only)
    meta = one(O("select property_value from global_property where property='vipers.demoHistory'"))
    if meta != '0':
        m = json.loads(meta)
        last_visit = one(O("select date(max(date_started)) from visit where voided=0 and date_stopped is not null and visit_type_id <> (select visit_type_id from visit_type where name='IPD')"))
        check('demo history ends on its anchor date (or later, with live use)', str(last_visit) >= m['anchor'], f"anchor {m['anchor']}, last closed outpatient visit {last_visit}")

    print(f"=== stats-check: {FAILS} failed")
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
