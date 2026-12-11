#!/bin/bash
# Shared public demo only: let visitors reset the demo themselves ("Reset demo" button, at most once per
# DEMO_RESET_COOLDOWN_MINUTES, default 30) back to the baseline (the demo hospital and its fictional history), and keep
# no backups of visitors' data. Nothing is erased on a schedule: the owner removed the nightly 03:00 wipe on
# 11 Dec 2026 - visitors' entries stay until someone presses Reset demo (and the history's dates move forward then).
# Needs the clean "baseline" backup (seed the demo, then backup.sh baseline). Run after 03-edge.sh and 08-install-ops.sh.
# Marks the server profile "public-demo" (/opt/vipers/profile): the wipe runs only there, and 08-install-ops.sh turns the
# nightly backup off only there. NEVER on a hospital's server: production-mode.sh switches all of this off for good.
# Undo: systemctl disable --now vipers-wipe.path; set DEMO_RESET_ENABLED=false in edge.env;
#       rm /opt/vipers/profile; systemctl enable --now vipers-backup.timer
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || source /tmp/00-guard.sh
set -e
[ -f /opt/vipers/tenant/is-tenant ] && { echo "refusing: hospital trial server"; exit 1; }
# maintenance lock FIRST, profile check SECOND, and the lock is held until the profile, timers and add-on setting are all
# written: an installer queued behind the production switch must see the marker it wrote and refuse, and the switch can
# never run in the middle of this installation (Codex review 2026-12-11)
[ "${VIPERS_OPS_LOCK_HELD:-}" = 1 ] || { exec 9>"${VIPERS_OPS_LOCK:-/run/vipers-ops.lock}"; flock -w 600 9 || { echo "another maintenance job is running"; exit 1; }; export VIPERS_OPS_LOCK_HELD=1; }
[ "$(cat "${VIPERS_PROFILE_FILE:-/opt/vipers/profile}" 2>/dev/null)" = production ] && { echo "refusing: production server"; exit 1; }
[ -L /opt/vipers/backups/baseline.current ] || { echo "ABORT: no baseline backup - seed the demo, then run backup.sh baseline"; exit 1; }

echo public-demo > "${VIPERS_PROFILE_FILE:-/opt/vipers/profile}"; chmod 644 "${VIPERS_PROFILE_FILE:-/opt/vipers/profile}"
install -m 750 "$(dirname "$0")/demo-wipe.sh" /opt/vipers/scripts/demo-wipe.sh
sed -i 's/\r$//' /opt/vipers/scripts/demo-wipe.sh
# inbox: the add-on may only drop a request here; status: published by root, read-only for the add-on
install -d -m 750 -o 1000 -g 1000 /opt/vipers/edge/requests
install -d -m 755 -o root -g root /opt/vipers/edge/reset-status
rm -f /opt/vipers/edge/requests/status.json /opt/vipers/edge/requests/status.json.tmp   # (older layout kept it in the inbox)
[ -f /opt/vipers/edge/reset-status/status.json ] || { printf '{"state":"idle","lastReset":""}\n' > /opt/vipers/edge/reset-status/status.json; chmod 644 /opt/vipers/edge/reset-status/status.json; }
# an older installation wrote "nightly":"03:00" into the status; drop it (there is no nightly erase any more)
if grep -q '"nightly"' /opt/vipers/edge/reset-status/status.json 2>/dev/null; then
  jq -c 'del(.nightly)' /opt/vipers/edge/reset-status/status.json > /opt/vipers/edge/reset-status/status.json.tmp \
    && chmod 644 /opt/vipers/edge/reset-status/status.json.tmp \
    && mv -f /opt/vipers/edge/reset-status/status.json.tmp /opt/vipers/edge/reset-status/status.json
fi

cat > /etc/systemd/system/vipers-wipe.service <<'EOF'
[Unit]
Description=VIPERS HOSPITAL shared demo wipe (restore the clean demo, clear logs)
After=docker.service
[Service]
Type=oneshot
Environment=VIPERS_EXPECTED_HOST=%H
ExecStart=/bin/bash -c '/opt/vipers/scripts/demo-wipe.sh >>/var/log/vipers-wipe.log 2>&1'
TimeoutStartSec=45min
EOF
# no nightly timer (owner decision 11 Dec 2026); remove one left by an earlier installation
systemctl disable --now vipers-wipe.timer >/dev/null 2>&1 || true
rm -f /etc/systemd/system/vipers-wipe.timer
cat > /etc/systemd/system/vipers-wipe.path <<'EOF'
[Unit]
Description=Reset the VIPERS shared demo when a visitor asks for it
[Path]
PathExists=/opt/vipers/edge/requests/reset
Unit=vipers-wipe.service
[Install]
WantedBy=paths.target
EOF
systemctl daemon-reload
systemctl enable --now vipers-wipe.path
systemctl disable --now vipers-backup.timer 2>/dev/null || true      # (08-install-ops.sh decides the same from the profile)

# the Reset demo button (add-on) is switched on in edge.env; 03-edge.sh keeps DEMO_* settings when it regenerates it
E=/opt/vipers/edge/edge.env
if grep -q '^DEMO_RESET_ENABLED=' "$E"; then sed -i 's/^DEMO_RESET_ENABLED=.*/DEMO_RESET_ENABLED=true/' "$E"; else echo DEMO_RESET_ENABLED=true >> "$E"; fi
(cd /opt/vipers/bahmni-docker/bahmni-lite && vipers dc up -d --force-recreate vipers-addons >/dev/null 2>&1)
systemctl list-timers --all | grep -E 'vipers-(wipe|backup|guard)' || true
systemctl is-active vipers-wipe.path
