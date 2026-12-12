#!/bin/bash
# Multi-patient, multi-visit journey with consistency and totals checks (acceptance; creates made-up test patients).
#   journey-multi.sh [N]        N patients (default 3), each:
#     visit 1: register + start visit, consultation, lab result, invoice + payment
#     visit 2: (visit 1 closed) new visit from the patient record, consultation, lab result, appointment + document,
#              invoice + payment, admission -> transfer -> discharge
#   then: per-patient and per-visit consistency (databases), totals before/after, what the dashboards display,
#   and the Biostatistics figures recounted independently (stats-check.py).
# Prints PASS/FAIL lines and a summary; exits 1 on any failure. Test data stays until Reset demo or cleanup-test-data.sh (public demo).
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || { [ "$(uname -s)" = Linux ] || exit 1; }
set +e -uo pipefail   # (00-guard.sh turns on errexit; these checks must run on after a failing command)
N="${1:-3}"
S=/opt/vipers/scripts; RT="bash $S/run-test.sh"
source /opt/vipers/secrets/vipers.env
API=https://127.0.0.1:8443/openmrs/ws/rest/v1
q() { curl -sk --max-time 30 -u "superman:$OPENMRS_OWNER_PASSWORD" -H 'Accept: application/json' -H 'Content-Type: application/json' "$@"; }
O() { docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" bahmni-lite-openmrsdb-1 mysql -uroot openmrs -N -e "$1" 2>&1 | grep -v -i "warning"; }   # (errors stay visible in the check notes)
C() { docker exec -e MYSQL_PWD="$CRATER_DB_PASSWORD" bahmni-lite-craterdb-1 mysql -ucrater crater -N -e "$1" 2>&1 | grep -v -i "warning"; }
FAILS=0; SUITE_FAILS=0
check() { if [ "$2" = 0 ]; then echo "PASS | $1 | $3"; else echo "FAIL | $1 | $3"; FAILS=$((FAILS + 1)); fi; }
suite() {  # suite LABEL test.js [ENV...] -> runs a UI suite, prints its tally, returns its output in $OUT
  # a suite counts as passed only if the process exited 0, reached its last line (RESULTS/ERRORS summary) and printed
  # at least one PASS and no FAIL: a crash after an early PASS is a failure (Codex review 2026-12-11)
  local label=$1; shift
  local rc=0
  OUT=$($RT "$@" 2>&1) || rc=$?
  local p f end; p=$(echo "$OUT" | grep -c '^PASS'); f=$(echo "$OUT" | grep -c '^FAIL'); end=$(echo "$OUT" | grep -cE '^(RESULTS|ERRORS) ')
  local why=""
  [ "$rc" = 0 ] || why="$why exit status $rc;"
  [ "$end" != 0 ] || why="$why did not reach its end;"
  [ "$p" != 0 ] || why="$why no PASS;"
  echo "   $label: $p passed, $f failed${why:+ (CRASHED:$why)}"
  echo "$OUT" | grep '^FAIL' | cut -c1-160 | sed 's/^/      /'
  if [ "$f" != 0 ] || [ -n "$why" ]; then SUITE_FAILS=$((SUITE_FAILS + 1)); fi
}
snapshot() {  # one line of totals, straight from the databases
  echo "patients=$(O 'select count(*) from patient where voided=0') visits=$(O 'select count(*) from visit where voided=0')" \
       "lab_orders=$(O "select count(*) from orders o join order_type t on t.order_type_id=o.order_type_id where t.name='Lab Order' and o.voided=0")" \
       "drug_orders=$(O "select count(*) from orders o join order_type t on t.order_type_id=o.order_type_id where t.name='Drug Order' and o.voided=0")" \
       "appointments=$(O 'select count(*) from patient_appointment where voided=0')" \
       "admitted=$(O 'select count(*) from bed_patient_assignment_map where date_stopped is null')" \
       "invoices=$(C 'select count(*) from invoices') invoiced=$(C 'select coalesce(sum(total),0)/100 from invoices')" \
       "payments=$(C 'select count(*) from payments') paid=$(C 'select coalesce(sum(amount),0)/100 from payments') due=$(C 'select coalesce(sum(due_amount),0)/100 from invoices')" \
       "customers=$(C 'select count(*) from customers')"
}
val() { echo "$1" | tr ' ' '\n' | sed -n "s/^$2=//p"; }

BEFORE=$(snapshot); echo "BEFORE: $BEFORE"
declare -a UUIDS LASTS V1OBS V1ID
for i in $(seq 1 "$N"); do
  echo "=== patient $i of $N"
  echo " visit 1"
  suite reception wf-reception.js
  U=$(echo "$OUT" | grep -o 'PATIENT_UUID=[0-9a-f-]*' | cut -d= -f2)
  L=$(echo "$OUT" | grep -o 'Register new patient | [0-9]* ms; [A-Za-z]* [A-Za-z]*' | awk '{print $NF}')
  [ -n "$U" ] && [ -n "$L" ] || { check "patient $i registered" 1 "no uuid/name from reception"; continue; }
  UUIDS[$i]=$U; LASTS[$i]=$L; echo "   patient: $L ($U)"
  suite doctor wf-doctor.js PATIENT=$U
  suite lab wf-lab.js PATIENT=$U
  suite billing wf-billing.js LAST=$L
  PID=$(O "select patient_id from patient p join person_name n on n.person_id=p.patient_id where n.family_name='$L' and p.voided=0 limit 1")
  V1ID[$i]=$(O "select visit_id from visit where patient_id=$PID and voided=0 and date_stopped is null order by visit_id desc limit 1")
  V1OBS[$i]=$(O "select count(*) from obs where voided=0 and encounter_id in (select encounter_id from encounter where visit_id=${V1ID[$i]:-0})")
  VU=$(q "$API/visit?patient=$U&includeInactive=false&v=custom:(uuid)" | jq -r '.results[0].uuid // empty')
  [ -n "$VU" ] && q -o /dev/null -w '' -d "{\"stopDatetime\":\"$(date -u +%Y-%m-%dT%H:%M:%S.000+0000)\"}" "$API/visit/$VU"
  echo "   visit 1 closed (${V1OBS[$i]} observations recorded in it)"
  echo " visit 2"
  suite start-visit wf-start-visit.js PATIENT=$U
  suite doctor wf-doctor.js PATIENT=$U CASE=followup
  suite lab wf-lab.js PATIENT=$U CASE=followup
  suite appointment+document wf-appt-docs.js PATIENT=$U LAST=$L
  suite billing wf-billing.js LAST=$L CASE=followup
  suite ward wf-inpatient.js PATIENT=$U
done
AFTER=$(snapshot); echo "AFTER:  $AFTER"

echo "=== per patient and per visit"
for i in $(seq 1 "$N"); do
  U=${UUIDS[$i]:-}; L=${LASTS[$i]:-}; [ -n "$U" ] || continue
  PID=$(O "select patient_id from patient p join person_name n on n.person_id=p.patient_id where n.family_name='$L' and p.voided=0 limit 1")
  np=$(O "select count(*) from patient p join person_name n on n.person_id=p.patient_id where n.family_name='$L' and p.voided=0")
  [ "$np" = 1 ]; check "$L: exactly one patient record" $? "$np"
  opd=$(O "select count(*) from visit v join visit_type t on t.visit_type_id=v.visit_type_id where v.patient_id=$PID and v.voided=0 and t.name='OPD'")
  [ "${opd:-0}" -ge 2 ]; check "$L: two OPD visits" $? "$opd OPD visit(s); all: $(O "select group_concat(t.name order by v.visit_id) from visit v join visit_type t on t.visit_type_id=v.visit_type_id where v.patient_id=$PID and v.voided=0")"
  noconsult=$(O "select count(*) from visit v join visit_type t on t.visit_type_id=v.visit_type_id where v.patient_id=$PID and v.voided=0 and t.name='OPD' and not exists (select 1 from encounter e join encounter_type et on et.encounter_type_id=e.encounter_type where e.visit_id=v.visit_id and e.voided=0 and et.name='Consultation')")
  [ "${noconsult:-1}" = 0 ]; check "$L: every OPD visit has its consultation" $? "visits without one: $noconsult"
  labs=$(O "select count(*) from orders o join order_type t on t.order_type_id=o.order_type_id where t.name='Lab Order' and o.patient_id=$PID and o.voided=0 and o.order_action='NEW'")
  # Lab Entry records a result as its own LAB_RESULT encounter in the visit, not linked to the order row; its result obs
  # carries the ordered test's concept (a panel's results sit in a group with that concept). Each ordered test must
  # have ITS OWN result in the same visit: one test's result must not satisfy another (Codex hospital review 2026-12-11).
  pending=$(O "select count(*) from orders o join order_type t on t.order_type_id=o.order_type_id join encounter e on e.encounter_id=o.encounter_id where t.name='Lab Order' and o.patient_id=$PID and o.voided=0 and o.order_action='NEW' and not exists (select 1 from obs r left join obs g on g.obs_id=r.obs_group_id join encounter re on re.encounter_id=r.encounter_id join encounter_type rt on rt.encounter_type_id=re.encounter_type where re.visit_id=e.visit_id and re.voided=0 and r.voided=0 and rt.name='LAB_RESULT' and (r.concept_id=o.concept_id or g.concept_id=o.concept_id))")
  [ "${labs:-0}" -ge 2 ] && [ "${pending:-1}" = 0 ]; check "$L: every ordered lab test has its own result in its visit" $? "$labs ordered, $pending without a result for that test"
  drugs=$(O "select count(*) from orders o join order_type t on t.order_type_id=o.order_type_id where t.name='Drug Order' and o.patient_id=$PID and o.voided=0 and o.order_action='NEW'")
  [ "${drugs:-0}" -ge 2 ]; check "$L: prescriptions in both visits" $? "$drugs drug order(s)"
  now1=$(O "select count(*) from obs where voided=0 and encounter_id in (select encounter_id from encounter where visit_id=${V1ID[$i]:-0})")
  [ "$now1" = "${V1OBS[$i]}" ]; check "$L: visit 1 history unchanged after visit 2" $? "${V1OBS[$i]} observations then, $now1 now"
  appt=$(O "select count(*) from patient_appointment where patient_id=$PID and voided=0")
  [ "${appt:-0}" -ge 1 ]; check "$L: appointment booked" $? "$appt"
  # (Bahmni 2.0 keeps an upload as a document_reference with content pointing at the file in the document volume;
  #  the journey uploads one referral letter, in visit 2) - the record AND its file must exist
  docf=$(O "select c.content_url from document_reference d join document_reference_content c on c.document_reference_id=d.document_reference_id where d.subject_id=$PID and d.voided=0 and c.voided=0")
  ndoc=$(echo "$docf" | grep -c .); nfile=0
  while IFS= read -r f; do [ -n "$f" ] && [ -s "/var/lib/docker/volumes/bahmni-lite_bahmni-document-images/_data/$f" ] && nfile=$((nfile + 1)); done <<<"$docf"
  [ "$ndoc" = 1 ] && [ "$nfile" = 1 ]; check "$L: the uploaded document is on the record and its file is stored" $? "$ndoc document(s), $nfile file(s) present"
  cust=$(C "select id from customers where name like '%$L%'")
  ncust=$(echo "$cust" | grep -c .); ninv=$(C "select count(*) from invoices where customer_id='${cust%%$'\n'*}'"); npay=$(C "select count(*) from payments where customer_id='${cust%%$'\n'*}'")
  [ "$ncust" = 1 ] && [ "$ninv" = 2 ] && [ "$npay" = 2 ]; check "$L: billing - one customer, one invoice and one payment per visit" $? "customers $ncust, invoices $ninv, payments $npay"
  HNO=$(O "select identifier from patient_identifier where patient_id=$PID and voided=0 and preferred=1 limit 1")
  rec=$(python3 $S/billing-reconcile.py --patient "$HNO" --strict 2>&1); check "$L: bills match the visits and what the doctor ordered ($HNO)" $? "$(echo "$rec" | tr '\n' ';' | cut -c1-300)"
  held=$(O "select count(*) from bed_patient_assignment_map where patient_id=$PID and date_stopped is null")
  adm=$(O "select count(*) from encounter e join encounter_type t on t.encounter_type_id=e.encounter_type where e.patient_id=$PID and e.voided=0 and t.name in ('ADMISSION','DISCHARGE')")
  [ "$held" = 0 ] && [ "${adm:-0}" -ge 2 ]; check "$L: admitted and discharged, bed released" $? "admission/discharge encounters $adm, beds held $held"
done

echo "=== totals (after minus before)"
d() { awk -v a="$(val "$AFTER" "$1")" -v b="$(val "$BEFORE" "$1")" 'BEGIN { printf "%g", a - b }'; }
made=0; for i in $(seq 1 "$N"); do [ -n "${UUIDS[$i]:-}" ] && made=$((made + 1)); done
[ "$(d patients)" = "$made" ]; check "new patients = patients registered" $? "+$(d patients) (expected $made)"
[ "$(d visits)" -ge $((2 * made)) ]; check "visits added >= 2 per patient" $? "+$(d visits)"
[ "$(d invoices)" = $((2 * made)) ] && [ "$(d payments)" = $((2 * made)) ]; check "billing: 2 invoices and 2 payments per patient" $? "invoices +$(d invoices), payments +$(d payments)"
[ "$(d customers)" = "$made" ]; check "billing: one new customer per new patient (sync)" $? "+$(d customers)"
dd=$(awk -v i="$(d invoiced)" -v p="$(d paid)" -v u="$(d due)" 'BEGIN { printf "%g", (i - p) - u }')
[ "$dd" = 0 ]; check "billing: amount due changed by exactly invoiced minus paid" $? "invoiced +$(d invoiced), paid +$(d paid), due +$(d due) UGX"
[ "$(d admitted)" = 0 ]; check "ward: no bed left occupied by the test patients" $? "admitted +$(d admitted)"

echo "=== dashboards show the database figures"
DASH=$($RT dash-check.js 2>&1 | sed -n 's/^DASH //p')
echo "   displayed: $DASH"
active=$(O 'select count(*) from visit where voided=0 and date_stopped is null')
today=$(O 'select count(*) from visit where voided=0 and date(date_started)=curdate()')
apptoday=$(O "select count(*) from patient_appointment where voided=0 and date(start_date_time)=curdate() and status<>'Cancelled'")
admitted=$(O 'select count(*) from bed_patient_assignment_map where date_stopped is null')
beds=$(q "$API/admissionLocation?v=default" | jq '[.results[] | (.totalBeds - .occupiedBeds)] | add')
cap() { awk -v n="$1" 'BEGIN { print (n >= 100 ? "100+" : n) }'; }
dv() { echo "$DASH" | jq -r --arg r "$1" --arg k "$2" '.[$r][$k] // "missing"'; }
[ "$(dv admin 'Patients in clinic now')" = "$(cap "$active")" ]; check "Home: patients in clinic now" $? "shown $(dv admin 'Patients in clinic now'), database $active"
[ "$(dv admin 'Visits started today')" = "$(cap "$today")" ]; check "Home: visits started today" $? "shown $(dv admin 'Visits started today'), database $today"
[ "$(dv admin 'Appointments today')" = "$apptoday" ]; check "Home: appointments today" $? "shown $(dv admin 'Appointments today'), database $apptoday"
[ "$(dv admin 'Patients admitted')" = "$admitted" ]; check "Home: patients admitted" $? "shown $(dv admin 'Patients admitted'), database $admitted"
[ "$(dv nurse 'Beds available')" = "$beds" ]; check "Home (ward nurse): beds available" $? "shown $(dv nurse 'Beds available'), wards $beds"
due=$(C 'select round(coalesce(sum(due_amount),0)/100) from invoices'); ninv=$(C 'select count(*) from invoices'); ncus=$(C 'select count(*) from customers')
[ "$(dv billing 'Amount Due' | cut -d. -f1)" = "$due" ]; check "Billing dashboard: amount due" $? "shown $(dv billing 'Amount Due'), database $due"
[ "$(dv billing Invoices)" = "$ninv" ]; check "Billing dashboard: invoices" $? "shown $(dv billing Invoices), database $ninv"
[ "$(dv billing Customers)" = "$ncus" ]; check "Billing dashboard: customers" $? "shown $(dv billing Customers), database $ncus"

echo "=== Biostatistics figures match the databases (independent recount)"
SC=$(python3 /opt/vipers/scripts/stats-check.py 2>&1); echo "$SC" | grep -E '^(PASS|FAIL|window)'
n=$(echo "$SC" | sed -n 's/^=== stats-check: \([0-9]*\) failed$/\1/p'); FAILS=$((FAILS + ${n:-1}))

echo "=== SUMMARY: $made patient(s), $((made * 2)) visits | UI suites with failures: $SUITE_FAILS | consistency/total checks failed: $FAILS"
[ "$FAILS" = 0 ] && [ "$SUITE_FAILS" = 0 ]
