#!/bin/bash
# Update this server to a version on GitHub: fetched, tested, installed and checked by the server itself, so the
# operator's connection may drop at any time. If a check fails the previous version is put back.
#   vipers-update <branch or commit>   start (returns at once)
#   vipers-update status               where it stands, and the last result
#   vipers-update back                 put the previous version back
# Installed as /usr/local/bin/vipers-update. Demo server only: a hospital's server is refused.
# Not covered (said at the end when they changed): 02-configure, 03-edge (edge.env), 04-harden, 08, 09, 11, 12, 13, 14.
set -uo pipefail
REPO="${VIPERS_REPO:-Isaac25-lgtm/HOSPITAL-SYSTEM}"
R=/opt/vipers/releases; KIT=/root/vipers-hospital-deploy; E=/opt/vipers/edge; S=/opt/vipers/scripts
DCF=/opt/vipers/bahmni-docker/bahmni-lite/docker-compose.vipers.yml; G=/opt/vipers/branding/crater-guard
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ "$(cat /opt/vipers/profile 2>/dev/null)" = production ] && { echo "refusing: production server"; exit 1; }
[ -f /opt/vipers/tenant/is-tenant ] && { echo "refusing: hospital trial server"; exit 1; }
install -d -m 700 $R
say() { echo "$(date '+%H:%M:%S') $*"; }
state() { printf '%s\n' "$*" > $R/state.tmp && mv -f $R/state.tmp $R/state; say "$*"; }

case "${1:-status}" in
  status) echo "installed: $(cat $R/current 2>/dev/null || echo 'before the first update')"; echo "last update: $(cat $R/state 2>/dev/null || echo none)"
          systemctl is-active --quiet vipers-update && echo "(still running)"; tail -n "${2:-12}" $R/update.log 2>/dev/null; exit 0 ;;
  run|run-back) ;;                                           # the work itself, inside the service started below
  *) if [ "$1" != back ]; then [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$ ]] && [[ "$1" != *..* ]] || { echo "not a branch or commit: $1"; exit 1; }; fi
     systemctl is-active --quiet vipers-update && { echo "an update is already running"; exit 1; }
     # run a copy: the update replaces this very file
     install -m 700 "$(readlink -f "$0")" $R/running.sh; systemctl reset-failed vipers-update 2>/dev/null
     state "starting ($1)" > /dev/null
     if [ "$1" = back ]; then A=(run-back); else A=(run "$1"); fi
     systemd-run --quiet --unit=vipers-update --property=StandardOutput=truncate:$R/update.log --property=StandardError=append:$R/update.log \
       --setenv=HOME=/root --setenv=PATH="$PATH" /bin/bash $R/running.sh "${A[@]}" || { state "FAILED: could not start"; exit 1; }
     echo "started. See it with: vipers-update status"; exit 0 ;;
esac

exec 9>/run/vipers-ops.lock; flock -w 900 9 || { state "FAILED: another maintenance job holds the lock. Nothing was changed"; exit 1; }
export VIPERS_OPS_LOCK_HELD=1 VIPERS_EXPECTED_HOST="$(hostname)"
HOST=$(grep ^DEMO_HOSTS $E/edge.env | cut -d= -f2 | cut -d, -f1 | tr -d ' ')
same() { diff -rq "$1" "$2" > /dev/null 2>&1; }

