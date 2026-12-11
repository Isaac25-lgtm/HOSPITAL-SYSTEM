#!/bin/bash
# Shared public demo: put the clean demo back and remove everything that could keep visitors' data for more than a day.
# Runs every night at 03:00 EAT (vipers-wipe.timer) and when a visitor presses "Reset demo" (vipers-wipe.path sees the
# request file the add-on writes into its inbox /opt/vipers/edge/requests). Installed by 12-daily-wipe.sh.
#   1. restore the "baseline" backup (made-up demo patients, price list) over the databases and uploaded files
#   2. restart the MySQL binary logs (max 1 day), empty the log files inside OpenMRS and the web proxy and every
#      container's output log, keep one day of system journal, delete every backup except the baseline,
#      delete test screenshots, restart the AI service (it keeps recent answers in memory)
# Safety: the maintenance lock is held from before the profile check until the last deletion (no production switch,
# backup or guard run can interleave); the add-on may only write to its inbox, while the status it reads is published
# by root in a root-owned directory (mounted read-only into the add-on); a failed restore is reported as failed and
# keeps every recovery copy.
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || { [ "$(uname -s)" = Linux ] || exit 1; }
set -uo pipefail
exec 9>"${VIPERS_OPS_LOCK:-/run/vipers-ops.lock}"
flock -w 900 9 || { echo "$(date '+%F %T') another maintenance job is running: wipe skipped"; exit 1; }
export VIPERS_OPS_LOCK_HELD=1           # reset-demo.sh runs under this lock instead of taking (and releasing) its own
[ -f /opt/vipers/tenant/is-tenant ] && { echo "refusing: this is a hospital's trial server"; exit 1; }
[ "$(cat "${VIPERS_PROFILE_FILE:-/opt/vipers/profile}" 2>/dev/null)" = public-demo ] || { echo "refusing: not a public demo server (profile)"; exit 1; }

INBOX=/opt/vipers/edge/requests          # written by the add-on (uid 1000): only ever read or unlinked here
ST=/opt/vipers/edge/reset-status         # root-owned, read-only for the add-on
install -d -m 755 -o root -g root "$ST"
LAST=$(jq -r '.lastReset // empty' "$ST/status.json" 2>/dev/null || true)
B=/opt/vipers/backups
# restore points visitors can choose: "history" = baseline (also every night), "empty" = baseline-empty, when present
STARTS='"history"'; [ -L "$B/baseline-empty.current" ] && STARTS='"history","empty"'
status() {   # status STATE LAST-RESET: atomic publish (temporary file in the same root-owned directory, then rename)
  local t; t=$(mktemp "$ST/.status.XXXXXX") || return 1
  printf '{"state":"%s","lastReset":"%s","nightly":"03:00","starts":[%s]}\n' "$1" "$2" "$STARTS" > "$t" && chmod 644 "$t" && mv -f "$t" "$ST/status.json"
}
WHY=nightly; NAME=baseline
if [ -e "$INBOX/reset" ] || [ -L "$INBOX/reset" ]; then
  WHY=visitor
  # the visitor's choice: a regular file only (never follow a link from the web-facing container), at most 512 bytes
  if [ -f "$INBOX/reset" ] && [ ! -L "$INBOX/reset" ] && head -c 512 "$INBOX/reset" | grep -q '"start":"empty"' && [ -L "$B/baseline-empty.current" ]; then
    NAME=baseline-empty; WHY="visitor, empty start"
  fi
fi
rm -f -- "$INBOX/reset" "$INBOX/reset.tmp"   # consume the request (unlink only: never follows links in the inbox)
status running "$LAST"
FINAL=idle
trap 'status "$FINAL" "$LAST"' EXIT

echo "$(date '+%F %T') demo wipe ($WHY): restoring $NAME"
if ! bash /opt/vipers/scripts/reset-demo.sh "$NAME"; then
  FINAL=failed
  echo "$(date '+%F %T') RESTORE FAILED or OpenMRS not ready: recovery copies and logs kept for investigation"
  exit 1
fi
LAST=$(date -Iseconds)

source /opt/vipers/secrets/vipers.env
# MySQL 8 binary logs record every database change (kept 30 days by default; no replication uses them here):
# start them afresh and keep at most one day. SET PERSIST survives restarts and restores (it lives in mysqld-auto.cnf).
for db in openmrsdb reportsdb; do
  docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" "bahmni-lite-$db-1" mysql -uroot -e \
    "SET PERSIST binlog_expire_logs_seconds=86400; RESET MASTER;" 2>&1 | grep -v -i warning || true
done
# log files kept inside containers: OpenMRS (Tomcat request log, application log) and the Apache proxy's request log
docker exec bahmni-lite-openmrs-1 sh -c 'find /usr/local/tomcat/logs -type f -mtime +0 -delete
  for f in /usr/local/tomcat/logs/* /openmrs/data/openmrs*.log*; do [ -f "$f" ] && : > "$f"; done' 2>/dev/null || true
docker exec bahmni-lite-proxy-1 sh -c 'for f in /usr/local/apache2/logs/*_log /usr/local/apache2/logs/*.log; do [ -f "$f" ] && : > "$f"; done' 2>/dev/null || true
# container logs: every service's output (page requests, addresses, error traces). json-file logs can be emptied in place.
for f in /var/lib/docker/containers/*/*-json.log; do : > "$f"; done
rm -f /var/lib/docker/containers/*/*-json.log.[0-9]*
# system journal: one day
journalctl --rotate >/dev/null 2>&1; journalctl --vacuum-time=1d >/dev/null 2>&1
# backups: only the restore points (made-up data). Never touch them, and stop if the baseline pointer is missing.
KEEPV=$(readlink -f "$B/baseline.current" 2>/dev/null || true)
KEEPE=$(readlink -f "$B/baseline-empty.current" 2>/dev/null || echo "$KEEPV")
if [ -n "$KEEPV" ] && [ -d "$KEEPV" ]; then
  find "$B" -mindepth 1 -maxdepth 1 ! -name baseline.current ! -name baseline-empty.current ! -name baseline ! -name .versions -exec rm -rf {} +
  find "$B/.versions" -mindepth 1 -maxdepth 1 ! -path "$KEEPV" ! -path "$KEEPE" -exec rm -rf {} +
else
  echo "WARNING: baseline backup pointer missing - other backups left in place"
fi
# test output (screenshots, results), other ops logs
rm -rf /opt/vipers/tests/out/* 2>/dev/null
find /var/log -maxdepth 1 -name 'vipers-*' ! -name 'vipers-wipe.log' -type f -exec truncate -s 0 {} +
find /var/log -maxdepth 1 -name 'vipers-*.gz' -delete
# Biostatistics: recalculate now from the restored data (not at the next 10-minute run)
systemctl start vipers-stats.service >/dev/null 2>&1 || echo "WARNING: Biostatistics figures not refreshed (vipers-stats.service)"
# Ask Vipers AI keeps recent answers and rate counters in memory
(cd /opt/vipers/bahmni-docker/bahmni-lite && vipers dc restart vipers-addons >/dev/null 2>&1)
# this log holds only times and outcomes; keep it short
[ -f /var/log/vipers-wipe.log ] && tail -n 200 /var/log/vipers-wipe.log > /var/log/vipers-wipe.log.tmp && cat /var/log/vipers-wipe.log.tmp > /var/log/vipers-wipe.log && rm -f /var/log/vipers-wipe.log.tmp
echo "$(date '+%F %T') demo wipe ($WHY): done"
