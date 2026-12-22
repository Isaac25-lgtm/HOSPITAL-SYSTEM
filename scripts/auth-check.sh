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
#  - Billing sync: brings every new patient to Billing. Refused sign-ins in its last minute (since its own start) = stuck
sync_since() { local a b; a=$(date -d "$(docker inspect -f '{{.State.StartedAt}}' bahmni-lite-crater-atomfeed-1)" +%s); b=$(( $(date +%s) - 60 )); echo $(( a > b ? a : b )); }
sync_stuck() { docker logs --since "$(sync_since)" bahmni-lite-crater-atomfeed-1 2>&1 | grep -E 'Unexpected response status 302|Could not authenticate with OpenMRS|JsonParseException' > /dev/null; }
sync_ok() { [ $(( $(date +%s) - $(sync_since) )) -ge 40 ] && ! sync_stuck; }
services_ok() {
  local r=0
  documents_ok || { echo "stored documents can not be opened (the documents service does not reach OpenMRS)"; r=1; }
  reports_ok || { echo "reports can not be made (the reports service does not sign in to OpenMRS)"; r=1; }
  sync_ok || { echo "new patients do not reach Billing yet (the sync service does not sign in to OpenMRS)"; r=1; }
  return $r
}
