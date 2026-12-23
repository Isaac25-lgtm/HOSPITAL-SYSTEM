"""Local shell fault tests; never runs Docker, gcloud, iptables or live operations."""
from pathlib import Path
import gzip, hashlib, io, json, os, re, subprocess, tarfile, tempfile

ROOT = Path(__file__).resolve().parents[1]
BASH = 'C:/Program Files/Git/bin/bash.exe' if os.name == 'nt' else 'bash'
def bash(code, *args):
    def shellpath(p):
        return re.sub(r'^([A-Za-z]):', lambda m: '/' + m[1].lower(), str(p).replace('\\', '/'))
    return subprocess.run([BASH, '-c', code, 'test', *map(shellpath, args)], capture_output=True, text=True)

# Run the real check function in its real strict-shell context, with a simulated HTTP failure.
tenant = (ROOT / 'scripts/tenant-firstboot.sh').read_text()
need = next(line for line in tenant.splitlines() if line.startswith('need()'))
r = bash('set -Eeuo pipefail; trap "exit 91" ERR; ' + need + '; printf 403 | need policy; echo UNSAFE')
assert r.returncode != 0 and 'UNSAFE' not in r.stdout
print('PASS | failed setup pipeline aborts parent')

# Exercise firewall command construction using fake tools; no host firewall is touched.
with tempfile.TemporaryDirectory(prefix='vipers-firewall-') as tmp:
    d = Path(tmp)
    for tool in ['ip', 'iptables', 'ip6tables']:
        content = '#!/bin/bash\n'
        if tool == 'ip': content += 'echo "default via 10.0.0.1 dev eth0"\n'
        else: content += 'echo "$(basename "$0") $*" >> "$FIREWALL_TEST_LOG"\nif [[ "$2" = -C ]]; then if [[ "$3" = INPUT || "$3" = FORWARD || "$3" = DOCKER-USER ]]; then grep -qF "$(basename "$0") -w -I $3 1" "$FIREWALL_TEST_LOG"; else grep -qF "$(basename "$0") -w -A VIPERS-BOOT -p $5" "$FIREWALL_TEST_LOG"; fi; else exit 0; fi\n'
        (d/tool).write_text(content, newline='\n'); (d/tool).chmod(0o755)
    log = d/'calls'
    script = 'export PATH="$1:$PATH" FIREWALL_TEST_LOG="$2"; bash "$3" block'
    result = bash(script, d, log, ROOT/'scripts/trial-firewall.sh')
    assert result.returncode == 0, result.stderr
    calls = log.read_text()
    for tool in ['iptables', 'ip6tables']:
        for proto in ['tcp', 'udp']:
            assert f'{tool} -w -A VIPERS-BOOT -p {proto} -m multiport --dports 80,443 -j DROP' in calls
        # DOCKER-USER: Docker places its own FORWARD jumps above ours, so the hook must also live in DOCKER-USER
        for chain in ['INPUT', 'FORWARD', 'DOCKER-USER']:
            assert f'{tool} -w -I {chain} 1 -i eth0 -j VIPERS-BOOT' in calls
    print('PASS | quarantine covers IPv4/IPv6 INPUT/FORWARD/DOCKER-USER TCP and UDP using mocked tools')

with tempfile.TemporaryDirectory(prefix='vipers-ops-') as tmp:
    d = Path(tmp)
    names = ['openmrs.sql.gz', 'crater.sql.gz', 'crater_atomfeed.sql.gz', 'bahmni-document-images.tgz', 'bahmni-patient-images.tgz', 'bahmni-lab-results.tgz', 'bahmni-uploaded-files.tgz', 'crater-app-data.tgz', 'bahmni-clinical-forms.tgz']
    for name in names:
        if name.endswith('.sql.gz'):
            (d / name).write_bytes(gzip.compress(b'-- complete test dump\n'))
        else:
            with tarfile.open(d / name, 'w:gz') as t:
                data = b'fictional document'; item = tarfile.TarInfo('example'); item.size = len(data); t.addfile(item, io.BytesIO(data))
    (d / 'CONTENTS').write_text('\n'.join(names + ['CONTENTS']) + '\n', newline='\n')
    (d / 'MANIFEST').write_text(''.join(hashlib.sha256((d/n).read_bytes()).hexdigest() + '  ' + n + '\n' for n in names + ['CONTENTS']), newline='\n')
    def verify():
        r = bash('source "$1"; verify_backup "$2"', ROOT/'scripts/backup-verify.sh', d)
        return r.returncode
    assert verify() == 0
    for name in names + ['MANIFEST', 'CONTENTS']:
        file = d / name; content = file.read_bytes(); file.unlink()
        assert verify() != 0, name
        file.write_bytes(content)
    (d/'openmrs.sql.gz').write_bytes(gzip.compress(b'changed but still valid gzip'))
    assert verify() != 0
    print('PASS | complete backup accepted; every missing component and changed dump rejected')

# Execute real auth helper with a mock curl; distinguish rejection from broken transport/server.
auth = (ROOT/'scripts/auth-check.sh').as_posix()
for status, body, transport, expected in [('200','{"authenticated":true}',0,0), ('200','{"authenticated":false}',0,1), ('401','{}',0,1), ('500','{}',0,2), ('000','',7,2), ('200','not-json',0,2)]:
    import json
    # jq may not be installed on the workstation. Backups above use native Git tools only.
    if bash('command -v jq').returncode != 0:
        print('SKIP | auth HTTP outcome runtime cases: jq unavailable locally'); break
    script = 'source "$1"; curl() { while [[ "$1" != -o ]]; do shift; done; printf "%s" "$3" > "$2"; printf "%s" "$4"; return "$5"; };'
    # Use a separate wrapper below so mock parameters cannot be confused with curl options.
    script = 'source "$1"; mock_body=$2; mock_status=$3; mock_rc=$4; curl() { while [[ "$1" != -o ]]; do shift; done; printf "%s" "$mock_body" > "$2"; printf "%s" "$mock_status"; return "$mock_rc"; }; omrs_auth u p http://fake'
    assert bash(script, auth, body, status, transport).returncode == expected
