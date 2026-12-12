#!/bin/bash
# Does every invoice and receipt link open its own document? Read-only; asks the billing database the way Crater does.
source "$(dirname "$0")/00-guard.sh" > /dev/null || exit 1
set +e; source /opt/vipers/secrets/vipers.env; F=0
M() { docker exec -e MYSQL_PWD="$CRATER_DB_PASSWORD" bahmni-lite-craterdb-1 mysql -ucrater crater -N -e "$1" 2>&1 | grep -v Warning; }
for t in invoices payments estimates; do
  n=$(M "select count(*) from $t a where exists (select 1 from $t b where b.unique_hash=a.unique_hash and b.id<>a.id)")
  [ "$n" = 0 ] && echo "PASS | $t: $(M "select count(*) from $t") links, each opens one document" || { echo "FAIL | $t: $n can open another patient's document"; F=1; }
done
exit $F
