#!/bin/bash
# VIPERS HOSPITAL: install on a hospital's own server, without internet. Run from the package folder:
#   sudo bash install.sh --hospital "Name of the hospital"
#        [--town Gulu] [--street "Plot 4, Hospital Road"] [--region "Northern Region"] [--phone "+256 ..."]
#        [--ip 192.168.1.10]         this server's number on the hospital network (found by itself if there is only one)
#        [--host vipers.local] [--billing vipers-billing.local]
#        [--wards wards.tsv]         the hospital's wards: name, tab, bed prefix, tab, rows, tab, beds per row
#        [--training]                a practice server with role cards and no passwords, instead of a live one
# If it stops, correct what it says and run the same command again: finished steps are not repeated.
set -Eeuo pipefail
P="$(cd "$(dirname "$0")" && pwd)"; ST=/opt/vipers/install-state; LOG=/var/log/vipers-install.log
[ "$(id -u)" = 0 ] || { echo "start it with sudo"; exit 1; }
HOSP=""; TOWN=""; STREET=""; REGION=""; PHONE=""; IP=""; HOST=vipers.local; BILL=vipers-billing.local; WARDS=""; TRAIN=0
while [ $# -gt 0 ]; do case "$1" in --training) TRAIN=1; shift; continue ;; --hospital) HOSP=$2 ;; --town) TOWN=$2 ;; --street) STREET=$2 ;; --region) REGION=$2 ;; --phone) PHONE=$2 ;; --ip) IP=$2 ;; --host) HOST=$2 ;; --billing) BILL=$2 ;; --wards) WARDS=$(readlink -f "$2") ;; *) echo "unknown: $1"; exit 1 ;; esac; shift 2; done
[ ${#HOSP} -ge 3 ] || { sed -n 3,10p "$0"; exit 1; }
install -d -m 755 /opt/vipers "$ST"; T0=$SECONDS
echo "== $(date '+%F %T') install $(cat "$P/VERSION") for $HOSP" >> $LOG
exec 3>&1; say() { echo "[$(date +%H:%M)] $*" | tee -a $LOG >&3; }   # (3: the screen, also from inside a step whose output goes to the log)
CUR=start; trap 'say "STOPPED at step \"$CUR\". The details are at the end of $LOG. Correct it and run the same command again."' ERR
step() { CUR=$1; [ -f "$ST/$1" ] && return 0; say "$2"; "do_$1" >> $LOG 2>&1; touch "$ST/$1"; }
export DEBIAN_FRONTEND=noninteractive VIPERS_EXPECTED_HOST="$(hostname)"
K=/root/vipers-hospital-deploy; S=/opt/vipers/scripts; LITE=/opt/vipers/bahmni-docker/bahmni-lite; API=https://127.0.0.1:8443/openmrs/ws/rest/v1

# ---- is this the right machine? (said on the screen, not only in the log)
. /etc/os-release; [ "$ID $VERSION_ID" = "ubuntu 24.04" ] && [ "$(dpkg --print-architecture)" = amd64 ] || { say "needs Ubuntu Server 24.04 (64-bit). This is $PRETTY_NAME"; exit 1; }
[ "$(nproc)" -ge 4 ] || { say "needs a processor with 4 cores"; exit 1; }
[ "$(awk '/MemTotal/{print int($2/1024/1024)}' /proc/meminfo)" -ge 15 ] || { say "needs 16 GB of memory"; exit 1; }
[ -f "$ST/images" ] || [ "$(df -Pm /opt | awk 'NR==2{print $4}')" -gt 45000 ] || { say "needs 45 GB free on the system disk (80 GB disk recommended)"; exit 1; }
[ "$(date +%s)" -gt "$(date -d "$(stat -c %y "$P/VERSION" | cut -d' ' -f1)" +%s)" ] || { say "the clock is wrong: it says $(date). Set it first: timedatectl set-time 'YYYY-MM-DD HH:MM:SS'"; exit 1; }
timedatectl set-timezone Africa/Kampala
if [ -z "$IP" ]; then N=$(ip -4 -o addr show scope global | awk '$2!~/^(docker|br-|veth)/{print $4}' | cut -d/ -f1); [ "$(echo "$N" | grep -c .)" = 1 ] || { say "which number is this server's on the hospital network? Give it with --ip. It has: $(echo $N)"; exit 1; }; IP=$N; fi
[ "$TRAIN" = 1 ] || [ ! -f "$ST/live" ] || say "this server is live already; continuing only unfinished steps"
say "checking the package (a damaged USB copy is found here)"; (cd "$P" && sha256sum -c --status SHA256SUMS 2>/dev/null) || { say "the package is damaged or incomplete: copy the whole folder again ($(cd "$P" && sha256sum -c SHA256SUMS 2>/dev/null | grep -v ': OK$' | cut -d: -f1 | tr '\n' ' '))"; exit 1; }
# a corrected package after a stop: take its files and programs, and repeat the steps that use them
if [ -f "$ST/files" ] && [ ! -f "$ST/done" ] && [ "$(cat "$ST/files")" != "$(cat "$P/VERSION")" ]; then say "this package is another version than the one started with: its files are used from here"; for n in images files network configure web brand clinic operations live; do rm -f "$ST/$n"; done; fi
W=/opt/vipers/install-files; if [ ! -f "$ST/files" ]; then rm -rf "$W"; install -d "$W"; tar -xf "$P/files.tar" -C "$W"; fi

do_debs() {   # only what this Ubuntu does not have; never an older version over a newer one, never the internet
  local f n l=(); for f in "$W"/debs/*.deb; do n=$(dpkg-deb -f "$f" Package); dpkg-query -W -f='${Status}' "$n" 2>/dev/null | grep -q 'ok installed' || l+=("$f"); done
  [ ${#l[@]} = 0 ] || { dpkg -i --force-confdef --force-confold "${l[@]}" || dpkg --configure -a; }
  # network folders (NFS 4) do not need the port helper, and it would listen on the whole network
  systemctl disable --now rpcbind.socket rpcbind.service 2>/dev/null || true; systemctl mask rpcbind.socket rpcbind.service
  for n in docker jq git rsync openssl perl curl python3 avahi-publish; do command -v $n || { echo "MISSING after installation: $n"; return 1; }; done
}
do_docker() { bash "$W/kit/scripts/01-install-docker.sh"; docker info > /dev/null; }
do_images() { zstd -dc "$P/images.tar.zst" | docker load; while read -r i; do docker image inspect "$i" > /dev/null; done < "$W/images.txt"; }
do_files() {
  [ "$TRAIN" = 1 ] || [ "$(cat /opt/vipers/profile 2>/dev/null)" = production ] || echo installing > /opt/vipers/profile
  hostname > /opt/vipers/server-name; rsync -a --delete "$W/kit/" $K/; find $K -type f \( -name '*.sh' -o -name '*.py' -o -name '*.js' -o -name '*.yml' -o -name '*.php' -o -name Caddyfile \) -exec sed -i 's/\r$//' {} +
  [ -d $LITE ] || { install -d /opt/vipers/bahmni-docker; tar -xzf "$W/bahmni-docker.tar.gz" -C /opt/vipers/bahmni-docker; }
  install -d $S /opt/vipers/edge /opt/vipers/hospital; rsync -a $K/scripts/ $S/; chmod 755 $S/*.sh $S/*.py; rsync -a $K/edge/ /opt/vipers/edge/; mv -f /opt/vipers/edge/Caddyfile /opt/vipers/edge/Caddyfile.online; rsync -a "$W/media/" /opt/vipers/edge/media/
  install -m 755 $S/vipers.sh /usr/local/bin/vipers; ln -sfn $S/staff.sh /usr/local/bin/vipers-staff
  [ -z "$WARDS" ] || install -m 644 "$WARDS" /opt/vipers/hospital/wards.tsv
  rm -rf "$W"
}
do_network() { LAN_ONLY=1 bash $S/lan.sh set --ip "$IP" --host "$HOST" --billing "$BILL"; }
do_configure() { bash $K/scripts/02-configure.sh; }
answers() { for i in $(seq 1 180); do curl -sk -m 10 $API/session | grep -q '"authenticated"' && return 0; sleep 10; done; echo "OpenMRS did not start in 30 minutes"; return 1; }
do_start() { vipers up; answers; }
do_secure() { bash $K/scripts/04-harden.sh; }
do_roles() { ROLES_ONLY=$((1 - TRAIN)) KEEP_VISITS_OPEN=$TRAIN bash $K/scripts/05-demo-accounts.sh; }
do_web() { bash $K/scripts/03-edge.sh; }
do_brand() { HOSPITAL_NAME="$HOSP" HOSPITAL_ADDRESS="$(echo "$STREET, $TOWN" | sed 's/^, //; s/, $//')" bash $K/scripts/07-branding.sh; docker restart bahmni-lite-template-service-1; }
do_wards() { bash $K/scripts/11-inpatient.sh; }
do_billing() { HOSPITAL_NAME="$HOSP" HOSPITAL_STREET="${STREET:- }" HOSPITAL_STREET2="" HOSPITAL_TOWN="${TOWN:- }" HOSPITAL_REGION="${REGION:- }" HOSPITAL_PHONE="${PHONE:- }" bash $K/scripts/06-crater.sh; bash $K/scripts/10-qa-fixes.sh; bash $S/crater-policy.sh; }
do_clinic() { bash $S/clinic-policy.sh; docker restart bahmni-lite-openmrs-1; sleep 20; answers; }
do_operations() { bash $S/08-install-ops.sh; bash $S/14-biostatistics.sh; }
do_live() { HOSPITAL="$HOSP" bash $S/production-mode.sh; }
do_check() {   # as a computer in the hospital sees it: by name and by number, with this server's certificate
  local c="curl -s -m 30 --cacert /opt/vipers/edge/ca-public/vipers-ca.crt --resolve $HOST:443:$IP --resolve $BILL:443:$IP" u i
  for i in $(seq 1 30); do [ "$($c -o /dev/null -w '%{http_code}' https://$HOST/bahmni-v2/home/)" = 200 ] && break; sleep 5; done
  for u in https://$HOST/bahmni/home/ https://$HOST/openmrs/ws/rest/v1/session https://$BILL/login https://$IP/bahmni/home/ https://$IP:9443/login; do [ "$($c -o /dev/null -w '%{http_code}' $u)" = 200 ] || { echo "does not answer: $u"; return 1; }; echo "answers: $u"; done
  [ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' http://$IP/setup/)" = 200 ] || { echo "no setup page"; return 1; }
  # nothing but the web is reachable from the network
  u=$(ss -Hltn | awk '{print $4}' | grep -vE '^(127\.|\[::1\])' | sed 's/.*://' | sort -un | grep -vxE '22|53|80|443|9443' || true); [ -z "$u" ] || { echo "open to the network and should not be: $u"; return 1; }
  [ -z "$(vipers dc ps -a --format '{{.Service}} {{.State}}' | awk '$2!="running"')" ]
}
step debs       "installing the programs Ubuntu needs"
step docker     "preparing Docker"
step images     "loading the hospital programs (about 5 to 10 minutes)"
step files      "copying files"; [ -s "$ST/files" ] || cat "$P/VERSION" > "$ST/files"
step network    "setting up the hospital network names and this server's certificate"
step configure  "making this server's own passwords"
step start      "first start of the system (10 to 20 minutes)"
step secure     "replacing every default password"
step roles      "creating the staff roles"
step web        "starting the web server"
step brand      "putting the hospital's name on screens and papers"
step wards      "creating wards and beds"
step billing    "setting up Billing"
step clinic     "clinical settings for Uganda"
step operations "nightly backup, self-repair and Biostatistics"
[ "$TRAIN" = 1 ] || step live "switching to live use: no demo accounts, strict passwords"
rm -f "$ST/check"; step check "checking everything as a hospital computer would"
trap - ERR; touch "$ST/done"
{ echo "VIPERS HOSPITAL - installation sheet for $HOSP, $(date '+%d %B %Y')"; echo; echo "Hospital system:    https://$HOST     or   https://$IP"; echo "Billing:            https://$BILL     or   https://$IP:9443"
  echo "Set up a computer:  http://$IP/setup      (once on every computer and phone)"; echo "Certificate SHA-256: $(openssl x509 -in /opt/vipers/edge/ca-public/vipers-ca.crt -noout -fingerprint -sha256 | cut -d= -f2)"; echo; echo "Keep this server's number ($IP) fixed in the router."; } | tee /opt/vipers/hospital/installation-sheet.txt
echo; say "INSTALLED in $(( (SECONDS - T0) / 60 )) minutes."
[ "$TRAIN" = 1 ] && echo "Practice server: people choose a role card. Use made-up patients only." || echo "Next:  1. sudo vipers-staff                                  an account for every person
       2. sudo bash $S/backup-copy.sh setup /mnt/...   the second backup place, and write down the key
       3. print /opt/vipers/hospital/installation-sheet.txt"
