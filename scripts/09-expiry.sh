#!/bin/bash
# One-time end of the 10-day demo: final backup, then power off the VM (stops compute charges and public access).
#   EXPIRY="2026-11-08 08:47" bash 09-expiry.sh        # install / move the timer (time is Africa/Kampala)
#   systemctl disable --now vipers-expiry.timer         # cancel (extend the demo)
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || source /tmp/00-guard.sh
# maintenance lock FIRST, profile check SECOND: a job queued behind the production switch must see the marker it wrote
# (a caller that already holds the lock, e.g. the guard, exports VIPERS_OPS_LOCK_HELD=1)
[ "${VIPERS_OPS_LOCK_HELD:-}" = 1 ] || { exec 9>"${VIPERS_OPS_LOCK:-/run/vipers-ops.lock}"; flock -w 600 9 || { echo "another maintenance job is running"; exit 1; }; export VIPERS_OPS_LOCK_HELD=1; }
# a server switched to production mode (scripts/production-mode.sh) never runs demo tooling
[ "$(cat "${VIPERS_PROFILE_FILE:-/opt/vipers/profile}" 2>/dev/null)" = production ] && { echo "refusing: production server (no demo accounts, demo reset or demo expiry)"; exit 1; }
set -e
EXPIRY="${EXPIRY:?set EXPIRY=\"YYYY-MM-DD HH:MM\" (Africa/Kampala)}"
cat > /etc/systemd/system/vipers-expiry.service <<'EOF'
[Unit]
Description=VIPERS HOSPITAL demo expiry: final backup, then power off
[Service]
Type=oneshot
Environment=VIPERS_EXPECTED_HOST=%H
ExecStart=/bin/bash /opt/vipers/scripts/vipers-expiry-run.sh
EOF
# The expiry action re-checks the profile when it runs, under the maintenance lock, right before it schedules the
# power-off. A demo switched to production meanwhile (production-mode.sh holds the same lock, writes the marker, then
# stops this service and cancels a power-off already scheduled) never shuts down (Codex hospital review 2026-12-11).
install -d -m 755 /opt/vipers/scripts
cat > /opt/vipers/scripts/vipers-expiry-run.sh <<'RUN'
#!/bin/bash
P=${VIPERS_PROFILE_FILE:-/opt/vipers/profile}
[ "$(cat "$P" 2>/dev/null)" = production ] && { echo "$(date '+%F %T') production server: demo expiry skipped"; exit 0; }
/opt/vipers/scripts/backup.sh "final-$(date +%Y%m%d)" >/var/log/vipers-expiry.log 2>&1   # takes the lock itself
exec 9>"${VIPERS_OPS_LOCK:-/run/vipers-ops.lock}"
flock -w 900 9 || { echo "$(date '+%F %T') maintenance lock busy: power-off not scheduled" >>/var/log/vipers-expiry.log; exit 1; }
[ "$(cat "$P" 2>/dev/null)" = production ] && { echo "$(date '+%F %T') switched to production: power-off cancelled" >>/var/log/vipers-expiry.log; exit 0; }
/usr/sbin/shutdown -h +1 "VIPERS demo period ended"
RUN
chmod 755 /opt/vipers/scripts/vipers-expiry-run.sh
cat > /etc/systemd/system/vipers-expiry.timer <<EOF
[Unit]
Description=VIPERS HOSPITAL demo expiry at $EXPIRY EAT
[Timer]
OnCalendar=$EXPIRY:00 Africa/Kampala
Persistent=false
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now vipers-expiry.timer
systemctl list-timers vipers-expiry.timer --all | head -2