else:
    print('PASS | explicit authentication rejection distinguished from server/transport/malformed responses')

for file in (ROOT/'scripts').glob('*.sh'):
    r = subprocess.run([BASH, '-n'], input=file.read_text().replace('\r',''), text=True, capture_output=True)
    assert r.returncode == 0, (file.name, r.stderr)
print('PASS | all shell files parse')

# F09: a missing edge.env (fresh install) or a file without the key falls back to "false" instead of aborting
edge = (ROOT/'scripts/03-edge.sh').read_text().replace('\r', '')
lines = [l for l in edge.splitlines() if l.startswith(('FREE_TEXT=', '[ "$FREE_TEXT" = true ]', 'KEEP='))]
assert len(lines) == 3, lines
with tempfile.TemporaryDirectory(prefix='vipers-edge-') as tmp:
    env = Path(tmp)/'edge.env'
    code = 'set -euo pipefail; ' + '; '.join(l.replace('/opt/vipers/edge/edge.env', '"$1"') for l in lines) + '; echo "FT=$FREE_TEXT KEEP=$KEEP"'
    r = bash(code, env)                                           # file missing
    assert r.returncode == 0 and 'FT=false' in r.stdout, (r.stdout, r.stderr)
    env.write_text('DEMO_HOSTS=x\n', newline='\n')                  # file without the key
    r = bash(code, env); assert r.returncode == 0 and 'FT=false' in r.stdout, r.stderr
    env.write_text('AI_ALLOW_FREE_TEXT=true\nTRIAL_IMAGE=img-v2\n', newline='\n')   # existing choice and portal settings kept
    r = bash(code, env); assert 'FT=true' in r.stdout and 'TRIAL_IMAGE=img-v2' in r.stdout, r.stdout
print('PASS | edge.env regeneration: missing file/key -> free text off; existing choice and TRIAL_* settings preserved')

# F12: dated (default-named) backup pointers expire after 14 days; named pointers such as baseline are kept
backup = (ROOT/'scripts/backup.sh').read_text().replace('\r', '')
prune = next(l for l in backup.splitlines() if l.startswith('find $B -maxdepth 1 -type l'))
with tempfile.TemporaryDirectory(prefix='vipers-ret-') as tmp:
    b = Path(tmp)
    r = bash('cd "$1" && mkdir -p .versions/g1 .versions/g2 && ln -s .versions/g1 20261001-0100.current && ln -s .versions/g2 baseline.current'
             ' && touch -h -d "20 days ago" 20261001-0100.current baseline.current && B="$1" && ' + prune + ' && ls -A', b)
    assert r.returncode == 0, r.stderr
    assert '20261001-0100.current' not in r.stdout and 'baseline.current' in r.stdout, r.stdout
print('PASS | dated backup pointers expire after 14 days; named backups (baseline) are kept')

# F02: setup completion is committed to disk before readiness is published
fb = (ROOT/'scripts/tenant-firstboot.sh').read_text()
assert fb.index('touch $T/configured') < fb.index('install -m 644 $T/site.json $P') and 'sync\ninstall -m 644 $T/site.json $P' in fb.replace('\r', '')
print('PASS | first boot commits completion (configured + sync) before publishing readiness')

# --- 29 Oct deep review (D01-D03). Run in a throwaway container (docs/TESTING.md): the demo scripts below are executed
# for real and must find no /opt/vipers and no Docker if a refusal ever failed.
def tar_into(path):
    with tarfile.open(path, 'w:gz') as t:
        data = b'fictional'; item = tarfile.TarInfo('fixture'); item.size = len(data); t.addfile(item, io.BytesIO(data))
def fixture_backup(b, extra_listed=()):
    names = ['openmrs.sql.gz', 'crater.sql.gz', 'crater_atomfeed.sql.gz', 'bahmni-document-images.tgz', 'bahmni-patient-images.tgz',
             'bahmni-lab-results.tgz', 'bahmni-uploaded-files.tgz', 'crater-app-data.tgz', 'bahmni-clinical-forms.tgz', *extra_listed]
    for name in names:
        if name.endswith('.sql.gz'): (b/name).write_bytes(gzip.compress(b'-- fictional dump\n'))
        else: tar_into(b/name)
    (b/'CONTENTS').write_text('\n'.join(names + ['CONTENTS']) + '\n', newline='\n')
    (b/'MANIFEST').write_text(''.join(hashlib.sha256((b/n).read_bytes()).hexdigest() + '  ' + n + '\n' for n in names + ['CONTENTS']), newline='\n')

