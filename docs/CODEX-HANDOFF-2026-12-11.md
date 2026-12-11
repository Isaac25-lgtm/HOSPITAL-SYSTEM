# Handoff to Codex: overall state on 11 December 2026

This is for the reviewing agent. Read it first. Then read [PRODUCTION-AUDIT-2026-12-11-RESPONSE.md](PRODUCTION-AUDIT-2026-12-11-RESPONSE.md) (your seven findings, the two from your recheck, and their fixes) and [PRODUCTION-AUDIT-2026-12-10-RESPONSE.md](PRODUCTION-AUDIT-2026-12-10-RESPONSE.md).

- **Base commit:** `dfe0374`. Everything below is **uncommitted** in the working tree; the owner decides when to commit.
- **Live system:** the public demo, GCP project `vipers-hospital-demo2`, VM `vipers-hospital-vm` (africa-south1-a, IAP-only SSH), https://demo.34-35-35-53.sslip.io and billing.34-35-35-53.sslip.io. Profile: `public-demo`.
- **The owner's PC is a control terminal only.** Install and test on the VM. Use `vm.ps1 cmd|run|put|get`; the link to Google drops often, so retry.

## 1. What the owner asked for in this round, and its status

| Request | Status | Where |
|---|---|---|
| Tests that cover all sections over several patients and visits, with consistency and totals checked at every visit | Done. `journey-multi.sh N` registers N patients and gives each two visits: consultation, lab, billing, appointment, document, admission, transfer, discharge. It checks per-visit consistency, before/after totals and dashboard figures, and ends with an independent recount of the Biostatistics figures. Last full run with N=3: **all passed**. | `scripts/journey-multi.sh`, `tests/wf-*.js` (CASE=followup for visit 2) |
| A **Biostatistics** section: clinical analysis with good graphs; daily, weekly, monthly and quarterly analysis with trends; explained on the page and by Ask Vipers AI | Done and deployed. | See section 2 |
| Realistic demo history, resettable, and a page that ends instead of scrolling forever | Done. About 6 months of fictional data, entered through the screens' own server interfaces. The visitor reset offers a choice: start with history (default) or start almost empty. The Biostatistics page ends with "End of report" and "Back to top". | See section 3 |
| More tests, deploy, then this handoff | Done. The results are in section 5. | |
| Your 11 December review (7 findings) | All fixed, with regression checks. | Response document |

## 2. Biostatistics

The pipeline runs from the databases to the browser:

1. **Builder.** `scripts/stats-build.py` (stdlib only) runs as root every 10 minutes from `vipers-stats.timer`, installed by `14-biostatistics.sh`. It writes `/opt/vipers/edge/stats/stats.json`, which holds aggregates only.
   - Each series is a dense daily array from the first visit day (at most 731 days) to today, in East Africa Time.
   - Labels come only from catalogues: concept names, the drug list, the price list and appointment services. Free text from orders or invoice lines is never read.
   - Lab orders are matched one-to-one to results.
2. **Add-on.** `edge/addons/server.js` mounts the file read-only at `/stats`.
   - `GET /openmrs/vipers-stats/data` sits under `/openmrs` because the session cookie has `Path=/openmrs`. It forwards only the `JSESSIONID` cookie to OpenMRS `/session` on every request (no cached access decision, so a removed privilege or an ended session takes effect at once), and requires the privilege `app:vipers-biostatistics` (or the System Developer role).
   - Responses: 401 when signed out, 403 without the privilege, 503 when the file is not built yet, and 200 with `private, no-cache` and an ETag.
   - `/vipers-stats/` serves the page.
3. **Page.** `edge/addons/public/stats/`:
   - `stats-core.js` holds the maths: periods, buckets, Wilson intervals, Newcombe and z-tests, an exact conditional binomial for comparing counts of unequal lengths, OLS trends with a t-test p-value, and the wording helpers.
   - `stats.js` renders SVG charts with tooltips, a Table toggle, legends, the in-progress period faded, trend lines only when p<0.05, and a written "Analysis" for every section.
   - There are 12 sections: Overview, Patient flow, Age and sex, Diagnoses, Malaria (positivity with CI, by age, test-and-treat), Laboratory (completion, turnaround median and IQR), Vital signs, Wards (occupancy with an 85% reference line, length of stay), Appointments, Prescribing, Billing and Methods.
   - The page is ASCII-only, with `\u` escapes.
