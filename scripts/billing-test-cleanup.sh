#!/bin/bash
# Remove the invoices and payments that wf-billing-safety.js / wf-billing-visits made (ids from its MADE line).
#   billing-test-cleanup.sh payments=1,2 invoices=3,4
# Refuses anything that does not belong to a fictional test patient (family name Wftest... or Mobtest...).
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || { [ "$(uname -s)" = Linux ] || exit 1; }
set +e -uo pipefail
[ "$(cat "${VIPERS_PROFILE_FILE:-/opt/vipers/profile}" 2>/dev/null)" = production ] && { echo "refusing: production server"; exit 1; }
[ -f /opt/vipers/tenant/is-tenant ] && { echo "refusing: hospital trial server"; exit 1; }
source /opt/vipers/secrets/vipers.env
PAY=""; INV=""
for a in "$@"; do case "$a" in payments=*) PAY="${a#payments=}" ;; invoices=*) INV="${a#invoices=}" ;; *) echo "unknown: $a"; exit 1 ;; esac; done
[ "$PAY" = - ] && PAY=""; [ "$INV" = - ] && INV=""
for l in "$PAY" "$INV"; do [[ "$l" =~ ^([0-9]+(,[0-9]+)*)?$ ]] || { echo "ids must be numbers: $l"; exit 1; }; done
M() { docker exec -e MYSQL_PWD="$CRATER_DB_PASSWORD" bahmni-lite-craterdb-1 mysql -ucrater crater -N -e "$1" 2>&1 | grep -v Warning; }
for t in payments:"$PAY" invoices:"$INV"; do
  ids="${t#*:}"; [ -n "$ids" ] || continue
  bad=$(M "select count(*) from ${t%%:*} x join customers c on c.id=x.customer_id where x.id in ($ids) and c.name not regexp '(^| )(Wftest|Mobtest)[a-z]+$'")
  [ "$bad" = 0 ] || { echo "REFUSED: $bad of these ${t%%:*} do not belong to a test patient"; exit 1; }
done
CR=https://127.0.0.1:8444/api/v1
TOKEN=$(curl -sk -H 'Accept: application/json' -H 'Content-Type: application/json' \
  -d "{\"username\":\"owner@vipers-hospital.test\",\"password\":\"$CRATER_OWNER_PASSWORD\",\"device_name\":\"vipers-test-cleanup\"}" "$CR/auth/login" | jq -r .token)
[ -n "$TOKEN" ] && [ "$TOKEN" != null ] || { echo "Crater login failed"; exit 1; }
api() { curl -sk -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TOKEN" -H 'company: 1' -H 'Accept: application/json' -H 'Content-Type: application/json' "$@"; }
[ -n "$PAY" ] && echo "payments: HTTP $(api -d "{\"ids\":[$PAY]}" "$CR/payments/delete")"
[ -n "$INV" ] && echo "invoices: HTTP $(api -d "{\"ids\":[$INV]}" "$CR/invoices/delete")"
left=$(M "select (select count(*) from payments where id in (${PAY:-0})) + (select count(*) from invoices where id in (${INV:-0}))")
echo "left: $left"
[ "$left" = 0 ]
