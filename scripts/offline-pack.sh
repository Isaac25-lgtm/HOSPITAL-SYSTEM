#!/bin/bash
# Make the offline installation package on an ONLINE server that runs VIPERS HOSPITAL (the demo). Nothing of that server's data
# or passwords goes in: images come from Docker's list, the kit from GitHub's version, Bahmni from its clean release.
#   offline-pack.sh [folder]         default /opt/vipers/offline
source "$(dirname "$0")/00-guard.sh" > /dev/null || exit 1
set -Eeuo pipefail; trap 'echo "PACKAGE NOT MADE (line $LINENO)"' ERR
OUT=${1:-/opt/vipers/offline}; KIT=/root/vipers-hospital-deploy; LITE=/opt/vipers/bahmni-docker/bahmni-lite
V=$(cut -d' ' -f1 /opt/vipers/releases/current 2>/dev/null || date +%Y%m%d); P="$OUT/vipers-offline-$V"
[ "$(df -Pm /opt | awk 'NR==2{print $4}')" -gt 20000 ] || { echo "needs 20 GB free"; exit 1; }
F="$OUT/.files"; rm -rf "$P" "$F"; mkdir -p "$P" "$F/debs"      # everything small travels as one file: USB disks drop oddly named files
say() { echo "$(date +%H:%M:%S) $*"; }
say "kit"; rsync -a --exclude='.git' --exclude='evidence' --exclude='__pycache__' "$KIT/" "$F/kit/"
say "Bahmni release"; git -C /opt/vipers/bahmni-docker archive --format=tar.gz -o "$F/bahmni-docker.tar.gz" HEAD; git -C /opt/vipers/bahmni-docker rev-parse HEAD > "$F/bahmni-docker.commit"
say "pictures and fonts"; cp -r /opt/vipers/edge/media "$F/media"
# programs of the operating system: everything a plain Ubuntu 24.04 server may lack, fetched in a plain Ubuntu container
say "Ubuntu packages"
docker run --rm -v "$F/debs":/out ubuntu:24.04 bash -ec 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq; apt-get install -yqq ca-certificates curl > /dev/null
  install -m 0755 -d /etc/apt/keyrings; curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" > /etc/apt/sources.list.d/docker.list; apt-get update -qq
  rm -f /var/cache/apt/archives/*.deb; apt-get install -yqq --reinstall --download-only --no-install-recommends docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin git jq openssl perl curl ca-certificates rsync python3 avahi-daemon avahi-utils libnss-mdns zstd logrotate cron cifs-utils nfs-common iptables > /dev/null
  cp /var/cache/apt/archives/*.deb /out/'
[ "$(ls "$F"/debs/docker-ce_*.deb | wc -l)" = 1 ]
# every image the running system uses, plus the small helpers of the scripts
say "programs (images): several minutes"
IMAGES=$( (cd "$LITE" && vipers dc config --images 2>/dev/null; echo alpine:3) | grep -vE 'metabase|mart|snowstorm|atomfeed-console|sms-service|cdss|postgres|^bash' | sort -u)
for i in $IMAGES; do docker image inspect "$i" > /dev/null 2>&1 || { echo "image $i is not on this server"; exit 1; }; done
echo "$IMAGES" > "$F/images.txt"; docker save $IMAGES | zstd -T3 -3 -q -o "$P/images.tar.zst"
install -m 755 "$KIT/scripts/install-offline.sh" "$P/install.sh"; install -m 644 "$KIT/docs/OFFLINE-INSTALL.md" "$P/READ-ME-FIRST.md"; echo "$V" > "$P/VERSION"
# nothing generated or secret may travel
say "checking that no password is inside"
source /opt/vipers/secrets/vipers.env; BAD=0
for x in MYSQL_ROOT_PASSWORD OPENMRS_OWNER_PASSWORD CRATER_OWNER_PASSWORD CRATER_DB_PASSWORD OPENMRS_DB_PASSWORD; do grep -rqF -- "${!x}" "$F/kit" && { echo "FOUND $x in the kit"; BAD=1; }; done
tar -tzf "$F/bahmni-docker.tar.gz" | grep -E '\.env\.vipers|secrets|\.tmp$' && BAD=1; find "$F/kit" -name '*.env' -o -name 'lan.env' -o -name '*.key' | grep . && BAD=1
[ $BAD = 0 ]
tar -cf "$P/files.tar" -C "$F" .; rm -rf "$F"
say "checksums"; (cd "$P" && sha256sum -- READ-ME-FIRST.md VERSION files.tar images.tar.zst install.sh > SHA256SUMS)
say "PACKAGE READY: $P ($(du -sh "$P" | cut -f1)). Copy the whole folder to a USB disk (exFAT or ext4)."