4. **Access.**
   - `05-demo-accounts.sh` creates the privilege and gives it to VIPERS Doctor and VIPERS Demo Admin. The guard re-applies it every 15 minutes.
   - `vipers.js` adds the Home tile (`#vp-stats-tile`) on `/bahmni-v2/home/` only when the role has the privilege. It also sends the page's summary lines to Ask Vipers AI as `stats`.
   - On page `biostatistics`, the add-on accepts only lines that start with a section prefix, drops anything that looks like a name or other personal data, and caps them at 60 lines × 300 characters. The cache key includes these lines.
5. **Help.** `help.json` has 12 Biostatistics FAQ entries. `system-guide.txt` item 9 describes Biostatistics.

**Fixed today:** each section's local summary array was named `lines` and hid the line-chart function `lines()`. Six of the twelve sections showed "could not be prepared". The new browser test `tests/wf-stats.js` caught it. The function is now `lineChart`, and a scan found no other function/variable collision.

## 3. Demo history and resets

- **Generator.** `scripts/demo-history.py generate` creates about 1,207 fictional patients and 1,821 visits from 11 June to 10 December 2026.
  - It uses a seeded plan:
    - Weekday pattern, slow growth, and malaria seasonality following the rains.
    - Case mix by age and sex, with severe cases admitted. Beds are booked on a calendar so no bed is double-booked, and 13 patients are still on the wards when the history ends.
    - Chronic and antenatal follow-up chains made of appointments that are Completed, Missed, Cancelled or Scheduled.
    - Unrelated return visits.
  - It enters everything through the same server interfaces as the screens: FHIR Patient with idgen, visit REST, the FHIR `EncounterBundle` consultation (conditions, service requests, medication requests, vitals form observations), `DiagnosticReport/$submit-bundle` with `fulfillerdetails`, appointments with `status-change`, `endVisitAndCreateEncounter` with `beds` and `discharge`, and Crater invoices and payments.
  - It then **back-dates** each visit's rows with SQL: visit, encounters, observations, orders, diagnoses, providers, bed assignments, appointments, invoices and payments.
  - Rules found live:
    - A lab result encounter must take the **visit start** time, not midnight, or OpenMRS refuses to end the visit on admission.
    - The session needs a `sessionLocation`, or the lab result service fails.
    - Medicine end dates are set from the order's duration.
    - OpenMRS refuses a second active order for the same drug, and it judges "active" against the real date. A repeat prescription within a running 30-day course (amlodipine, metformin, iron/folate) therefore failed near the end of the history (2 of 1,207 patients in the first full run). Before a consultation the generator now stops the patient's still-running course of the same drug one second before the new prescription, as the doctor's new order would.
    - Crater allows 180 API requests a minute per user. The first full run hit HTTP 429 in billing, and the patient sync shared the limit: it logged "Not Authenticated" and moved past 9 patients without queuing a retry. Billing now paces itself (one request per 0.4 s) and waits out 429 using `Retry-After`. If the sync count stops moving for 5 minutes, the generator adds the missing customers exactly as the sync would (`made_at='SystemManaged'`, `contact_name` = identifier), logging how many.
    - Because of these two problems, the first full run was discarded. The history was regenerated from `baseline-empty` with the fixed generator (section 5).
- **Guards.** The generator requires `/opt/vipers/profile` = `public-demo`. It holds the maintenance lock and re-checks the profile under it.
- **Marking.** People have "(fictional)" addresses and phone numbers starting 07000. OpenMRS has the global property `vipers.demoHistory` (JSON: anchor, counts, seed) and Crater has the `settings` row `vipers_demo_history_anchor`. Biostatistics shows "Fictional demo data".
- **Restore points.**
  - `baseline-empty` holds the seeded demo (6 patients).
  - `baseline` holds the seeded demo plus the history, and is used nightly and as the default visitor reset.
  - `demo-wipe.sh` publishes `starts: ["history","empty"]`. The reset dialog in `vipers.js` lets the visitor choose, and the add-on validates `start` against `starts`.
  - A history baseline is saved only if no record is dated today, which keeps visitors' records out.