# D01: a demo job queued behind the production switch re-reads the marker after it gets the lock, and refuses
with tempfile.TemporaryDirectory(prefix='vipers-d01-') as tmp:
    d = Path(tmp); (d/'bin').mkdir()
    # fake flock: the production switch finishes (writes its marker) while this job is waiting for the lock
    (d/'bin'/'flock').write_text('#!/bin/bash\nprintf "production\\n" > "$VIPERS_PROFILE_FILE"\nexit 0\n', newline='\n'); (d/'bin'/'flock').chmod(0o755)
    for script in ['reset-demo.sh', '05-demo-accounts.sh', '06-crater.sh', '09-expiry.sh', '12-daily-wipe.sh']:
        (d/'profile').write_text('demo\n', newline='\n')
        r = bash('export PATH="$1:$PATH" VIPERS_PROFILE_FILE="$2" VIPERS_OPS_LOCK="$3" VIPERS_EXPECTED_HOST="$(hostname)" EXPIRY="2099-01-01 00:00"; bash "$4"',
                 d/'bin', d/'profile', d/'lock', ROOT/'scripts'/script)
        assert r.returncode != 0 and 'refusing: production' in r.stdout, (script, r.stdout[-300:], r.stderr[-300:])
    # a caller that already holds the lock (the guard) is not made to wait for it again, and the check still applies
    (d/'bin'/'flock').write_text('#!/bin/bash\necho "flock must not be called" >&2; exit 99\n', newline='\n')
    (d/'profile').write_text('production\n', newline='\n')
    r = bash('export PATH="$1:$PATH" VIPERS_PROFILE_FILE="$2" VIPERS_OPS_LOCK_HELD=1 VIPERS_EXPECTED_HOST="$(hostname)"; bash "$3"',
             d/'bin', d/'profile', ROOT/'scripts/05-demo-accounts.sh')
    assert r.returncode != 0 and 'refusing: production' in r.stdout and 'must not' not in r.stderr, (r.stdout, r.stderr)
print('PASS | reset/demo accounts/demo billing/expiry/wipe installer check production AFTER the maintenance lock (a queued job refuses)')

# D02: the verified inventory is the only thing a restore can use
src = ROOT/'scripts/backup-verify.sh'
verify = 'source "$1"; verify_backup "$2"'
with tempfile.TemporaryDirectory(prefix='vipers-d02-') as tmp:
    b = Path(tmp)/'b'; b.mkdir(); fixture_backup(b)
    r = bash(verify, src, b); assert r.returncode == 0, ('valid backup refused', r.stderr)
    (b/'bahmni-forms.tgz').write_bytes(b'corrupt and not in the manifest')
    r = bash(verify, src, b); assert r.returncode != 0 and 'unlisted' in r.stderr, ('unlisted corrupt archive accepted', r.stderr)
    (b/'bahmni-forms.tgz').unlink(); tar_into(b/'bahmni-forms.tgz')
    r = bash(verify, src, b); assert r.returncode != 0 and 'unlisted' in r.stderr, ('unlisted valid archive accepted', r.stderr)
    (b/'bahmni-forms.tgz').unlink(); (b/'.hidden').write_text('x')
    r = bash(verify, src, b); assert r.returncode != 0, 'unlisted hidden file accepted'
    (b/'.hidden').unlink(); (b/'subdir').mkdir()
    r = bash(verify, src, b); assert r.returncode != 0, 'directory entry accepted'
with tempfile.TemporaryDirectory(prefix='vipers-d02-') as tmp:
    b = Path(tmp)/'b'; b.mkdir(); fixture_backup(b, extra_listed=['bahmni-forms.tgz'])
    r = bash(verify, src, b); assert r.returncode == 0, ('listed optional volume refused', r.stderr)
with tempfile.TemporaryDirectory(prefix='vipers-d02-') as tmp:
    b = Path(tmp)/'b'; b.mkdir(); fixture_backup(b, extra_listed=['openmrs-data.tgz'])
    r = bash(verify, src, b); assert r.returncode != 0 and 'unknown volume' in r.stderr, ('listed unknown volume accepted', r.stderr)
reset = (ROOT/'scripts/reset-demo.sh').read_text()
assert '"$D"/*.tgz' not in reset and 'for v in $RESTORE_VOLS' in reset and reset.index('RESTORE_VOLS=') < reset.index('vipers dc stop')
# the web proxies resolve the restarted services again after the restore (restore drill, 29 Oct)
assert reset.index('vipers dc restart proxy') > reset.index('vipers dc restart crater-nginx patient-documents') > reset.index('vipers up >/dev/null')
# ... and the reports service gets a password that works with the restored records (offline restore, 22 Dec)
assert reset.index('HARDEN_ONLY=') < reset.index('restore-copy.sh does the rest') and 'services_ok' in (ROOT/'scripts/restore-copy.sh').read_text() and 'services_ok' in (ROOT/'scripts/install-offline.sh').read_text()
print('PASS | restore uses only the verified inventory: unlisted (corrupt or valid) archives, stray entries and unknown volumes are refused')

