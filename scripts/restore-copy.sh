#!/bin/bash
# Bring a hospital back from its second copy, on a freshly installed server (or on the same one after a disaster).
#   restore-copy.sh check   /mnt/backup/vipers-....backup      only checks that the copy can be opened and is complete
#   restore-copy.sh restore /mnt/backup/vipers-....backup      replaces ALL records on this server
# Asks for the backup key. Before anything is replaced the copy is checked completely and this server's present records are saved.
[ "$(uname -s)" = Linux ] && [ "$(id -u)" = 0 ] || { echo "run with sudo on the server"; exit 1; }
set -Eeuo pipefail; umask 077
S="$(cd "$(dirname "$0")" && pwd)"; A=${1:-}; F=${2:-}
[[ "$A" =~ ^(check|restore)$ ]] && [ -s "$F" ] || { sed -n 3,5p "$0"; exit 1; }
if [ -z "${BACKUP_KEY:-}" ]; then read -rsp "Backup key: " BACKUP_KEY; echo; fi; export BACKUP_KEY
X=$(mktemp -d /opt/vipers/restore-XXXXXX); trap 'rm -rf "$X"' EXIT
[ ! -s "$F.sha256" ] || (cd "$(dirname "$F")" && sha256sum -c --quiet "$(basename "$F").sha256") || { echo "the file is damaged (checksum)"; exit 1; }
openssl enc -d -aes-256-cbc -pbkdf2 -iter 300000 -pass env:BACKUP_KEY -in "$F" 2>/dev/null | tar -xf - -C "$X" 2>/dev/null || { echo "can not be opened: wrong key or damaged file"; exit 1; }
mv "$X/server" "$X.server"; trap 'rm -rf "$X" "$X.server"' EXIT
source $S/backup-verify.sh; verify_backup "$X" || { echo "the copy is not complete"; exit 1; }
[ -s "$X.server/vipers.env" ] || { echo "the copy does not hold the server part"; exit 1; }
echo "the copy is complete: $(basename "$F")"; [ "$A" = check ] && exit 0
if [ "${YES:-}" != REPLACE ]; then read -rp "This replaces ALL patients, visits and bills on this server. Type REPLACE to continue: " Y; [ "$Y" = REPLACE ] || { echo "nothing was changed"; exit 1; }; fi
exec 9>/run/vipers-ops.lock; flock -w 900 9 || { echo "another maintenance job is running"; exit 1; }
# 1. what is on this server now (backup.sh takes the lock itself)
flock -u 9; bash $S/backup.sh before-restore > /var/log/vipers-restore.log 2>&1 && echo "present records saved as \"before-restore\"" || { echo "the present records could not be saved; nothing was changed (see /var/log/vipers-restore.log)"; exit 1; }
flock -w 900 9; export VIPERS_OPS_LOCK_HELD=1
# 2. the system's own passwords belong to the records: the restored accounts expect them. The database passwords stay this server's.
cp /opt/vipers/secrets/vipers.env "/opt/vipers/secrets/vipers.env.before-restore"
for k in OPENMRS_OWNER_PASSWORD CRATER_OWNER_PASSWORD; do v=$(grep "^$k=" "$X.server/vipers.env" | cut -d= -f2-); [ -n "$v" ] || { echo "$k missing in the copy"; exit 1; }
  KEY=$k VAL=$v perl -i -pe 's/^\Q$ENV{KEY}\E=.*$/$ENV{KEY}=$ENV{VAL}/' /opt/vipers/secrets/vipers.env; done
[ ! -d "$X.server/lan-ca" ] || { rm -rf /opt/vipers/secrets/lan-ca; cp -r "$X.server/lan-ca" /opt/vipers/secrets/lan-ca; chmod 700 /opt/vipers/secrets/lan-ca; docker volume ls -q | grep -qx bahmni-lite_caddy-data && docker run --rm --network none -v bahmni-lite_caddy-data:/d alpine:3 sh -c 'rm -rf /d/caddy/pki /d/caddy/certificates'; echo "certificate authority restored: the computers keep trusting this server"; }
[ ! -d "$X.server/hospital" ] || { rm -rf /opt/vipers/hospital; cp -r "$X.server/hospital" /opt/vipers/hospital; }
# 3. the records, with the same engine as the demo's restore
V=/opt/vipers/backups/.versions/restored-$(date +%s); install -d -m 700 /opt/vipers/backups/.versions; mv "$X" "$V"; ln -sfn ".versions/$(basename "$V")" /opt/vipers/backups/restored.current
VIPERS_RESTORE_HOSPITAL=1 bash $S/reset-demo.sh restored
# 4. addresses, passwords in the running parts, settings
if [ -f /opt/vipers/edge/lan.env ]; then source /opt/vipers/edge/lan.env; bash $S/lan.sh set --ip "$LAN_IP" --host "$LAN_HOST" --billing "$LAN_BILLING"; else bash $S/02-configure.sh > /dev/null; vipers dc up -d > /dev/null 2>&1; fi
[ ! -s "$X.server/site.json" ] || install -m 644 "$X.server/site.json" /opt/vipers/edge/addons/public/site.json
source /opt/vipers/secrets/vipers.env; source $S/auth-check.sh
for i in $(seq 1 60); do omrs_auth superman "$OPENMRS_OWNER_PASSWORD" https://127.0.0.1:8443/openmrs/ws/rest/v1 && break; sleep 5; [ $i != 60 ] || { echo "RESTORED, but the owner account does not sign in"; exit 1; }; done
for i in $(seq 1 18); do vipers settle; W=$(services_ok) && break; sleep 10; [ $i != 18 ] || { echo "RESTORED, but not everything works: $W"; exit 1; }; done
bash $S/clinic-policy.sh; bash $S/crater-policy.sh; rm -f /var/lib/vipers/stats-fingerprint
O() { docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" bahmni-lite-openmrsdb-1 mysql -uroot openmrs -N -e "$1" 2>/dev/null; }
echo "RESTORED: $(O 'select count(*) from patient where voided=0') patients, $(O 'select count(*) from visit where voided=0') visits, last entry $(O 'select max(date_created) from encounter')"