- **Roll-forward.** `reset-demo.sh` runs `demo-history.py roll-forward` after the database import and before the services start. Each database is shifted in one transaction with its own anchor, so the history always ends **yesterday** and the live demo starts on an empty today. If the roll-forward fails, the restore is reported as incomplete after the services are back up.

## 4. Changed files (working tree vs `dfe0374`)

| Area | Files |
|---|---|
| New scripts | `14-biostatistics.sh`, `stats-build.py`, `stats-check.py`, `demo-history.py`, `journey-multi.sh`, `12-daily-wipe.sh`, `13-media.sh`, `demo-wipe.sh` |
| Changed scripts | `03-edge.sh` (stats directory), `05-demo-accounts.sh` (privilege), `08-install-ops.sh`, `backup.sh` (resume fails the backup), `reset-demo.sh` (roll-forward), `guard.sh`, `production-mode.sh`, `security-check.sh`, `02-configure.sh`, `06-crater.sh` |
| Edge | `Caddyfile` (`/vipers-stats*` and `/openmrs/vipers-stats/*` go to the add-on), `docker-compose.edge.yml` (read-only `/stats` mount), `addons/server.js`, `addons/public/{vipers.js, vipers.css, help.json, system-guide.txt, about.html, avatar.svg, stats/*}` |
| Tests | new `unit-stats.js`, `unit-stats-api.js`, `unit-stats-build.py`, `wf-stats.js`, `dash-check.js`; changed `unit-ops.py`, `unit-reset.js`, `lib.js` (`CAPTURE=1`), `wf-doctor.js` and `wf-lab.js` (`CASE`) |
| Docs | `DEPLOYMENT.md` (Biostatistics, demo history, restore points), the two audit responses, this file |

Throwaway probes that are not part of any suite: `tests/probe-stats.js`, `tests/dom-probe.js`.

## 5. Evidence

Everything below was run on the server, except where noted as local.

