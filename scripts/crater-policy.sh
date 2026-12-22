#!/bin/bash
# Billing rules kept in Crater's database. Idempotent and quiet when nothing changes. Run by 06-crater.sh, by the
# 15-minute guard and after every demo reset (a reset restores the database, and with it the stock rules).
#  - invoices and receipts name the patient AND the hospital number (the sync keeps it in the customer's contact name),
#    so a paper bill can be matched to the right patient even when two patients share a name;
#  - a cashier records money but does not erase it: deleting payments, invoices or estimates is for the owner.
#    (Crater's Front Desk role may delete payments, which leaves no trace of money received.)
#  - a document's link opens that document and no other (see below).
[ "$(uname -s)" = Linux ] || exit 1
set -uo pipefail
source /opt/vipers/secrets/vipers.env
M() { docker exec -e MYSQL_PWD="$CRATER_DB_PASSWORD" bahmni-lite-craterdb-1 mysql -ucrater crater -N -e "$1" 2>&1 | grep -v Warning; }
PAPER='<h3>{CONTACT_DISPLAY_NAME}</h3><p>Hospital No: {PRIMARY_CONTACT_NAME}</p><p>{BILLING_ADDRESS_STREET_1}</p><p>{BILLING_CITY}</p><p>{BILLING_PHONE}</p>'
KEYS="'invoice_billing_address_format','payment_from_customer_address_format'"
DEL="select p.id from permissions p join roles r on r.id=p.entity_id and p.entity_type='roles' join abilities a on a.id=p.ability_id where r.name='cashier' and a.name in ('delete-payment','delete-invoice','delete-estimate')"
n=$(M "select count(*) from company_settings where \`option\` in ($KEYS) and value<>'$PAPER'"); d=$(M "select count(*) from ($DEL) x")
[[ "$n$d" =~ ^[0-9]+$ ]] || { echo "billing rules: the database did not answer ($n $d)"; exit 1; }
if [ "$n" != 0 ] || [ "$d" != 0 ]; then
  M "update company_settings set value='$PAPER' where \`option\` in ($KEYS); delete from permissions where id in (select id from ($DEL) x);"
  docker exec bahmni-lite-crater-php-1 php /var/www/artisan cache:clear > /dev/null 2>&1
  echo "billing rules applied (papers: $n setting(s), cashier: $d delete right(s) removed)"
fi
# Every invoice and receipt has a secret link; two links may differ only in capital letters. Crater's columns compare without
# regard to case, so such a link opened ANOTHER patient's invoice or receipt (43 receipts and 25 invoices on 12 Dec 2026).
CI="select concat(table_name,' ',column_type) from information_schema.columns where table_schema='crater' and column_name='unique_hash' and collation_name not like '%\_bin'"
while read -r tb ty; do
  [[ "$tb" =~ ^[a-z_]+$ && "$ty" =~ ^varchar\([0-9]+\)$ ]] || continue
  M "alter table $tb modify unique_hash $ty character set utf8mb4 collate utf8mb4_bin null" > /dev/null && echo "document links of $tb: capital letters now count"
done < <(M "$CI")
# Kampala time and day-first dates. The stock company ran on India time: from 21:30 Kampala time an invoice got tomorrow's
# date (found 22 Dec 2026; the first installation skipped these settings when the currency was already set).
n=$(M "select count(*) from company_settings where (\`option\`='time_zone' and value<>'Africa/Kampala') or (\`option\`='carbon_date_format' and value<>'d/m/Y') or (\`option\`='moment_date_format' and value<>'DD/MM/YYYY')")
if [[ "$n" =~ ^[1-9]$ ]]; then
  M "update company_settings set value=case \`option\` when 'time_zone' then 'Africa/Kampala' when 'carbon_date_format' then 'd/m/Y' else 'DD/MM/YYYY' end where \`option\` in ('time_zone','carbon_date_format','moment_date_format')"
  docker exec bahmni-lite-crater-php-1 php /var/www/artisan cache:clear > /dev/null 2>&1; echo "billing: Kampala time, day-first dates"
fi
# one price covers the random and the fasting test; the stock list named only the random one, so fasting tests were billed wrongly
if [ "$(M "select count(*) from items where name='Blood Sugar (RBS)'")" = 1 ] && [ "$(M "select count(*) from items where name='Blood Sugar (RBS/FBS)'")" = 0 ]; then
  M "update items set name='Blood Sugar (RBS/FBS)', description='Random or fasting blood sugar' where name='Blood Sugar (RBS)'"; echo "price list: Blood Sugar (RBS/FBS)"
fi
[ "$(M "select count(*) from ($CI) x")" = 0 ] || { echo "billing rules: document links are NOT safe"; exit 1; }
[ "$(M "select (select count(*) from company_settings where \`option\` in ($KEYS) and value='$PAPER') >= 2 and (select count(*) from ($DEL) x) = 0")" = 1 ] || { echo "billing rules: NOT in place"; exit 1; }
