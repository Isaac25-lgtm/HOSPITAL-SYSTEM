#!/bin/bash
# Create the files that docker-compose.vipers.yml bind-mounts into containers, BEFORE the first `vipers up`.
# A missing bind source is created by Docker as a directory; the file could then never be written there.
# Idempotent: existing files are kept. Run by 02-configure.sh, 04-harden.sh and 06-crater.sh.
#  - bahmni-reports.properties.template: the reports service password comes from REPORTS_SERVICE_PASSWORD
#    (the stock template hard-codes the public default password)
#  - crater-nginx.conf: Crater's access log without query strings (the Bahmni sync sends credentials in the URL)
set -euo pipefail
B="${VIPERS_BRANDING:-/opt/vipers/branding}"; mkdir -p "$B"
ENVF=/opt/vipers/bahmni-docker/bahmni-lite/.env.vipers
tag() { local v; v=$( (grep -s "^$1=" "$ENVF" || true) | tail -1 | cut -d= -f2-); echo "${v:-$2}"; }

# an empty directory left by an earlier start without these files is replaced; anything else stops the setup
fix_type() {
  if [ -d "$1" ]; then rmdir "$1" 2>/dev/null || { echo "ABORT: $1 is a non-empty directory (expected a file)"; exit 1; }; fi
}

TPL=$B/bahmni-reports.properties.template
fix_type "$TPL"
if [ ! -s "$TPL" ]; then
  docker run --rm --entrypoint cat "bahmni/reports:$(tag REPORTS_IMAGE_TAG 1.2.0)" /etc/bahmni-reports/bahmni-reports.properties.template \
    | sed 's#^openmrs.service.password=.*#openmrs.service.password=${REPORTS_SERVICE_PASSWORD}#' > "$TPL.tmp"
  mv -f "$TPL.tmp" "$TPL"
fi
grep -qF 'openmrs.service.password=${REPORTS_SERVICE_PASSWORD}' "$TPL" || { echo "ABORT: $TPL has no REPORTS_SERVICE_PASSWORD line"; exit 1; }

CONF=$B/crater-nginx.conf
fix_type "$CONF"
if [ ! -s "$CONF" ]; then
  { echo 'log_format vipers_noquery '"'"'$remote_addr - $remote_user [$time_local] "$request_method $uri $server_protocol" $status $body_bytes_sent "$http_referer" "$http_user_agent"'"'"';'
    docker run --rm --entrypoint cat "bahmni/crater-nginx:$(tag CRATER_NGINX_IMAGE_TAG 1.0.0)" /etc/nginx/conf.d/nginx.conf \
      | sed 's#access_log /var/log/nginx/access.log;#access_log /var/log/nginx/access.log vipers_noquery;#'; } > "$CONF.tmp"
  mv -f "$CONF.tmp" "$CONF"
fi
grep -qF 'vipers_noquery;' "$CONF" || { echo "ABORT: $CONF does not use the query-free log format"; exit 1; }
# Crater money guard (crater-guard.py): the release's own controllers, made safe against double, excess and misdirected
# payments. Rebuilt on every run from the image in use, so an image upgrade is never run with an older guard; a version
# the guard does not recognise stops the setup here.
GUARD="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/crater-guard.py"
G=$B/crater-guard; mkdir -p "$G"
for f in PaymentsController:Controllers/V1/Admin/Payment InvoicesController:Controllers/V1/Admin/Invoice PaymentRequest:Requests InvoicesRequest:Requests GeneratesPdfTrait:../Traits; do
  n="${f%%:*}"; fix_type "$G/$n.php"
  docker run --rm --network none --entrypoint cat "bahmni/crater-php:$(tag CRATER_PHP_IMAGE_TAG 1.0.0)" "/var/www/app/Http/${f#*:}/$n.php" > "$G/$n.stock" \
    && python3 "$GUARD" "$n" < "$G/$n.stock" > "$G/$n.tmp" || { echo "ABORT: no money guard for Crater's $n"; rm -f "$G/$n.tmp"; exit 1; }
  docker run --rm --network none -i --entrypoint php "bahmni/crater-php:$(tag CRATER_PHP_IMAGE_TAG 1.0.0)" -l < "$G/$n.tmp" > /dev/null || { echo "ABORT: guarded $n is not valid PHP"; exit 1; }
  # write in place: a bind-mounted file must keep its inode
  cat "$G/$n.tmp" > "$G/$n.php"; rm -f "$G/$n.tmp" "$G/$n.stock"; chmod 644 "$G/$n.php"
done
# Appointment form with day-first dates (appointments-dates.py), from the image in use
V=$( (grep -ohE 'bahmni/appointments:\$\{[A-Z_]+' /opt/vipers/bahmni-docker/bahmni-lite/docker-compose.yml 2>/dev/null || true) | head -1 | sed 's/.*{//')
W=$B/web-guard; mkdir -p "$W"; fix_type "$W/appointment.js"
docker run --rm --network none --entrypoint cat "bahmni/appointments:$(tag "${V:-APPOINTMENTS_IMAGE_TAG}" 1.2.0)" /usr/local/apache2/htdocs/appointments/appointment.js > "$W/stock.js" \
  && python3 "$(dirname "$GUARD")/appointments-dates.py" < "$W/stock.js" > "$W/new.js" && [ -s "$W/new.js" ] || { echo "ABORT: no day-first appointment form"; rm -f "$W/new.js"; exit 1; }
cmp -s "$W/new.js" "$W/appointment.js" || cat "$W/new.js" > "$W/appointment.js"; rm -f "$W/new.js" "$W/stock.js"; chmod 644 "$W/appointment.js"
chmod 644 "$TPL" "$CONF"
echo "mount sources ready: $(basename "$TPL"), $(basename "$CONF"), Crater money guard"
