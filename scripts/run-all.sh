#!/bin/bash
# Final acceptance run: every suite in order against the public HTTPS URL, results saved as JSON.
#   run-all.sh            -> /opt/vipers/tests/out/results/*.json + summary.txt
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || source /tmp/00-guard.sh
set +e
OUT=/opt/vipers/tests/out/results; mkdir -p $OUT; rm -f $OUT/*.json
RT="bash $(dirname "$0")/run-test.sh"; [ -f "$(dirname "$0")/run-test.sh" ] || RT="bash /tmp/run-test.sh"
# Keep a suite's results. Suites without a RESULTS line are read from their PASS/FAIL lines. A suite that never reached
# its end ("RESULTS", "ALL PASSED", "RESULT:", "END") gets a failed entry, so a crash can never look like a pass.
save() {
  local t v; t=$(cat)
  if echo "$t" | grep -q '^RESULTS '; then echo "$t" | grep '^RESULTS ' | tail -1 | sed 's/^RESULTS //' > "$OUT/$1.json"
  else
    { echo "$t" | grep -E '^(PASS|FAIL) \|'; echo "$t" | grep -qE '^(ALL PASSED|RESULT:|END )' || echo 'FAIL | the suite did not reach its end'; } \
      | jq -R 'split(" | ") | { step: .[1], pass: (.[0] == "PASS"), note: (.[2:] | join(" | ")) }' | jq -s . > "$OUT/$1.json"
  fi
  # what only the runner can see (page errors, a bad exit) counts as a failed check of the suite
  v=$(echo "$t" | grep '^FAIL | verdict of the runner' || true)
  [ -z "$v" ] || { jq --arg v "$v" '. + [{ step: "verdict of the runner", pass: false, note: $v }]' "$OUT/$1.json" > "$OUT/$1.tmp" 2>/dev/null && mv -f "$OUT/$1.tmp" "$OUT/$1.json" || echo '[{"step":"verdict of the runner","pass":false,"note":"unreadable results"}]' > "$OUT/$1.json"; }
}
log() { tee -a $OUT/run.log; }
: > $OUT/run.log

echo "### reception" | log
$RT wf-reception.js 2>&1 | log | tee /tmp/rec.out | save reception
P=$(grep -o 'PATIENT_UUID=[0-9a-f-]*' /tmp/rec.out | cut -d= -f2)
LAST=$(grep -o 'Register new patient | [0-9]* ms; [A-Za-z]* [A-Za-z]*' /tmp/rec.out | awk '{print $NF}')
echo "test patient: $LAST $P" | log
echo "### doctor" | log;     $RT wf-doctor.js PATIENT=$P 2>&1 | log | save doctor
echo "### lab" | log;        $RT wf-lab.js PATIENT=$P 2>&1 | log | save lab
echo "### appt+docs" | log;  $RT wf-appt-docs.js PATIENT=$P LAST=$LAST 2>&1 | log | save appointments-documents
echo "### billing" | log;    $RT wf-billing.js LAST=$LAST 2>&1 | log | save billing
echo "### appointment times" | log; $RT wf-appt-time.js PATIENT=$P LAST=$LAST 2>&1 | log | save appointment-times
echo "### printed papers" | log; $RT wf-prints.js PATIENT=$P EMPTY=${EMPTY_PATIENT:-none} 2>&1 | log | save printed-papers
echo "### reports" | log;    $RT wf-reports.js 2>&1 | log | save reports
echo "### roles" | log;      $RT wf-role-navigation.js 2>&1 | log | save role-navigation
echo "### addresses" | log; $RT wf-addresses.js 2>&1 | log | save addresses
echo "### home cards" | log; $RT wf-home-cards.js 2>&1 | log | save home-cards
echo "### access limits" | log; $RT wf-access-limits.js PATIENT=$P SYSDEV=$(docker exec bahmni-lite-openmrsdb-1 sh -c 'mysql -N -uroot -p"$MYSQL_ROOT_PASSWORD" openmrs -e "select uuid from role where role=\"System Developer\""' 2>/dev/null) 2>&1 | log | save access-limits
echo "### admin" | log;      $RT wf-admin.js 2>&1 | log | save admin
echo "### tour" | log;       $RT wf-tour.js 2>&1 | log | save walkthrough-session
echo "### ai" | log;         $RT wf-ai.js 2>&1 | log | save help-ai
echo "### ux" | log;         $RT wf-ux.js PATIENT=$P 2>&1 | log | save ux
echo "### perf" | log;       $RT wf-perf.js PATIENT=$P USERS=6 2>&1 | log | save performance
echo "### inpatient" | log;  $RT wf-inpatient.js PATIENT=$P 2>&1 | log | save inpatient
echo "$LAST $P" > $OUT/test-patient.txt
echo "### SUMMARY" | log
BAD=0
for f in $OUT/*.json; do
  n=$(basename $f .json); t=$(jq length $f 2>/dev/null || echo 0); p=$(jq '[.[] | select(.pass)] | length' $f 2>/dev/null || echo 0)
  echo "$n: $p/$t passed" | log
  # an empty or unreadable result file means the suite crashed: that is a failure, not a pass
  [ "$t" -gt 0 ] && [ "$p" = "$t" ] || BAD=1
done
[ "$BAD" = 0 ] && echo "RESULT: ALL PASSED" | log || { echo "RESULT: FAILURES (see above)" | log; exit 1; }
