#!/bin/bash
# vipers-guard (systemd timer, every 15 min): keep the demo usable without manual intervention.
#  - start any stopped VIPERS/Bahmni container
#  - restore demo accounts / roles / passwords (OpenMRS) and the Crater cashier
#  - switch to the real domain once its DNS points at this server
set -euo pipefail
export VIPERS_EXPECTED_HOST="$(hostname)"
S=/opt/vipers/scripts
LOG=/var/log/vipers-guard.log
exec >>"$LOG" 2>&1
echo "== $(date '+%F %T %Z') guard run"

# never act while a restore, backup or trial setup is running (they stop services on purpose)
exec 9>/run/vipers-ops.lock
flock -n 9 || { echo "maintenance in progress: skipping"; exit 0; }
export VIPERS_OPS_LOCK_HELD=1   # the demo scripts it runs (05-demo-accounts) must not wait for this same lock
[ -f /opt/vipers/tenant/setup-running ] && { echo "trial setup in progress: skipping"; exit 0; }

[ ! -f /opt/vipers/maintenance ] || { echo "application intentionally stopped"; exit 0; }
if [ -f /opt/vipers/tenant/is-tenant ] && [ ! -f /opt/vipers/tenant/configured ]; then echo "unconfigured trial: skipping"; exit 0; fi
cd /opt/vipers/bahmni-docker/bahmni-lite
stopped=$(vipers dc ps -a --format '{{.Service}} {{.State}}' 2>/dev/null | awk '$2!="running"{print $1}')
if [ -n "$stopped" ]; then echo "starting stopped services: $stopped"; vipers up >/dev/null 2>&1; fi
# running but failing its health check (hung): restart it
for c in $(docker ps --filter label=com.docker.compose.project=bahmni-lite --filter health=unhealthy --format '{{.Names}}'); do echo "restarting unhealthy container: $c"; docker restart "$c" >/dev/null; done

# the documents service keeps the internal address OpenMRS had when it started: after OpenMRS alone was restarted it may point nowhere
if [ "$(curl -sk -m 20 -o /dev/null -w '%{http_code}' https://127.0.0.1:8443/openmrs/ws/rest/v1/session)" = 200 ] && [ "$(curl -sk -m 20 -o /dev/null -w '%{http_code}' https://127.0.0.1:8443/openmrs/auth)" = 502 ]; then
  echo "documents service lost OpenMRS: restarting it"; docker restart bahmni-lite-patient-documents-1 >/dev/null; fi

# a hospital's server while it is being installed: never create the public demo accounts there, not even for a minute
if [ "$(cat /opt/vipers/profile 2>/dev/null)" = installing ]; then echo "installation in progress: self-heal only"; exit 0; fi
# production servers keep only the container self-heal as well
if [ "$(cat /opt/vipers/profile 2>/dev/null)" = production ]; then echo "production server: self-heal only"; exit 0; fi
# hospital trial servers (tenant-firstboot.sh) keep only the container self-heal: no demo accounts, no DNS switch
if [ -f /opt/vipers/tenant/is-tenant ]; then echo "hospital trial server: self-heal only"; exit 0; fi

# OpenMRS answers? then repair demo accounts quietly
if curl -sk -o /dev/null -w '%{http_code}' https://127.0.0.1:8443/openmrs/ws/rest/v1/session | grep -q 200; then
  QUIET=1 bash $S/05-demo-accounts.sh
  bash $S/clinic-policy.sh || echo "clinic settings not applied; next try in 15 minutes"
  bash $S/crater-policy.sh || echo "billing rules not applied; next try in 15 minutes"
  docker cp $S/crater-demo-user.php bahmni-lite-crater-php-1:/tmp/crater-demo-user.php >/dev/null 2>&1 && \
    docker exec -e VIPERS_DEMO_BILLING=1 bahmni-lite-crater-php-1 php /tmp/crater-demo-user.php 2>&1 | grep -v -E 'roles: cashier|eprecat' || true
else
  echo "OpenMRS not answering yet"
fi

# DNS switch-over (one-time): demo./billing.motionimprints.tech -> this server
[ -f /opt/vipers/edge/lan.env ] && exit 0      # a hospital's own network: no internet names
IP=$(curl -s -m 5 -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip 2>/dev/null || true)
if ! grep -q 'demo.motionimprints.tech' /opt/vipers/edge/edge.env && \
   [ "$(getent ahostsv4 demo.motionimprints.tech | awk 'NR==1{print $1}')" = "$IP" ] && \
   [ "$(getent ahostsv4 billing.motionimprints.tech | awk 'NR==1{print $1}')" = "$IP" ]; then
  echo "DNS for motionimprints.tech now points here: switching hostnames"
  PUBLIC_IP=$IP bash $S/02-configure.sh && vipers dc up -d crater-php crater-nginx
  PUBLIC_IP=$IP bash $S/03-edge.sh
fi
