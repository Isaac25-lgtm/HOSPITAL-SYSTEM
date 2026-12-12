#!/usr/bin/env python3
"""VIPERS HOSPITAL demo history: six months of fictional hospital activity for the public demo.

    demo-history.py generate [--patients 1200] [--days 183] [--seed 7] [--workers 4]
    demo-history.py billing                       # (re)run only the billing phase from the saved plan
    demo-history.py roll-forward                  # shift every demo date so the history ends yesterday
    demo-history.py status

Everything is entered through the same server interfaces the screens use (FHIR patient registration, visits,
the consultation bundle with diagnoses, orders, medicines and vital signs, lab result reports, appointments,
admission / bed / discharge, billing invoices and payments), so every screen, report and the Biostatistics page
see ordinary records. The servers stamp records with the time they were created, so each visit's records are
then moved back to the planned date and time with SQL (visit, encounters, observations, orders, diagnoses,
bed assignments, appointments, invoices, payments).

All people are fictional (generated names, "(fictional)" addresses, 07000 phone numbers). The data set is
marked in the global property vipers.demoHistory, which also stores the anchor date that roll-forward uses:
the nightly demo reset restores the saved history and rolls it forward, so the last day of history is always
yesterday and the live demo always starts with an empty "today".

Refuses to run on production or hospital trial servers. Python 3 standard library only.
"""
import argparse
import http.client
import json
import os
import random
import re
import ssl
import subprocess
import sys
import threading
import time
import uuid as uuidlib
from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta

SECRETS = os.environ.get('VIPERS_SECRETS', '/opt/vipers/secrets/vipers.env')
PROFILE = os.environ.get('VIPERS_PROFILE_FILE', '/opt/vipers/profile')
WORK = os.environ.get('VIPERS_HISTORY_DIR', '/opt/vipers/demo-history')
OPENMRS = ('127.0.0.1', 8443)
CRATER = ('127.0.0.1', 8444)
GP = 'vipers.demoHistory'

LOCATION = '833d0c66-e29a-4d31-ac13-ca9050d1bfa9'
ID_SOURCE = 'c5cf4b68-6529-43fc-a644-c775ae73745e'
ID_TYPE = 'f9ce9b88-a158-11f1-8d7e-8ef135c43114'
VT = {'OPD': 'c9410411-db28-422f-93a7-1c0cebd121f0', 'EMERGENCY': None, 'Follow Up': None, 'IPD': 'a9938034-2c6e-4e33-84f2-e89150af7ec6'}
ET = {'REG': 'fa29420c-a158-11f1-8d7e-8ef135c43114', 'Consultation': 'f9f2787d-a158-11f1-8d7e-8ef135c43114',
      'ADMISSION': 'fa4fe9ca-a158-11f1-8d7e-8ef135c43114', 'DISCHARGE': 'fa7fb267-a158-11f1-8d7e-8ef135c43114'}
ADT_NOTES = 'fa91fcac-a158-11f1-8d7e-8ef135c43114'
PR = {'reception': '16eb871a-566e-4e9d-b672-c9e1a6c490fe', 'doctor': 'a960f1b5-5d71-4c30-84c5-5bcd96db8081',
      'lab': '8f48bd87-b492-4ea4-8deb-d983fb39a44a', 'nurse': '9e5cab3f-3d7f-484f-a5c1-a032d0c159de'}
SVC = {'opd': 'a54dca92-6a84-40c9-b03d-61ecdd4781c8', 'followup': '6c52761b-55bf-4d1b-9dff-a54fe9368207',
       'anc': '5cb7d850-6b7a-4f6a-ab49-1bd748b4c880', 'ent': 'd15510f5-f192-48ea-81d8-ff68cf907bd1'}
WARD_BEDS = {'Female Ward': range(1, 11), 'Male Ward': range(11, 21), 'Maternity Ward': range(21, 27), 'Paediatric Ward': range(27, 33)}