# ---- is this version sound? Nothing on the server is touched here
precheck() {
  local D=$1 f t
  for f in scripts/vipers.sh scripts/update.sh edge/Caddyfile edge/addons/server.js edge/addons/public/vipers.js compose/docker-compose.vipers.yml tests/lib.js; do [ -s "$D/$f" ] || { say "missing: $f"; return 1; }; done
  for f in "$D"/scripts/*.sh; do bash -n "$f" || { say "syntax: $f"; return 1; }; done
  docker run --rm --network none -v "$D":/k:ro python:3.12-slim sh -c 'cd /k && python -I -c "
import ast,glob
for f in glob.glob(\"scripts/*.py\"): ast.parse(open(f,encoding=\"utf-8-sig\").read(),f)" && python -I tests/unit-ops.py && python -I tests/unit-reconcile.py && python -I tests/unit-stats-build.py' > $R/unit.log 2>&1 || { say "python checks failed"; grep -E "FAIL|Error" $R/unit.log | tail -3; return 1; }
  docker run --rm --network none -v "$D":/k:ro vipers/addons:1 sh -c 'cd /k && for f in edge/addons/*.js edge/addons/public/*.js edge/addons/public/stats/*.js tests/*.js; do node --check $f || exit 1; done' >> $R/unit.log 2>&1 || { say "script syntax"; tail -4 $R/unit.log; return 1; }
  for t in unit-ai unit-reset unit-stats-api unit-trial unit-trial-admission unit-trial-recovery unit-fhir-gate unit-account-gate unit-visitor unit-allergy unit-hosts unit-names unit-hospital-text unit-stats-refusal; do
    [ -f "$D/tests/$t.js" ] || continue
    docker run --rm --network none -v "$D/edge/addons":/app:ro -v "$D/tests":/t:ro -v "$D/edge":/edge:ro vipers/addons:1 node /t/$t.js >> $R/unit.log 2>&1 || { say "$t failed"; grep -E '^FAIL|Error' $R/unit.log | tail -3; return 1; }
  done
  docker run --rm --network none -v "$D":/k:ro vipers/addons:1 sh -c 'cd /k && node tests/unit-stats.js && node tests/unit-appt-guard.js' >> $R/unit.log 2>&1 || { say "screen unit tests failed"; return 1; }
  docker run --rm --network none --env-file $E/edge.env -v "$D/edge/Caddyfile":/etc/caddy/Caddyfile:ro vipers/caddy:1 caddy validate --config /etc/caddy/Caddyfile >> $R/unit.log 2>&1 || { say "web server settings are not valid"; tail -2 $R/unit.log; return 1; }
  say "the version is sound: $(grep -c '^PASS' $R/unit.log) checks"
}

# ---- make the server run the version in $1 (also used to go back: $2=back reuses the saved image)
apply() {
  local D=$1 mode=${2:-} web=0 bill=0 conf=0 was
  same "$D/edge/Caddyfile" $E/Caddyfile || web=1
  same "$D/config-overlay" $KIT/config-overlay && cmp -s "$D/scripts/07-branding.sh" $S/07-branding.sh || conf=1
  # (files are rewritten in place: single files mounted into containers must keep their identity)
  rsync -rc --inplace --delete --exclude=/public/site.json --chown=root:root --chmod=D755,F644 "$D/edge/addons/" $E/addons/ &&
  rsync -rc --inplace --chown=root:root --chmod=D755,F644 "$D/edge/caddy/" $E/caddy/ &&
  rsync -rc --inplace --chown=root:root --chmod=F644 "$D/edge/Caddyfile" $E/Caddyfile &&
  rsync -rc --delete --exclude=__pycache__ --chown=root:root --chmod=D755,F755 "$D/scripts/" $S/ &&
  rsync -rc --chown=root:root --chmod=D755,F644 "$D/tests/" /opt/vipers/tests/ || { say "copying failed"; return 1; }
  chown root:root $E $S /opt/vipers/tests; chmod 755 $E $S /opt/vipers/tests
  install -m 755 $S/vipers.sh /usr/local/bin/vipers; install -m 755 $S/update.sh /usr/local/bin/vipers-update
  install -m 644 "$D/edge/docker-compose.edge.yml" $E/docker-compose.edge.yml; cp $E/docker-compose.edge.yml "$(dirname $DCF)/docker-compose.edge.yml"
  cp "$D/compose/docker-compose.vipers.yml" $DCF; cp $DCF /opt/vipers/branding/docker-compose.vipers.yml.applied
  was=$(cat $G/*.php 2>/dev/null | md5sum)
  bash $S/stage-mounts.sh > /dev/null || { say "billing guard could not be built"; return 1; }
  [ "$was" = "$(cat $G/*.php | md5sum)" ] || bill=1
  if [ "$mode" = back ] && docker image inspect vipers/addons:previous > /dev/null 2>&1; then docker tag vipers/addons:previous vipers/addons:1
  else vipers dc build vipers-addons > $R/build.log 2>&1 || { say "building the add-on failed"; tail -3 $R/build.log; return 1; }; fi
  vipers dc up -d >> $R/build.log 2>&1 || { say "starting the services failed"; tail -3 $R/build.log; return 1; }
  # the add-on reads its texts at start
  docker restart bahmni-lite-vipers-addons-1 > /dev/null
  [ $web = 0 ] || docker restart bahmni-lite-caddy-1 > /dev/null
  [ $bill = 0 ] || { docker restart bahmni-lite-crater-php-1 bahmni-lite-crater-nginx-1 > /dev/null; say "billing restarted with its new guard"; }
  if [ $conf = 1 ]; then (cd "$D/scripts" && bash 07-branding.sh) > $R/branding.log 2>&1 || { say "settings overlay failed"; tail -2 $R/branding.log; return 1; }; docker restart bahmni-lite-template-service-1 > /dev/null; say "settings overlay renewed"; fi
  bash $S/05-demo-accounts.sh > $R/roles.log 2>&1; ! grep -E 'updated: [^2]|created: [^2]|check .*: [^O]' $R/roles.log || { say "roles not applied"; return 1; }
  [ ! -f $S/clinic-policy.sh ] || bash $S/clinic-policy.sh || { say "clinic settings not applied"; return 1; }
  # the trigger for "Clear my patients"
  [ ! -f $S/visitor-clear.sh ] || bash $S/visitor-clear.sh install > /dev/null || { say "the clearing service could not be set up"; return 1; }
  for i in 1 2 3 4; do bash $S/crater-policy.sh > /dev/null 2>&1 && break; sleep 5; [ $i != 4 ] || { say "billing rules not applied"; return 1; }; done
}

# ---- does the hospital work? Asked from outside, like a user
healthy() {
  local D=$1 i down f t
  vipers settle > /dev/null 2>&1 || true
  for i in $(seq 1 40); do
    [ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' https://$HOST/bahmni-v2/home/)" = 200 ] && [ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' https://$HOST/openmrs/ws/rest/v1/session)" = 200 ] &&
    [ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' https://${HOST/#demo./billing.}/login)" = 200 ] && break
    sleep 5; [ "$i" != 40 ] || { say "the demo or billing does not answer"; return 1; }
  done
  down=$(vipers dc ps -a --format '{{.Service}} {{.State}}' 2>/dev/null | awk '$2!="running"{print $1}' | tr '\n' ' '); [ -z "$down" ] || { say "not running: $down"; return 1; }
  t=$( source $S/auth-check.sh; type services_ok > /dev/null 2>&1 || exit 0; for i in $(seq 1 50); do vipers settle > /dev/null; W=$(services_ok) && exit 0; sleep 5; done; echo "$W" ); [ -z "$t" ] || { say "$t"; return 1; }
  [ "$(curl -s -m 20 https://$HOST/vipers-assets/vipers.js | md5sum | cut -c1-32)" = "$(md5sum < "$D/edge/addons/public/vipers.js" | cut -c1-32)" ] || { say "the demo does not serve this version"; return 1; }
  say "the demo and billing answer; signing in as every role"
  for t in "wf-cards.js 120" "wf-role-navigation.js 180"; do
    set -- $t   # (normally 35 and 55 seconds; a version that breaks sign-in is put back soon)
    timeout -k 10 "$2" bash $S/run-test.sh "$1" > "$R/$1.log" 2>&1 || { say "$1 failed"; grep -aE '^FAIL' "$R/$1.log" | head -4 | cut -c1-200; return 1; }
    say "$1: $(grep -ac '^PASS' "$R/$1.log") checks passed"
  done
}
clean_tests() { docker ps -q --filter ancestor=mcr.microsoft.com/playwright:v1.48.2-noble | xargs -r docker kill > /dev/null 2>&1; }

T0=$SECONDS
if [ "$1" = run-back ]; then
  [ -s $R/previous/kit/scripts/vipers.sh ] || { state "FAILED: no previous version is kept"; exit 1; }
  P=$(cat $R/previous/name); state "going back to $P"
  if apply $R/previous/kit back && healthy $R/previous/kit; then rsync -a --delete $R/previous/kit/ $KIT/; echo "$P" > $R/current; state "OK: back on $P ($((SECONDS - T0)) s)"; exit 0
  else clean_tests; state "FAILED: the previous version is installed but its checks did not pass. Look at the demo"; exit 1; fi
fi

REF=$2; state "fetching $REF from GitHub"
SHA=$(git ls-remote "https://github.com/$REPO.git" "refs/heads/$REF" 2>/dev/null | cut -c1-40)
[ -n "$SHA" ] || { [[ "$REF" =~ ^[0-9a-f]{7,40}$ ]] && SHA=$(curl -sf -m 30 "https://api.github.com/repos/$REPO/commits/$REF" | jq -r '.sha // empty'); }
[[ "${SHA:-}" =~ ^[0-9a-f]{40}$ ]] || { state "FAILED: GitHub has no branch or commit \"$REF\". Nothing was changed"; exit 1; }
N=${SHA:0:12}; NEW=$R/new; rm -rf $NEW; mkdir -p $NEW
curl -sfL -m 300 --retry 3 "https://codeload.github.com/$REPO/tar.gz/$SHA" | tar xz -C $NEW --strip-components=1 || { state "FAILED: the download did not complete. Nothing was changed"; exit 1; }
find $NEW -type f \( -name '*.sh' -o -name '*.js' -o -name '*.json' -o -name '*.py' -o -name '*.php' -o -name '*.css' -o -name '*.html' -o -name '*.svg' -o -name '*.txt' -o -name '*.yml' -o -name Caddyfile -o -name Dockerfile \) -exec sed -i 's/\r$//' {} +
# the new version may bring new installation steps: let its own updater do the work
if [ -z "${VIPERS_UPDATER_FRESH:-}" ] && [ -s $NEW/scripts/update.sh ] && ! cmp -s $NEW/scripts/update.sh $R/running.sh && bash -n $NEW/scripts/update.sh; then
  install -m 700 $NEW/scripts/update.sh $R/running.sh; exec 9>&-; VIPERS_UPDATER_FRESH=1 exec /bin/bash $R/running.sh run "$SHA"
fi
state "checking version $N before touching anything"
precheck $NEW || { state "REFUSED: version $N did not pass its own checks. Nothing was changed"; exit 1; }

# keep what runs now
OLD=$(cat $R/current 2>/dev/null || echo "the version before the first update")
rm -rf $R/previous.tmp; mkdir -p $R/previous.tmp; rsync -a $KIT/ $R/previous.tmp/kit/; echo "$OLD" > $R/previous.tmp/name
for d in edge/addons edge/caddy scripts; do rsync -a --delete --exclude=__pycache__ "/opt/vipers/$d/" "$R/previous.tmp/kit/$d/"; done   # what really runs, not what the kit says
cp $E/Caddyfile $E/docker-compose.edge.yml $R/previous.tmp/kit/edge/; cp $DCF $R/previous.tmp/kit/compose/docker-compose.vipers.yml
rm -rf $R/previous; mv $R/previous.tmp $R/previous; docker tag vipers/addons:1 vipers/addons:previous

state "installing $N"
if apply $NEW && healthy $NEW; then
  for f in 02-configure 03-edge 04-harden 08-install-ops 09-expiry 11-inpatient 12-daily-wipe 13-media 14-biostatistics; do cmp -s $NEW/scripts/$f.sh $R/previous/kit/scripts/$f.sh || say "NOTE: $f.sh changed; an update does not run it"; done
  rsync -a --delete $NEW/ $KIT/; echo "$N ($REF, $(date '+%F %H:%M'))" > $R/current; rm -rf $NEW
  state "OK: version $N is installed and checked ($((SECONDS - T0)) s)"; exit 0
fi
clean_tests; state "version $N failed its checks on the server; putting $OLD back"
if apply $R/previous/kit back && healthy $R/previous/kit; then state "ROLLED BACK: version $N failed, $OLD is running again and checked ($((SECONDS - T0)) s)"; exit 1; fi
clean_tests; state "FAILED: version $N failed and the previous version did not pass its checks either. Look at the demo now"; exit 1
