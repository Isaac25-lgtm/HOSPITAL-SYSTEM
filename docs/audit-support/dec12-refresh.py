"""Run with Python 3.12. Uses only local fixtures. No live database connection."""
import os
from pathlib import Path
import sqlite3
import sys
sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[2]
fixture = root / 'tests/unit-stats-build.py'
namespace = {'__file__':str(fixture)}
exec(fixture.read_text(encoding='utf-8').split('data = sb.collect(')[0],namespace)
sb, today = namespace['sb'], namespace['TODAY']

class Sample(namespace['FakeDb']):
    def __init__(self):
        self.db = sqlite3.connect(':memory:')
        self.db.create_function('concat_ws', -1, lambda sep,*args: sep.join(str(x) for x in args if x is not None))
        for t in ('visit encounter obs orders patient_appointment bed_patient_assignment_map patient person invoices payments invoice_items customers').split():
            self.db.execute('create table '+t+' (visit_id, encounter_id, obs_id, order_id, patient_id, date_voided, date_changed, date_stopped, updated_at)')
        self.db.execute("create table encounter_diagnosis (certainty text, voided int)")
        self.db.execute("insert into encounter_diagnosis values ('CONFIRMED',0)")
    def rows(self,db,sql):
        if 'concat_ws' in sql:
            return self.db.execute(sql).fetchall()
        if 'from encounter_diagnosis' in sql:
            return self.db.execute("select '2026-12-01','200',certainty from encounter_diagnosis where voided=0").fetchall()
        return super().rows(db,sql)

db=Sample()
before=sb.collect(db,today)['rank']['dx']
f1=sb.fingerprint(db,today)
db.db.execute("update encounter_diagnosis set voided=1")
after=sb.collect(db,today)['rank']['dx']
f2=sb.fingerprint(db,today)
assert before != after, 'Fixture did not change the aggregate'
print('Changed diagnosis aggregate:',before!=after,'Fingerprint changed:',f1!=f2)
print('This simulates an isolated diagnosis edit. An additional encounter timestamp change can mask the problem.')
sys.exit(int(f1==f2))
