#!/bin/bash
# Shared public demo: remove the patients one visitor registered, when that visitor presses "Clear my patients". The add-on
# writes /opt/vipers/edge/requests/clear-<id>.json with the patient ids it noted for that browser; vipers-clear.path starts
# this. Everything of those patients goes: visits, results, orders, appointments, documents, bed, billing customer, bills.
# Nobody else's patient can be reached: a patient is only removed if it was registered after the last full reset, so the
# starting demo hospital is safe whatever a request contains. The system stays up.
#   visitor-clear.sh install    set up the trigger (also done by every update)
source "$(dirname "$0")/00-guard.sh" > /dev/null 2>&1 || { [ "$(uname -s)" = Linux ] || exit 1; }
set +e -uo pipefail
if [ "${1:-}" = install ]; then
  [ "$(cat /opt/vipers/profile 2>/dev/null)" = public-demo ] || { echo "not a public demo server: nothing installed"; exit 0; }
  printf '[Unit]\nDescription=VIPERS demo: clear one visitor'"'"'s own patients\nAfter=docker.service\n[Service]\nType=oneshot\nEnvironment=VIPERS_EXPECTED_HOST=%%H\nExecStart=/bin/bash /opt/vipers/scripts/visitor-clear.sh\nTimeoutStartSec=30min\n' > /etc/systemd/system/vipers-clear.service
  printf '[Unit]\nDescription=Clear a visitor'"'"'s patients when asked\n[Path]\nPathExistsGlob=/opt/vipers/edge/requests/clear-*.json\nUnit=vipers-clear.service\n[Install]\nWantedBy=paths.target\n' > /etc/systemd/system/vipers-clear.path
  systemctl daemon-reload && systemctl enable --now vipers-clear.path > /dev/null 2>&1; systemctl is-active vipers-clear.path; exit $?
