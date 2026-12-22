#!/bin/bash
# The second copy of the nightly backup, on a disk or network folder outside this server. Encrypted: it holds patient records.
#   backup-copy.sh setup /mnt/backup      choose the place (a mounted USB disk or network folder) and make the key
#   backup-copy.sh now                    back up and copy now
#   backup-copy.sh status
#   backup-copy.sh copy <backup folder>   (called by backup.sh after each nightly backup)
# Keeps the last 14 copies and the first copy of each month for a year. The key is shown once at setup: without it the copies
# are useless, so the hospital keeps it on paper away from the server.
[ "$(uname -s)" = Linux ] && [ "$(id -u)" = 0 ] || { echo "run with sudo on the server"; exit 1; }
set -Eeuo pipefail; umask 077
C=/opt/vipers/secrets/backup.env; ST=/opt/vipers/edge/reset-status/backup-copy.json; S="$(cd "$(dirname "$0")" && pwd)"
get() { (grep -s "^$1=" $C || true) | tail -1 | cut -d= -f2-; }
note() { install -d -m 755 "$(dirname $ST)"; jq -nc --arg s "$1" --arg t "$(date -Iseconds)" --arg last "$( [ "$1" = ok ] && date -Iseconds || jq -r '.lastGood // ""' $ST 2>/dev/null || true)" --arg w "${2:-}" '{state:$s,at:$t,lastGood:$last,why:$w}' > $ST.tmp && chmod 644 $ST.tmp && mv -f $ST.tmp $ST; }
place() { DIR=$(get BACKUP_DIR); [ -n "$DIR" ] || { echo "no second place chosen (backup-copy.sh setup)"; return 1; }
  # a disk that is not plugged in leaves an empty folder on this server's own disk: that is not a second copy
  [ -f "$DIR/.vipers-backup-disk" ] && [ "$(stat -c %d "$DIR")" != "$(stat -c %d /opt/vipers)" ] || { echo "the backup disk is not connected at $DIR"; return 1; }; }
case "${1:-status}" in
setup)
  D=$(readlink -f "${2:?folder}"); [ -d "$D" ] || { echo "no such folder: $D"; exit 1; }
  [ "$(stat -c %d "$D")" != "$(stat -c %d /opt/vipers)" ] || { echo "REFUSED: $D is on this server's own disk. If that disk fails, the copy is lost with it. Mount a USB disk or network folder first."; exit 1; }
  touch "$D/.vipers-backup-disk"; install -m 600 /dev/null $C.tmp; grep -sv '^BACKUP_DIR=' $C > $C.tmp || true; echo "BACKUP_DIR=$D" >> $C.tmp
  if [ -z "$(get BACKUP_KEY)" ]; then K=$(openssl rand -hex 16 | sed 's/..../&-/g; s/-$//'); echo "BACKUP_KEY=$K" >> $C.tmp
    echo; echo "   BACKUP KEY:  $K"; echo "   Write it on paper and lock it away from the server. A restore on another server needs it."; echo; fi
  mv -f $C.tmp $C; echo "second place: $D ($(df -h --output=avail "$D" | tail -1 | tr -d ' ') free)" ;;
now) bash $S/backup.sh "manual-$(date +%Y%m%d-%H%M)" ;;
status) echo "place: $(get BACKUP_DIR)"; cat $ST 2>/dev/null || echo "no copy yet"; echo; if place; then ls -lh "$DIR"/vipers-*.backup 2>/dev/null | awk '{print $5,$9}' | tail -5; fi ;;
copy)
  W=${2:?}; trap 'note failed "${WHY:-copying stopped}"; echo "SECOND COPY FAILED: ${WHY:-see above}"; exit 2' ERR
  source $S/backup-verify.sh; WHY="the local backup is not complete"; verify_backup "$W"
  WHY=$(place 2>&1) || { note failed "$WHY"; echo "SECOND COPY FAILED: $WHY"; exit 2; }; place > /dev/null
  WHY="not enough room on the backup disk"; NEED=$(( $(du -sm "$W" | cut -f1) + 100 )); [ "$(df -Pm "$DIR" | awk 'NR==2{print $4}')" -gt $NEED ]
  export BACKUP_KEY; BACKUP_KEY=$(get BACKUP_KEY); WHY="no backup key"; [ ${#BACKUP_KEY} -ge 30 ]
  N="vipers-$(hostname)-$(date +%Y%m%d-%H%M).backup"; X=$(mktemp -d); trap 'rm -rf "$X"' EXIT
  # with the records go the things a new server needs to carry on: account passwords of the system itself, the certificate
  # authority (so that no computer has to be set up again), the names, and the hospital's own settings
  mkdir -p "$X/server"; cp /opt/vipers/secrets/vipers.env "$X/server/"; cp -r /opt/vipers/secrets/lan-ca "$X/server/" 2>/dev/null || true; cp /opt/vipers/edge/lan.env /opt/vipers/edge/addons/public/site.json "$X/server/" 2>/dev/null || true; cp -r /opt/vipers/hospital "$X/server/" 2>/dev/null || true
  WHY="writing the copy"; tar -cf - -C "$W" . -C "$X" server | openssl enc -aes-256-cbc -pbkdf2 -iter 300000 -salt -pass env:BACKUP_KEY > "$DIR/$N.part"
  sync -f "$DIR/$N.part"
  # read it back from the disk and check every part before calling it a copy
  WHY="the copy could not be read back"; mkdir "$X/back"; openssl enc -d -aes-256-cbc -pbkdf2 -iter 300000 -pass env:BACKUP_KEY -in "$DIR/$N.part" | tar -xf - -C "$X/back"
  rm -rf "$X/back/server"; verify_backup "$X/back"; mv "$DIR/$N.part" "$DIR/$N"; (cd "$DIR" && sha256sum "$N" > "$N.sha256"); trap 'rm -rf "$X"' ERR
  note ok; echo "second copy: $DIR/$N ($(du -h "$DIR/$N" | cut -f1)), read back and checked"
  # keep 14, and one a month for a year
  ls -1 "$DIR"/vipers-"$(hostname)"-*.backup | sort -r | awk -F- '{m=substr($(NF-1),1,6)} NR<=14{next} {last[m]=$0; n[m]++; all[NR]=$0; mon[NR]=m} END{for(i in all) if(all[i]!=last[mon[i]]) print all[i]}' | while read -r f; do rm -f -- "$f" "$f.sha256"; done
  find "$DIR" -maxdepth 1 -name "vipers-$(hostname)-*.backup*" -mtime +370 -delete; find "$DIR" -maxdepth 1 -name '*.part' -mmin +600 -delete ;;
*) sed -n 3,7p "$0"; exit 1 ;;
esac
