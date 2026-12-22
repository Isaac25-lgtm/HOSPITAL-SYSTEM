#!/bin/bash
# Clinical settings for Uganda, kept in OpenMRS's database and its form files (22 Dec 2026). Idempotent, quiet when nothing
# changes. Run by the installer, by updates, after a demo reset and by the demo's 15-minute guard.
#  - dates day first (dd/MM/yyyy): never set by the stock system, so 03/04 typed for 3 April was saved as 4 March;
#  - temperature in Celsius with limits 25-45: the stock form used Fahrenheit without limits, and 37 was accepted;
#    readings already stored in Fahrenheit are converted;
#  - address labels and the list of regions and districts are Ugandan (the stock list: "Pin Code", Indian districts, Disneyland).
[ "$(uname -s)" = Linux ] || exit 1
set -uo pipefail
source /opt/vipers/secrets/vipers.env
H="$(cd "$(dirname "$0")" && pwd)"; API=https://127.0.0.1:8443/openmrs/ws/rest/v1
O() { docker exec -i -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" bahmni-lite-openmrsdb-1 mysql -uroot --default-character-set=utf8mb4 openmrs -N -r -e "$1" 2>&1 | grep -v -i "warning"; }
q() { curl -sk --max-time 60 -K <(printf 'user = "superman:%s"\n' "$OPENMRS_OWNER_PASSWORD") -H 'Content-Type: application/json' -H 'Accept: application/json' "$@"; }
[ "$(O 'select 1')" = 1 ] || { echo "clinic settings: the database did not answer"; exit 1; }
setting() {   # setting NAME VALUE: through OpenMRS itself, so that running parts notice
  [ "$(O "select property_value from global_property where property='$1'")" = "$2" ] && return 0
  local c; c=$(jq -n --arg v "$2" '{value:$v}' | q -o /dev/null -w '%{http_code}' -d @- "$API/systemsetting/$1")
  [ "$c" = 404 ] && c=$(jq -n --arg p "$1" --arg v "$2" '{property:$p,value:$v}' | q -o /dev/null -w '%{http_code}' -d @- "$API/systemsetting")
  [[ "$c" =~ ^20 ]] && echo "setting $1 changed" || { echo "clinic settings: $1 not saved (HTTP $c)"; return 1; }
}
BAD=0
setting default_dateFormat dd/MM/yyyy || BAD=1

F=$(O "select property_value from global_property where property='layout.address.format'")
N=$(printf '%s' "$F" | sed -e 's#>State<#>Region<#' -e 's#>Pin Code<#>Sub-county<#' -e 's#>City/Village<#>Town / Parish<#' -e 's#>Locality/Sector<#>Village<#' -e 's#>House number/Flat number<#>House / Zone (LC1)<#')
[ -n "$N" ] && { setting layout.address.format "$N" || BAD=1; }
if [ "$(O "select count(*) from address_hierarchy_level where name in ('State','Pin Code','City/Village','Locality/Sector','House number/Flat number')")" != 0 ]; then
  O "update address_hierarchy_level set name=case address_field when 'STATE_PROVINCE' then 'Region' when 'COUNTY_DISTRICT' then 'District' when 'POSTAL_CODE' then 'Sub-county' when 'CITY_VILLAGE' then 'Town / Parish' when 'ADDRESS_2' then 'Village' when 'ADDRESS_1' then 'House / Zone (LC1)' else name end"
  echo "address labels: Region, District, Sub-county, Town / Parish, Village, House / Zone (LC1)"
fi
# only the release's own sample list is replaced (it is recognised by its contents), never a list the hospital made
if [ "$(O "select count(*) from address_hierarchy_entry where name in ('ADILABAD','DIBRUGARH','Disneyland')")" = 3 ] && [ -s "$H/uganda-districts.tsv" ]; then
  { echo "set foreign_key_checks=0; delete from address_to_entry_map; delete from address_hierarchy_entry; set foreign_key_checks=1;"
    echo "select address_hierarchy_level_id into @r from address_hierarchy_level where address_field='STATE_PROVINCE'; select address_hierarchy_level_id into @d from address_hierarchy_level where address_field='COUNTY_DISTRICT';"
    cut -f1 "$H/uganda-districts.tsv" | sort -u | while read -r r; do echo "insert into address_hierarchy_entry (name,level_id,uuid) values ('$r',@r,uuid());"; done
    while IFS=$'\t' read -r r d; do echo "insert into address_hierarchy_entry (name,level_id,parent_id,uuid) select '$d',@d,address_hierarchy_entry_id,uuid() from address_hierarchy_entry where name='$r' and level_id=@r;"; done < "$H/uganda-districts.tsv"
  } | docker exec -i -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" bahmni-lite-openmrsdb-1 mysql -uroot openmrs 2>&1 | grep -v -i warning
  echo "regions and districts: $(O 'select count(*) from address_hierarchy_entry') places"
fi
[ "$(O "select count(*) from address_hierarchy_entry where name='Disneyland'")" = 0 ] || BAD=1

T=9bb0795c-4ff0-0305-1990-000000000020                   # the "Temperature" of the Vitals forms
C=$(O "select concept_id from concept where uuid='$T'")
if [[ "$C" =~ ^[0-9]+$ ]] && [ "$(O "select units from concept_numeric where concept_id=$C")" = F ]; then
  O "update concept_numeric set units='C', low_absolute=25, hi_absolute=45, low_normal=36, hi_normal=37.5 where concept_id=$C"; echo "temperature: Celsius, 25 to 45 accepted"
fi
if [[ "$C" =~ ^[0-9]+$ ]] && [ "$(O "select count(*) from obs where concept_id=$C and value_numeric > 50")" != 0 ]; then
  echo "temperatures converted from Fahrenheit: $(O "update obs set value_numeric=round((value_numeric-32)*5/9,1) where concept_id=$C and value_numeric > 50; select row_count()" | tail -1)"
  rm -f /var/lib/vipers/stats-fingerprint                 # Biostatistics counts them again
fi
python3 - "$T" /var/lib/docker/volumes/bahmni-lite_bahmni-clinical-forms/_data <<'PY' || BAD=1
import glob, json, os, sys
uuid, folder = sys.argv[1:]
def fix(x):
    n = 0
    if isinstance(x, dict):
        c = x.get('concept')
        if isinstance(c, dict) and c.get('uuid') == uuid and x.get('units') == 'F':
            x.update(units='C', hiNormal=37.5, lowNormal=36, hiAbsolute=45, lowAbsolute=25); n += 1
            if isinstance(c.get('description'), dict): c['description']['value'] = "Patient's temperature in degrees Celsius"
        for k, v in x.items():
            if isinstance(v, str) and uuid in v and v[:1] in '{[':
                j = json.loads(v); m = fix(j)
                if m: x[k] = json.dumps(j, ensure_ascii=False); n += m
            else: n += fix(v)
    elif isinstance(x, list): n = sum(fix(v) for v in x)
    return n
for f in glob.glob(folder + '/*.json'):
    s = open(f, encoding='utf-8').read()
    if uuid not in s: continue
    j = json.loads(s); n = fix(j)
    if n:
        st = os.stat(f); t = f + '.tmp'; open(t, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False)); os.chown(t, st.st_uid, st.st_gid); os.chmod(t, st.st_mode & 0o777); os.replace(t, f)
        print('form %s: temperature in Celsius' % os.path.basename(f)[:8])
PY
exit $BAD
