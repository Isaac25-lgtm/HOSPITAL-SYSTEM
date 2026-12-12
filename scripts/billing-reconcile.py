#!/usr/bin/env python3
"""Does billing agree with the hospital record? Read-only: compares OpenMRS visits and orders with Crater invoices and
payments, joined by hospital number (Codex audit 12 Dec 2026, finding 4).

  billing-reconcile.py [--since YYYY-MM-DD] [--patient HOSPITAL-NO ...] [--strict] [--names]

MONEY FAULTS (exit 1): a balance that is not total minus payments, a payment on another customer's invoice, a number used
twice, an invoice for a patient without a visit that day, two billing customers with one hospital number.
TO REVIEW (exit 0; exit 1 with --strict): a finished visit without a bill, an ordered test or medicine that has a price but
is not on the bill, and a billed test or medicine nobody ordered. Patients are shown by hospital number; --names adds names.
"""
import argparse, os, re, subprocess, sys
from collections import defaultdict

# price-list item -> what the doctor's order is called. Services (consultation, card fee) are not ordered, so not compared.
PRICED = [
    ('Rapid test for malaria (RDT)', r'rapid test for malaria|malaria rdt'),
    ('Blood Smear (Malaria)', r'malarial? smear|blood smear'),
    ('Complete Blood Count', r'haemoglobin|hemoglobin|complete blood count|full haemogram'),
    ('Urinalysis', r'urinalysis|urine (dip|micro)'),
    ('Blood Sugar (RBS/FBS)', r'blood glucose|blood sugar'),
    ('Artemether-Lumefantrine 20/120mg x24', r'artemether 20 mg'),
    ('Paracetamol 500mg x20', r'paracetamol 500'),
    ('Amlodipine 5mg x30', r'amlodipine 5'),
]
FORMER = {'Malaria RDT': 'Rapid test for malaria (RDT)', 'Blood Sugar (RBS)': 'Blood Sugar (RBS/FBS)'}
COMPARED = {n for n, _ in PRICED}


def priced_item(order_name):
    for item, rx in PRICED:
        if re.search(rx, order_name, re.I):
            return item
    return None


def compare(visits, orders, invoices, items, payments, customers):
    """Pure comparison, so it can be tested without a server. Returns (faults, review), lists of (kind, hospital no, text)."""
    faults, review = [], []
    owners, seen_no, num, paid = defaultdict(list), defaultdict(list), defaultdict(list), defaultdict(int)
    for cid, hno in customers.items():
        if hno:
            owners[hno].append(cid)
    for hno, cids in owners.items():
        if len(cids) > 1:
            faults.append(('same hospital number on two billing customers', hno, 'customers %s' % ', '.join(map(str, sorted(cids)))))
    inv_by_id = {i['id']: i for i in invoices}
    for p in payments:
        seen_no[p['number']].append(p['id'])
        inv = inv_by_id.get(p['invoice'])
        if p['invoice'] is None or inv is None:
            continue
        paid[inv['id']] += p['amount']
        if p['customer'] != inv['customer']:
            faults.append(("payment on another patient's invoice", customers.get(p['customer']) or '?', '%s on %s' % (p['number'], inv['number'])))
    by_pat = defaultdict(list)
    for v in visits:
        by_pat[v['hno']].append(v)
    billed = defaultdict(set)                                  # visit id -> items billed while it was open
    has_bill = set()
    for i in invoices:
        num[i['number']].append(i['id'])
        hno = customers.get(i['customer']) or '?'
        if i['due'] != i['total'] - paid[i['id']] or i['due'] < 0:
            faults.append(('balance does not add up', hno, '%s: total %d, paid %d, due %d' % (i['number'], i['total'], paid[i['id']], i['due'])))
        on = [v for v in by_pat.get(hno, []) if v['start'] <= i['date'] <= v['stop']]
        if not on:
            faults.append(('invoice without a visit that day', hno, '%s of %s' % (i['number'], i['date'])))
            continue
        for v in on:
            has_bill.add(v['id'])
            billed[v['id']].update(FORMER.get(n, n) for n in items.get(i['id'], []))
        wanted = {priced_item(o) for v in on for o in orders.get(v['id'], [])}
        for n in sorted({FORMER.get(n, n) for n in items.get(i['id'], [])} & COMPARED - wanted):
            review.append(('billed but not ordered', hno, '%s: %s' % (i['number'], n)))
    for what, table in (('invoice', num), ('payment', seen_no)):
        for n, ids in table.items():
            if len(ids) > 1:
                faults.append(('%s number used twice' % what, '-', '%s (%d times)' % (n, len(ids))))
    for v in visits:
        if v['open']:
            continue                                           # still in clinic: the bill may come later
        # an admission continues the outpatient visit of the same day: one bill may cover both
        same = [w for w in by_pat[v['hno']] if w['start'] <= v['stop'] and v['start'] <= w['stop']]
        if not any(w['id'] in has_bill for w in same):
            review.append(('finished visit without a bill', v['hno'], '%s visit of %s' % (v['type'], v['start'])))
            continue
        have = set().union(*(billed[w['id']] for w in same))
        for n in sorted({priced_item(o) for o in orders.get(v['id'], [])} - {None} - have):
            review.append(('ordered but not billed', v['hno'], '%s visit of %s: %s' % (v['type'], v['start'], n)))
    return faults, review


