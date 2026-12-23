#!/bin/bash
# Source-only verifier; no service changes happen before this succeeds.
# The second copy also carries what a new server needs (backup-copy.sh): passwords of the system, names and numbers, the certificate
# authority every computer trusts, the hospital's settings. server_part_make <folder> collects and lists it; server_part_ok <folder>
# proves it, with everything this kind of server must have (Codex audit 23 Dec 2026: a missing part was not noticed).
server_part_make() {
  local d=$1 e="${VIPERS_ROOT:-/opt/vipers}" kind=online
  [ ! -f "$e/edge/lan.env" ] || kind=lan; [ "$(cat "$e/profile" 2>/dev/null)" != production ] || kind=$kind-live
  mkdir -p "$d"; cp "$e/secrets/vipers.env" "$d/" || return 1
  if [[ $kind = lan* ]]; then cp "$e/edge/lan.env" "$d/" && mkdir -p "$d/lan-ca" && cp "$e/secrets/lan-ca/root.key" "$e/secrets/lan-ca/root.crt" "$d/lan-ca/" || return 1; fi
  if [ -f "$e/edge/addons/public/site.json" ]; then cp "$e/edge/addons/public/site.json" "$d/" || return 1; fi
  if [ -d "$e/hospital" ]; then cp -r "$e/hospital" "$d/" || return 1; fi
  echo "$kind" > "$d/KIND"; (cd "$d" && find . -type f ! -name SERVER-MANIFEST | sort | while read -r f; do sha256sum -- "$f"; done > SERVER-MANIFEST)
  server_part_ok "$d"
}
server_part_ok() {
  local d=$1 k f need="vipers.env KIND"
  [ -s "$d/SERVER-MANIFEST" ] && [ -s "$d/KIND" ] || { echo "the copy does not hold the server's own part, or no list of it" >&2; return 1; }
  k=$(cat "$d/KIND"); [[ "$k" =~ ^(online|lan)(-live)?$ ]] || { echo "unknown kind of server in the copy" >&2; return 1; }
  [[ $k != lan* ]] || need="$need lan.env lan-ca/root.key lan-ca/root.crt"; [[ $k != *-live ]] || need="$need site.json"
  for f in $need; do [ -s "$d/$f" ] && grep -qE "^[a-f0-9]{64}  \./$f\$" "$d/SERVER-MANIFEST" || { echo "missing in the copy: $f" >&2; return 1; }; done
  [ "$(cd "$d" && find . -type f ! -name SERVER-MANIFEST | sort)" = "$(awk '{print substr($0,67)}' "$d/SERVER-MANIFEST")" ] || { echo "the copy holds other server files than its list" >&2; return 1; }
  (cd "$d" && sha256sum -c --quiet SERVER-MANIFEST) || return 1
  for f in OPENMRS_OWNER_PASSWORD CRATER_OWNER_PASSWORD; do grep -qE "^$f=.+" "$d/vipers.env" || { echo "$f missing in the copy" >&2; return 1; }; done
  if [[ $k = lan* ]]; then
    for f in LAN_IP LAN_HOST LAN_BILLING; do grep -qE "^$f=.+" "$d/lan.env" || { echo "$f missing in the copy" >&2; return 1; }; done
    [ "$(openssl pkey -in "$d/lan-ca/root.key" -pubout 2>/dev/null)" = "$(openssl x509 -in "$d/lan-ca/root.crt" -noout -pubkey 2>/dev/null)" ] && openssl x509 -in "$d/lan-ca/root.crt" -noout 2>/dev/null \
      || { echo "certificate and key in the copy do not belong together" >&2; return 1; }
  fi
}
# volumes a backup may contain (bahmni-forms only where that volume exists); restore accepts nothing else
VIPERS_VOLUMES="bahmni-document-images bahmni-patient-images bahmni-lab-results bahmni-uploaded-files crater-app-data bahmni-clinical-forms bahmni-forms"
verify_backup() {
  local d=$1 f
  local required=(openmrs.sql.gz crater.sql.gz crater_atomfeed.sql.gz bahmni-document-images.tgz bahmni-patient-images.tgz bahmni-lab-results.tgz bahmni-uploaded-files.tgz crater-app-data.tgz bahmni-clinical-forms.tgz)
  [[ -s "$d/MANIFEST" && -s "$d/CONTENTS" ]] || { echo 'backup manifest/contents missing' >&2; return 1; }
  for f in "${required[@]}" CONTENTS; do
    [[ -s "$d/$f" ]] && grep -qxF -- "$f" "$d/CONTENTS" && grep -qE "^[a-f0-9]{64}  $f$" "$d/MANIFEST" || return 1
  done
  while IFS= read -r f; do
    [[ "$f" =~ ^[a-zA-Z0-9_-]+\.(sql\.gz|tgz)$ || "$f" = CONTENTS ]] || return 1
    [[ -s "$d/$f" ]] || return 1
    awk -v name="$f" '$2==name {n++} END {exit(n==1 ? 0 : 1)}' "$d/MANIFEST" || return 1
    case "$f" in *.sql.gz) gzip -t "$d/$f" || return 1;; *.tgz) tar -tzf "$d/$f" >/dev/null || return 1;; esac
  done < "$d/CONTENTS"
  # Refuse manifest paths outside the backup, even before sha256sum opens them.
  while IFS= read -r f; do
    [[ "$f" =~ ^[a-f0-9]{64}\ \ ([a-zA-Z0-9_-]+\.(sql\.gz|tgz)|CONTENTS)$ ]] || return 1
  done < "$d/MANIFEST"
  # nothing else in the folder: an unlisted archive is never checked, so it must never be restorable either
  for f in "$d"/* "$d"/.[!.]*; do
    [[ -e "$f" || -L "$f" ]] || continue
    [[ -f "$f" && ! -L "$f" ]] || { echo "backup contains a non-file entry: $(basename "$f")" >&2; return 1; }
    [[ "$(basename "$f")" = MANIFEST ]] || grep -qxF -- "$(basename "$f")" "$d/CONTENTS" || { echo "backup contains an unlisted file: $(basename "$f")" >&2; return 1; }
  done
  # every listed archive is a known volume
  while IFS= read -r f; do
    [[ "$f" != *.tgz ]] || [[ " $VIPERS_VOLUMES " = *" ${f%.tgz} "* ]] || { echo "backup lists an unknown volume: $f" >&2; return 1; }
  done < "$d/CONTENTS"
  (cd "$d" && sha256sum -c --quiet MANIFEST)
}
