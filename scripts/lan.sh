#!/bin/bash
# The hospital's own network: how computers and phones find and trust this server, without internet.
#   lan.sh set --ip 192.168.1.10 [--host vipers.local] [--billing vipers-billing.local]     first time, or after a change
#   lan.sh show
# Names ending in .local are announced by the server itself (no name server needed). Whatever the names, the server's number
# works too: https://<number> for the hospital, https://<number>:9443 for Billing.
[ "$(uname -s)" = Linux ] && [ "$(id -u)" = 0 ] || { echo "run with sudo on the server"; exit 1; }
set -euo pipefail
E=/opt/vipers/edge; F=$E/lan.env; CA=/opt/vipers/secrets/lan-ca; S="$(cd "$(dirname "$0")" && pwd)"
[ "${1:-show}" = show ] && { [ -f $F ] && cat $F || echo "not set up for a hospital network"; [ -f $CA/root.crt ] && openssl x509 -in $CA/root.crt -noout -fingerprint -sha256 -enddate; exit 0; }
shift; LAN_IP=""; LAN_HOST=""; LAN_BILLING=""
[ -f $F ] && source $F
while [ $# -gt 0 ]; do case "$1" in --ip) LAN_IP=$2 ;; --host) LAN_HOST=${2,,} ;; --billing) LAN_BILLING=${2,,} ;; *) echo "unknown: $1"; exit 1 ;; esac; shift 2; done
LAN_HOST=${LAN_HOST:-vipers.local}; LAN_BILLING=${LAN_BILLING:-vipers-billing.local}
[[ "$LAN_IP" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)[0-9.]+$ ]] || { echo "--ip must be this server's number on the hospital network (10.x, 172.16-31.x or 192.168.x), not \"$LAN_IP\""; exit 1; }
ip -4 -o addr show | awk '{print $4}' | cut -d/ -f1 | grep -qx "$LAN_IP" || { echo "this server does not have the number $LAN_IP now. Its numbers: $(hostname -I)"; exit 1; }
for h in "$LAN_HOST" "$LAN_BILLING"; do [[ "$h" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || { echo "not a usable name: $h"; exit 1; }; done
[ "$LAN_HOST" != "$LAN_BILLING" ] || { echo "the hospital and Billing need two different names"; exit 1; }
install -d $E; printf 'LAN_IP=%s\nLAN_HOST=%s\nLAN_BILLING=%s\n' "$LAN_IP" "$LAN_HOST" "$LAN_BILLING" > $F; chmod 644 $F
# this server's own certificate authority: made once and kept (also in the backups), so computers are set up only once.
# It can vouch only for this hospital's names and private network numbers, not for any site on the internet.
install -d -m 700 $CA; install -d -m 755 $E/ca-public
if [ ! -s $CA/root.key ]; then
  N="permitted;DNS:local"; for h in "$LAN_HOST" "$LAN_BILLING"; do [[ "$h" = *.local ]] || N="$N,permitted;DNS:$h"; done
  openssl ecparam -name prime256v1 -genkey -noout -out $CA/root.key.tmp; chmod 600 $CA/root.key.tmp
  openssl req -x509 -new -sha256 -days 7300 -key $CA/root.key.tmp -out $CA/root.crt.tmp -subj "/O=VIPERS HOSPITAL/CN=VIPERS HOSPITAL server $(hostname)" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:1" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,$N,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0"
  mv $CA/root.crt.tmp $CA/root.crt; mv $CA/root.key.tmp $CA/root.key
  echo "made this server's certificate authority"
elif [[ "$LAN_HOST$LAN_BILLING" != *.local*.local ]] && ! openssl x509 -in $CA/root.crt -noout -text | grep -q "DNS:$LAN_HOST"; then
  echo "NOTE: the certificate authority was made for other names and will not cover $LAN_HOST. Keep the old names, or remove $CA and set up every computer again."; exit 1
fi
install -m 644 $CA/root.crt $E/ca-public/vipers-ca.crt
FP=$(openssl x509 -in $CA/root.crt -noout -fingerprint -sha256 | cut -d= -f2)
sed -e "s#__HOST__#$LAN_HOST#g" -e "s#__IP__#$LAN_IP#g" -e "s#__FP__#$FP#g" $E/setup/index.template.html > $E/setup/index.html; chmod 644 $E/setup/index.html
# announce .local names
P=""; for h in "$LAN_HOST" "$LAN_BILLING"; do [[ "$h" =~ ^[^.]+\.local$ ]] && P="$P $h"; done
if [ -n "$P" ] && command -v avahi-publish > /dev/null; then
  printf '[Unit]\nDescription=VIPERS HOSPITAL: announce %s on the network\nAfter=avahi-daemon.service network-online.target\nWants=network-online.target\nRequires=avahi-daemon.service\n[Service]\nExecStart=/bin/bash -c '"'"'for n in%s; do avahi-publish -a -R $n %s & done; wait -n; exit 1'"'"'\nRestart=always\nRestartSec=5\n[Install]\nWantedBy=multi-user.target\n' "$P" "$P" "$LAN_IP" > /etc/systemd/system/vipers-names.service
  systemctl daemon-reload; systemctl enable avahi-daemon vipers-names > /dev/null 2>&1; systemctl restart avahi-daemon vipers-names; echo "announcing:$P"
fi
# already installed: apply to the running system
if [ "${LAN_ONLY:-0}" != 1 ] && docker ps --format '{{.Names}}' | grep -q bahmni-lite-openmrs-1; then
  bash $S/02-configure.sh > /dev/null; cd /opt/vipers/bahmni-docker/bahmni-lite; vipers dc up -d crater-php crater-nginx > /dev/null 2>&1; bash $S/03-edge.sh | tail -2; vipers settle
fi
echo "hospital: https://$LAN_HOST or https://$LAN_IP     Billing: https://$LAN_BILLING or https://$LAN_IP:9443     set up a computer: http://$LAN_IP/setup"