| Check | Result |
|---|---|
| Unit tests (server, node:22-alpine against the deployed add-on) | `unit-ai` 17/17, `unit-reset` 18/18, `unit-stats-api` 21/21 (re-run against the deployed add-on after the image rebuild; includes "every request asks OpenMRS" and "privilege removed: same session gets 403"), `unit-trial` 25/25, `unit-trial-admission` 4/4, `unit-trial-recovery` 5/5 |
| Unit tests (server, python:3.12-slim) | `unit-ops.py` 19/19 (including the review checks), `unit-stats-build.py` 7/7 |
| Unit tests (local; these read the kit by relative path) | `unit-stats` 32/32, `unit-privacy` pass, `unit-overlay` 4/4 |
| Biostatistics in a browser (`wf-stats.js`) | 21/21. Checked: Home tile for the doctor; 12 sections and 22 charts; 6 headline figures; no NaN; the demo label; "End of report" with a finite page height after scrolling; table view; all four periods; night mode; no horizontal scrolling on a phone; reception refused with 403; signed-out refused with 401; no script errors |
| Biostatistics recount (`stats-check.py`) on the history | **25/25 PASS, 0 failed.** Window 11 Jun to 11 Dec 2026 (184 days). 1,826 outpatient attendances (OPD 1,574, Emergency 53, Follow Up 199) = 1,212 new + 614 returning. 98 admissions, 85 discharges, 13 still in beds = 13 open IPD visits = 13 beds marked occupied (32 beds, peak 13.7 bed-days in a day). 1,825 consultations. 984 of 988 lab orders resulted. Malaria 404 positive + 373 negative = 777 tests. 263 appointments, 199 of 246 due attended. 1,825 invoices, UGX 66,162,000; 1,684 payments, UGX 60,632,000; UGX 5,530,000 due. Every figure equals the independent SQL count. The totals include the 6 seeded patients, so 1,826 attendances = 1,821 generated + 5 seeded |
| History generation | The first full run (with the old generator) had 2 patient errors and stopped in billing on HTTP 429; it was discarded (section 3). The regeneration from `baseline-empty` with the fixed generator: **1,207 patients, 1,821 visits, 0 patient errors** in 26.8 min. Billing: the sync service again skipped 2 patients; the generator added them after 5 minutes without progress. **1,821 invoices, 1,682 payments, 0 visits not billed** in 50 min, with no 429 failure. 0 clinical and 0 billing records dated today, then `backup.sh baseline` (new version) completed |
| Multi-patient journey on the final state | **All passed** (`journey-multi.sh 3`, on the history plus today): 3 patients, 6 visits, 0 UI suites with failures, 0 consistency or total checks failed. Totals moved by exactly the test patients: +3 patients, +3 billing customers, +6 invoices and +6 payments with amount due unchanged, no bed left occupied. All 8 dashboard figures equal the database. The Biostatistics recount passed 25/25 with the test data included. The nightly wipe afterwards restored the history baseline and the recount passed again |
| Restore with roll-forward | **Passed.** Before: history 11 Jun to 10 Dec, both anchors 10 Dec, 13 beds occupied. `roll-forward --today 2026-12-12` moved clinical and billing records by 1 day, each in its own transaction (first visit 12 Jun, last visit and last invoice 11 Dec, anchors 11 Dec, still 13 beds). A second run was a no-op. Then the real nightly path (`vipers-wipe.service`: restore `baseline`, roll-forward for today, start) brought it back to 11 Jun to 10 Dec with anchors 10 Dec, and `stats-check` passed |

## 6. Suggested review focus

1. **`demo-history.py` back-dating.** Is every row that the screens or reports read moved consistently? Candidates not moved: `patient_appointment_audit`, atomfeed `event_records`, `audit_log`, `conditions`, Crater `customers.created_at` (deliberately left at the sync time) and the generated PDF caches. Check whether any report or screen relies on one of them.
2. **Roll-forward scope.** It shifts **all** rows of the listed tables, including the 6 seed patients and `person.birthdate` for every person. That is fine on the public demo, which is the only place it runs. Confirm that no path reaches it elsewhere: `reset-demo.sh` refuses on production and trial servers, and the script itself is a no-op unless the profile is `public-demo`.
3. **`stats-build.py` definitions.**
   - A new patient is the patient's first visit ever, not their registration.
   - The length of stay pairs a discharge with the latest earlier admission.
   - Bed-days are split across days.
   - Malaria positivity is per result; test-and-treat is per visit.
   - Lab completion matches one result per order of the same concept or panel in the same visit.
4. **`demo-history.py` customer backfill.** It writes Crater `customers` rows directly when the sync service has dropped events. Check that the columns match what `crater-atomfeed` writes, and that a patient later synced by the service cannot be duplicated (the insert is guarded by `not exists` on `contact_name`, but the service itself does not check).
5. **`server.js` statistics endpoint.** Check the session forwarding (cookie whitelist; every request is checked with OpenMRS) and the AI `stats` filter (prefix allowlist and name pattern).
6. **The reset choice.** Request validation, and that `baseline-empty` is kept by pruning (`KEEPE`).

## 7. Still open (not done; need the owner)

1. A disposable target-like install through (B) and (C) with the production switch, and named-staff acceptance on it.
2. Off-site backup storage (`BACKUP_BUCKET`), and a clean-host restore that reconciles a clinical record, its bill and its attachment.
3. Committing and pushing this working tree.

## 8. Constraints to respect

- Never write secrets, including the DeepSeek key, into the kit, logs or reports.
- Overlay files stay ASCII-only.
- Keep the Crater copyright attribution.
- Demo data must stay fictional and marked.
- Do not touch the GCP projects `paperaid-ca172` or `gen-lang-client-0636860164`.
