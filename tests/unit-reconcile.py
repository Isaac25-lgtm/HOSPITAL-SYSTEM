"""billing-reconcile.py on made-up records: a clean hospital gives no finding, and each planted error is found once."""
import copy, importlib.util, pathlib, sys
p = pathlib.Path(__file__).resolve().parent.parent/'scripts'/'billing-reconcile.py'
sp = importlib.util.spec_from_file_location('rec', p); sys.dont_write_bytecode = True; rec = importlib.util.module_from_spec(sp); sp.loader.exec_module(rec)
D = dict(
    visits=[dict(hno='A1', id=1, type='OPD', start='2026-12-01', stop='2026-12-01', open=False),
            dict(hno='A1', id=2, type='IPD', start='2026-12-01', stop='2026-12-03', open=False),
            dict(hno='A2', id=3, type='OPD', start='2026-12-02', stop='2026-12-02', open=False),
            dict(hno='A2', id=4, type='OPD', start='2026-12-05', stop='2026-12-06', open=True)],
    orders={1: ['Rapid test for malaria', 'Artemether 20 mg + Lumefantrine 120 mg'], 3: ['Fasting blood glucose measurement (mg/dL)', 'Amlodipine 5 mg', 'Omeprazole 20 mg']},
    invoices=[dict(id=10, number='I1', customer=1, date='2026-12-01', total=4200, due=0), dict(id=11, number='I2', customer=2, date='2026-12-02', total=4300, due=4300 - 1000)],
    items={10: ['OPD Consultation', 'Rapid test for malaria (RDT)', 'Artemether-Lumefantrine 20/120mg x24'], 11: ['OPD Consultation', 'Blood Sugar (RBS)', 'Amlodipine 5mg x30']},
    payments=[dict(id=20, number='P1', customer=1, invoice=10, amount=4200), dict(id=21, number='P2', customer=2, invoice=11, amount=1000)],
    customers={1: 'A1', 2: 'A2'})
fails = 0
def ok(name, change, faults=(), review=()):
    global fails
    d = copy.deepcopy(D); change(d); f, r = rec.compare(**d); got = (sorted(x[0] for x in f), sorted(x[0] for x in r)); want = (sorted(faults), sorted(review))
    if got != want: fails += 1
    print('%s | %s | %s' % ('PASS' if got == want else 'FAIL', name, got if got != want else 'found as planted' if faults or review else 'no finding'))
ok('a clean hospital (admission covered by the same bill, former item name, unpriced drug, open visit)', lambda d: None)
ok('a balance that does not add up', lambda d: d['invoices'][1].update(due=0), ['balance does not add up'])
ok('an overpaid invoice', lambda d: (d['payments'].append(dict(id=22, number='P3', customer=1, invoice=10, amount=100)), d['invoices'][0].update(due=-100)), ['balance does not add up'])
ok("a payment on another patient's invoice", lambda d: d['payments'][1].update(customer=1), ["payment on another patient's invoice"])
ok('an invoice number used twice', lambda d: d['invoices'][1].update(number='I1'), ['invoice number used twice'])
ok('a payment number used twice', lambda d: d['payments'][1].update(number='P1'), ['payment number used twice'])
ok('an invoice on a day without a visit', lambda d: d['invoices'].append(dict(id=12, number='I3', customer=1, date='2026-12-09', total=5, due=5)), ['invoice without a visit that day'])
ok('two billing customers with one hospital number', lambda d: d['customers'].update({3: 'A1'}), ['same hospital number on two billing customers'])
ok('a finished visit without a bill', lambda d: d['visits'][3].update(open=False), review=['finished visit without a bill'])
ok('an ordered test missing from the bill', lambda d: d['items'].update({11: ['OPD Consultation', 'Amlodipine 5mg x30']}), review=['ordered but not billed'])
ok('a billed medicine nobody ordered', lambda d: d['items'][11].append('Paracetamol 500mg x20'), review=['billed but not ordered'])
print('unit-reconcile: %s' % ('%d failed' % fails if fails else 'ALL PASSED')); sys.exit(1 if fails else 0)