# The Billing sync is judged by what it has done; what can not be read is never good (Codex audit 23 Dec 2026, finding 1)
with tempfile.TemporaryDirectory(prefix='vipers-sync-') as tmp:
    d = Path(tmp); (d/'bin').mkdir(); (d/'secrets').mkdir(); (d/'secrets'/'vipers.env').write_text('MYSQL_ROOT_PASSWORD=x\nCRATER_DB_PASSWORD=x\n', newline='\n')
    # an imitated docker: each database answers what the case says; "BROKEN" = no answer
    (d/'bin'/'docker').write_text(r"""#!/bin/bash
say() { [ "$1" != BROKEN ] || exit 1; printf '%s\n' "$1"; }
case "$*" in
  *StartedAt*) say "$STARTED";; *LogPath*) say "$LOGFILE";;
  *crater-atomfeed-db-1*) say "$FEED";; *openmrsdb-1*event_records*) say "$EVENTS";; *openmrsdb-1*patient_identifier*) say "$IDS";; *craterdb-1*) say "$HAVE";;
esac""", newline='\n'); (d/'bin'/'docker').chmod(0o755)
    U = '287170ea-b53c-4713-b7dc-4c72578e67ab'
    def sync(line='nothing special', started='10 minutes ago', feed='0 ' + U, events='9 0 0 1', ids='ABC1\nABC2', have='2', logfile=True):
        (d/'log').write_text(json.dumps({'log': 'INFO older', 'time': '2020-01-01T00:00:00.1Z'}) + '\n' + json.dumps({'log': line + '\n', 'time': '2999-01-01T00:00:00.1Z'}) + '\n', newline='\n')
        r = bash('export PATH="$1:$PATH" VIPERS_ROOT="$3" FEED="$4" EVENTS="$5" IDS="$6" HAVE="$7"; export STARTED="$(date -u -d "$8" +%Y-%m-%dT%H:%M:%S.123456789Z)"; [ "$9" = 0 ] && export LOGFILE=BROKEN || export LOGFILE="$3/log"; '
                 'source "$2"; echo "$(sync_state)"; sync_stuck && echo stuck; sync_ok && echo good; true', d/'bin', ROOT/'scripts/auth-check.sh', d, feed, events, ids, have, started, int(logfile))
        return r.stdout.split('\n')[0], 'stuck' in r.stdout.split(), 'good' in r.stdout.split()
    assert sync() == ('ok', False, True), sync()
    assert sync(feed='0 ', events='0 0 0 0', ids='') == ('idle', False, True), 'a new hospital without patients'
    assert sync(events='9 3 900 1') == ('behind 3 900', True, False), 'three events waiting for 15 minutes behind a quiet log'
    assert sync(feed='0 ', events='4 4 400 0') == ('behind 4 400', True, False), 'never read anything'
    assert sync(events='9 1 40 1') == ('ok', False, True), 'an event of this minute is not late'
    assert sync(events='9 3 900 1', started='60 seconds ago') == ('behind 3 900', False, False), 'just started: gets time, but is not called good'
    assert sync(feed='2 ' + U)[0::2] == ('failed 2', False) and sync(have='1')[0::2] == ('missing 1', False), 'a registration without a customer'
    for broken in ('feed', 'events', 'ids', 'have'):
        st = sync(**{broken: 'BROKEN'}); assert st[0].startswith('unknown') and not st[2] and not st[1], (broken, st)
    assert sync(events='9 0 0 0')[0].startswith('unknown'), 'the last event is not of this hospital'
    assert sync(logfile=False) == ('ok', False, False), 'an unreadable log is not a good sign'
    for line in ('Caused by: java.lang.RuntimeException: Unexpected response status 302', 'WebClientsException: Could not authenticate with OpenMRS'):
        assert sync(line) == ('ok', True, False), line
    assert sync(started='5 seconds ago')[2] is False, 'a sync started a moment ago has proven nothing yet'
print('PASS | Billing sync judged by its progress: late events, failed events, registrations without a customer and unreadable evidence are never called good')

# The server part of the second copy: every missing or changed piece is refused, when it is made and when it is checked (finding 2)
with tempfile.TemporaryDirectory(prefix='vipers-server-') as tmp:
    d = Path(tmp); root = d/'root'
    for sub_ in ('secrets/lan-ca', 'edge/addons/public', 'hospital'): (root/sub_).mkdir(parents=True)
    (root/'profile').write_text('production\n', newline='\n'); (root/'secrets/vipers.env').write_text('OPENMRS_OWNER_PASSWORD=a\nCRATER_OWNER_PASSWORD=b\n', newline='\n')
    (root/'edge/lan.env').write_text('LAN_IP=10.0.0.2\nLAN_HOST=vipers.local\nLAN_BILLING=vipers-billing.local\n', newline='\n'); (root/'edge/addons/public/site.json').write_text('{"mode":"production"}'); (root/'hospital/answers.env').write_text('HOSP=x\n', newline='\n')
    r = bash('cd "$1" && for n in root other; do openssl ecparam -name prime256v1 -genkey -noout -out $n.key && MSYS_NO_PATHCONV=1 openssl req -x509 -new -key $n.key -subj /CN=t -out $n.crt; done', root/'secrets/lan-ca'); assert r.returncode == 0, r.stderr
    make = lambda: bash('export VIPERS_ROOT="$2"; source "$1"; rm -rf "$3"; server_part_make "$3"', ROOT/'scripts/backup-verify.sh', root, d/'copy')
    good = lambda: bash('source "$1"; server_part_ok "$2"', ROOT/'scripts/backup-verify.sh', d/'copy').returncode == 0
    r = make(); assert r.returncode == 0 and good(), (r.stdout, r.stderr); assert (d/'copy/KIND').read_text().strip() == 'lan-live' and not (d/'copy/lan-ca/other.key').exists()
    for gone in ('vipers.env', 'KIND', 'lan.env', 'lan-ca/root.key', 'lan-ca/root.crt', 'site.json', 'hospital/answers.env', 'SERVER-MANIFEST'):
        assert make().returncode == 0; (d/'copy'/gone).unlink(); assert not good(), 'a copy without %s was accepted' % gone
        assert make().returncode == 0; (d/'copy'/gone).write_text('changed'); assert not good(), 'a changed %s was accepted' % gone
    assert make().returncode == 0; (d/'copy/extra').write_text('x'); assert not good(), 'an unlisted file was accepted'
    for gone in ('secrets/vipers.env', 'secrets/lan-ca/root.key', 'secrets/lan-ca/root.crt', 'edge/addons/public/site.json'):
        keep = (root/gone).read_bytes(); (root/gone).unlink(); assert make().returncode != 0, 'a server without %s made a "complete" copy' % gone; (root/gone).write_bytes(keep)
    keep = (root/'secrets/lan-ca/root.key').read_bytes(); (root/'secrets/lan-ca/root.key').write_bytes((root/'secrets/lan-ca/other.key').read_bytes()); assert make().returncode != 0, 'key of another certificate'; (root/'secrets/lan-ca/root.key').write_bytes(keep)
    (root/'edge/lan.env').unlink(); (root/'profile').write_text('public-demo\n'); assert make().returncode == 0 and (d/'copy/KIND').read_text().strip() == 'online'
