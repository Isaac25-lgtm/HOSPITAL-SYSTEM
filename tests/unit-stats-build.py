"""Biostatistics builder against a fake database (no Docker, no server): privacy of free text and lab-order matching.

Run: python tests/unit-stats-build.py
"""
import importlib.util
import json
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('stats_build', ROOT / 'scripts' / 'stats-build.py')
sb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sb)

SECRET = 'Patient Jane Doe says HIV positive 0772123456'
TODAY = date(2026, 12, 11)
FAILS = 0


def check(name, ok, note=''):
    global FAILS
    print(f"{'PASS' if ok else 'FAIL'} | {name} | {note}")
    FAILS += 0 if ok else 1


class FakeDb:
    """Answers each builder query by a distinctive fragment of its SQL. Any query that reads free text (the non-catalogue
    medicine text, or the typed name of an invoice line) gets the secret back, so the test fails if the builder asks."""

    def rows(self, db, query):
        Q = ' '.join(query.split())
        if 'select concept_id from concept_name where name=' in Q:
            ids = {'Temperature': 1, 'Systolic blood pressure': 2, 'Diastolic blood pressure': 3, 'Rapid test for malaria': 4, 'Malarial smear': 5}
            return [[str(i)] for n, i in ids.items() if f"name='{n}'" in Q]
        if 'from visit v join visit_type' in Q:
            return [['10', '100', '2026-12-01 08:00:00', 'OPD', 'F', '30'],
                    ['11', '101', '2026-12-01 08:30:00', 'OPD', 'M', '40']]
        if "t.name='Lab Order'" in Q:
            # visit 10: the first order at 08:30 has its result at 09:00; the repeat order at 10:00 has none
            return [['1', '200', '10', '2026-12-01 08:30:00'], ['2', '200', '10', '2026-12-01 10:00:00'],
                    # visit 11: two orders, two results -> one each, in order
                    ['3', '200', '11', '2026-12-01 09:00:00'], ['4', '200', '11', '2026-12-01 11:00:00']]
        if 'select e.visit_id, o.concept_id, g.concept_id, e.date_created from obs o' in Q:
            return [['10', '200', None, '2026-12-01 09:00:00'],
                    ['11', '200', None, '2026-12-01 09:40:00'], ['11', '200', None, '2026-12-01 11:30:00']]
        if 'join drug_order x' in Q:
            name = SECRET if 'drug_non_coded' in Q else None
            return [['2026-12-01 08:40:00', '10', 'Paracetamol 500 mg'], ['2026-12-01 08:41:00', '10', name]]
        if 'from invoice_items it' in Q:
            if ' it.name' in Q:
                return [['2026-12-01', SECRET, '500000']]
            return [['2026-12-01', 'OPD Consultation', '2000000'], ['2026-12-01', None, '500000']]
        if 'from bed b join bed_location_map' in Q:
            return [['Female Ward', '10']]
        if 'select concept_id, concept_name_type, name from concept_name' in Q:
            return [['200', 'FULLY_SPECIFIED', 'Haemoglobin']]
        if 'coalesce(sum(due_amount),0)' in Q or 'select count(*) from visit' in Q or 'select count(*) from bed_patient_assignment_map' in Q:
            return [['0']]
        return []


data = sb.collect(FakeDb(), TODAY)
text = json.dumps(data)
check('free text typed on a medicine order never reaches the figures', SECRET not in text)
check('free text typed on an invoice line never reaches the figures', 'Jane Doe' not in text and '0772123456' not in text)
drugs = data['rank']['drugs']['names']
check('catalogue medicines keep their names; typed ones share one fixed label',
      'Paracetamol 500 mg' in drugs and sb.UNCODED_DRUG in drugs, str(drugs))
check('hand-typed invoice lines share one fixed label', sb.UNCODED_ITEM in data['rank']['items']['names'], str(data['rank']['items']['names']))

d = data['d']
orders, done = sum(d['lab_orders']), sum(d['lab_done'])
check('a repeat order does not borrow the earlier result (4 orders, 3 results -> 3 done)', (orders, done) == (4, 3), f'{orders} orders, {done} done')
tats = sorted(h for _, h in data['events']['tat'])
check('each result is used once and turnaround is measured to that result', tats == [0.5, 0.5, 0.67], str(tats))
check('no zero or negative turnaround from borrowed results', all(h > 0 for h in tats), str(tats))

print(f'=== unit-stats-build: {FAILS} failed')
raise SystemExit(1 if FAILS else 0)