# vital signs (concept, form path) as the consultation screen sends them
V_PULSE, V_SPO2, V_RR, V_TEMP = '5087AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '5092AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '5242AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '9bb0795c-4ff0-0305-1990-000000000020'
V_BP, V_SYS, V_DIA = '631f9e92-b15f-41da-a6ba-4f4cd67f36b7', '5085AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '5086AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
FORM = 'Bahmni^Vitals.1/'
# laboratory tests: concept, kind, coded answers
LAB = {
    'rdt': ('1643AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'Rapid test for malaria'),
    'smear': ('32AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'Malarial smear'),
    'hiv': ('163722AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'Rapid test for HIV'),
    'hb': ('21AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'Haemoglobin'),
    'fbs': ('160912AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'Fasting blood glucose measurement (mg/dL)'),
}
ANS = {'pf': ('161246AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'Positive for Plasmodium falciparum'),
       'pos': ('703AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'Positive'), 'neg': ('664AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'Negative')}
FREQ = {1: 'fadd90d5-a158-11f1-8d7e-8ef135c43114', 2: 'faddb1fc-a158-11f1-8d7e-8ef135c43114', 3: 'fadddb58-a158-11f1-8d7e-8ef135c43114'}
ROUTE = {'oral': 'fadb0d27-a158-11f1-8d7e-8ef135c43114', 'iv': 'fadaf9c6-a158-11f1-8d7e-8ef135c43114'}
UNIT = {'tab': '1513AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'dose': '594a5892-5cce-464b-bc7d-e3600c579cd6'}
DRUG = {  # key: (drug name, unit, route)
    'al': ('Artemether 20 mg + Lumefantrine 120 mg', 'tab', 'oral'), 'pcm': ('Paracetamol 500 mg', 'tab', 'oral'),
    'amlo': ('Amlodipine 5 mg', 'tab', 'oral'), 'hctz': ('Hydrochlorothiazide 25 mg', 'tab', 'oral'),
    'metf': ('Metformin 500 mg', 'tab', 'oral'), 'amox': ('Amoxicillin 500 mg', 'tab', 'oral'),
    'cipro': ('Ciprofloxacin 500 mg', 'tab', 'oral'), 'nitro': ('Nitrofurantoin 100 mg', 'tab', 'oral'),
    'ors': ('Oral rehydration salts', 'dose', 'oral'), 'zinc': ('Zinc sulphate 20 mg', 'tab', 'oral'),
    'metro': ('Metronidazole 400 mg', 'tab', 'oral'), 'alb': ('Albendazole 400 mg', 'tab', 'oral'),
    'fefol': ('Ferrous salt 45mg elemental iron + Folic acid 400 mcg', 'tab', 'oral'), 'omep': ('Omeprazole 20 mg', 'tab', 'oral'),
    'ibu': ('Ibuprofen 400 mg', 'tab', 'oral'), 'salb': ('Salbutamol 4 mg', 'tab', 'oral'),
    'artes': ('Artesunate 60 mg', 'dose', 'iv'), 'ceftri': ('Ceftriaxone 1 g', 'dose', 'iv'),
}
DX = ['Falciparum malaria', 'Severe malaria', 'Acute upper respiratory infection', 'Pneumonia', 'Severe pneumonia',
      'Acute gastroenteritis', 'Diarrhoea', 'Typhoid fever', 'Intestinal helminthiasis', 'Sepsis', 'Hypertension',
      'Diabetes mellitus, type 2', 'Urinary tract infection', 'Anaemia', 'Severe anemia', 'Gastritis', 'Peptic ulcer',
      'Normal pregnancy', 'Tonsillitis', 'Otitis media', 'Low back pain', 'Skin infection, bacterial', 'Asthma', 'Cellulitis',
      'Conjunctivitis']
# billing price list (Crater item names) for what a visit used
BILL_CONSULT = {'new': 'OPD Consultation', 'chronic': 'Specialist Consultation', 'anc': 'Antenatal Care Visit'}
BILL_TEST = {'rdt': 'Rapid test for malaria (RDT)', 'smear': 'Blood Smear (Malaria)', 'hb': 'Complete Blood Count', 'fbs': 'Blood Sugar (RBS/FBS)'}
BILL_DRUG = {'al': 'Artemether-Lumefantrine 20/120mg x24', 'pcm': 'Paracetamol 500mg x20', 'amlo': 'Amlodipine 5mg x30'}
BILL_REG = 'Registration / Card Fee'

FIRST_F = ['Agnes', 'Aisha', 'Annet', 'Babirye', 'Betty', 'Brenda', 'Catherine', 'Christine', 'Doreen', 'Esther', 'Eva', 'Faith',
           'Florence', 'Gloria', 'Grace', 'Harriet', 'Immaculate', 'Irene', 'Jane', 'Joan', 'Josephine', 'Joy', 'Judith', 'Juliet',
           'Lillian', 'Lydia', 'Margaret', 'Mariam', 'Martha', 'Mercy', 'Miriam', 'Nakato', 'Norah', 'Olivia', 'Patience', 'Phiona',
           'Prossy', 'Rebecca', 'Rose', 'Ruth', 'Sandra', 'Sarah', 'Scovia', 'Sharon', 'Stella', 'Susan', 'Sylvia', 'Teddy', 'Vivian', 'Winnie']
FIRST_M = ['Abdul', 'Allan', 'Ambrose', 'Andrew', 'Arthur', 'Benjamin', 'Brian', 'Charles', 'Daniel', 'David', 'Denis', 'Edward',
           'Emmanuel', 'Fred', 'Geoffrey', 'George', 'Godfrey', 'Henry', 'Hassan', 'Ivan', 'Isaac', 'James', 'Jimmy', 'John', 'Joseph',
           'Joshua', 'Julius', 'Kato', 'Lawrence', 'Martin', 'Moses', 'Nicholas', 'Paul', 'Peter', 'Patrick', 'Richard', 'Robert',
           'Ronald', 'Samuel', 'Simon', 'Solomon', 'Stephen', 'Timothy', 'Tom', 'Victor', 'Wilson', 'Yusuf', 'Zziwa', 'Musa', 'Alex']
SURNAMES = ['Akello', 'Alinaitwe', 'Amony', 'Atim', 'Atuhaire', 'Ayebare', 'Babirye', 'Bwire', 'Byaruhanga', 'Kabuye', 'Kagwa',
            'Kamya', 'Kasozi', 'Katende', 'Kato', 'Kawooya', 'Kibirige', 'Kigozi', 'Kisakye', 'Kizza', 'Lubega', 'Lukwago', 'Mbabazi',
            'Mugabe', 'Mugisha', 'Mukasa', 'Musoke', 'Mutebi', 'Mwesigwa', 'Nabirye', 'Nakato', 'Nakimuli', 'Namaganda', 'Nambi',
            'Nansubuga', 'Ninsiima', 'Nsubuga', 'Ochieng', 'Odongo', 'Ojok', 'Okello', 'Okot', 'Opio', 'Otim', 'Sebunya', 'Ssali',
            'Ssekandi', 'Ssemakula', 'Tumusiime', 'Tusiime', 'Twesigye', 'Wafula', 'Waiswa', 'Wamala', 'Were']
PLACES = [('Kampala', ['Kisenyi', 'Kawempe', 'Ntinda', 'Nakawa', 'Makindye', 'Rubaga', 'Kibuli', 'Bwaise', 'Kansanga']),
          ('Wakiso', ['Nansana', 'Kira', 'Kasangati', 'Gayaza', 'Namugongo', 'Kyaliwajjala']),
          ('Mukono', ['Seeta', 'Goma', 'Nakisunga']), ('Entebbe', ['Kitoro', 'Kigungu', 'Katabi'])]

EAT = '+03:00'


# ------------------------------------------------------------------------------------------------ infrastructure

def read_env(path):
    out = {}
    with open(path) as f:
        for line in f:
            m = re.match(r'\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$', line)
            if m:
                out[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return out


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


class Db:
    def __init__(self, s):
        self.t = {'openmrs': ('bahmni-lite-openmrsdb-1', 'root', s['MYSQL_ROOT_PASSWORD'], 'openmrs'),
                  'crater': ('bahmni-lite-craterdb-1', 'crater', s['CRATER_DB_PASSWORD'], 'crater')}

    def run(self, db, sql):
        box, user, pw, name = self.t[db]
        for attempt in range(3):
            r = subprocess.run(['docker', 'exec', '-i', '-e', 'MYSQL_PWD', box, 'mysql', '-u' + user, name, '-B', '-N', '--raw'],
                               input=sql, capture_output=True, text=True, timeout=600, env={**os.environ, 'MYSQL_PWD': pw})
            if r.returncode == 0:
                return [[None if v == 'NULL' else v for v in line.split('\t')] for line in r.stdout.splitlines() if line]
            if 'Deadlock' not in r.stderr and 'Lock wait' not in r.stderr:
                break
            time.sleep(1 + attempt)
        raise RuntimeError(f'{db} SQL failed: {r.stderr.strip()[:400]}')

    def one(self, db, sql):
        r = self.run(db, sql)
        return r[0][0] if r else None


def q(s):
    """SQL string literal for values this script generates (dates, uuids, names)."""
    return "'" + str(s).replace('\\', '\\\\').replace("'", "''") + "'"


class Http:
    """Keep-alive HTTPS client to the local web proxy; one connection and session cookie per thread."""

    def __init__(self, hostport, auth=None, headers=None, session=None, gap=0.0):
        self.hostport, self.auth, self.headers = hostport, auth, headers or {}
        self.session = session          # body POSTed to /openmrs/ws/rest/v1/session whenever a new session starts
        self.gap, self.next_at, self.pace = gap, 0.0, threading.Lock()   # minimum seconds between requests (rate-limited APIs)
        self.local = threading.local()
        self.ctx = ssl._create_unverified_context()   # the proxy's certificate is for the public host name

    def _conn(self):
        c = getattr(self.local, 'c', None)
        if c is None:
            c = self.local.c = http.client.HTTPSConnection(*self.hostport, context=self.ctx, timeout=180)
        return c

    def call(self, method, path, body=None, ok=(200, 201, 204)):
        data = None if body is None else json.dumps(body).encode()
        h = {'Accept': 'application/json', 'Content-Type': 'application/json', **self.headers}
        cookie = getattr(self.local, 'cookie', None)
        if cookie:
            h['Cookie'] = cookie
        elif self.auth:
            h['Authorization'] = 'Basic ' + b64encode(self.auth.encode()).decode()
        last, busy, attempt = None, 0, 0
        while attempt < 4:
            if self.gap:
                with self.pace:
                    time.sleep(max(0.0, self.next_at - time.time()))
                    self.next_at = time.time() + self.gap
            try:
                c = self._conn()
                c.request(method, path, body=data, headers=h)
                r = c.getresponse()
                raw = r.read()
                fresh = False
                for k, v in r.getheaders():
                    m = re.match(r'(JSESSIONID=[^;]+)', v) if k.lower() == 'set-cookie' else None
                    if m and m.group(1) != getattr(self.local, 'cookie', None):
                        self.local.cookie, fresh = m.group(1), True
                if fresh and self.session and not path.endswith('/session'):
                    # like the login screen: the session carries a location (the lab result service needs it)
                    self.call('POST', '/openmrs/ws/rest/v1/session', self.session)
                    if r.status in ok:
                        return json.loads(raw) if raw.strip() else {}
                if r.status in ok:
                    return json.loads(raw) if raw.strip() else {}
                if r.status == 429 and busy < 10:     # rate limit: wait as told, then try again (does not use up an attempt)
                    busy += 1
                    wait = r.getheader('Retry-After') or ''
                    time.sleep(min(90, int(wait)) + 1 if wait.isdigit() else 30)
                    continue
                if r.status in (502, 503, 504) and attempt < 3:
                    attempt += 1
                    time.sleep(5 * attempt)
                    continue
                raise RuntimeError(f'{method} {path.split("?")[0]} -> HTTP {r.status}: {raw[:300].decode("utf-8", "replace")}')
            except (http.client.HTTPException, OSError) as e:
                last, attempt = e, attempt + 1
                self.local.c = None
                time.sleep(3 * attempt)
        raise RuntimeError(f'{method} {path.split("?")[0]} failed: {last}')


def iso(dt):
    return dt.strftime('%Y-%m-%dT%H:%M:%S.000') + EAT


def sqlt(dt):
    return dt.strftime('%Y-%m-%d %H:%M:%S')


def profile():
    try:
        return open(PROFILE).read().strip()
    except OSError:
        return ''


def guard():
    """Only an affirmative public-demo server; checked again once the maintenance lock is held."""
    if profile() != 'public-demo' or os.path.exists('/opt/vipers/tenant/is-tenant'):
        sys.exit(f'refusing: demo history is only for the public demo server (profile: {profile() or "none"})')


def maintenance_lock():
    """Hold the shared maintenance lock (as reset, wipe and the production switch do) for the whole run, then re-check the
    profile under it: a run queued behind the production switch refuses. A caller that already holds the lock (the restore,
    which runs roll-forward) exports VIPERS_OPS_LOCK_HELD=1."""
    if os.environ.get('VIPERS_OPS_LOCK_HELD') == '1':
        guard()
        return None
    import fcntl
    fd = os.open(os.environ.get('VIPERS_OPS_LOCK', '/run/vipers-ops.lock'), os.O_RDWR | os.O_CREAT, 0o644)
    deadline = time.time() + 600
    while True:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            break
        except OSError:
            if time.time() > deadline:
                sys.exit('another maintenance job is running')
            time.sleep(5)
    os.environ['VIPERS_OPS_LOCK_HELD'] = '1'
    guard()
    return fd


# ------------------------------------------------------------------------------------------------ the plan

def season(d):
    """Malaria transmission in central Uganda follows the two rainy seasons (peaks around Jun-Jul and Nov-Jan)."""
    return {1: 1.3, 2: 1.0, 3: 0.95, 4: 1.1, 5: 1.25, 6: 1.4, 7: 1.3, 8: 0.95, 9: 0.85, 10: 0.95, 11: 1.3, 12: 1.45}[d.month]


INPATIENTS_NOW = 7                                     # still admitted when the history ends
WEEKDAY = [1.35, 1.15, 1.05, 1.0, 1.0, 0.6, 0.35]       # Monday busiest, Sunday quietest


def pick(rng, table):
    tot = sum(w for w, _ in table)
    x = rng.random() * tot
    for w, v in table:
        x -= w
        if x <= 0:
            return v
    return table[-1][1]


def clock(rng, day, lo=8.0, hi=16.5):
    h = rng.triangular(lo, hi, 9.5)
    return datetime(day.year, day.month, day.day) + timedelta(minutes=int(h * 60))


def drug(key, dose, freq, days):
    return {'k': key, 'dose': dose, 'freq': freq, 'days': days}


def al_dose(age):
    return 1 if age < 3 else 2 if age < 9 else 3 if age < 14 else 4


class Planner:
    def __init__(self, n_patients, days, seed, end):
        self.rng = random.Random(seed)
        self.end, self.start = end, end - timedelta(days=days - 1)
        self.n, self.days = n_patients, days
        self.beds = {w: {b: [] for b in beds} for w, beds in WARD_BEDS.items()}   # bed -> [(from, to)]
        self.today = end + timedelta(days=1)

    def day_weights(self):
        out = []
        for i in range(self.days):
            d = self.start + timedelta(days=i)
            growth = 0.85 + 0.3 * i / max(1, self.days - 1)
            out.append((WEEKDAY[d.weekday()] * growth * (0.8 + 0.2 * season(d)), d))
        return out

    def person(self, i):
        r = self.rng
        sex = 'F' if r.random() < 0.56 else 'M'
        age = pick(r, [(22, (0, 4)), (18, (5, 14)), (17, (15, 24)), (28, (25, 49)), (9, (50, 64)), (6, (65, 88))])
        age = r.randint(*age)
        city, areas = pick(r, [(50, PLACES[0]), (30, PLACES[1]), (12, PLACES[2]), (8, PLACES[3])])
        return {'i': i, 'sex': sex, 'age': age, 'given': r.choice(FIRST_F if sex == 'F' else FIRST_M), 'family': r.choice(SURNAMES),
                'city': city, 'addr': f'{r.choice(areas)} (fictional)', 'phone': '07000' + f'{r.randint(0, 99999):05d}', 'visits': []}

    def case(self, p, d):
        r, a, s = self.rng, p['age'], season(d)
        t = [(0.34 * s * (1.3 if a < 15 else 1.0), 'fever'), (0.09, 'urti'), (0.08 if a < 5 else 0.04, 'diarrhoea'),
             (0.06 if 5 <= a < 15 else 0.015, 'worms'), (0.04, 'skin'), (0.03, 'ent'), (0.012, 'eye'),
             (0.03, 'anaemia'), (0.02 if a >= 5 else 0.0, 'asthma')]
        if a >= 15:
            t += [(0.05, 'gastritis'), (0.035, 'msk'), (0.004, 'sepsis')]
        if a >= 35:
            t += [(0.11 if a >= 50 else 0.06, 'htn'), (0.05 if a >= 45 else 0.025, 'dm')]
        if p['sex'] == 'F' and 16 <= a <= 42:
            t += [(0.12, 'anc')]
        return pick(r, t)

    # one visit's clinical content
    def content(self, p, kind, d, follow=0):
        r, a = self.rng, p['age']
        v = {'kind': kind, 'dx': [], 'labs': [], 'rx': [], 'fever': False, 'bp': None, 'adm': None, 'vtype': 'OPD', 'bill': 'new'}
        child = a < 15
        if kind == 'fever':
            v['fever'] = r.random() < 0.85
            if r.random() < 0.03:                                   # treated presumptively, never tested
                v['dx'] = [('Falciparum malaria', 'provisional')]
                v['rx'] = [drug('al', al_dose(a), 2, 3), drug('pcm', 1 if child else 2, 3, 3)]
                return v
            test = 'smear' if r.random() < 0.15 else 'rdt'
            pos_p = min(0.68, max(0.22, 0.42 * season(d)))
            pos = r.random() < pos_p * (1.15 if child else 0.9)
            v['labs'] = [(test, 'pf' if (pos and test == 'rdt') else 'pos' if pos else 'neg')]
            if pos:
                severe = r.random() < (0.12 if a < 5 else 0.04 if child else 0.025)
                if severe:
                    v['dx'] = [('Severe malaria', 'confirmed')]
                    v['rx'] = [drug('artes', 1, 2, 2), drug('pcm', 1 if child else 2, 3, 3)]
                    v['vtype'] = 'EMERGENCY'
                    v['adm'] = self.ward_for(p, 'malaria'), r.randint(2, 5)
                else:
                    v['dx'] = [('Falciparum malaria', 'confirmed')]
                    v['rx'] = [drug('al', al_dose(a), 2, 3), drug('pcm', 1 if child else 2, 3, 3)]
                    if r.random() < (0.09 if a < 5 else 0.04):        # vomiting / unable to take tablets: admitted
                        v['adm'] = self.ward_for(p, 'malaria'), r.randint(1, 3)
                if child and r.random() < 0.25:
                    v['labs'].append(('hb', round(r.uniform(6.5, 11.5), 1)))
            else:
                alt = pick(r, [(40, 'urti'), (14 if a >= 5 else 0, 'typhoid'), (15 if a >= 12 else 3, 'uti'), (16, 'pneumonia'),
                               (9, 'gastro'), (6, 'tonsil')])
                if alt == 'urti':
                    v['dx'] = [('Acute upper respiratory infection', 'provisional')]
                    v['rx'] = [drug('pcm', 1 if child else 2, 3, 3)]
                elif alt == 'typhoid':
                    v['dx'] = [('Typhoid fever', 'provisional')]
                    v['rx'] = [drug('cipro', 1, 2, 7), drug('pcm', 2, 3, 3)]
                    if r.random() < 0.12:
                        v['adm'] = self.ward_for(p, 'typhoid'), r.randint(3, 6)
                elif alt == 'uti':
                    v['dx'] = [('Urinary tract infection', 'confirmed')]
                    v['rx'] = [drug('nitro', 1, 2, 5)]
                elif alt == 'pneumonia':
                    severe = r.random() < (0.2 if a < 5 else 0.1 if a >= 50 else 0.05)
                    v['dx'] = [('Severe pneumonia' if severe else 'Pneumonia', 'confirmed')]
                    if severe:
                        v['rx'] = [drug('ceftri', 1, 1, 5)]
                        v['vtype'] = 'EMERGENCY'
                        v['adm'] = self.ward_for(p, 'pneumonia'), r.randint(3, 7)
                    else:
                        v['rx'] = [drug('amox', 1, 3, 5)]
                elif alt == 'gastro':
                    v['dx'] = [('Acute gastroenteritis', 'provisional')]
                    v['rx'] = [drug('ors', 1, 3, 3)] + ([drug('zinc', 1, 1, 10)] if child else [drug('metro', 1, 3, 5)])
                else:
                    v['dx'] = [('Tonsillitis', 'confirmed')]
                    v['rx'] = [drug('amox', 1, 3, 5)]
                if r.random() < 0.06:                               # antimalarial despite a negative test
                    v['rx'].insert(0, drug('al', al_dose(a), 2, 3))
        elif kind == 'urti':
            v['dx'] = [('Acute upper respiratory infection', 'confirmed')]
            v['rx'] = [drug('pcm', 1 if child else 2, 3, 3)]
        elif kind == 'diarrhoea':
            v['dx'] = [('Diarrhoea' if child else 'Acute gastroenteritis', 'confirmed')]
            v['rx'] = [drug('ors', 1, 3, 3)] + ([drug('zinc', 1, 1, 10)] if child else [drug('metro', 1, 3, 5)])
            if a < 5 and r.random() < 0.06:
                v['vtype'], v['adm'] = 'EMERGENCY', (self.ward_for(p, 'gastro'), r.randint(1, 3))
        elif kind == 'worms':
            v['dx'] = [('Intestinal helminthiasis', 'confirmed')]
            v['rx'] = [drug('alb', 1, 1, 1)]
        elif kind == 'skin':
            cell = r.random() < 0.3
            v['dx'] = [('Cellulitis' if cell else 'Skin infection, bacterial', 'confirmed')]
            if cell and a >= 15 and r.random() < 0.2:
                v['rx'] = [drug('ceftri', 1, 1, 5)]
                v['adm'] = self.ward_for(p, 'cellulitis'), r.randint(2, 5)
            else:
                v['rx'] = [drug('amox', 1, 3, 7)]
        elif kind == 'ent':
            v['dx'] = [(r.choice(['Otitis media', 'Tonsillitis']), 'confirmed')]
            v['rx'] = [drug('amox', 1, 3, 5), drug('pcm', 1 if child else 2, 3, 3)]
            v['fever'] = r.random() < 0.4
        elif kind == 'eye':
            v['dx'] = [('Conjunctivitis', 'confirmed')]
        elif kind == 'anaemia':
            hb = round(r.uniform(5.0, 7.0) if r.random() < 0.25 else r.uniform(7.2, 10.5), 1)
            v['labs'] = [('hb', hb)]
            v['dx'] = [('Severe anemia' if hb < 7 else 'Anaemia', 'confirmed')]
            v['rx'] = [drug('fefol', 1, 1, 30)]
            if hb < 6.0:
                v['adm'] = self.ward_for(p, 'anaemia'), r.randint(2, 4)
        elif kind == 'asthma':
            v['dx'] = [('Asthma', 'confirmed')]
            v['rx'] = [drug('salb', 1, 3, 5)]
        elif kind == 'gastritis':
            v['dx'] = [(r.choice(['Gastritis', 'Gastritis', 'Peptic ulcer']), 'provisional')]
            v['rx'] = [drug('omep', 1, 1, 14)]
        elif kind == 'msk':
            v['dx'] = [('Low back pain', 'confirmed')]
            v['rx'] = [drug('ibu', 1, 3, 5)]
        elif kind == 'sepsis':
            v['dx'] = [('Sepsis', 'provisional')]
            v['rx'] = [drug('ceftri', 1, 1, 7)]
            v['vtype'], v['fever'] = 'EMERGENCY', True
            v['adm'] = self.ward_for(p, 'sepsis'), r.randint(4, 9)
        elif kind == 'htn':
            ctrl = min(0.75, 0.25 + 0.17 * follow)                   # control improves with follow-up
            v['bp'] = 'normal' if r.random() < ctrl else 'high'
            v['dx'] = [('Hypertension', 'confirmed')]
            v['rx'] = [drug('amlo', 1, 1, 30)] + ([drug('hctz', 1, 1, 30)] if follow >= 2 and v['bp'] == 'high' else [])
            v['bill'] = 'chronic' if follow else 'new'
        elif kind == 'dm':
            v['labs'] = [('fbs', round(r.uniform(150, 260) if follow == 0 else r.uniform(105, 200)))]
            v['dx'] = [('Diabetes mellitus, type 2', 'confirmed')]
            v['rx'] = [drug('metf', 1, 2, 30)]
            v['bill'] = 'chronic' if follow else 'new'
            v['bp'] = 'high' if r.random() < 0.3 else 'normal'
        elif kind == 'anc':
            v['dx'] = [('Normal pregnancy', 'confirmed')]
            v['rx'] = [drug('fefol', 1, 1, 30)]
            v['bill'] = 'anc'
            if follow == 0:
                v['labs'] = [('hb', round(r.uniform(9.0, 13.0), 1)), ('hiv', 'pos' if r.random() < 0.04 else 'neg')]
            v['bp'] = 'normal'
        return v

    def ward_for(self, p, why):
        if p['age'] < 13:
            return 'Paediatric Ward'
        return 'Female Ward' if p['sex'] == 'F' else 'Male Ward'

    def take_bed(self, ward, a, b):
        for bed, spans in self.beds[ward].items():
            if all(b <= s or a >= e for s, e in spans):
                spans.append((a, b))
                return bed
        return None

    def build(self):
        r = self.rng
        weights = self.day_weights()
        patients = []
        for i in range(self.n):
            p = self.person(i)
            d0 = pick(r, weights)
            kind = self.case(p, d0)
            self.add_visit(p, d0, kind, 0, new=True)
            # follow-up chains
            if kind in ('htn', 'dm'):
                step = 28 + r.randint(-3, 5)
                self.chain(p, d0, kind, step, 6, 'followup')
            elif kind == 'anc':
                self.chain(p, d0, kind, 28, r.randint(2, 4), 'anc')
            elif kind in ('fever', 'diarrhoea', 'skin', 'anaemia', 'ent') and r.random() < 0.12:
                self.chain(p, d0, 'review', r.choice([7, 14]), 1, 'followup')
            # returning later with something unrelated (a third of patients, some more than once)
            d1 = d0
            while r.random() < (0.42 if d1 == d0 else 0.36):
                d1 = d1 + timedelta(days=r.randint(18, 110))
                if d1 > self.end:
                    break
                kind1 = self.case(p, d1)
                self.add_visit(p, d1, kind1 if kind1 not in ('htn', 'dm', 'anc') else 'urti', 0, new=False)
            patients.append(p)
        # a few patients admitted in the last days are still on the wards when the history ends
        for j in range(INPATIENTS_NOW):
            p = self.person(self.n + j)
            for _ in range(500):
                d0 = self.end - timedelta(days=r.randint(0, 4))
                v = self.add_visit(p, d0, self.case(p, d0), 0, new=True)
                if v['adm']:
                    v['adm'] = (v['adm'][0], (self.today - d0).days + r.randint(1, 4))
                    break
                p['visits'].pop()
            if p['visits']:
                patients.append(p)
        # inpatient stays: book beds in date order so no bed is ever double-booked
        stays = sorted((v for p in patients for v in p['visits'] if v.get('adm')), key=lambda v: v['t'])
        for v in stays:
            ward, los = v['adm']
            a = v['t'] + timedelta(hours=3, minutes=r.randint(0, 50))
            b = a + timedelta(days=los, hours=r.randint(-3, 4))
            current = b.date() >= self.today
            bed = self.take_bed(ward, a, b if not current else datetime(2100, 1, 1))
            if bed is None:
                v['adm'] = None                                       # ward full that day: treated as outpatient
                continue
            v['stay'] = {'ward': ward, 'bed': bed, 'a': a, 'b': None if current else b}
        for p in patients:
            p['visits'].sort(key=lambda v: v['t'])
            p['current'] = any(v.get('stay') and v['stay']['b'] is None for v in p['visits'])
        return patients

    def add_visit(self, p, d, kind, follow, new, appt=None):
        v = self.content(p, kind, d, follow)
        v['t'] = clock(self.rng, d)
        v['new'] = new
        if appt:
            v['vtype'] = 'Follow Up'
        v['appt_in'] = appt
        v['book'] = None
        p['visits'].append(v)
        return v

    def chain(self, p, d0, kind, step, count, svc):
        """Book the next appointment at each visit; attended ones become visits, some are missed or cancelled."""
        r = self.rng
        prev = p['visits'][-1]
        d = d0
        for k in range(1, count + 1):
            d = d + timedelta(days=step + r.randint(-2, 2))
            when = clock(r, d, 8.5, 15.0).replace(minute=0)
            appt = {'svc': svc, 't': when, 'note': {'followup': 'Follow-up review (demo)', 'anc': 'Antenatal care visit (demo)'}[svc]}
            prev['book'] = appt
            if d >= self.today:
                appt['status'] = 'Scheduled'
                break
            x = r.random()
            if x < 0.06:
                appt['status'] = 'Cancelled'
                break
            if x < 0.27:
                appt['status'] = 'Missed'
                # some come back late without an appointment
                if kind != 'review' and r.random() < 0.4:
                    d2 = d + timedelta(days=r.randint(3, 12))
                    if d2 <= self.end:
                        prev = self.add_visit(p, d2, kind, k, new=False)
                        d = d2
                        continue
                break
            appt['status'] = 'Completed'
            v = self.add_visit(p, d, kind if kind != 'review' else 'fever', k, new=False, appt=appt)
            v['t'] = when + timedelta(minutes=r.randint(0, 40))
            if kind == 'review':
                v.update({'kind': 'review', 'dx': [], 'labs': [], 'rx': [], 'fever': False, 'adm': None})
                break
            if kind == 'anc' and k == count and r.random() < 0.3:       # admitted for delivery at the last visit
                v['adm'] = ('Maternity Ward', r.randint(1, 3))
            prev = v


# ------------------------------------------------------------------------------------------------ execution

class Gen:
    def __init__(self, db, om, ref, workdir):
        self.db, self.om, self.ref, self.work = db, om, ref, workdir
        self.lock = threading.Lock()
        self.out = open(os.path.join(workdir, 'visits.jsonl'), 'a')
        self.done = 0
        self.errors = []

    def emit(self, rec):
        with self.lock:
            self.out.write(json.dumps(rec, default=str) + '\n')
            self.out.flush()

    # --- the screens' requests -----------------------------------------------------------------------
    def register(self, p, first_t):
        ident = self.om.call('POST', f'/openmrs/ws/rest/v1/idgen/identifiersource/{ID_SOURCE}/identifier', {})['identifier']
        born = first_t.date() - timedelta(days=p['age'] * 365 + random.Random(p['i']).randint(10, 350))
        body = {'resourceType': 'Patient',
                'identifier': [{'use': 'official', 'value': ident, 'type': {'coding': [{'code': ID_TYPE}], 'text': 'Patient Identifier'},
                                'extension': [{'url': 'http://fhir.openmrs.org/ext/patient/identifier#location',
                                               'valueReference': {'reference': f'Location/{LOCATION}'}}]}],
                'name': [{'given': [p['given']], 'family': p['family']}], 'gender': 'female' if p['sex'] == 'F' else 'male',
                'birthDate': born.isoformat(),
                'extension': [{'url': 'http://fhir.bahmni.org/ext/patient/phonenumber', 'valueString': p['phone']}],
                'address': [{'use': 'home', 'extension': [{'url': 'http://fhir.openmrs.org/ext/address', 'extension': [
                    {'url': 'http://fhir.openmrs.org/ext/address#address1', 'valueString': p['addr']}]}], 'city': p['city']}],
                'photo': []}
        res = self.om.call('POST', '/openmrs/ws/fhir2/R4/Patient', body)
        return res['id'], ident

    def start_visit(self, pu, vtype, t):
        v = self.om.call('POST', '/openmrs/ws/rest/v1/visit?v=custom:(uuid,startDatetime)',
                         {'patient': pu, 'visitType': self.ref['vt'][vtype], 'location': LOCATION, 'startDatetime': iso(t)})
        reg = {'resourceType': 'Encounter', 'status': 'in-progress',
               'class': {'system': 'http://terminology.hl7.org/CodeSystem/v3-ActCode', 'code': 'AMB', 'display': 'ambulatory'},
               'meta': {'tag': [{'system': 'http://fhir.openmrs.org/ext/encounter-tag', 'code': 'encounter', 'display': 'Encounter'}]},
               'type': [{'coding': [{'system': 'http://fhir.openmrs.org/code-system/encounter-type', 'code': ET['REG']}]}],
               'subject': {'reference': f'Patient/{pu}'}, 'location': [{'location': {'reference': f'Location/{LOCATION}'}}],
               'participant': [{'individual': {'reference': f'Practitioner/{PR["reception"]}', 'type': 'Practitioner'}}],
               'partOf': {'reference': f'Encounter/{v["uuid"]}'}, 'period': {'start': iso(t + timedelta(minutes=1))}}
        self.om.call('POST', '/openmrs/ws/fhir2/R4/Encounter', reg)
        return v['uuid']

    def consult(self, pu, vu, v, t, age):
        r = random.Random(f'{pu}{t}')
        enc = str(uuidlib.uuid4())
        P = {'reference': f'Practitioner/{PR["doctor"]}', 'type': 'Practitioner'}
        E = {'reference': f'urn:uuid:{enc}'}
        S = {'reference': f'Patient/{pu}'}
        entries = [{'fullUrl': f'urn:uuid:{enc}', 'request': {'method': 'POST', 'url': 'Encounter'}, 'resource': {
            'resourceType': 'Encounter', 'status': 'in-progress',
            'class': {'system': 'http://terminology.hl7.org/CodeSystem/v3-ActCode', 'code': 'AMB', 'display': 'ambulatory'},
            'meta': {'tag': [{'system': 'http://fhir.openmrs.org/ext/encounter-tag', 'code': 'encounter', 'display': 'Encounter'}]},
            'type': [{'coding': [{'code': ET['Consultation'], 'system': 'http://fhir.openmrs.org/code-system/encounter-type', 'display': 'Consultation'}]}],
            'subject': S, 'participant': [{'individual': P}], 'partOf': {'reference': f'Encounter/{vu}'},
            'location': [{'location': {'reference': f'Location/{LOCATION}'}}], 'period': {'start': iso(t)}, 'episodeOfCare': []}}]
        for name, cert in v['dx']:
            entries.append({'fullUrl': f'urn:uuid:{uuidlib.uuid4()}', 'request': {'method': 'POST', 'url': 'Condition'}, 'resource': {
                'resourceType': 'Condition', 'subject': S,
                'category': [{'coding': [{'system': 'http://terminology.hl7.org/CodeSystem/condition-category', 'code': 'encounter-diagnosis'}]}],
                'code': {'coding': [{'code': self.ref['dx'][name]}]},
                'clinicalStatus': {'coding': [{'code': 'active', 'system': 'http://terminology.hl7.org/CodeSystem/condition-clinical'}]},
                'verificationStatus': {'coding': [{'code': cert, 'system': 'http://terminology.hl7.org/CodeSystem/condition-ver-status'}]},
                'encounter': E, 'recorder': P, 'recordedDate': iso(t)}})
        for key, _ in v['labs']:
            entries.append({'fullUrl': f'urn:uuid:{uuidlib.uuid4()}', 'request': {'method': 'POST', 'url': 'ServiceRequest'}, 'resource': {
                'resourceType': 'ServiceRequest', 'status': 'active', 'intent': 'order', 'priority': 'routine',
                'code': {'coding': [{'code': LAB[key][0]}]}, 'subject': S, 'encounter': E, 'requester': P}})
        for d in v['rx']:
            name, unit, route = DRUG[d['k']]
            mid = str(uuidlib.uuid4())
            qty = max(1, int(d['dose'] * d['freq'] * d['days']))
            entries.append({'fullUrl': f'urn:uuid:{mid}', 'request': {'method': 'POST', 'url': 'MedicationRequest'}, 'resource': {
                'resourceType': 'MedicationRequest', 'id': mid, 'status': 'active', 'intent': 'order',
                'medicationReference': {'reference': f'Medication/{self.ref["drug"][name]}', 'type': 'Medication'},
                'subject': S, 'encounter': E, 'requester': P,
                'dosageInstruction': [{'text': json.dumps({'instructions': 'As directed'}),
                                       'timing': {'repeat': {'boundsPeriod': {'start': iso(t)}, 'duration': d['days'], 'durationUnit': 'd'},
                                                  'code': {'coding': [{'code': FREQ[d['freq']]}]}},
                                       'asNeededBoolean': False, 'route': {'coding': [{'code': ROUTE[route]}]},
                                       'doseAndRate': [{'doseQuantity': {'value': d['dose'], 'code': UNIT[unit]}}]}],
                'priority': 'routine', 'dispenseRequest': {'numberOfRepeatsAllowed': 0, 'quantity': {'value': qty, 'code': UNIT[unit]}}}})
        # vital signs (temperature in degrees Fahrenheit, as on the screen)
        child = age < 12
        temp = round(r.uniform(100.6, 103.6), 1) if v['fever'] else round(r.gauss(98.3, 0.45), 1)
        temp = min(temp, 100.2) if not v['fever'] else temp
        pulse = int(r.gauss(112 if child else 80, 10) + (14 if v['fever'] else 0))
        rr = int(r.gauss(30 if age < 5 else 22 if child else 18, 3) + (6 if v['kind'] == 'fever' and 'pneumonia' in str(v['dx']).lower() else 0))
        spo2 = int(min(99, r.gauss(92, 2) if 'pneumonia' in str(v['dx']).lower() else r.gauss(97.5, 1)))
        vit = [(V_PULSE, '14-0', pulse, False), (V_SPO2, '15-0', spo2, spo2 < 94), (V_RR, '16-0', rr, False), (V_TEMP, '17-0', temp, temp >= 100.4)]
        bp = None
        if age >= 15:
            if v['bp'] == 'high':
                bp = (int(r.gauss(152, 10)), int(r.gauss(96, 6)))
            else:
                bp = (int(r.gauss(120, 10)) if age < 50 else int(r.gauss(130, 9)), int(r.gauss(77, 7)))
                bp = (min(bp[0], 139), min(bp[1], 89))
        members = []
        for code, path, val, abn in vit + ([(V_SYS, '19-0', bp[0], bp[0] >= 140), (V_DIA, '20-0', bp[1], bp[1] >= 90)] if bp else []):
            oid = str(uuidlib.uuid4())
            res = {'resourceType': 'Observation', 'status': 'final', 'code': {'coding': [{'code': code}]}, 'subject': S, 'encounter': E,
                   'performer': [P], 'effectiveDateTime': iso(t), 'valueQuantity': {'value': val},
                   'extension': [{'url': 'http://fhir.bahmni.org/ext/observation/form-namespace-path', 'valueString': FORM + path}], 'id': oid}
            if abn:
                res['interpretation'] = [{'coding': [{'system': 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', 'code': 'A', 'display': 'Abnormal'}]}]
            entries.append({'fullUrl': f'urn:uuid:{oid}', 'request': {'method': 'POST', 'url': 'Observation'}, 'resource': res})
            if code in (V_SYS, V_DIA):
                members.append({'reference': f'urn:uuid:{oid}'})
        if members:
            gid = str(uuidlib.uuid4())
            entries.append({'fullUrl': f'urn:uuid:{gid}', 'request': {'method': 'POST', 'url': 'Observation'}, 'resource': {
                'resourceType': 'Observation', 'status': 'final', 'code': {'coding': [{'code': V_BP}]}, 'subject': S, 'encounter': E,
                'performer': [P], 'effectiveDateTime': iso(t),
                'extension': [{'url': 'http://fhir.bahmni.org/ext/observation/form-namespace-path', 'valueString': FORM + '18-0'}],
                'id': gid, 'hasMember': members}})
        if v['rx']:
            # a repeat prescription replaces a course still running: OpenMRS refuses a second active order for the same drug,
            # and it judges "active" against today, so stop the earlier course when this one is written (as the doctor would)
            drugs = ','.join(q(self.ref['drug'][DRUG[d['k']][0]]) for d in v['rx'])
            self.db.run('openmrs', f"""update orders o join drug_order d on d.order_id=o.order_id join drug dr on dr.drug_id=d.drug_inventory_id
                join person p on p.person_id=o.patient_id set o.date_stopped={q(sqlt(t - timedelta(seconds=1)))}
                where p.uuid={q(pu)} and dr.uuid in ({drugs}) and o.voided=0 and o.date_stopped is null
                and (o.auto_expire_date is null or o.auto_expire_date >= {q(sqlt(t))});""")
        self.om.call('POST', '/openmrs/ws/fhir2/R4/EncounterBundle', {
            'resourceType': 'EncounterBundle', 'type': 'transaction', 'id': str(uuidlib.uuid4()), 'timestamp': iso(t), 'entry': entries})

    def lab_results(self, pu, vu, v, report_day):
        rows = self.db.run('openmrs', f"""select o.uuid, c.uuid from orders o join concept c on c.concept_id=o.concept_id
            join order_type ot on ot.order_type_id=o.order_type_id join encounter e on e.encounter_id=o.encounter_id
            join visit vi on vi.visit_id=e.visit_id where vi.uuid={q(vu)} and ot.name='Lab Order' and o.voided=0""")
        by_concept = {c: o for o, c in rows}
        midnight = datetime(report_day.year, report_day.month, report_day.day).strftime('%Y-%m-%dT00:00:00.000') + EAT
        for key, val in v['labs']:
            concept, name = LAB[key]
            order = by_concept.get(concept)
            if not order:
                raise RuntimeError(f'lab order for {name} not found')
            rid, oid = str(uuidlib.uuid4()), str(uuidlib.uuid4())
            obs = {'resourceType': 'Observation', 'id': oid, 'status': 'final', 'code': {'coding': [{'code': concept, 'display': name}]},
                   'subject': {'reference': f'Patient/{pu}'}, 'effectiveDateTime': midnight}
            if isinstance(val, str):
                ans, disp = ANS[val]
                obs['valueCodeableConcept'] = {'coding': [{'code': ans, 'display': disp}]}
                if val != 'neg':
                    obs['interpretation'] = [{'coding': [{'code': 'A'}]}]
            else:
                obs['valueQuantity'] = {'value': val}
                if (key == 'hb' and val < 10) or (key == 'fbs' and val >= 126):
                    obs['interpretation'] = [{'coding': [{'code': 'A'}]}]
            rep = {'resourceType': 'DiagnosticReport', 'id': rid, 'status': 'final',
                   'category': [{'coding': [{'system': 'http://terminology.hl7.org/CodeSystem/v2-0074', 'code': 'LAB'}]}],
                   'code': {'coding': [{'code': concept, 'display': name}]}, 'subject': {'reference': f'Patient/{pu}'},
                   'issued': midnight, 'effectiveDateTime': midnight, 'result': [{'reference': f'Observation/{oid}'}],
                   'basedOn': [{'reference': f'ServiceRequest/{order}'}], 'performer': [{'reference': f'Practitioner/{PR["lab"]}'}]}
            self.om.call('POST', '/openmrs/ws/fhir2/R4/DiagnosticReport/$submit-bundle', {
                'resourceType': 'Bundle', 'type': 'collection',
                'entry': [{'fullUrl': f'urn:uuid:{rid}', 'resource': rep}, {'fullUrl': f'urn:uuid:{oid}', 'resource': obs}]})
            self.om.call('POST', f'/openmrs/ws/rest/v1/order/{order}/fulfillerdetails', {'fulfillerStatus': 'COMPLETED'})

    def admit(self, pu, vu, stay):
        note = {'concept': {'uuid': ADT_NOTES, 'name': 'Adt Notes', 'dataType': 'Text'}, 'value': f'Admitted to {stay["ward"]} (demo history)'}
        res = self.om.call('POST', f'/openmrs/ws/rest/v1/bahmnicore/visit/endVisitAndCreateEncounter?visitUuid={vu}', {
            'patientUuid': pu, 'encounterTypeUuid': ET['ADMISSION'], 'visitTypeUuid': VT['IPD'], 'observations': [note],
            'locationUuid': LOCATION, 'providers': [{'uuid': PR['nurse']}]})
        enc, ipd = res['encounterUuid'], res['visitUuid']
        self.om.call('POST', f'/openmrs/ws/rest/v1/beds/{stay["bed"]}', {'patientUuid': pu, 'encounterUuid': enc})
        dis = None
        if stay['b'] is not None:
            d = self.om.call('POST', '/openmrs/ws/rest/v1/bahmnicore/discharge', {
                'patientUuid': pu, 'encounterTypeUuid': ET['DISCHARGE'], 'observations': [], 'locationUuid': LOCATION,
                'providers': [{'uuid': PR['nurse']}]})
            dis = d.get('encounterUuid')
        return enc, ipd, dis

    def book(self, pu, appt, booked_at):
        a = self.om.call('POST', '/openmrs/ws/rest/v1/appointment', {
            'patientUuid': pu, 'serviceUuid': SVC[appt['svc']], 'startDateTime': iso(appt['t']),
            'endDateTime': iso(appt['t'] + timedelta(minutes=15)), 'providers': [], 'locationUuid': LOCATION,
            'appointmentKind': 'Scheduled', 'comments': appt['note'], 'priority': None, 'status': 'Scheduled'})
        au = a['uuid']
        st = appt['status']
        steps = {'Completed': ['CheckedIn', 'Completed'], 'Missed': ['Missed'], 'Cancelled': ['Cancelled']}.get(st, [])
        for s in steps:
            self.om.call('POST', f'/openmrs/ws/rest/v1/appointments/{au}/status-change',
                         {'toStatus': s, 'onDate': iso(appt['t'] if s != 'Cancelled' else booked_at + timedelta(days=2)), 'timeZone': 'Africa/Kampala'})
        return au

    # --- move what was just created back to its planned moment -----------------------------------------
    def backdate_visit(self, vu, t_start, t_stop, t_cons, lab_at, lab_day):
        reg, cons, lab = self.ref['et']['REG'], self.ref['et']['Consultation'], self.ref['et']['LAB_RESULT']
        sql = [f"set @v := (select visit_id from visit where uuid={q(vu)});",
               f"update visit set date_started={q(sqlt(t_start))}, date_created={q(sqlt(t_start))}, date_stopped={q(sqlt(t_stop))} where visit_id=@v;",
               f"update encounter set encounter_datetime={q(sqlt(t_start + timedelta(minutes=1)))}, date_created={q(sqlt(t_start + timedelta(minutes=1)))} where visit_id=@v and encounter_type={reg};",
               f"update encounter set encounter_datetime={q(sqlt(t_cons))}, date_created={q(sqlt(t_cons))} where visit_id=@v and encounter_type={cons};"]
        if lab_at:   # as the lab screen does: the result encounter takes the visit's start time; date_created is when it was entered
            sql += ["set @k := 0;",
                    f"update encounter set encounter_datetime={q(sqlt(t_start))}, "
                    f"date_created=date_add({q(sqlt(lab_at))}, interval (@k := @k + 1) * 6 minute) where visit_id=@v and encounter_type={lab} order by encounter_id;"]
        sql += self.common_fix('e.visit_id=@v')
        self.db.run('openmrs', '\n'.join(sql))

    def common_fix(self, where):
        """Observations, orders, diagnoses and providers follow their (already moved) encounter."""
        sub = f"(select e.encounter_datetime from encounter e where e.encounter_id=o.encounter_id)"
        return [
            f"update obs o join encounter e on e.encounter_id=o.encounter_id set o.obs_datetime=e.encounter_datetime, o.date_created=e.date_created where {where};",
            f"update orders o set o.date_created={sub}, o.date_activated={sub} "
            f"where o.encounter_id in (select e.encounter_id from encounter e where {where});",
            # a medicine runs for its duration (all demo prescriptions are in days) from the moment it was ordered
            f"update orders o join drug_order d on d.order_id=o.order_id join encounter e on e.encounter_id=o.encounter_id "
            f"set o.scheduled_date=if(o.scheduled_date is null, null, o.date_activated), "
            f"o.auto_expire_date=timestampadd(second, -1, timestampadd(day, d.duration, o.date_activated)) "
            f"where d.duration is not null and {where};",
            f"update encounter_diagnosis d join encounter e on e.encounter_id=d.encounter_id set d.date_created=e.date_created where {where};",
            f"update encounter_provider x join encounter e on e.encounter_id=x.encounter_id set x.date_created=e.date_created where {where};",
        ]

    def backdate_stay(self, opd_vu, ipd_vu, adm_enc, dis_enc, stay):
        a, b = stay['a'], stay['b']
        stop = b + timedelta(minutes=30) if b else None
        sql = [f"update visit set date_stopped={q(sqlt(a))} where uuid={q(opd_vu)};",
               f"set @v := (select visit_id from visit where uuid={q(ipd_vu)});",
               f"update visit set date_started={q(sqlt(a))}, date_created={q(sqlt(a))}, date_stopped={'null' if stop is None else q(sqlt(stop))} where visit_id=@v;",
               f"update encounter set encounter_datetime={q(sqlt(a))}, date_created={q(sqlt(a))} where uuid={q(adm_enc)};"]
        if dis_enc:
            sql.append(f"update encounter set encounter_datetime={q(sqlt(b))}, date_created={q(sqlt(b))} where uuid={q(dis_enc)};")
        else:   # discharge response without its uuid: the visit's discharge encounter
            if b:
                sql.append(f"update encounter set encounter_datetime={q(sqlt(b))}, date_created={q(sqlt(b))} where visit_id=@v and encounter_type={self.ref['et']['DISCHARGE']};")
        sql.append(f"update bed_patient_assignment_map set date_started={q(sqlt(a))}, date_created={q(sqlt(a))}, "
                   f"date_stopped={'null' if b is None else q(sqlt(b))} where encounter_id=(select encounter_id from encounter where uuid={q(adm_enc)});")
        sql += self.common_fix('e.visit_id=@v')
        self.db.run('openmrs', '\n'.join(sql))

    def backdate_patient(self, pu, t):
        when = q(sqlt(t - timedelta(minutes=3)))
        self.db.run('openmrs', f"""set @p := (select person_id from person where uuid={q(pu)});
            update person set date_created={when} where person_id=@p; update patient set date_created={when} where patient_id=@p;
            update patient_identifier set date_created={when} where patient_id=@p; update person_name set date_created={when} where person_id=@p;
            update person_address set date_created={when} where person_id=@p; update person_attribute set date_created={when} where person_id=@p;""")

    def backdate_appt(self, au, appt, booked_at):
        self.db.run('openmrs', f"""update patient_appointment set start_date_time={q(sqlt(appt['t']))},
            end_date_time={q(sqlt(appt['t'] + timedelta(minutes=15)))}, date_created={q(sqlt(booked_at))},
            date_changed=if(date_changed is null, null, {q(sqlt(max(booked_at, min(appt['t'], datetime.now()))))}) where uuid={q(au)};""")

    # --- one patient, all visits in order -------------------------------------------------------------------
    def patient(self, p):
        r = random.Random(p['i'] * 7919)
        first = p['visits'][0]['t']
        pu, ident = self.register(p, first)
        self.backdate_patient(pu, first)
        for k, v in enumerate(p['visits']):
            t0 = v['t']
            age = p['age'] + (t0.date() - first.date()).days // 365
            vu = self.start_visit(pu, v['vtype'], t0)
            t_cons = t0 + timedelta(minutes=r.randint(15, 95))
            self.consult(pu, vu, v, t_cons, age)
            lab_at = lab_day = None
            if v['labs']:
                slow = r.random() < 0.2 and not v.get('stay')
                lab_at = t_cons + timedelta(minutes=r.randint(90, 330) if slow else r.randint(25, 70))
                lab_day = lab_at.date()
                self.lab_results(pu, vu, v, lab_day)
            t_stop = max(t_cons, lab_at or t_cons) + timedelta(minutes=r.randint(20, 90))
            if v.get('stay'):     # the outpatient visit ends at admission (planned 3-4 hours after arrival)
                t_stop = max(v['stay']['a'], max(t_cons, lab_at or t_cons) + timedelta(minutes=5))
                v['stay']['a'] = t_stop
            self.backdate_visit(vu, t0, t_stop, t_cons, lab_at, lab_day)
            rec = {'p': p['i'], 'k': k, 'pu': pu, 'id': ident, 'vu': vu, 't': t0.isoformat(), 'new': v['new'], 'bill': v['bill'],
                   'labs': [x[0] for x in v['labs']], 'rx': [d['k'] for d in v['rx']], 'kind': v['kind']}
            if v.get('stay'):
                adm, ipd, dis = self.admit(pu, vu, v['stay'])
                self.backdate_stay(vu, ipd, adm, dis, v['stay'])
                rec['stay'] = {'ward': v['stay']['ward'], 'bed': v['stay']['bed'], 'days': ((v['stay']['b'] or t0) - v['stay']['a']).days}
            if v.get('book'):
                au = self.book(pu, v['book'], t_cons)
                self.backdate_appt(au, v['book'], t_cons)
            self.emit(rec)
        with self.lock:
            self.done += 1
        return pu


def resolve(db):
    ref = {'dx': {}, 'drug': {}, 'et': {}, 'vt': {}}
    names = ','.join(q(n) for n in DX)
    for name, cu in db.run('openmrs', f"""select n.name, c.uuid from concept_name n join concept c on c.concept_id=n.concept_id
            join concept_class cl on cl.concept_class_id=c.class_id where n.name in ({names}) and n.locale='en'
            and n.concept_name_type='FULLY_SPECIFIED' and n.voided=0 and c.retired=0 and cl.name='Diagnosis' order by c.concept_id"""):
        ref['dx'].setdefault(name, cu)
    missing = [n for n in DX if n not in ref['dx']]
    if missing:
        sys.exit(f'diagnosis concepts not found: {missing}')
    dn = ','.join(q(x[0]) for x in DRUG.values())
    for name, du in db.run('openmrs', f"select name, uuid from drug where retired=0 and name in ({dn}) order by drug_id"):
        ref['drug'].setdefault(name, du)
    missing = [x[0] for x in DRUG.values() if x[0] not in ref['drug']]
    if missing:
        sys.exit(f'drugs not found: {missing}')
    for name, i in db.run('openmrs', "select name, encounter_type_id from encounter_type where retired=0"):
        ref['et'][name] = int(i)
    for name, u in db.run('openmrs', "select name, uuid from visit_type where retired=0"):
        ref['vt'][name] = u
    for k in ('REG', 'Consultation', 'LAB_RESULT', 'ADMISSION', 'DISCHARGE'):
        if k not in ref['et']:
            sys.exit(f'encounter type {k} not found')
    for k in ('OPD', 'EMERGENCY', 'Follow Up', 'IPD'):
        if k not in ref['vt']:
            sys.exit(f'visit type {k} not found')
    return ref


# ------------------------------------------------------------------------------------------------ billing

class Billing:
    def __init__(self, db, secrets, workdir):
        self.db, self.work = db, workdir
        cr = Http(CRATER)
        tok = cr.call('POST', '/api/v1/auth/login', {'username': 'owner@vipers-hospital.test', 'password': secrets['CRATER_OWNER_PASSWORD'],
                                                      'device_name': 'vipers-demo-history'})['token']
        # Crater allows 180 API requests a minute per user; stay well under it so the patient sync keeps working too
        self.cr = Http(CRATER, headers={'Authorization': f'Bearer {tok}', 'company': '1'}, gap=0.4)
        self.items = {n: (int(i), int(p), d) for i, n, p, d in db.run('crater', 'select id, name, price, coalesce(description, \'\') from items')}

    def customers(self, idents):
        rows = self.db.run('crater', 'select contact_name, id from customers where contact_name is not null')
        have = {a: int(b) for a, b in rows}
        return {i: have[i] for i in idents if i in have}

    def backfill(self, missing):
        """Add billing customers the sync service dropped (it moves past events it failed to send), as it would have."""
        ids = ','.join(q(i) for i in sorted(missing))
        rows = self.db.run('openmrs', f"""select pi.identifier, concat_ws(' ', pn.given_name, coalesce(pn.middle_name, ''), pn.family_name),
            (select pa.value from person_attribute pa join person_attribute_type t on t.person_attribute_type_id=pa.person_attribute_type_id
              where pa.person_id=pi.patient_id and t.name='phoneNumber' and pa.voided=0 limit 1)
            from patient_identifier pi join person_name pn on pn.person_id=pi.patient_id and pn.preferred=1 and pn.voided=0
            where pi.voided=0 and pi.identifier in ({ids})""")
        cur = self.db.one('crater', "select currency_id from customers where made_at='SystemManaged' order by id desc limit 1") or '13'
        sql = ''.join(f"""insert into customers (made_at, name, phone, contact_name, enable_portal, currency_id, company_id, creator_id,
            created_at, updated_at) select 'SystemManaged', {q(n)}, {q(ph) if ph else 'null'}, {q(i)}, 0, {int(cur)}, 1, 1, utc_timestamp(),
            utc_timestamp() from dual where not exists (select 1 from customers where contact_name={q(i)});\n""" for i, n, ph in rows)
        if sql:
            self.db.run('crater', sql)
        log(f'billing: added {len(rows)} patients the sync service skipped')

    def run(self, recs, rng):
        done_path = os.path.join(self.work, 'billed.txt')
        done = set(open(done_path).read().split()) if os.path.exists(done_path) else set()
        todo = [r for r in recs if f"{r['vu']}" not in done]
        idents = {r['id'] for r in todo}
        deadline, seen, still = time.time() + 3600, -1, time.time()
        while True:
            cust = self.customers(idents)
            log(f'billing: {len(cust)}/{len(idents)} patients synced to billing')
            if len(cust) == len(idents) or time.time() > deadline:
                break
            if len(cust) != seen:
                seen, still = len(cust), time.time()
            elif time.time() - still > 300:     # no progress for 5 minutes: the rest were dropped, not queued
                self.backfill(idents - set(cust))
                still = time.time()
            time.sleep(30)
        out = open(done_path, 'a')
        made = paid = skipped = 0
        for r in sorted(todo, key=lambda x: x['t']):
            cid = cust.get(r['id'])
            if cid is None:
                skipped += 1
                continue
            t = datetime.fromisoformat(r['t'])
            names = []
            if r['new'] and r['k'] == 0:
                names.append(BILL_REG)
            names.append(BILL_CONSULT[r['bill']])
            names += [BILL_TEST[x] for x in r['labs'] if x in BILL_TEST]
            names += [BILL_DRUG[x] for x in r['rx'] if x in BILL_DRUG]
            lines, total = [], 0
            for i, n in enumerate(names):
                iid, price, desc = self.items[n]
                total += price
                lines.append({'invoice_id': None, 'item_id': iid, 'name': n, 'title': '', 'description': desc, 'quantity': 1, 'price': price,
                              'discount_type': 'fixed', 'discount_val': 0, 'discount': 0, 'total': price, 'totalTax': 0, 'totalSimpleTax': 0,
                              'totalCompoundTax': 0, 'tax': 0, 'taxes': [], 'index': i, 'sub_total': price})
            num = self.cr.call('GET', '/api/v1/next-number?key=invoice')['nextNumber']
            inv = self.cr.call('POST', '/api/v1/invoices', {
                'invoice_number': num, 'customer_id': cid, 'template_name': 'invoice1', 'invoice_date': t.date().isoformat(),
                'due_date': (t.date() + timedelta(days=7)).isoformat(), 'notes': '', 'discount': 0, 'discount_type': 'fixed',
                'discount_val': 0, 'reference_number': None, 'tax': 0, 'sub_total': total, 'total': total, 'tax_per_item': 'NO',
                'discount_per_item': 'NO', 'taxes': [], 'items': lines, 'customFields': [], 'exchange_rate': 1})['data']
            made += 1
            when = t + timedelta(minutes=rng.randint(40, 150))
            self.db.run('crater', f"update invoices set created_at={q(sqlt(when))}, updated_at={q(sqlt(when))} where id={int(inv['id'])};")
            x = rng.random()
            if x < 0.93:
                pay_day = t.date() if x < 0.88 else min(t.date() + timedelta(days=rng.randint(1, 10)), date.today() - timedelta(days=1))
                pnum = self.cr.call('GET', '/api/v1/next-number?key=payment')['nextNumber']
                pay = self.cr.call('POST', '/api/v1/payments', {
                    'payment_number': pnum, 'payment_date': pay_day.isoformat(), 'customer_id': cid, 'amount': total,
                    'invoice_id': int(inv['id']), 'notes': '', 'payment_method_id': '', 'customFields': [], 'exchange_rate': 1})['data']
                pt = datetime(pay_day.year, pay_day.month, pay_day.day, when.hour, when.minute) + timedelta(minutes=5)
                self.db.run('crater', f"update payments set created_at={q(sqlt(pt))}, updated_at={q(sqlt(pt))} where id={int(pay['id'])};")
                paid += 1
            out.write(r['vu'] + '\n')
            out.flush()
            if made % 100 == 0:
                log(f'billing: {made} invoices, {paid} payments')
        log(f'billing done: {made} invoices, {paid} payments, {skipped} visits not billed (patient not in billing yet)')
        return skipped


# ------------------------------------------------------------------------------------------------ roll forward

# every date column the demo history fills, so the whole data set moves together
OPENMRS_DATES = {
    'visit': ['date_started', 'date_stopped', 'date_created', 'date_changed'],
    'encounter': ['encounter_datetime', 'date_created', 'date_changed'],
    'obs': ['obs_datetime', 'date_created'],
    'orders': ['date_activated', 'scheduled_date', 'date_stopped', 'auto_expire_date', 'date_created'],
    'encounter_diagnosis': ['date_created', 'date_changed'],
    'encounter_provider': ['date_created', 'date_changed'],
    'patient_appointment': ['start_date_time', 'end_date_time', 'date_created', 'date_changed'],
    'bed_patient_assignment_map': ['date_started', 'date_stopped', 'date_created', 'date_changed'],
    'person': ['birthdate', 'date_created', 'date_changed'],
    'patient': ['date_created', 'date_changed'],
    'patient_identifier': ['date_created', 'date_changed'],
    'person_name': ['date_created', 'date_changed'],
    'person_address': ['date_created', 'date_changed'],
    'person_attribute': ['date_created', 'date_changed'],
}
CRATER_DATES = {
    'invoices': ['invoice_date', 'due_date', 'created_at', 'updated_at'],
    'payments': ['payment_date', 'created_at', 'updated_at'],
    'invoice_items': ['created_at', 'updated_at'],
    'customers': ['created_at', 'updated_at'],
}


def columns(db, which, table):
    schema = 'openmrs' if which == 'openmrs' else 'crater'
    return {r[0] for r in db.run(which, f"select column_name from information_schema.columns where table_schema={q(schema)} and table_name={q(table)}")}


CRATER_MARK = 'vipers_demo_history_anchor'      # crater.settings row: the billing side's own anchor


def shift_sql(db, which, tables, shift):
    sql = []
    for t, cols in tables.items():
        have = columns(db, which, t)
        sets = ', '.join(f'{c}=if({c} is null, null, date_add({c}, interval {shift} day))' for c in cols if c in have)
        if sets:
            sql.append(f'update {t} set {sets};')
    return sql


def anchors(db):
    meta = db.one('openmrs', f"select property_value from global_property where property={q(GP)}")
    crater = db.one('crater', f"select value from settings where `option`={q(CRATER_MARK)}")
    return (json.loads(meta) if meta else None), crater


def roll_forward(db, today=None):
    """Move the demo history so that it ends yesterday. Each database is shifted in ONE transaction together with its own
    anchor (OpenMRS: global property vipers.demoHistory; billing: settings row vipers_demo_history_anchor), so a failure
    leaves that database exactly as it was, and a retry shifts only what has not moved yet. Returns True when both
    databases end on the target day."""
    m, crater = anchors(db)
    if not m:
        log('roll-forward: this database holds no demo history - nothing to do')
        return True
    target = (today or date.today()) - timedelta(days=1)
    ok = True
    # clinical side
    for attempt in range(3):
        m, crater = anchors(db)
        shift = (target - date.fromisoformat(m['anchor'])).days
        if shift <= 0:
            break
        m2 = dict(m, anchor=target.isoformat(), rolled=datetime.now().isoformat(timespec='seconds'))
        try:
            db.run('openmrs', '\n'.join(['start transaction;'] + shift_sql(db, 'openmrs', OPENMRS_DATES, shift) +
                                        [f"update global_property set property_value={q(json.dumps(m2))} where property={q(GP)};", 'commit;']))
            log(f'roll-forward: clinical records moved {shift} days forward (now end {target})')
            break
        except RuntimeError as e:
            log(f'roll-forward: clinical attempt {attempt + 1} failed: {e}')
            time.sleep(5)
    # billing side
    for attempt in range(3):
        m, crater = anchors(db)
        if crater is None:
            log('roll-forward: FAILED - the billing database has no demo history anchor')
            break
        shift = (target - date.fromisoformat(crater)).days
        if shift <= 0:
            break
        try:
            db.run('crater', '\n'.join(['start transaction;'] + shift_sql(db, 'crater', CRATER_DATES, shift) +
                                       [f"update settings set value={q(target.isoformat())}, updated_at=now() where `option`={q(CRATER_MARK)};", 'commit;']))
            log(f'roll-forward: billing records moved {shift} days forward (now end {target})')
            break
        except RuntimeError as e:
            log(f'roll-forward: billing attempt {attempt + 1} failed: {e}')
            time.sleep(5)
    m, crater = anchors(db)
    ok = m['anchor'] == target.isoformat() and crater == target.isoformat()
    log(f"roll-forward: {'done' if ok else 'INCOMPLETE'} (clinical ends {m['anchor']}, billing ends {crater}, target {target})")
    return ok


def mark(db, end, meta):
    """Write both anchors at the end of a generation run."""
    db.run('openmrs', f"""insert into global_property (property, property_value, description, uuid)
        values ({q(GP)}, {q(json.dumps(meta))}, 'Fictional demo history (anchor date used by the nightly roll-forward)', uuid())
        on duplicate key update property_value=values(property_value);""")
    db.run('crater', f"""delete from settings where `option`={q(CRATER_MARK)};
        insert into settings (`option`, value, created_at, updated_at) values ({q(CRATER_MARK)}, {q(end.isoformat())}, now(), now());""")


# ------------------------------------------------------------------------------------------------ main

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('action', choices=['generate', 'billing', 'roll-forward', 'status', 'plan'])
    ap.add_argument('--patients', type=int, default=1200)
    ap.add_argument('--days', type=int, default=183)
    ap.add_argument('--seed', type=int, default=7)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--end', help='last day of history (default: yesterday)')
    ap.add_argument('--today', help='roll-forward test: act as if today were this date (YYYY-MM-DD)')
    a = ap.parse_args()
    if a.action == 'roll-forward' and profile() != 'public-demo':
        # (only the public demo ever holds demo history; any other restore has nothing to move)
        log(f'roll-forward: not the public demo (profile: {profile() or "none"}) - nothing to do')
        return
    guard()
    if a.action in ('generate', 'billing', 'roll-forward'):
        lock = maintenance_lock()          # noqa: F841 (held until the process ends)
    secrets = read_env(SECRETS)
    db = Db(secrets)
    if a.action == 'roll-forward':
        sys.exit(0 if roll_forward(db, date.fromisoformat(a.today) if a.today else None) else 1)
    if a.action == 'status':
        print(db.one('openmrs', f"select property_value from global_property where property={q(GP)}") or 'no demo history in this database')
        return
    end = date.fromisoformat(a.end) if a.end else date.today() - timedelta(days=1)
    plan = Planner(a.patients, a.days, a.seed, end).build()
    nv = sum(len(p['visits']) for p in plan)
    if a.action == 'plan':
        from collections import Counter
        kinds = Counter(v['kind'] for p in plan for v in p['visits'])
        stays = sum(1 for p in plan for v in p['visits'] if v.get('stay'))
        print(f'{len(plan)} patients, {nv} visits, {stays} admissions ({sum(p["current"] for p in plan)} still in hospital)')
        print(dict(kinds.most_common()))
        return
    os.makedirs(WORK, mode=0o700, exist_ok=True)
    if a.action == 'generate':
        if db.one('openmrs', f"select property_value from global_property where property={q(GP)}"):
            sys.exit('this database already holds demo history (restore baseline-empty first)')
        if os.path.exists(os.path.join(WORK, 'visits.jsonl')):
            os.rename(os.path.join(WORK, 'visits.jsonl'), os.path.join(WORK, f'visits.{int(time.time())}.jsonl'))
        for f in ('billed.txt',):
            if os.path.exists(os.path.join(WORK, f)):
                os.remove(os.path.join(WORK, f))
        ref = resolve(db)
        om = Http(OPENMRS, auth='superman:' + secrets['OPENMRS_OWNER_PASSWORD'], session={'sessionLocation': LOCATION})
        g = Gen(db, om, ref, WORK)
        log(f'plan: {len(plan)} patients, {nv} visits from {end - timedelta(days=a.days - 1)} to {end}')
        later = [p for p in plan if p['current']]
        first = [p for p in plan if not p['current']]
        t0 = time.time()
        with ThreadPoolExecutor(max_workers=a.workers) as ex:
            futs = {ex.submit(g.patient, p): p for p in first}
            for n, f in enumerate(as_completed(futs), 1):
                try:
                    f.result()
                except Exception as e:  # keep going: one failed patient does not spoil the rest
                    g.errors.append(f'patient {futs[f]["i"]}: {e}')
                    log('ERROR', g.errors[-1])
                if n % 50 == 0:
                    rate = n / (time.time() - t0)
                    log(f'{n}/{len(plan)} patients ({rate * 60:.0f}/min, about {(len(plan) - n) / max(rate, 0.01) / 60:.0f} min left), {len(g.errors)} errors')
        for p in later:     # patients still in a ward: last, so their beds stay occupied
            try:
                g.patient(p)
            except Exception as e:
                g.errors.append(f'patient {p["i"]}: {e}')
                log('ERROR', g.errors[-1])
        meta = {'anchor': end.isoformat(), 'days': a.days, 'patients': len(plan), 'visits': nv, 'seed': a.seed,
                'generated': datetime.now().isoformat(timespec='seconds'), 'errors': len(g.errors),
                'note': 'VIPERS demo history: fictional patients for the public demonstration'}
        mark(db, end, meta)
        log(f'clinical history done in {(time.time() - t0) / 60:.1f} min, {len(g.errors)} patient errors')
    recs = [json.loads(x) for x in open(os.path.join(WORK, 'visits.jsonl'))]
    skipped = Billing(db, secrets, WORK).run(recs, random.Random(a.seed + 1))
    if a.action == 'generate' and (skipped or g.errors):
        sys.exit(2)


if __name__ == '__main__':
    main()
