#!/bin/bash
# VIPERS HOSPITAL server management (installed as /usr/local/bin/vipers on the VM).
#   vipers up | down | restart [svc] | ps | logs [svc] | health | pull | settle
set -euo pipefail
cd /opt/vipers/bahmni-docker/bahmni-lite
DC=(docker compose --env-file .env.vipers -f docker-compose.yml -f docker-compose.vipers.yml)
[ -f docker-compose.edge.yml ] && DC+=(-f docker-compose.edge.yml)
[ -f docker-compose.lan.yml ] && DC+=(-f docker-compose.lan.yml)      # a hospital's own network (lan.sh)

case "${1:-ps}" in
  up)      # refuse to start with a missing or wrong-type mount source (Docker would silently create a directory)
           for m in /opt/vipers/branding/crater-nginx.conf /opt/vipers/branding/bahmni-reports.properties.template /opt/vipers/branding/crater-guard/{PaymentsController,InvoicesController,PaymentRequest,InvoicesRequest,GeneratesPdfTrait}.php /opt/vipers/branding/web-guard/{appointment.js,bahmni-proxy.conf}; do
             [ -f "$m" ] && [ -s "$m" ] || { echo "ABORT: $m is missing or not a file - run stage-mounts.sh (02-configure.sh does)"; exit 1; }
           done
           "${DC[@]}" up -d --remove-orphans; rm -f /opt/vipers/maintenance ;;
  down)    touch /opt/vipers/maintenance; "${DC[@]}" stop ;;                       # stop only: never removes volumes
  restart) shift; "${DC[@]}" restart "$@" ;;
  settle)  # Three web servers keep the internal addresses their partners had at the first question, and Docker may give a restarted
           # service another one: they would then ask the wrong service. Restart (1-2 seconds) each whose partner started later; the
           # main proxy last. Does nothing when all is in order. Run after anything that restarts services, and by the guard.
           t() { local d; d=$(docker inspect -f '{{.State.StartedAt}}' "bahmni-lite-$1-1" 2>/dev/null) && date -d "$d" +%s%N; }
           for l in "patient-documents openmrs" "crater-nginx crater-php" "proxy openmrs patient-documents reports appointments bahmni-web bahmni-lab bahmni-apps-frontend implementer-interface"; do
             read -r h p <<< "$l"; a=$(t "$h") || continue
             for s in $p; do b=$(t "$s") || continue; if [ "$b" -gt "$a" ]; then echo "$h: starts again to find $s"; docker restart "bahmni-lite-$h-1" > /dev/null
               [ "$h" != proxy ] || for i in $(seq 1 30); do curl -sk -m 3 -o /dev/null https://127.0.0.1:8443/ && break; sleep 1; done; break; fi; done
           done
           # The Billing sync that signed in while OpenMRS was starting keeps a useless session for ever: new patients never reach
           # Billing (22 Dec). Start it again; it then fetches everything it missed.
           source /opt/vipers/scripts/auth-check.sh; type sync_stuck > /dev/null 2>&1 || exit 0
           # At most 4 times in 6 hours: if that does not help, somebody must look (the administrator sees it on Home).
           F=/run/vipers-sync-restarts; touch $F 2>/dev/null || exit 0; now=$(date +%s); awk -v t=$((now - 21600)) '$1 > t' $F > $F.tmp; mv -f $F.tmp $F
           if sync_stuck && curl -sk -m 10 https://127.0.0.1:8443/openmrs/ws/rest/v1/session | grep -q '"authenticated"'; then
             if [ "$(wc -l < $F)" -lt 4 ]; then echo "$now" >> $F; echo "Billing sync ($(sync_state)): signs in again"; docker restart bahmni-lite-crater-atomfeed-1 > /dev/null
             else echo "Billing sync: still not working after 4 new starts in 6 hours ($(sync_state)); somebody must look"; fi
           fi
           # for the administrator's Home page: since when it is not good
           ST=/opt/vipers/edge/reset-status; if [ -d $ST ]; then s=$(sync_state); case "$s" in ok|idle) b=null ;; *) b=$(jq -r '.since // empty' $ST/billing-sync.json 2>/dev/null || true); [[ "$b" =~ ^[0-9]+$ ]] || b=$now ;; esac
             jq -nc --arg s "$s" --argjson b "$b" --argjson t "$now" '{state:$s,since:$b,at:$t}' > $ST/billing-sync.tmp && chmod 644 $ST/billing-sync.tmp && mv -f $ST/billing-sync.tmp $ST/billing-sync.json; fi ;;
  ps)      "${DC[@]}" ps --format 'table {{.Service}}\t{{.Status}}' ;;
  logs)    shift; "${DC[@]}" logs --tail=200 -f "$@" ;;
  pull)    "${DC[@]}" pull ;;
  config)  "${DC[@]}" config ;;
  dc)      shift; "${DC[@]}" "$@" ;;
  health)
    "${DC[@]}" ps --format 'table {{.Service}}\t{{.Status}}'
    echo; free -h | head -2; df -h / | tail -1
    echo; docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}' | sort -k3 -h -r | head -25
    echo; printf 'OpenMRS session API: '; curl -sk -o /dev/null -w '%{http_code}\n' https://127.0.0.1:8443/openmrs/ws/rest/v1/session
    printf 'Bahmni home:         '; curl -sk -o /dev/null -w '%{http_code}\n' https://127.0.0.1:8443/bahmni/home/
    printf 'Crater:              '; curl -sk -o /dev/null -w '%{http_code}\n' https://127.0.0.1:8444/login
    ( source /opt/vipers/scripts/auth-check.sh; services_ok && echo 'Documents, reports:  working' ) || true
    ;;
  *) echo "usage: vipers up|down|restart [svc]|ps|logs [svc]|health|pull|settle|config|dc <args>"; exit 1 ;;
esac
