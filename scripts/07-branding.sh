#!/bin/bash
# Build the VIPERS config overlay from the release's own config files, and make the bahmni-config
# container apply it after every restart (the container re-copies its defaults on start).
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || source /tmp/00-guard.sh
set -e
SRC=/var/lib/docker/volumes/bahmni-lite_bahmni-config/_data/openmrs/apps
OV=/opt/vipers/branding/config-overlay/openmrs/apps
PUB=/opt/vipers/edge/addons/public
mkdir -p $OV/home $OV/registration/registrationCardLayout/images $OV/customDisplayControl/images
# overlay files kept in the kit (clinical dashboard, In-Patient app and labels); generated files below are separate
KIT_OV="$(cd "$(dirname "$0")/.." 2>/dev/null && pwd)/config-overlay/openmrs"
for sub in apps/clinical apps/adt i18n/adt; do
  [ -d "$KIT_OV/$sub" ] && mkdir -p "/opt/vipers/branding/config-overlay/openmrs/$sub" && cp -r "$KIT_OV/$sub/." "/opt/vipers/branding/config-overlay/openmrs/$sub/"
done

# Use pristine release copies (taken once) as the base, so re-runs never compound edits.
BASE=/opt/vipers/branding/release-base; mkdir -p $BASE
[ -f $BASE/whiteLabel.json ] || cp $SRC/home/whiteLabel.json $BASE/whiteLabel.json
[ -f $BASE/extension.json ]  || cp $SRC/home/extension.json  $BASE/extension.json

jq '.homePage.header_text = "<b>WELCOME TO<br />VIPERS HOSPITAL</b>"
  | .homePage.logo = "/bahmni_config/openmrs/apps/home/vipers-logo.png"
  | .loginPage.logo = "/bahmni_config/openmrs/apps/home/vipers-logo.png"
  | .helpLink.url = "/vipers-assets/help.html"
  | .landingPage |= map(
      if .name == "crater" then (del(.linkPrefix) | .link = "/vipers-gate/to-billing" | .title = "Billing & Payments")
      elif .name == "metabase" then .enabled = false
      elif .name == "clinicalService" then .title = "VIPERS HOSPITAL EMR"
      else . end)' $BASE/whiteLabel.json > $OV/home/whiteLabel.json

# The In-Patient tile (.adt) is added by 11-inpatient.sh. Keep it when this script is re-run, or the regenerated
# files (from the stock base) would drop it and the ward screens would vanish from Home (Codex hospital review 2026-12-11).
# Home tiles follow the patient's journey (owner, 12 Dec 2026): Registration > Clinical > Lab Entry > In-Patient >
# Billing > Appointment Scheduling > Patient Documents, then Reports, Admin, Form Builder (Biostatistics is added
# last by vipers.js). Bahmni sorts tiles by "order"; equal numbers left them in a muddle, so every tile gets its own.
TILE_ORDER='{"registration":1,"registrationNew":1,"clinical":2,"labLite":3,"adt":4,"vipersBilling":5,"appointmentScheduling":6,"patientDocumentUpload":7,"reports":8,"admin":9,"implementerInterface":10,"registrationLegacy":11}'
order_tiles() { jq --argjson o "$TILE_ORDER" 'with_entries(if $o[.key] != null then .value.order = $o[.key] else . end)' "$1" > "$1.tmp" && mv -f "$1.tmp" "$1"; }
keep_adt() { [ -s "$1" ] && jq -c '.adt // empty' "$1" 2>/dev/null || true; }
ADT1=$(keep_adt $OV/home/extension.json); ADT2=$(keep_adt $OV/home/v2/extension.json)
jq --arg adt "$ADT1" 'del(.atomfeedConsole)
  | .vipersBilling = {
      id: "vipers.billing", extensionPointId: "org.bahmni.home.dashboard", type: "link",
      label: "Billing", translationKey: "Billing", url: "/vipers-gate/to-billing",
      icon: "fa fa-money", order: 5, requiredPrivilege: "app:billing" }
  | if $adt != "" then .adt = ($adt | fromjson) else . end' $BASE/extension.json > $OV/home/extension.json

# Bahmni 2.0 React home reads home/v2/extension.json (Font Awesome 6 icon names)
mkdir -p $OV/home/v2
[ -f $BASE/extension-v2.json ] || cp $SRC/home/v2/extension.json $BASE/extension-v2.json
jq --arg adt "$ADT2" 'del(.atomfeedConsole)
  | .vipersBilling = {
      id: "vipers.billing", extensionPointId: "org.bahmni.home.dashboard", type: "link",
      translationKey: "Billing", url: "/vipers-gate/to-billing",
      icon: "fa-file-invoice-dollar", order: 5, requiredPrivilege: "app:billing" }
  | if $adt != "" then .adt = ($adt | fromjson) else . end' $BASE/extension-v2.json > $OV/home/v2/extension.json

order_tiles $OV/home/extension.json; order_tiles $OV/home/v2/extension.json

cp $PUB/vipers-logo.png $OV/home/vipers-logo.png
cp $PUB/vipers-logo.png $OV/home/logo.png
cp $PUB/vipers-logo.png $OV/registration/registrationCardLayout/images/bahmniLogo.png
cp $PUB/vipers-logo.png $OV/customDisplayControl/images/bahmniLogo.png