bc, rc = (ROOT/'scripts/backup-copy.sh').read_text(), (ROOT/'scripts/restore-copy.sh').read_text()
assert 'server_part_make "$X/server"' in bc and bc.index('server_part_ok "$X/back/server"') < bc.index('mv "$DIR/$N.part"') and rc.index('server_part_ok "$X.server"') < rc.index('the copy is complete')
print('PASS | second copy: the server part has its own list; each missing, changed, unlisted or mismatched piece is refused when made, read back and restored')

# The runner forgives only the errors a suite names (finding 4)
with tempfile.TemporaryDirectory(prefix='vipers-verdict-') as tmp:
    rt = (ROOT/'scripts/run-test.sh').read_text().replace('\r', ''); code = 'RC=0; BAD=0; OUTF="$1"; ' + rt[rt.index('verdict() {'):]
    def verdict(*lines):
        f = Path(tmp)/'out'; f.write_text('\n'.join(lines + ('PASS | x', 'ALL PASSED')) + '\n', newline='\n'); return bash(code, f).returncode
    E, W = 'EXPECT_ERRORS 500 GET [^ ]+/fhir2/R4/Encounter$ :: refused by OpenMRS', 'SERVERERROR | 500 GET https://h/openmrs/ws/fhir2/R4/Encounter'
    assert verdict() == 0 and verdict(W) == 1 and verdict(E, W, W) == 0
    assert verdict(E, 'SERVERERROR | 502 GET https://h/openmrs/ws/fhir2/R4/Encounter') == 1 and verdict(E, W, 'SERVERERROR | 500 GET https://h/openmrs/ws/rest/v1/visit') == 1
    assert verdict(E, 'PAGEERROR | x') == 1 and verdict('EXPECT_ERRORS anything goes', W) == 1 and verdict('EXPECT_ERRORS anything goes') == 1
print('PASS | runner: an expected error is forgiven only by its own address and number; any other server or page error fails the suite')

# One lock over the whole installation, update and restore (finding 6)
io, bk_, pm_ = ((ROOT/'scripts'/n).read_text().replace('\r', '') for n in ('install-offline.sh', 'backup.sh', 'production-mode.sh'))
assert io.index('flock -n 9 ||') < io.index('export VIPERS_OPS_LOCK_HELD=1') < io.index('bash $S/backup.sh before-update') and 'flock -u 9' not in io + rc
assert all('[ "${VIPERS_OPS_LOCK_HELD:-}" = 1 ] || { exec 9>/run/vipers-ops.lock' in x for x in (bk_, pm_)) and io.index('"$ST/updating"') < io.index('putting version $NEWV')
assert '[ $BR = 2 ] && say' in io and '[[ $BR = [02] ]]' in rc and 'exit $SECOND' in bk_, 'a missing second disk must not stop an update or a recovery'
print('PASS | installation, update and restore hold the maintenance lock from start to end; an interrupted update keeps the version to go back to')

