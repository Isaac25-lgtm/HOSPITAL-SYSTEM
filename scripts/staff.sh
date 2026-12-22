#!/bin/bash
# Staff accounts of a hospital server (OpenMRS and, for cashiers and administrators, Billing). Run on the server:
#   sudo vipers-staff                         asks what to do
#   sudo vipers-staff list
#   sudo vipers-staff add <username> <role> "First names" "Surname" F|M
#   sudo vipers-staff password <username>     a new first password
#   sudo vipers-staff remove <username>       stops the account; what the person recorded stays
# Roles: reception doctor nurse lab cashier admin. The first password is shown once; people change it under "Change Password".
# (Accounts can not be changed through the web on purpose: see accountGate in server.js.)
[ "$(uname -s)" = Linux ] && [ "$(id -u)" = 0 ] || { echo "run with sudo on the server"; exit 1; }
set -uo pipefail
source /opt/vipers/secrets/vipers.env
API=https://127.0.0.1:8443/openmrs/ws/rest/v1
declare -A R=([reception]="VIPERS Receptionist" [doctor]="VIPERS Doctor" [nurse]="VIPERS Ward Nurse" [lab]="VIPERS Lab Technician" [cashier]="VIPERS Cashier" [admin]="VIPERS Demo Admin")
q() { curl -sk --max-time 30 -K <(printf 'user = "superman:%s"\n' "$OPENMRS_OWNER_PASSWORD") -H 'Content-Type: application/json' -H 'Accept: application/json' "$@"; }
[ "$(q "$API/session" | jq -r .authenticated)" = true ] || { echo "the hospital system is not answering yet; try again in a few minutes"; exit 1; }
find_user() { q "$API/user?username=$1&includeAll=true&v=custom:(uuid,username,retired,person:(uuid,display),roles:(display))" | jq -c --arg u "$1" '[.results[]|select(.username==$u)][0] // empty'; }
newpass() { local w=(mango river table garden window basket lemon market planet silver ticket yellow); echo "${w[$((RANDOM%12))]}-${w[$((RANDOM%12))]}-$((RANDOM%9000+1000))"; }
signs_in() { [ "$(curl -sk --max-time 20 -K <(printf 'user = "%s:%s"\n' "$1" "$2") "$API/session" | jq -r .authenticated)" = true ]; }
billing() { docker cp "$(dirname "$(readlink -f "$0")")/crater-staff-user.php" bahmni-lite-crater-php-1:/tmp/crater-staff-user.php > /dev/null && docker exec -e VH_ACTION="$1" -e VH_USER="$2" -e VH_PASS="${3:-}" -e VH_NAME="${4:-}" -e VH_ROLE="${5:-}" bahmni-lite-crater-php-1 php /tmp/crater-staff-user.php 2> >(grep -vi deprecat >&2); }
show() { echo; echo "   username:        $1"; echo "   first password:  $2"; [ -n "${3:-}" ] && echo "   Billing sign-in: $1@hospital.local with the same first password"; echo "   Write it down now: it is not kept anywhere."; echo; }
add() {
  local u="$1" role="${R[$2]:-}" g="$3" f="$4" s="$5" p body c x ruuid
  [[ "$u" =~ ^[a-z][a-z0-9._-]{2,29}$ ]] || { echo "the username needs 3 to 30 small letters, digits, dots or dashes, starting with a letter"; return 1; }
  [[ "$u" != demo.* && "$u" != admin && "$u" != superman && "$u" != daemon ]] || { echo "this username is reserved"; return 1; }
  [ -n "$role" ] || { echo "unknown role: $2 (one of: ${!R[*]})"; return 1; }; [[ "$s" =~ ^[FM]$ ]] || { echo "F or M"; return 1; }
  [ -z "$(find_user "$u")" ] || { echo "$u exists already"; return 1; }
  ruuid=$(q "$API/role?v=custom:(uuid,display)&limit=300" | jq -r --arg n "$role" '.results[]|select(.display==$n)|.uuid'); [ -n "$ruuid" ] || { echo "role $role is missing on this server"; return 1; }
  p=$(newpass)
  body=$(jq -nc --arg u "$u" --arg p "$p" --arg g "$g" --arg f "$f" --arg s "$s" --arg r "$ruuid" '{username:$u,password:$p,person:{names:[{givenName:$g,familyName:$f}],gender:$s},roles:[$r]}')
  c=$(q -o /tmp/staff.$$ -w '%{http_code}' -d "$body" "$API/user"); [[ "$c" = 201 ]] || { echo "not created: $(jq -r '.error.message // "HTTP '"$c"'"' /tmp/staff.$$)"; rm -f /tmp/staff.$$; return 1; }; rm -f /tmp/staff.$$
  x=$(find_user "$u" | jq -r .person.uuid)                      # prescriptions and results are signed by a "provider"
  q -o /dev/null -d "$(jq -nc --arg p "$x" --arg i "$u" '{person:$p,identifier:$i}')" "$API/provider"
  signs_in "$u" "$p" || { echo "created, but the sign-in check failed"; return 1; }
  case "$2" in cashier|admin) billing add "$u" "$p" "$g $f" "$([ "$2" = admin ] && echo 'super admin' || echo cashier)" || return 1; show "$u" "$p" b ;; *) show "$u" "$p" ;; esac
}
password() {
  local j p; j=$(find_user "$1"); [ -n "$j" ] && [ "$(jq -r .retired <<<"$j")" = false ] || { echo "no active account $1"; return 1; }; [ "$1" != superman ] && [ "$1" != admin ] || { echo "not this one"; return 1; }
  p=$(newpass); q -o /dev/null -d "$(jq -nc --arg p "$p" '{newPassword:$p}')" "$API/password/$(jq -r .uuid <<<"$j")"
  signs_in "$1" "$p" || { echo "the new password was not accepted"; return 1; }
  if billing has "$1" > /dev/null; then billing password "$1" "$p" && show "$1" "$p" b; else show "$1" "$p"; fi
}
remove() {
  local j; j=$(find_user "$1"); [ -n "$j" ] || { echo "no account $1"; return 1; }; [ "$1" != superman ] && [ "$1" != admin ] || { echo "not this one"; return 1; }
  q -o /dev/null -X DELETE "$API/user/$(jq -r .uuid <<<"$j")?reason=left%20the%20hospital"; billing has "$1" > /dev/null && billing remove "$1"
  [ "$(find_user "$1" | jq -r .retired)" = true ] && echo "$1 can no longer sign in"
}
list() { q "$API/user?includeAll=true&limit=500&v=custom:(username,retired,person:(display),roles:(display))" | jq -r '.results[]|select(.username!=null and .username!="" and ([.roles[].display]|any(startswith("VIPERS "))))|[.username,.person.display,([.roles[].display]|join(", ")|sub("VIPERS (Demo )?";"")),(if .retired then "stopped" else "active" end)]|@tsv' | sort | column -t -s$'\t'; }
case "${1:-}" in
  list) list ;; add) [ $# = 6 ] || { sed -n 3,9p "$0"; exit 1; }; add "$2" "$3" "$4" "$5" "$6" ;; password) password "${2:?username}" ;; remove) remove "${2:?username}" ;;
  "") while :; do echo; echo "1 list   2 add   3 new password   4 stop an account   5 finish"; read -rp "> " a || exit 0; case "$a" in
        1) list ;; 2) read -rp "First names: " g; read -rp "Surname: " f; read -rp "F or M: " s; read -rp "Role (reception doctor nurse lab cashier admin): " r; read -rp "Username: " u; add "$u" "$r" "$g" "$f" "${s^^}" ;;
        3) read -rp "Username: " u; password "$u" ;; 4) read -rp "Username: " u; remove "$u" ;; 5) exit 0 ;; esac; done ;;
  *) sed -n 3,9p "$0"; exit 1 ;;
esac
