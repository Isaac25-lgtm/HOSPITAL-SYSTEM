#!/bin/bash
# Biostatistics: install the job that turns the clinical and billing databases into daily totals for the
# Biostatistics page (scripts/stats-build.py -> /opt/vipers/edge/stats/stats.json, read-only in the add-on),
# check every 20 seconds and rebuild when the records changed (live), and build the first file now. Idempotent; for every server type (demo, trial, hospital).
# The page itself is part of the add-on (edge/addons/public/stats); who may open it is the role privilege
# app:vipers-biostatistics (05-demo-accounts.sh gives it to the Doctor and Demo Admin roles).
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || source /tmp/00-guard.sh
set -euo pipefail
S=/opt/vipers/scripts
[ -f "$S/stats-build.py" ] || { echo "ABORT: $S/stats-build.py missing (run 08-install-ops.sh with the current kit first)"; exit 1; }
command -v python3 >/dev/null || { echo "ABORT: python3 is not installed"; exit 1; }
sed -i 's/\r$//' "$S/stats-build.py"
install -d -m 755 -o root -g root /opt/vipers/edge/stats

cat > /etc/systemd/system/vipers-stats.service <<'EOF'
[Unit]
Description=VIPERS HOSPITAL Biostatistics: daily totals from the clinical and billing databases
After=docker.service
[Service]
Type=oneshot
Nice=10
ExecStart=/usr/bin/python3 /opt/vipers/scripts/stats-build.py --if-changed
# (every 20 s: logs only when it rebuilds, not each check)
LogLevelMax=notice
EOF
cat > /etc/systemd/system/vipers-stats.timer <<'EOF'
[Unit]
Description=Keep VIPERS Biostatistics live: check every 20 seconds, rebuild when the records changed
[Timer]
OnBootSec=1min
OnUnitActiveSec=20s
AccuracySec=1s
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now vipers-stats.timer >/dev/null
systemctl start vipers-stats.service
systemctl is-active --quiet vipers-stats.timer || { echo "ABORT: vipers-stats.timer is not active"; exit 1; }
F=/opt/vipers/edge/stats/stats.json
[ -s "$F" ] && python3 -c "import json,sys; d=json.load(open('$F')); sys.exit(0 if d.get('days') and d.get('d') else 1)" \
  || { echo "ABORT: $F missing or incomplete"; exit 1; }
# the add-on must see the file (mounted read-only by docker-compose.edge.yml; recreate it if the mount is new)
C=$(docker ps --format '{{.Names}}' | grep -m1 'vipers-addons' || true)
if [ -n "$C" ] && ! docker exec "$C" test -r /stats/stats.json; then
  (cd /opt/vipers/bahmni-docker/bahmni-lite && vipers dc up -d vipers-addons >/dev/null 2>&1)
  sleep 3
  docker exec "$(docker ps --format '{{.Names}}' | grep -m1 'vipers-addons')" test -r /stats/stats.json || { echo "ABORT: the add-on cannot read /stats/stats.json"; exit 1; }
fi
echo "Biostatistics ready: live, checked every 20 seconds (vipers-stats.timer); $(python3 -c "import json; d=json.load(open('$F')); print(d['days'], 'days,', sum(d['d']['visits']), 'outpatient visits')")"