# D03: mount sources are files before the first start (also replacing an empty directory Docker made earlier)
with tempfile.TemporaryDirectory(prefix='vipers-d03-') as tmp:
    d = Path(tmp); (d/'bin').mkdir(); br = d/'branding'
    (d/'bin'/'docker').write_text('#!/bin/bash\ncase "$*" in *bahmni/reports*) printf "openmrs.service.password=default\\nother=1\\n";; '
                                  '*crater-nginx*) printf "server {\\n  access_log /var/log/nginx/access.log;\\n}\\n";; '
                                  '*bahmni/proxy*) cat "$STOCK/proxy.conf";; *bahmni/appointments*) cat "$STOCK/appointment.js";; *"crater-php"*" -l") cat > /dev/null;; *crater-php*) cat "$STOCK/$(basename "${@: -1}")";; *) exit 1;; esac\n', newline='\n')
    stock = d/'stock'; stock.mkdir()
    (stock/'PaymentsController.php').write_text('<?php\nclass P\n{\n        $payment = Payment::createPayment($request);\n        $payment = $payment->updatePayment($request);\n        Payment::deletePayments($request->ids);\n}\n', newline='\n')
    (stock/'InvoicesController.php').write_text('<?php\nclass I\n{\n        $invoice = Invoice::createInvoice($request);\n}\n', newline='\n')
    (stock/'GeneratesPdfTrait.php').write_text('<?php\ntrait T\n{\n        return response()->make($pdf->stream(), 200, [\n}\n', newline='\n')
    (stock/'proxy.conf').write_text('ProxyPass /openmrs http://openmrs:8080/openmrs\nProxyPassReverse /openmrs http://openmrs:8080/openmrs\nProxyPass /grafana ws://grafana:3000/grafana\n', newline='\n')
    Q = '\\"'
    (stock/'appointment.js').write_text(('u=n.format(@MM/DD/YYYY@);s=void 0===l?@m/d/Y@:l;dateFormat:@m/d/Y@,locale:;placeholder:@mm/dd/yyyy@;' + 'x.format(@MM-DD-YYYY@);' * 8).replace('@', Q), newline='\n')
    for q in ('PaymentRequest', 'InvoicesRequest'): (stock/(q + '.php')).write_text('<?php\nclass Q\n{\n}\n', newline='\n')
    (d/'bin'/'docker').chmod(0o755)
    run = lambda: bash('export PATH="$1:$PATH" VIPERS_BRANDING="$2" STOCK="$4"; bash "$3"', d/'bin', br, ROOT/'scripts/stage-mounts.sh', stock)
    tpl, conf = br/'bahmni-reports.properties.template', br/'crater-nginx.conf'
    tpl.mkdir(parents=True); conf.mkdir()                      # what Docker leaves after a start without the files
    r = run(); assert r.returncode == 0, (r.stdout, r.stderr)
    assert tpl.is_file() and 'openmrs.service.password=${REPORTS_SERVICE_PASSWORD}' in tpl.read_text()
    assert conf.is_file() and 'access_log /var/log/nginx/access.log vipers_noquery;' in conf.read_text()
    assert (br/'web-guard'/'bahmni-proxy.conf').read_text() == 'ProxyPass /openmrs http://openmrs:8080/openmrs ttl=3\nProxyPassReverse /openmrs http://openmrs:8080/openmrs\nProxyPass /grafana ws://grafana:3000/grafana\n'
    aj = (br/'web-guard'/'appointment.js').read_text()
    assert 'dd/mm/yyyy' in aj and aj.count('DD-MM-YYYY') == 8 and 'm/d/Y' not in aj.replace('d/m/Y', ''), aj
    pc = (br/'crater-guard'/'PaymentsController.php').read_text()
    assert pc.count('vipersLock($request);') == 3 and 'lockForUpdate' in pc and 'already fully paid' in pc and pc.rstrip().endswith('}'), pc
    assert 'vipersCheck($request);' in (br/'crater-guard'/'InvoicesController.php').read_text()
    assert 'payment_number.unique' in (br/'crater-guard'/'PaymentRequest.php').read_text() and 'invoice_number.unique' in (br/'crater-guard'/'InvoicesRequest.php').read_text()
    good = (stock/'PaymentsController.php').read_text()         # another Crater version: refused, the working guard kept
    (stock/'PaymentsController.php').write_text(good.replace('createPayment', 'storePayment'), newline='\n'); r = run()
    assert r.returncode != 0 and 'no money guard' in r.stdout and (br/'crater-guard'/'PaymentsController.php').read_text() == pc, (r.stdout, r.stderr)
    (stock/'PaymentsController.php').write_text(good, newline='\n')
    tpl.write_text(tpl.read_text() + '# operator edit\n'); r = run()
    assert r.returncode == 0 and '# operator edit' in tpl.read_text(), 'existing file not kept'
    conf.unlink(); conf.mkdir(); (conf/'x').write_text('x'); r = run()
    assert r.returncode != 0 and 'non-empty directory' in r.stdout, (r.stdout, r.stderr)
cfg, vip = (ROOT/'scripts/02-configure.sh').read_text(), (ROOT/'scripts/vipers.sh').read_text()
assert 'stage-mounts.sh' in cfg and 'crater-nginx.conf' in vip and 'bahmni-reports.properties.template' in vip and 'crater-guard/' in vip
print('PASS | billing money guard built from the stock files; an unknown Crater version is refused and the working guard kept')
print('PASS | mount sources staged as files before the first start (empty Docker-made directory replaced, edits kept, wrong type refused); vipers up refuses without them')

# production switch uses the stale-visit start action this OpenMRS version has (acceptance run, 29 Oct)
pm = (ROOT/'scripts/production-mode.sh').read_text()
assert '"action":"STARTTASK"' not in pm and '"action":"SCHEDULETASK"' in pm and 'stale-visit task did not start' in pm
print('PASS | production switch starts the stale-visit task with SCHEDULETASK and verifies it runs')

# Codex production audit 2026-12-10 (P1-03..P1-06, P2-01): structural guarantees that must not regress
rd = lambda n: (ROOT/'scripts'/n).read_text().replace('\r', '')
wipe, ops, prod, rst, bk, daily = rd('demo-wipe.sh'), rd('08-install-ops.sh'), rd('production-mode.sh'), rd('reset-demo.sh'), rd('backup.sh'), rd('12-daily-wipe.sh')
i_lock, i_prof = wipe.index('flock -w'), wipe.index('= public-demo ]')
assert i_lock < i_prof and 'export VIPERS_OPS_LOCK_HELD=1' in wipe[:i_prof], 'wipe must hold the lock before its profile check (P1-04)'
assert 'ST=/opt/vipers/edge/reset-status' in wipe and '$INBOX/status' not in wipe and 'mktemp "$ST/' in wipe, 'status only in the root-owned directory (P1-05)'
assert 'FINAL=failed' in wipe and wipe.index('FINAL=failed') < wipe.index('find "$B/.versions"'), 'failed restore must stop before pruning (P2-01)'
assert 'vipers-wipe.timer ]' not in ops and '= public-demo ]' in ops and 'is-enabled vipers-backup.timer' in ops, 'backup timer from the profile, verified (P1-03)'
assert 'disable --now vipers-expiry.timer vipers-wipe.timer vipers-wipe.path' in prod and 'enable --now vipers-backup.timer' in prod and 'DEMO_RESET_ENABLED=false' in prod, 'production switch: demo schedules off, backups on (P1-03)'
assert 'echo public-demo > "${VIPERS_PROFILE_FILE:-/opt/vipers/profile}"' in daily and '/opt/vipers/edge/reset-status' in daily, 'wipe installer sets the public-demo profile and the status directory'
assert 'RESTORE NOT CONFIRMED' in rst and rst.rstrip().endswith('exit 1; fi'), 'restore must fail when OpenMRS is not ready (P2-01)'
i_pause, i_dump = bk.index('docker pause'), bk.index('dump bahmni-lite-openmrsdb-1 openmrs')
assert i_pause < i_dump and "trap 'resume || exit 1' EXIT" in bk and bk.index('resume || {') > bk.index('tar -czf /b/$v.tgz'), 'writers paused for the whole capture and always resumed (P1-06)'
print('PASS | audit fixes: wipe lock before profile check, root-owned status, failed restore keeps copies, backup timer from profile, production switch, consistent backup')