# Printed papers (prescription, registration card). The stock wording is another hospital's: "Bahmni Hospital (Registered)",
# an address in India, its clinic days and hours (found 12 Dec 2026 by reading what is actually printed). The address
# matches the billing invoices (06-crater.sh); a hospital sets its own with HOSPITAL_NAME / HOSPITAL_ADDRESS.
CFG=/var/lib/docker/volumes/bahmni-lite_bahmni-config/_data
PT=/opt/vipers/branding/config-overlay/print-templates/_i18n; mkdir -p $PT $BASE/print-i18n
for l in en es; do
  [ -f $BASE/print-i18n/$l.json ] || cp $CFG/print-templates/_i18n/$l.json $BASE/print-i18n/$l.json
  jq --arg n "${HOSPITAL_NAME:-VIPERS HOSPITAL}" --arg a "${HOSPITAL_ADDRESS:-Plot 00, Demo Road, Kampala (fictional demo address)}" '
    .REGISTRATION_INSTITUTION_NAME = $n | .BAHMNI = $n | .REGISTRATION_INSTITUTION_REGISTERED = ""
    | .REGISTRATION_INSTITUTION_ADDRESS = $a' $BASE/print-i18n/$l.json > $PT/$l.json
done
jq '.TEHSIL = "District" | .VILLAGE = "Town / Parish"
  | .NOTICE_BRING_CARD = "Bring this card to every visit."
  | .NOTICE_TAKE_MEDICINES = "Take your medicines as the doctor explained."
  | .NOTICE_REGISTRATION_TIMINGS = "Ask at Reception for clinic days and times."
  | .NOTICE_OPD_DAYS = "If you cannot keep an appointment, tell Reception."
  | .NOTICE_SUNDAY_HOLIDAY = "If you lose this card, report it at Reception."
  | .CAUTION_SMOKING = "Smoking and chewing tobacco can cause cancer, heart disease and lung disease."' $PT/en.json > $PT/en.tmp && mv -f $PT/en.tmp $PT/en.json
# the card asks for bahmni-icon.png, which the release does not ship (broken picture on every card)
cp $PUB/vipers-mark.png $OV/registration/registrationCardLayout/images/bahmni-icon.png

# Registration for Uganda (22 Dec 2026): names may hold a hyphen, apostrophe, space or accent (Ng'ang'a, Nakato-Ssali were
# refused); a phone number is asked for but not demanded (a child or an unconscious patient may have none); any place can be
# typed (the stock form only took places from an Indian sample list). Labels and districts: clinic-policy.sh.
mkdir -p $OV/registration/v2
[ -f $BASE/registration-v2-app.json ] || cp $SRC/registration/v2/app.json $BASE/registration-v2-app.json
jq --arg n "^[A-Za-z\u00C0-\u017F][A-Za-z\u00C0-\u017F' .\u2019-]*\$" '
  .fieldValidation.firstName.pattern = $n | .fieldValidation.middleName.pattern = $n | .fieldValidation.lastName.pattern = $n
  | (.patientInformation.contactInformation.attributes[] | select(.field == "phoneNumber") | .required) = false
  | del(.patientInformation.addressHierarchy.strictAutocompleteFromLevel)' $BASE/registration-v2-app.json > $OV/registration/v2/app.json
mkdir -p $PT/../prescriptions; [ -f $BASE/prescription.html ] || cp $CFG/print-templates/prescriptions/template.html $BASE/prescription.html
sed -e 's#Village / Town: <span#Town / Parish: <span#' -e 's#P\.O: <span#Village: <span#' $BASE/prescription.html > $PT/../prescriptions/template.html

# Appointment form: it reads config.prioritiesForDateless without checking that it exists. Missing, its date handler
# crashes after every typed date and never clears the "date is required" warning. Say explicitly: none.
mkdir -p $OV/appointments
[ -f $BASE/appointments-app.json ] || cp $SRC/appointments/app.json $BASE/appointments-app.json
jq '.config.prioritiesForDateless //= []' $BASE/appointments-app.json > $OV/appointments/app.json

# Compose override: apply the overlay after the stock copy, on every start.
OVR=/opt/vipers/bahmni-docker/bahmni-lite/docker-compose.vipers.yml
if ! grep -q vipers_overlay $OVR; then
cat >> $OVR <<'EOF'

  bahmni-config:
    volumes:
      - /opt/vipers/branding/config-overlay:/etc/vipers_overlay:ro
    entrypoint: ["/bin/sh", "-c", "cp -r /etc/bahmni_config /usr/local/ && cp -r /etc/vipers_overlay/. /usr/local/bahmni_config/ && echo 'VIPERS overlay applied' && exec sleep infinity"]
EOF
fi
cp $OVR /opt/vipers/branding/docker-compose.vipers.yml.applied
vipers dc up -d bahmni-config 2>&1 | grep -E 'Started|Recreated|Error' || true
# "up -d" leaves a running container alone when the compose file is unchanged, so the overlay written above
# would not be copied until the next restart (this happened on 2026-12-10: the stock dashboard and home page
# stayed live). Restart it so the copy runs now, then check every overlay file is live.
docker restart bahmni-lite-bahmni-config-1 >/dev/null
sleep 4
docker logs --tail 2 bahmni-lite-bahmni-config-1
STALE=$(cd /opt/vipers/branding/config-overlay && find . -type f | while read f; do cmp -s "$f" "/var/lib/docker/volumes/bahmni-lite_bahmni-config/_data/$f" || echo "$f"; done)
[ -z "$STALE" ] || { echo "VIPERS overlay not applied for: $STALE"; exit 1; }
jq -r '.homePage.header_text, .loginPage.logo, (.landingPage[] | "\(.name) enabled=\(.enabled) \(.link // .linkPrefix)")' $SRC/home/whiteLabel.json
jq -r 'keys | join(", ")' $SRC/home/extension.json
