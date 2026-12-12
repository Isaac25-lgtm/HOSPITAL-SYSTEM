#!/bin/bash
# Proves "Clear my patients" on the live demo: two visitors register a patient each; the first one's gets a consultation, a
# laboratory result, a bill and payment, an appointment, a document and a ward bed. Visitor 1 clears: nothing of theirs may
# be left in any database, and every total of the hospital must be what it was. Prints PASS/FAIL; exit 1 on failure.
source "$(dirname "$0")/00-guard.sh" || exit 1
set +e -uo pipefail
source /opt/vipers/secrets/vipers.env; S=/opt/vipers/scripts; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; F=0
O() { docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" bahmni-lite-openmrsdb-1 mysql -uroot openmrs -N -e "$1" 2>&1 | grep -v -i "warning"; }
C() { docker exec -e MYSQL_PWD="$CRATER_DB_PASSWORD" bahmni-lite-craterdb-1 mysql -ucrater crater -N -e "$1" 2>&1 | grep -v -i warning; }
check() { if [ "$2" = 0 ]; then echo "PASS | $1 | $3"; else echo "FAIL | $1 | $3"; F=$((F + 1)); fi; }
run() { bash $S/run-test.sh "$@" > "$T/$1.$N" 2>&1; local rc=$?; check "$*" $rc "$(grep -ac '^PASS' "$T/$1.$N") passed$(grep -aE '^FAIL' "$T/$1.$N" | head -3 | cut -c1-200 | sed 's/^/; /' | tr '\n' ' ')"; }
totals() { echo "patients=$(O 'select count(*) from patient where voided=0') visits=$(O 'select count(*) from visit where voided=0') obs=$(O 'select count(*) from obs where voided=0') orders=$(O 'select count(*) from orders where voided=0') appointments=$(O 'select count(*) from patient_appointment where voided=0') beds=$(O 'select count(*) from bed_patient_assignment_map where date_stopped is null and voided=0') customers=$(C 'select count(*) from customers') invoices=$(C 'select count(*) from invoices') paid=$(C 'select coalesce(sum(amount),0) from payments')"; }
get() { grep -ao "$2=[0-9a-f-]*" "$T/wf-reception.js.$1" | head -1 | cut -d= -f2; }
BEFORE=$(totals); echo "before: $BEFORE"
N=1; run wf-reception.js; P1=$(get 1 PATIENT_UUID); T1=$(get 1 VISITOR); L1=$(grep -ao 'Register new patient | [0-9]* ms; [A-Za-z]* [A-Za-z]*' "$T/wf-reception.js.1" | awk '{print $NF}')
N=2; run wf-reception.js; P2=$(get 2 PATIENT_UUID); T2=$(get 2 VISITOR); N=1
[ -n "$P1" ] && [ -n "$P2" ] && [ -n "$T1" ] && [ -n "$T2" ]; check "two visitors with a ticket and a patient each" $? "$L1"
run wf-doctor.js PATIENT=$P1; run wf-lab.js PATIENT=$P1; run wf-billing.js LAST=$L1; run wf-appt-docs.js PATIENT=$P1 LAST=$L1; run wf-inpatient.js PATIENT=$P1 STAY=1
echo "with both patients: $(totals)"
I=$(O "select person_id from person where uuid='$P1'"); DOC=$(O "select c.content_url from document_reference d join document_reference_content c on c.document_reference_id=d.document_reference_id where d.subject_id=$I limit 1")
[ "$(O "select count(*) from bed_patient_assignment_map where patient_id=$I and date_stopped is null")" = 1 ]; check "patient 1 is in a ward bed before clearing" $? "document: ${DOC:-none}"
run wf-visitor-clear.js T1=$T1 P1=$P1 T2=$T2 P2=$P2
AFTER=$(totals); [ "$AFTER" = "$BEFORE" ]; check "every total of the hospital is what it was before" $? "$AFTER"
[ -n "$DOC" ] && [ ! -e "/var/lib/docker/volumes/bahmni-lite_bahmni-document-images/_data/$DOC" ]; check "the uploaded document file is gone" $? "${DOC:-no document was uploaded}"
python3 $S/billing-reconcile.py > "$T/rec"; check "billing still adds up" $? "$(grep FAULTS "$T/rec")"
tail -3 /var/log/vipers-clear.log; [ $F = 0 ] && echo "ALL PASSED" || { echo "RESULT: $F failed"; exit 1; }