# Codex production review 2026-12-11
# (1) the wipe installer takes the maintenance lock before it reads or writes the profile
daily = rd('12-daily-wipe.sh')
assert daily.index('flock -w 600 9') < daily.index('= production ]') < daily.index('echo public-demo >'), 'wipe installer: lock, then profile check, then marker'
print('PASS | wipe installer serialised with the production switch (lock before profile check and marker)')

# (2) a container that will not resume fails the backup and stays listed for the retry
fn = bk[bk.index('resume() {'):bk.index('\n}\n', bk.index('resume() {')) + 3]
with tempfile.TemporaryDirectory(prefix='vipers-unpause-') as tmp:
    d = Path(tmp); (d/'bin').mkdir()
    for state, want in (('paused', 1), ('exited', 1), ('restarting', 1), ('', 1), ('running', 0)):
        insp = f'echo {state}' if state else 'exit 1'          # '' = Docker cannot report the state
        (d/'bin'/'docker').write_text(f'#!/bin/bash\ncase "$1" in unpause) exit 1;; inspect) {insp};; esac\n', newline='\n'); (d/'bin'/'docker').chmod(0o755)
        (d/'bin'/'sleep').write_text('#!/bin/bash\nexit 0\n', newline='\n'); (d/'bin'/'sleep').chmod(0o755)
        r = bash('export PATH="$1:$PATH"; ' + fn + '\nPAUSED=" bahmni-lite-openmrs-1"; resume; rc=$?; echo "rc=$rc left=[$PAUSED]"', d/'bin')
        if want:
            assert 'rc=1' in r.stdout and 'left=[ bahmni-lite-openmrs-1]' in r.stdout and 'BACKUP FAILED' in r.stderr, (state, r.stdout, r.stderr)
        else:
            assert 'rc=0 left=[]' in r.stdout, (r.stdout, r.stderr)
assert 'resume || { echo "backup incomplete' in bk, 'the capture step must stop when a resume fails'
print('PASS | backup fails (and keeps the container listed) unless every paused writer is reported running again (paused, exited, restarting, unknown all fail)')

# (3) demo history: only an affirmative public-demo profile; roll-forward elsewhere is a no-op
dh = ROOT/'scripts'/'demo-history.py'
import sys as _sys
with tempfile.TemporaryDirectory(prefix='vipers-history-') as tmp:
    prof = Path(tmp)/'profile'
    env = dict(os.environ, VIPERS_PROFILE_FILE=str(prof), VIPERS_SECRETS=str(Path(tmp)/'none'))
    for content in (None, '', 'production\n', 'demo\n'):
        if content is None:
            prof.unlink(missing_ok=True)
        else:
            prof.write_text(content)
        r = subprocess.run([_sys.executable, '-B', str(dh), 'generate', '--patients', '1'], capture_output=True, text=True, env=env)
        assert r.returncode != 0 and 'refusing' in r.stderr, (content, r.stdout, r.stderr)
    prof.write_text('production\n')
    r = subprocess.run([_sys.executable, '-B', str(dh), 'roll-forward'], capture_output=True, text=True, env=env)
    assert r.returncode == 0 and 'nothing to do' in r.stdout, (r.stdout, r.stderr)
src = dh.read_text()
ml = src[src.index('def maintenance_lock'):src.index('\n\n\n', src.index('def maintenance_lock'))]
assert ml.index('fcntl.flock') < ml.rindex('guard()'), 'profile re-checked after the lock is taken'
assert "if a.action in ('generate', 'billing', 'roll-forward'):" in src and 'maintenance_lock()' in src
print('PASS | demo history refuses without an affirmative public-demo profile, and re-checks it under the maintenance lock')

# (6) roll-forward: each database moves in one transaction with its own anchor; the restore reports a failure
rf = src[src.index('def roll_forward'):src.index('def mark(')]
assert rf.count("'start transaction;'") == 2 and rf.count("'commit;'") == 2 and 'CRATER_MARK' in rf and 'return ok' in rf
assert 'RF=0; python3 "$(dirname "$0")/demo-history.py" roll-forward || RF=1' in rst and '[ "$RF" = 0 ] ||' in rst
print('PASS | roll-forward is per-database transactional with its own anchors, and an incomplete one fails the restore')

# (7) the journey runner counts a suite as passed only on a clean exit that reached its end
jm = rd('journey-multi.sh')
fn = jm[jm.index('suite() {'):jm.index('\n}\n', jm.index('suite() {')) + 3]
with tempfile.TemporaryDirectory(prefix='vipers-suite-') as tmp:
    d = Path(tmp)
    (d/'crash.sh').write_text('echo "PASS | early step | ok"\nexit 3\n', newline='\n')
    (d/'ok.sh').write_text('echo "PASS | step | ok"\necho "RESULTS {}"\n', newline='\n')
    for stub, fails in (('crash.sh', 1), ('ok.sh', 0)):
        r = bash(fn + '\nSUITE_FAILS=0; RT="bash $1"; suite stub x.js; echo "SUITE_FAILS=$SUITE_FAILS"', d/stub)
        assert f'SUITE_FAILS={fails}' in r.stdout, (stub, r.stdout, r.stderr)
