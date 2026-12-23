#!/bin/bash
# Backup the demo databases + uploaded documents.  backup.sh [name]   (default name: timestamp)
# Immutable generations live in .versions/; <name>.current is an atomic pointer.
# Existing backups remain intact. Restore requires a complete checksummed inventory.
# NOTE: backups live on the server's own disk; copy them off the server for disaster recovery.
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || { [ "$(uname -s)" = Linux ] || exit 1; }
set -euo pipefail
# (a caller that already holds the lock - an update or a restore - exports VIPERS_OPS_LOCK_HELD=1)
[ "${VIPERS_OPS_LOCK_HELD:-}" = 1 ] || { exec 9>/run/vipers-ops.lock; flock -w 600 9 || { echo "another maintenance job is running"; exit 1; }; }
source /opt/vipers/secrets/vipers.env
NAME="${1:-$(date +%Y%m%d-%H%M)}"
[[ "$NAME" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'invalid backup name'; exit 1; }
B=/opt/vipers/backups; D=$B/$NAME.current
mkdir -p "$B/.versions"
W=$(mktemp -d "$B/.versions/$NAME-XXXXXXXX")
trap 'echo "backup incomplete: $W" >&2' ERR
source "$(dirname "$0")/backup-verify.sh"
mkdir -p $B; chmod 700 $B
# need at least twice the size of the newest backup (or 2 GB) free
LAST=1000
for current in "$B"/*.current; do
  if [[ -L "$current" && -d "$current" ]]; then
    size=$(du -smL "$current" | cut -f1)
    [[ "$size" -le "$LAST" ]] || LAST=$size
  fi
done
FREE=$(df -Pm $B | awk 'NR==2{print $4}')
[ "$FREE" -gt $(( LAST * 2 > 2000 ? LAST * 2 : 2000 )) ] || { echo "ABORT: only ${FREE} MB free"; exit 1; }
chmod 700 "$W"
# One recoverable moment: every application container that writes clinical, billing, sync or document data is paused
# (frozen, not stopped) while the three databases and the document volumes are captured, so a visit, its bill, the
# sync position and an upload can never come from different moments. The databases stay up for the dumps; requests
# made meanwhile simply wait (well under a minute). The containers are always resumed, also when a step fails.
WRITERS="openmrs crater-php crater-atomfeed patient-documents"
PAUSED=""
# resume every paused container and require Docker to report it RUNNING again. Anything else - still paused, stopped,
# restarting, or a state Docker cannot report - keeps the container on the list (retried, then reported) and fails the
# backup: a backup is never published unless staff can work again (Codex review 2026-12-11, and its recheck)
resume() {
  local c left="" try state
  for c in $PAUSED; do
    for try in 1 2 3; do
      docker unpause "$c" >/dev/null 2>&1
      state=$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null) || state=unknown
      [ "$state" = running ] && break
      sleep 2
    done
    [ "$state" = running ] || left="$left $c(${state:-unknown})"
  done
  PAUSED=$(echo "$left" | sed 's/([^)]*)//g')
  [ -z "$left" ] || { echo "BACKUP FAILED: not running after 3 attempts:$left - check with: docker ps -a" >&2; return 1; }
}
trap 'resume || exit 1' EXIT
trap 'resume; echo "backup incomplete: $W" >&2' ERR
# Before capture, every writer's state must be KNOWN: running (pause it), or confirmed not running (exited, created,
# dead, or absent from Docker's own list). A state Docker cannot report, or one that can start writing on its own
# (restarting, already paused by someone else), aborts before anything is dumped: the writers paused so far are resumed
# and the previous backup stays current (Codex hospital review 2026-12-11).
state_of() {
  local st names
  st=$(docker inspect -f '{{.State.Status}}' "$1" 2>/dev/null) && { echo "$st"; return 0; }
  names=$(docker ps -a --format '{{.Names}}' 2>/dev/null) || return 1   # Docker itself did not answer: unknown
  grep -qx -- "$1" <<<"$names" && return 1                                # listed but not inspectable: unknown
  echo absent
}
for s in $WRITERS; do
  c=bahmni-lite-$s-1; st=""
  for try in 1 2 3; do st=$(state_of "$c") && break; st=""; sleep 2; done
  case "$st" in
    running)
      PAUSED="$PAUSED $c"; docker pause "$c" >/dev/null
      [ "$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null)" = paused ] || { echo "BACKUP ABORTED: $c did not pause - nothing captured" >&2; exit 1; } ;;
    exited|created|dead|absent) echo "note: $c is $st (not writing) - not paused" ;;
    *) echo "BACKUP ABORTED: state of $c is ${st:-unknown} - nothing captured, previous backup kept" >&2; exit 1 ;;
  esac
done
dump() { docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" "$1" mysqldump -uroot --single-transaction --routines --triggers "$2" | gzip > "$W/$2.sql.gz"; }
dump bahmni-lite-openmrsdb-1 openmrs
docker exec -e MYSQL_PWD="$CRATER_DB_PASSWORD" bahmni-lite-craterdb-1 mysqldump -ucrater --single-transaction --no-tablespaces crater | gzip > "$W/crater.sql.gz"
# (the atomfeed database's root user uses MYSQL_ROOT_PASSWORD, not CRATER_ATOMFEED_DB_ROOT_PASSWORD - checked on the server)
docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" bahmni-lite-crater-atomfeed-db-1 mysqldump -uroot --single-transaction crater_atomfeed | gzip > "$W/crater_atomfeed.sql.gz"
VOLS="bahmni-document-images bahmni-patient-images bahmni-lab-results bahmni-uploaded-files crater-app-data bahmni-clinical-forms"
for v in bahmni-forms; do docker volume inspect bahmni-lite_$v >/dev/null 2>&1 && VOLS="$VOLS $v"; done
for v in $VOLS; do docker run --rm -v bahmni-lite_$v:/v:ro -v "$W":/b alpine:3 tar -czf /b/$v.tgz -C /v .; done
resume || { echo "backup incomplete: $W" >&2; exit 1; }
echo "captured one consistent moment ($(date '+%F %T'))"
# verify every part, then publish
for f in "$W"/*.sql.gz; do gzip -t "$f"; [ "$(gunzip -c "$f" | head -c 100 | wc -c)" -gt 0 ]; done
for f in "$W"/*.tgz; do tar -tzf "$f" >/dev/null; done
(cd "$W" && printf '%s\n' *.sql.gz *.tgz CONTENTS > CONTENTS && sha256sum -- *.sql.gz *.tgz CONTENTS > MANIFEST)
verify_backup "$W"
sync -f "$W"
# Immutable generation, atomically replace only the pointer. Legacy directories remain intact.
LINK="$B/.$NAME-link-$$"
ln -s ".versions/$(basename "$W")" "$LINK"
mv -Tf "$LINK" "$D"
sync -f "$B"
find $B -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{8}-[0-9]{4}' -mtime +14 -exec rm -rf {} +
# dated (default-named) pointers expire after 14 days too; named ones (baseline, nightly-*, final) are kept
find $B -maxdepth 1 -type l -regextype posix-extended -regex '.*/[0-9]{8}-[0-9]{4}\.current' -mtime +14 -delete
# optional off-site copy (set BACKUP_BUCKET=gs://... in /opt/vipers/secrets/backup.env; needs storage permission)
BACKUP_BUCKET=$( (grep -s '^BACKUP_BUCKET=gs://' /opt/vipers/secrets/backup.env || true) | tail -1 | cut -d= -f2-)
if [ -n "$BACKUP_BUCKET" ]; then
  gcloud storage cp -r "$W" "$BACKUP_BUCKET/$(hostname)/" >/dev/null && echo "off-site copy: $BACKUP_BUCKET/$(hostname)/$(basename "$W")" \
    || { echo "OFF-SITE COPY FAILED (local backup is complete)"; exit 2; }
fi
# second copy on another disk or network folder (backup-copy.sh setup)
SECOND=0; if grep -qs '^BACKUP_DIR=' /opt/vipers/secrets/backup.env; then bash "$(dirname "$0")/backup-copy.sh" copy "$W" || SECOND=2; fi
# Prune old immutable generations only when no current pointer references them.
while IFS= read -r -d '' old; do
  used=0
  for current in "$B"/*.current; do [[ ! -L "$current" || "$(readlink -f "$current")" != "$old" ]] || used=1; done
  [[ "$used" = 1 ]] || rm -rf -- "$old"
done < <(find "$B/.versions" -mindepth 1 -maxdepth 1 -type d -mtime +14 -print0)
ls -la "$W"
echo "backup '$NAME' complete"
exit $SECOND
