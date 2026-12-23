#!/bin/bash
# 0 authenticated; 1 explicit rejection; 2 unknown/transport/server error.
omrs_auth() {
  local body status rc=0
  body=$(mktemp) || return 2
  chmod 600 "$body"
  status=$(curl -sk --max-time 30 -o "$body" -w '%{http_code}' -u "$1:$2" "$3/session") || rc=2
  if [[ "$rc" = 0 && "$status" = 200 ]]; then
    if jq -e '.authenticated == true' "$body" >/dev/null 2>&1; then rc=0
    elif jq -e '.authenticated == false' "$body" >/dev/null 2>&1; then rc=1
    else rc=2; fi
  elif [[ "$rc" = 0 && ( "$status" = 401 || "$status" = 403 ) ]]; then rc=1
  else rc=2; fi
  rm -f "$body"
  return "$rc"
}
# The services that go to OpenMRS on their own, which no page of the home screen shows:
#  - documents: 403 = works, not signed in; 502 or 404 = a web server on the way asks an old internal address (vipers settle)
#  - reports: signs in as reports-user with the password it was started with
documents_ok() { [ "$(curl -sk -m 20 -o /dev/null -w '%{http_code}' https://127.0.0.1:8443/openmrs/auth)" = 403 ] && curl -sk -m 20 -o /dev/null -w '%{redirect_url}' https://127.0.0.1:8443/document_images/x.png | grep -q requested_document; }
reports_ok() { omrs_auth reports-user "$(docker exec bahmni-lite-reports-1 printenv REPORTS_SERVICE_PASSWORD)" https://127.0.0.1:8443/openmrs/ws/rest/v1; }
#  - Billing sync: brings every new patient to Billing. Judged by what it has really done, not by a quiet log (Codex audit 23 Dec):
#    sync_state prints one line:  ok | idle (no patient registered yet) | behind <events> <seconds> | failed <n> | missing <n> |
#    unknown <why>. Only ok and idle are good; what can not be read is unknown, never good. Every question has a time limit:
#    "docker logs" of this very service was seen to hang (23 Dec), so its log is read from the file.
sync_sql() {   # <container> <user> <password> <database> <question>
  timeout 25 docker exec -e MYSQL_PWD="$3" "bahmni-lite-$1-1" mysql "-u$2" "$4" -N -B -e "$5" 2>/dev/null
}
sync_state() { (
  source "${VIPERS_ROOT:-/opt/vipers}/secrets/vipers.env" 2>/dev/null || { echo "unknown no access to the settings (run with sudo)"; exit; }
  m=$(sync_sql crater-atomfeed-db root "$MYSQL_ROOT_PASSWORD" crater_atomfeed "select concat_ws(' ', (select count(*) from failed_events), (select substring_index(last_read_entry_id,':',-1) from markers where feed_uri like '%/patient/recent' limit 1))") && [ -n "$m" ] || { echo "unknown the sync's own notes can not be read"; exit; }
  read -r failed last <<< "$m"; [[ "$failed" =~ ^[0-9]+$ && "$last" =~ ^([0-9a-fA-F-]{36})?$ ]] || { echo "unknown the sync's own notes are not understood"; exit; }
  m=$(sync_sql openmrsdb root "$MYSQL_ROOT_PASSWORD" openmrs "select count(*), coalesce(sum(id > coalesce((select max(id) from event_records where uuid='$last'),0)),0), coalesce(timestampdiff(second, min(case when id > coalesce((select max(id) from event_records where uuid='$last'),0) then timestamp end), now()),0), (select count(*) from event_records where uuid='$last') from event_records where category='patient'") || { echo "unknown the hospital's list of events can not be read"; exit; }
  read -r all open age known <<< "$m"; [[ "$all $open $age $known" =~ ^[0-9]+\ [0-9]+\ -?[0-9]+\ [0-9]+$ ]] || { echo "unknown the hospital's list of events is not understood"; exit; }
  [ -z "$last" ] || [ "$known" -gt 0 ] || { echo "unknown the sync's last event is not in this hospital's list"; exit; }
  [ "$all" != 0 ] || { echo idle; exit; }
  if [ "$open" -gt 0 ] && [ "$age" -gt 150 ]; then echo "behind $open $age"; exit; fi
  [ "$failed" = 0 ] || { echo "failed $failed"; exit; }
  # and the result itself: who was registered in the last 7 days (but not in the last 5 minutes) has a customer in Billing
  ids=$(sync_sql openmrsdb root "$MYSQL_ROOT_PASSWORD" openmrs "select distinct i.identifier from patient p join patient_identifier i on i.patient_id=p.patient_id and i.voided=0 and i.preferred=1 where p.voided=0 and p.date_created between now() - interval 7 day and now() - interval 5 minute") || { echo "unknown the new patients can not be read"; exit; }
  n=$(grep -cE '^[A-Za-z0-9/_-]+$' <<< "$ids" || true); [ "$n" != 0 ] || { echo ok; exit; }
  have=$(sync_sql craterdb crater "$CRATER_DB_PASSWORD" crater "select count(distinct contact_name) from customers where contact_name in ($(grep -E '^[A-Za-z0-9/_-]+$' <<< "$ids" | sed "s/.*/'&'/" | paste -sd,))") && [[ "$have" =~ ^[0-9]+$ ]] || { echo "unknown Billing's customers can not be read"; exit; }
  [ "$have" -ge "$n" ] && echo ok || echo "missing $((n - have))"
) }
sync_age() { local a; a=$(timeout 15 docker inspect -f '{{.State.StartedAt}}' bahmni-lite-crater-atomfeed-1 2>/dev/null) && [ -n "$a" ] && echo $(( $(date +%s) - $(date -d "$a" +%s) )); }
# early sign: refused sign-ins in its last minute (since its own start), before a patient is late. 0 = refused, 1 = clean, 2 = can not be read
sync_refused() {
  local a f s out; a=$(sync_age) || return 2; [ "$a" -lt 60 ] || a=60; s=$(date -u -d "@$(( $(date +%s) - a ))" +%Y-%m-%dT%H:%M:%S)
  f=$(timeout 15 docker inspect -f '{{.LogPath}}' bahmni-lite-crater-atomfeed-1 2>/dev/null) && [ -r "$f" ] || return 2
  out=$(tail -c 3000000 "$f" | python3 -Ic 'import json, sys
for l in sys.stdin.buffer:
    try: j = json.loads(l)
    except ValueError: continue          # (the first line can be cut in the middle)
    if j.get("time", "") >= sys.argv[1]: sys.stdout.buffer.write(j.get("log", "").encode("utf-8", "replace"))' "$s" 2>/dev/null) || return 2
  grep -qE 'Unexpected response status 302|Could not authenticate with OpenMRS|JsonParseException' <<< "$out"
}
# worth a new start? Each start gets time to show what it can do: 45 seconds for the sign-in, 2 minutes to catch up
sync_stuck() { local a; a=$(sync_age) || return 1; { [ "$a" -ge 120 ] && [[ "$(sync_state)" = behind* ]]; } || { [ "$a" -ge 45 ] && sync_refused; }; }
sync_ok() { local a r=0; a=$(sync_age) && [ "$a" -ge 40 ] || return 1; [[ "$(sync_state)" =~ ^(ok|idle)$ ]] || return 1; sync_refused || r=$?; [ "$r" = 1 ]; }
services_ok() {
  local r=0
  documents_ok || { echo "stored documents can not be opened (the documents service does not reach OpenMRS)"; r=1; }
  reports_ok || { echo "reports can not be made (the reports service does not sign in to OpenMRS)"; r=1; }
  sync_ok || { echo "new patients do not surely reach Billing yet (sync: $(sync_state), started $(sync_age) s ago)"; r=1; }
  return $r
}
