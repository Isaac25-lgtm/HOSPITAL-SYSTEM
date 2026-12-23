#!/bin/bash
# Run a Playwright test script on the VM: run-test.sh <script.js> [extra env assignments...]
# Tests live in /opt/vipers/tests (uploaded as tests.tgz); screenshots land in /opt/vipers/tests/out.
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || source /tmp/00-guard.sh
set +e
PW_IMAGE=mcr.microsoft.com/playwright:v1.48.2-noble
# a test package is unpacked only when asked for (a leftover /tmp/tests.tgz must never replace newer tests)
mkdir -p /opt/vipers/tests && [ "${UNPACK_TESTS:-}" = 1 ] && [ -f /tmp/tests.tgz ] && tar -xzf /tmp/tests.tgz -C /opt/vipers/tests
find /opt/vipers/tests -maxdepth 1 -name '*.js' -exec sed -i 's/\r$//' {} +
cd /opt/vipers/tests
[ -d node_modules/playwright ] || docker run --rm -v /opt/vipers/tests:/t -w /t $PW_IMAGE npm i --silent --no-audit --no-fund playwright@1.48.2 >/dev/null 2>&1
source /opt/vipers/secrets/addons.env
HOSTS=$(grep ^DEMO_HOSTS /opt/vipers/edge/edge.env | cut -d= -f2 | tr -d ' ')
BASE="https://${HOSTS%%,*}"
# No owner password is given to a test, and secrets are passed by name only: until 12 Dec 2026 both owner passwords stood
# on this command line, where anyone who can list processes could read them.
export BASE GATE_CODE
OUTF=$(mktemp); trap 'rm -f "$OUTF"' EXIT
# HOSTMAP=name=number,... : a hospital's names, known only on its own network
HM=$(printf '%s\n' "${@:2}" | sed -n 's/^HOSTMAP=//p' | tr ',' '\n' | sed -n 's/^\([a-z0-9.-]*\)=\([0-9.]*\)$/--add-host \1:\2/p')
docker run --rm --ipc=host $HM -v /opt/vipers/tests:/t -w /t \
  -e BASE -e GATE_CODE \
  $(for kv in "${@:2}"; do echo "-e $kv"; done) \
  $PW_IMAGE node "$1" 2>&1 | tee "$OUTF"
RC=${PIPESTATUS[0]}
# One verdict for every acceptance suite (wf-*, ux-*), whatever the suite itself does (Codex audit 12 Dec 2026, finding 7):
# a failed check, a crash, an early end, no check at all, an uncaught page error or a server error all fail the run.
case "$(basename "$1")" in wf-*|ux-*) ;; *) exit "$RC" ;; esac
verdict() { echo "FAIL | verdict of the runner | $1"; BAD=1; }
BAD=0
[ "$RC" = 0 ] || verdict "the suite ended with code $RC"
grep -qE '^FAIL( |$)' "$OUTF" && BAD=1
grep -qE '^PASS ' "$OUTF" || verdict "no check passed"
grep -qE '^(RESULTS |ALL PASSED|RESULT:|END |=== )' "$OUTF" || verdict "the suite did not reach its end"
O=$(grep '^OUTSIDE ' "$OUTF" | head -3 | tr '\n' ';'); [ -z "$O" ] || verdict "pages asked the internet: $O"
# a suite that causes errors on purpose names them: "EXPECT_ERRORS <pattern> :: <why>"; only lines "SERVERERROR | <pattern>" are
# forgiven. Until 23 Dec 2026 the word alone switched this check off for the whole suite (Codex audit)
X=$(sed -n 's/^EXPECT_ERRORS \(.*\) :: .*/\1/p' "$OUTF" | paste -sd'|')
grep '^EXPECT_ERRORS ' "$OUTF" | grep -v ' :: ' > /dev/null && verdict "EXPECT_ERRORS without a pattern"
{
  E=$(grep -E '^(PAGEERROR|SERVERERROR) \| ' "$OUTF" | { [ -n "$X" ] && grep -vE "^SERVERERROR \| ($X)" || cat; } | sort | uniq -c | sort -rn | head -3 | sed 's/^ *//' | tr '\n' ';' | cut -c1-400)
  [ -z "$E" ] || verdict "errors in the pages: $E"
}
exit "$BAD"