def query(container, user, password, db, sql):
    r = subprocess.run(['docker', 'exec', '-e', 'MYSQL_PWD', container, 'mysql', '-u' + user, db, '-N', '-B', '--default-character-set=utf8', '-e', sql],
                       capture_output=True, text=True, encoding='utf-8', env={**os.environ, 'MYSQL_PWD': password})
    if r.returncode:
        sys.exit('database %s: %s' % (db, r.stderr.strip().splitlines()[-1] if r.stderr.strip() else 'no answer'))
    return [l.split('\t') for l in r.stdout.splitlines()]


def secrets(path='/opt/vipers/secrets/vipers.env'):
    out = {}
    for l in open(path, encoding='utf-8'):
        m = re.match(r'\s*(?:export\s+)?([A-Z_]+)=(.*)$', l)
        if m:
            out[m.group(1)] = m.group(2).strip().strip('"\'')
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--since', default='1970-01-01'); ap.add_argument('--patient', action='append', default=[])
    ap.add_argument('--strict', action='store_true'); ap.add_argument('--names', action='store_true')
    a = ap.parse_args()
    if not re.fullmatch(r'\d{4}-\d\d-\d\d', a.since) or not all(re.fullmatch(r'[A-Za-z0-9-]+', p) for p in a.patient):
        sys.exit('bad --since or --patient')
    s = secrets()
    O = lambda q: query('bahmni-lite-openmrsdb-1', 'root', s['MYSQL_ROOT_PASSWORD'], 'openmrs', q)
    C = lambda q: query('bahmni-lite-craterdb-1', 'crater', s['CRATER_DB_PASSWORD'], 'crater', q)
    only = set(a.patient)
    vis = [dict(hno=r[0], id=int(r[1]), type=r[2], start=r[3], stop=r[4], open=r[5] == '1') for r in O(
        "select pi.identifier, v.visit_id, t.name, date(v.date_started), date(coalesce(v.date_stopped, now())), v.date_stopped is null from visit v"
        " join visit_type t on t.visit_type_id=v.visit_type_id join patient_identifier pi on pi.patient_id=v.patient_id and pi.voided=0 and pi.preferred=1 where v.voided=0")]
    orders = defaultdict(list)
    for v, n in O("select e.visit_id, coalesce(d.name, (select cn.name from concept_name cn where cn.concept_id=o.concept_id and cn.locale='en' and cn.voided=0 and cn.concept_name_type='FULLY_SPECIFIED' limit 1), '?')"
                  " from orders o join encounter e on e.encounter_id=o.encounter_id and e.voided=0 left join drug_order x on x.order_id=o.order_id left join drug d on d.drug_id=x.drug_inventory_id"
                  " join order_type t on t.order_type_id=o.order_type_id where o.voided=0 and o.order_action='NEW' and t.name in ('Lab Order','Drug Order') and e.visit_id is not null"):
        orders[int(v)].append(n)
    cust = {int(r[0]): r[1] for r in C("select id, coalesce(contact_name,'') from customers")}
    inv = [dict(id=int(r[0]), number=r[1], customer=int(r[2]), date=r[3], total=int(r[4]), due=int(r[5])) for r in C("select id, invoice_number, customer_id, date(invoice_date), total, due_amount from invoices")]
    items = defaultdict(list)
    for i, n in C("select invoice_id, name from invoice_items where invoice_id is not null"):
        items[int(i)].append(n)
    pay = [dict(id=int(r[0]), number=r[1], customer=int(r[2]), invoice=None if r[3] == 'NULL' else int(r[3]), amount=int(r[4])) for r in C("select id, payment_number, customer_id, invoice_id, amount from payments")]
    faults, review = compare(vis, orders, inv, items, pay, cust)
    if only:
        faults, review = [f for f in faults if f[1] in only], [r for r in review if r[1] in only]
    day = lambda t: (re.findall(r'\d{4}-\d\d-\d\d', t) or ['9999'])[0]
    review = [r for r in review if day(r[2]) >= a.since]
    names = {}
    if a.names:
        names = {r[0]: ' (%s)' % r[1] for r in C("select contact_name, name from customers")}
    for title, rows in (('MONEY FAULTS', faults), ('TO REVIEW', review)):
        kinds = defaultdict(list)
        for k, h, t in rows:
            kinds[k].append((h, t))
        print('%s: %d' % (title, len(rows)))
        for k, l in kinds.items():
            print('  %s: %d' % (k, len(l)))
            for h, t in l[:20 if not only else None]:
                print('    %s%s  %s' % (h, names.get(h, ''), t))
            if not only and len(l) > 20:
                print('    ... and %d more' % (len(l) - 20))
    scope = [v for v in vis if not only or v['hno'] in only]
    print('compared: %d visits, %d invoices, %d payments' % (len(scope), len([i for i in inv if not only or cust.get(i['customer']) in only]), len([p for p in pay if not only or cust.get(p['customer']) in only])))
    if only and not scope:
        sys.exit('no visit found for ' + ', '.join(sorted(only)))
    sys.exit(1 if faults or (a.strict and review) else 0)


if __name__ == '__main__':
    main()