print('PASS | journey suite with one PASS that then crashes counts as failed; a clean complete run passes')

# (8) generator: rate limits, dropped sync events and repeat prescriptions
import importlib.util, types, http.client as _hc
from datetime import datetime
_real_conn = _hc.HTTPSConnection
spec = importlib.util.spec_from_file_location('demohistory', dh)
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
slept = []
m.time = types.SimpleNamespace(time=__import__('time').time, sleep=slept.append, strftime=__import__('time').strftime)
class Resp:
    def __init__(s, st, body=b'{"ok":1}', hdr=()): s.status, s.body, s.hdr = st, body, list(hdr)
    def read(s): return s.body
    def getheaders(s): return s.hdr
    def getheader(s, k, d=None): return dict(s.hdr).get(k, d)
seq = [Resp(429, b'{"message":"Too Many Attempts."}', [('Retry-After', '7')]), Resp(429, b'{}'), Resp(200)]
class Conn:
    def __init__(s, *a, **k): pass
    def request(s, *a, **k): pass
    def getresponse(s): return seq.pop(0)
m.http.client.HTTPSConnection = Conn
assert m.Http(('x', 1), gap=0.4).call('GET', '/api/v1/next-number?key=invoice') == {'ok': 1} and not seq and [x for x in slept if x >= 1] == [8, 30] and any(0.3 < x < 0.5 for x in slept), slept
seq[:] = [Resp(429)] * 11
try:
    m.Http(('x', 1)).call('GET', '/a'); raise AssertionError('endless 429 must give up')
except RuntimeError as e:
    assert 'HTTP 429' in str(e)
class FakeDb:
    def __init__(s): s.sql = []
    def run(s, db, sql):
        s.sql.append((db, sql))
        return [['ABC1', 'Lydia  Bwire', '0700015811'], ['ABC2', "Ann  O'Neil", None]] if db == 'openmrs' else []
    def one(s, db, sql): return '13'
b = m.Billing.__new__(m.Billing); b.db = FakeDb()
b.backfill({'ABC1', 'ABC2'})
ins = [x for d, x in b.db.sql if d == 'crater'][0]
assert ins.count('insert into customers') == 2 and "'SystemManaged'" in ins and 'where not exists' in ins and "'Ann  O''Neil'" in ins and ', null, ' in ins, ins
g = m.Gen.__new__(m.Gen); g.db = FakeDb(); calls = []
g.om = types.SimpleNamespace(call=lambda *a: calls.append(a) or {})
g.ref = {'drug': {m.DRUG[k][0]: f'uuid-{k}' for k in m.DRUG}, 'dx': {}}
v = {'kind': 'htn', 'dx': [], 'labs': [], 'rx': [{'k': 'amlo', 'dose': 1, 'freq': 1, 'days': 30}], 'fever': False, 'bp': 'high', 'adm': None}
g.consult('pat-1', 'visit-1', v, datetime(2026, 11, 20, 10, 0), 50)
stop = [x for d, x in g.db.sql if 'date_stopped' in x]
assert stop and "'2026-11-20 09:59:59'" in stop[0] and "'uuid-amlo'" in stop[0] and "p.uuid='pat-1'" in stop[0] and calls, (stop, calls)
assert g.db.sql.index(('openmrs', stop[0])) == 0 and calls[-1][1].endswith('EncounterBundle')
_hc.HTTPSConnection = _real_conn
print('PASS | generator waits out rate limits, re-adds customers the sync dropped, and ends a running course before re-prescribing')

# Codex hospital review 2026-12-11 (HOSPITAL-SYSTEM-REVIEW-af440fa.md): structural guarantees that must not regress
cl, bk, ex, pm2, br = rd('cleanup-test-data.sh'), rd('backup.sh'), rd('09-expiry.sh'), rd('production-mode.sh'), rd('07-branding.sh')
assert cl.index('flock -w') < cl.index('= public-demo ]') < cl.index('source /opt/vipers/secrets/vipers.env') and 'is-tenant' in cl, \
    'test cleanup: lock, then public-demo profile, before any record is touched'
assert "[ \"$(docker inspect -f '{{.State.Status}}' \"$c\" 2>/dev/null)\" = running ] || continue" not in bk and 'state of $c is' in bk \
    and bk.index('BACKUP ABORTED') < bk.index('dump bahmni-lite-openmrsdb-1 openmrs'), 'backup: unknown writer state aborts before capture'
run = ex[ex.index("<<'RUN'"):ex.index('\nRUN\n')]
assert 'ExecStart=/bin/bash /opt/vipers/scripts/vipers-expiry-run.sh' in ex and run.index('flock -w') < run.rindex('= production ]') < run.index('shutdown -h'), \
    'expiry: re-checks production under the lock right before the power-off'
assert pm2.index('systemctl stop vipers-expiry.service') < pm2.index('# 2. retire') and 'shutdown -c' in pm2, 'production switch stops a running expiry and cancels its power-off'
assert br.count('if $adt != "" then .adt = ($adt | fromjson) else . end') == 2 and 'docker restart bahmni-lite-bahmni-config-1' in br and 'VIPERS overlay not applied' in br, \
    'branding keeps the In-Patient tile, restarts bahmni-config and verifies the overlay is live'
print('PASS | hospital review fixes: cleanup demo-only, backup aborts on unknown writer state, expiry rechecks production, tile kept, overlay verified')
