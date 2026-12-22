#!/bin/bash
# Install VIPERS operational scripts + systemd timers (guard every 15 min, nightly backup).
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || source /tmp/00-guard.sh
set -e
mkdir -p /opt/vipers/scripts
[ ! -f /tmp/scripts.tgz ] || tar -xzf /tmp/scripts.tgz -C /opt/vipers/scripts
find /opt/vipers/scripts -maxdepth 1 -type f \( -name '*.sh' -o -name '*.php' -o -name '*.py' -o -name '*.yml' \) -exec sed -i -e 's/\r$//' -e '1s/^\xEF\xBB\xBF//' {} +
chmod 750 /opt/vipers/scripts/*.sh
install -m 755 /opt/vipers/scripts/vipers.sh /usr/local/bin/vipers

cat > /etc/systemd/system/vipers-guard.service <<'EOF'
[Unit]
Description=VIPERS HOSPITAL demo guard (self-heal accounts, restart services, DNS switch)
After=docker.service
[Service]
Type=oneshot
ExecStart=/bin/bash /opt/vipers/scripts/guard.sh
EOF
cat > /etc/systemd/system/vipers-guard.timer <<'EOF'
[Unit]
Description=Run VIPERS guard every 15 minutes
[Timer]
OnBootSec=8min
OnUnitActiveSec=15min
[Install]
WantedBy=timers.target
EOF
cat > /etc/systemd/system/vipers-backup.service <<'EOF'
[Unit]
Description=VIPERS HOSPITAL nightly backup (keeps 3)
[Service]
Type=oneshot
Environment=VIPERS_EXPECTED_HOST=%H
ExecStart=/bin/bash -c '/opt/vipers/scripts/backup.sh nightly-$(date +%%a) >/var/log/vipers-backup.log 2>&1'
EOF
cat > /etc/systemd/system/vipers-backup.timer <<'EOF'
[Unit]
Description=Nightly VIPERS backup at 02:30 EAT
[Timer]
OnCalendar=*-*-* 02:30:00 Africa/Kampala
Persistent=true
[Install]
WantedBy=timers.target
EOF
cat > /etc/systemd/system/vipers-settle.service <<'EOF2'
[Unit]
Description=VIPERS HOSPITAL: services find each other again after one was restarted
After=docker.service
[Service]
Type=oneshot
ExecStart=/bin/bash /opt/vipers/scripts/settle.sh
EOF2
cat > /etc/systemd/system/vipers-settle.timer <<'EOF2'
[Unit]
Description=Run VIPERS settle every 2 minutes
[Timer]
OnBootSec=2min
OnUnitActiveSec=2min
[Install]
WantedBy=timers.target
EOF2
# docker must start on boot; containers use restart policies
systemctl enable docker >/dev/null
systemctl daemon-reload
systemctl enable --now vipers-guard.timer vipers-settle.timer
# Nightly backup from the server's profile (/opt/vipers/profile), never from which files happen to exist: only the shared
# public demo ("public-demo", set by 12-daily-wipe.sh) keeps no backups of visitors' data; every other server - and every
# production (hospital) server - takes them. The result is verified.
if [ "$(cat /opt/vipers/profile 2>/dev/null)" = public-demo ]; then
  systemctl disable --now vipers-backup.timer 2>/dev/null || true
  [ "$(systemctl is-enabled vipers-backup.timer 2>/dev/null)" != enabled ] || { echo "nightly backup still enabled on the public demo"; exit 1; }
else
  systemctl enable --now vipers-backup.timer
  [ "$(systemctl is-enabled vipers-backup.timer)" = enabled ] && systemctl is-active --quiet vipers-backup.timer || { echo "nightly backup timer not active"; exit 1; }
fi
cat > /etc/logrotate.d/vipers <<'EOF'
/var/log/vipers-*.log { weekly rotate 4 compress missingok notifempty }
EOF
systemctl list-timers --all | grep vipers