fi
INBOX=/opt/vipers/edge/requests; ST=/opt/vipers/edge/reset-status; L=/var/log/vipers-clear.log
exec >> $L 2>&1
[ -f /opt/vipers/tenant/is-tenant ] && { echo "refusing: hospital trial server"; exit 1; }
exec 9>/run/vipers-ops.lock
flock -w 1200 9 || { echo "$(date '+%F %T') another maintenance job is running; tried again later"; sleep 20; exit 1; }
[ "$(cat /opt/vipers/profile 2>/dev/null)" = public-demo ] || { echo "refusing: not a public demo server"; find $INBOX -maxdepth 1 -name 'clear-*' -delete; exit 1; }
source /opt/vipers/secrets/vipers.env
API=https://127.0.0.1:8443/openmrs/ws/rest/v1; CR=https://127.0.0.1:8444/api/v1; DOCS=/var/lib/docker/volumes/bahmni-lite_bahmni-document-images/_data
q() { curl -sk --max-time 60 -K <(printf 'user = "superman:%s"\n' "$OPENMRS_OWNER_PASSWORD") -H 'Content-Type: application/json' -H 'Accept: application/json' "$@"; }
O() { docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" bahmni-lite-openmrsdb-1 mysql -uroot openmrs -N -e "$1" 2>&1 | grep -v -i "warning"; }
M() { docker exec -e MYSQL_PWD="$CRATER_DB_PASSWORD" bahmni-lite-craterdb-1 mysql -ucrater crater -N -e "$1" 2>&1 | grep -v Warning; }
SINCE=$(date -d "$(jq -r '.lastReset // empty' $ST/status.json 2>/dev/null)" '+%F %T' 2>/dev/null)
[ -n "$SINCE" ] || SINCE=$(date '+%F 00:00:00')             # unknown: only today's registrations
TOKEN=""
crater() { [ -n "$TOKEN" ] || TOKEN=$(jq -n --arg p "$CRATER_OWNER_PASSWORD" '{username:"owner@vipers-hospital.test",password:$p,device_name:"visitor-clear"}' | curl -sk -H 'Accept: application/json' -H 'Content-Type: application/json' -d @- $CR/auth/login | jq -r '.token // empty')
  curl -sk --max-time 60 -K <(printf 'header = "Authorization: Bearer %s"\n' "$TOKEN") -H 'company: 1' -H 'Accept: application/json' -H 'Content-Type: application/json' "$@"; }

clear_one() {   # clear_one UUID: 0 when nothing of the patient is left
  local U=$1 P NO B IDS F CU
  P=$(O "select p.patient_id from patient p join person x on x.person_id=p.patient_id where x.uuid='$U' and p.date_created > '$SINCE'")
  if ! [[ "$P" =~ ^[0-9]+$ ]]; then
    # not there any more (a full reset happened) counts as cleared; there but older belongs to the demo hospital
    [ "$(O "select count(*) from person where uuid='$U'")" = 0 ] && return 0; echo "  refused: $U was not registered since the last reset"; return 1
  fi
  NO=$(O "select identifier from patient_identifier where patient_id=$P and preferred=1 and voided=0 limit 1")
  for B in $(O "select b.bed_id from bed_patient_assignment_map b where b.patient_id=$P and b.date_stopped is null and b.voided=0"); do q -o /dev/null -X DELETE "$API/beds/$B?patientUuid=$U"; done
  for B in $(O "select uuid from patient_appointment where patient_id=$P and voided=0 and status not in ('Cancelled','Completed','Missed')"); do q -o /dev/null -d '{"toStatus":"Cancelled"}' "$API/appointments/$B/status-change"; done
  for B in $(O "select uuid from visit where patient_id=$P and voided=0"); do
    q -o /dev/null -d "{\"stopDatetime\":\"$(date -u +%Y-%m-%dT%H:%M:%S.000+0000)\"}" "$API/visit/$B"; q -o /dev/null -X DELETE "$API/visit/$B?reason=demo%20visitor%20cleared%20own%20patients"; done
  O "select c.content_url from document_reference d join document_reference_content c on c.document_reference_id=d.document_reference_id where d.subject_id=$P" | while IFS= read -r F; do
    F=$(realpath -m "$DOCS/$F"); case "$F" in "$DOCS"/*) [ -f "$F" ] && rm -f -- "$F" ;; esac; done
  if [ "$(O "select voided from patient where patient_id=$P")" = 0 ]; then q -o /dev/null -X DELETE "$API/patient/$U?reason=demo%20visitor%20cleared%20own%20patients"; fi
  if [[ "$NO" =~ ^[A-Za-z0-9-]+$ ]]; then
    IDS=$(M "select id from customers where contact_name='$NO'" | paste -sd, -)
    [[ "$IDS" =~ ^[0-9]+(,[0-9]+)*$ ]] && crater -o /dev/null -d "{\"ids\":[$IDS]}" $CR/customers/delete
    CU=$(M "select count(*) from customers where contact_name='$NO'")
  else CU=0; fi
  # a bed still marked as held, or an appointment or visit still counted, would show on the ward and on Home
  O "update patient_appointment set voided=1, void_reason='demo visitor cleared own patients', date_voided=now() where patient_id=$P and voided=0"
  local LEFT; LEFT=$(O "select (select count(*) from patient where patient_id=$P and voided=0)+(select count(*) from visit where patient_id=$P and voided=0)+(select count(*) from encounter where patient_id=$P and voided=0)+(select count(*) from orders where patient_id=$P and voided=0)+(select count(*) from obs where person_id=$P and voided=0)+(select count(*) from bed_patient_assignment_map where patient_id=$P and date_stopped is null and voided=0)")
  [ "$LEFT" = 0 ] && [ "$CU" = 0 ] && return 0
  echo "  not complete: $LEFT record(s) and $CU billing customer(s) left of $U"; return 1
}

find $ST -maxdepth 1 -name 'clear-*.json' -mtime +1 -delete
for R in $INBOX/clear-*.json; do
  [ -e "$R" ] || [ -L "$R" ] || continue
  id=$(basename "$R" .json); T0=$SECONDS; LIST=""
  # a plain file of ours only: never follow a link from the web-facing container, never take more than 200 ids
  if [[ "$id" =~ ^clear-[0-9a-f]{24}$ ]] && [ -f "$R" ] && [ ! -L "$R" ]; then LIST=$(head -c 20000 "$R" | jq -r '.patients[]? | select(type=="string")' 2>/dev/null | grep -xE '[0-9a-fA-F-]{36}' | sort -u | head -200); fi
  rm -f -- "$R"; [[ "$id" =~ ^clear-[0-9a-f]{24}$ ]] || continue
  OKS=(); BAD=()
  for U in $LIST; do if clear_one "$U"; then OKS+=("$U"); else BAD+=("$U"); fi; done
  jq -nc --arg o "${OKS[*]:-}" --arg b "${BAD[*]:-}" '{removed: ($o|split(" ")|map(select(.!=""))), failed: ($b|split(" ")|map(select(.!="")))}' > $ST/.$id.tmp && chmod 644 $ST/.$id.tmp && mv -f $ST/.$id.tmp $ST/$id.json
  echo "$(date '+%F %T') a visitor cleared their patients: ${#OKS[@]} removed, ${#BAD[@]} not, $((SECONDS - T0)) s"
done
tail -n 300 $L > $L.tmp && cat $L.tmp > $L; rm -f $L.tmp; exit 0
