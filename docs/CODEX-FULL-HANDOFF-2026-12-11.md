# Full handoff to Codex: VIPERS HOSPITAL, 11 December 2026 (evening), updated 12 December 00:45 EAT

**Since your review of `af440fa`:** all six findings and three test gaps were confirmed and fixed (section 5a, with proof). The owner also made two decisions that change the system: **no nightly erase** (Reset demo only, synthetic history kept) and **Biostatistics must be live** with a custom calendar period (section 6). Everything below is installed on the live server and tested; none of it is committed yet.

This document is the starting point for taking over the system. It says what exists, how to reach and change it, how to test it, what was verified today, and what is still open. It points to the detailed documents rather than repeating them.

Read in this order:

1. This file.
2. [CODEX-HANDOFF-2026-12-11.md](CODEX-HANDOFF-2026-12-11.md):
   - Biostatistics, the demo history and resets.
   - Section 6a: today's usability fixes, each with its check.
3. [ARCHITECTURE.md](ARCHITECTURE.md), [../DEPLOYMENT.md](../DEPLOYMENT.md) and [TESTING.md](TESTING.md).
4. The audit trail:
   - [PRODUCTION-AUDIT-2026-12-11.md](PRODUCTION-AUDIT-2026-12-11.md) and its response;
   - the 12-10 audit and its response.

## 1. What it is

VIPERS HOSPITAL is a rebranded **Bahmni Lite 2.0** hospital system. It is a sales demo for Motion Imprints Technologies (Uganda), and it will later be installed **offline** in hospitals. It is built from:
- OpenMRS 2.x.
- The Bahmni apps:
  - Bahmni 2.0 React screens (Carbon v11);
  - older AngularJS screens;
  - Lab Entry (Carbon v10, `bx--` classes);
  - Appointments;
  - Reports.
- **Crater** for billing, in UGX.

Bahmni and Crater code is **never modified**. Everything VIPERS lives in three places:
- The configuration overlay (`config-overlay/`).
- Compose overrides.
- An **overlay layer** that Caddy injects into every HTML page: `edge/addons/public/vipers.js` and `vipers.css`.

The overlay brands the screens, adds the one-click role cards, help, the first-login tour, Ask Vipers AI and Biostatistics. It also patches upstream bugs. Bugs in stock Crater or Bahmni are fixed there too, through each app's own state (for example Crater's Pinia stores), never by editing the vendor code.

### Sections and the patient journey

Each Home tile carries a one-line description that ends with the next section ("Next → …"). Biostatistics stands outside the journey.

| Order | Section (Home tile) | Role | What happens |
|---|---|---|---|
| 1 | Registration | Reception | Find or register the patient, start the visit |
| 2 | Clinical | Doctor | Vitals, diagnosis, lab orders, prescriptions (v2 consultation) |
| 3 | Lab Entry | Laboratory | Results for ordered tests; the doctor sees them in Clinical |
| 4 | In-Patient | Ward Nurse | Admit to a bed, transfer, discharge (4 wards, 32 beds) |
| 5 | Billing | Cashier | Invoice, Mark as sent, Record Payment, receipt (Crater, UGX) |
| 6 | Appointment Scheduling | Reception | Follow-up visits |
| 7 | Patient Documents | Reception | Scans and letters attached to the visit |
| 8 | Reports | Administrator | Seven configured registers and counts |
| - | Admin, Form Builder | Administrator | Audit log, order sets, FHIR export; forms |
| - | Biostatistics | Doctor, Administrator | Hospital-wide analysis (privilege `app:vipers-biostatistics`) |

The sign-in page has eight cards: Reception, Doctor, Ward Nurse, Laboratory, Cashier, Administrator, Billing and **Biostatistics**.
- The **Biostatistics** card is last. It signs in as `demo.admin` and opens `/vipers-stats/` (see `goStats()`).
- The **Billing** card leads to Crater's own sign-in, which has its own "Enter Billing as Cashier" card.

## 2. Where it runs and how to reach it

- **Public demo:** https://demo.34-35-35-53.sslip.io and https://billing.34-35-35-53.sslip.io.
  - GCP project `vipers-hospital-demo2`, VM `vipers-hospital-vm`, zone `africa-south1-a`.
  - SSH only through IAP.
  - Profile `public-demo`.
  - Nothing is erased on a schedule (owner decision, 11 Dec). **Reset demo** (button in the header and on the sign-in pages) removes everything entered since the last reset and restores the history baseline, rolled forward to end yesterday. Visitors' entries stay until someone resets.
- **The owner's Windows PC is a control terminal only.** Never install, clone or build on it.
  - Use `vm.ps1 cmd|run|put|get` from the kit root. It wraps `gcloud compute ssh/scp --tunnel-through-iap`.
  - The owner's link to Google drops often, so retry. For anything longer than about 2 minutes, start it detached on the VM and poll its log; do not hold an SSH session open.
- **On the VM:**

| Path | What it is |
|---|---|
| `/opt/vipers/edge/addons/public/` | The overlay. Bind-mounted read-only into the add-on container as `/app/public`, so a file installed here is **live at once**, with no restart. |
| `/opt/vipers/edge/addons/server.js` | The add-on (assets, AI proxy, statistics endpoint, reset). Needs an image rebuild to change. |
| `/opt/vipers/edge/Caddyfile` | Injects `vipers.css?v=20261211` and `vipers.js?v=20261211` into every page |
| `/opt/vipers/scripts/` | Operations scripts and `run-test.sh` |
| `/opt/vipers/tests/` | Playwright tests; screenshots in `out/` |
| `/root/vipers-hospital-deploy/` | The VM's copy of the kit. Keep it in step with the repository. |
| `/opt/vipers/secrets/` | Secrets. **Never print, copy or commit them.** |

### Changing the overlay

1. Edit locally.
2. Run the checks:
   - `node -e "new Function(fs.readFileSync('vipers.js','utf8'))"`;
   - no byte above 127 in `vipers.js` or `vipers.css`. Write `→`, not the character; the edit tools tend to convert escapes into the real character, so check after every edit.
3. Upload with `vm.ps1 put` to `/tmp/n-<file>`.
4. Install:
   ```
   install -m 644 /tmp/n-X /opt/vipers/edge/addons/public/X
   cp /tmp/n-X /tmp/X
   cp /tmp/n-X /root/vipers-hospital-deploy/edge/addons/public/X
   ```
   The `/tmp/X` copy exists because older helper scripts re-install from `/tmp`.

The add-on serves `.js/.css/.json/.txt/.html` with `Cache-Control: no-cache` and an ETag, so every browser picks up a change on its next page load.

## 3. How to test

All browser tests are Playwright scripts that run **on the VM** in the official container:

```
cd /opt/vipers/scripts && sudo VIPERS_EXPECTED_HOST=vipers-hospital-vm bash run-test.sh <test.js> [NAME=value ...]
```

Settings go **after** the script name. Several suites need `PATIENT=<uuid>`:
- `wf-reports`, `wf-ux`, `wf-perf`, `wf-qa-fixes`, `wf-doctor`, `wf-lab` and others.
- `run-all.sh` and `journey-multi.sh` supply it from the patient they register.

Run on their own without it, those suites time out on an empty patient page. **That is not a product fault.** Today's first full run lost 3 suites to exactly this.

| Command | Covers |
|---|---|
| `scripts/journey-multi.sh N` | Every section end to end for N new patients, two visits each, as described in section 1. It checks consistency per patient and visit, totals before and after, the dashboards against the database, and recounts the Biostatistics figures independently. |
| `wf-billing-exit.js` | Billing sign-out, Logout, an ended session, the Hospital button, header widths from 1000 to 1440 px and a phone |
| `wf-billing.js LAST=<surname>` | Invoice, Record Payment (the Customer box shows the patient), receipt, paid status |
| `ux-sweep.js [MOBILE=1]` | 58 screens across 6 roles. Checks a way back, covered or cut-off controls, sideways scrolling, and **Ask Vipers AI visible with its label**. |
| `wf-cards*.js` | Role cards, the Biostatistics card, role switching, logout from different screens |
| `wf-ai.js`, `wf-stats.js`, `wf-tour.js`, `wf-reset-ui.js`, `wf-spin-*.js`, `wf-loading.js`, `wf-mobile.js MOBILE=1`, `wf-perf.js PATIENT=` | As their first lines say |
| Unit tests | **Server**, in a throwaway container of the add-on image (for example `docker run --rm --network none -v /opt/vipers/tests:/t:ro vipers/addons:1 node /t/unit-ai.js`): `unit-ai`, `unit-reset`, `unit-stats-api`, `unit-trial*`. **Python:** `unit-ops.py` in `python:3.12-slim`. **Local** (they read the kit): `unit-overlay`, `unit-privacy`, `unit-stats`, `unit-stats-build.py`. |

Some tests create fictional test patients (family names `Wftest…`, `Mobtest…`). Nothing erases them automatically any more: press **Reset demo**, or run `cleanup-test-data.sh` (public demo only). Do not run heavy suites while the owner is demonstrating.

## 4. State verified today (11 December, evening, after commit `af440fa` plus the later uncommitted changes)

Two kinds of checking were done:
- **By hand, in the owner's Chrome against the live demo:** every role's workflow, using one fictional patient (Grace Walkthrough, ABC201213):
  - Reception: an appointment and documents.
  - Doctor: a consultation with a diagnosis, a lab order and a prescription.
  - Laboratory: the result.
  - Ward Nurse: admit, transfer and discharge.
  - Cashier: invoice, Mark as sent, Record Payment and the receipt.
  - Administrator: the Home tiles and Biostatistics.
- **Automatically, on the server.** The results:

| Check | Result |
|---|---|
| `journey-multi.sh 2` (every section, 2 patients × 2 visits) | **All passed**: 0 UI suites with failures, 0 consistency or total checks failed, the dashboards equal the databases, and the Biostatistics recount matches |
| `ux-sweep.js` desktop and phone | 58 + 58 screens, **0 problems**, including Ask Vipers AI visible with its label on every screen |
| `wf-billing-exit.js` | 32/32 |
| `wf-billing.js` | 7/7 |
| `wf-cards`, `wf-cards-edge`, `wf-cards-switch`, `wf-stats`, `wf-ai`, `wf-tour`, `wf-reset-ui`, `wf-loading`, `wf-spin-watchdog`, `wf-spin-audit` | All passed (18, 3, 10, 20, 22, 7, 7, 3, 4 and 76 checks) |
| Server unit tests | `unit-ai` 17/17, `unit-reset` 18/18, `unit-stats-api` 21/21, `unit-trial` 25/25, `unit-trial-admission` 4/4, `unit-trial-recovery` 5/5, `unit-ops.py` exit 0 |
| Local unit tests | `unit-overlay` 4/4, `unit-privacy` pass, `unit-stats` 32/32, `unit-stats-build.py` 0 failed |
| Re-run of the suites that failed in the full run | See section 5 |

## 5. Failures found in the full run, and what they were

| Suite | Cause | Action |
|---|---|---|
| `wf-cards-logout-paths`: Appointments and the older Clinical patient search | **Real.** These screens had no visible way to log out. Appointments had no Logout anywhere. The "older Clinical search" case is Reception opening Clinical by link: Bahmni shows only "User is logged in but doesn't have the relevant privilege" on a blank page, with no header and no way out. | `legacyLogout()` adds a small **Log out** button at the right end of the older header (`.opd-header-wrapper`). It appears only when no Log out is visible and nothing of the page's own sits there. On the no-privilege page it appears at the top right with a solid dark style (`.vp-ll-solid`), and stays until the address changes. It signs out with `DELETE /session` and goes to the sign-in page. Probe `probe-ll2.js`: Reception (no-privilege page), Doctor at 1366 px and Doctor at 390 px all sign out to the sign-in page. |
| `wf-qa-fixes`: "Radiology tab removed", "Smoking status (config)" | **Real, a deployment fault.** The VIPERS config overlay was rewritten at 14:21 on 10 December, 15 minutes after the `bahmni-config` container last copied it, and nothing re-copied it. Six of the eleven overlay files were stale on the live site: the clinical v2 dashboard, `home/whiteLabel.json` (the older home page still said "BAHMNI EMR FOR CLINICS" and linked to the Bahmni wiki for help), and the logos. Cause: `07-branding.sh` ran `vipers dc up -d bahmni-config`, which leaves a running container alone when the compose file is unchanged. | Restarted `bahmni-lite-bahmni-config-1`; all 11 overlay files now equal the served volume. `07-branding.sh` now restarts the container and **fails** if any overlay file differs from the volume. The vitals check also needs a patient with vitals recorded: re-run with one. |
| `wf-admin` | The test read the Home links 2 s after sign-in, before the tiles had rendered. It also compared whole tile text, which now includes the description. | The test waits for the tiles and reads only their titles |
| `wf-reports`, `wf-qa-fixes`, `wf-ux`, `wf-perf` | Run without `PATIENT=` | Re-run with `PATIENT=` set |
| `wf-mobile` (billing item) | Test only. The test clicked the first "OPD Consultation" match, which was a hidden copy of Crater's list. On a phone the new item row was also below the screen when the test read its position. A probe at phone width showed that a person can pick the item normally. | `flows.js` centres the row on screen, then clicks the visible option |

Re-run result, after the fixes above (11 Dec, 22:40–23:20 EAT):

| Suite | Result |
|---|---|
| `wf-cards-logout-paths` | **10/10** (the older Clinical search signs out to usable cards) |
| `wf-qa-fixes` (patient with vitals) | **14/14** (Smoking status shown, Radiology tab gone) |
| `wf-mobile` | **6/6** |
| `ux-sweep` desktop / phone | **58 / 58 screens, 0 problems** after the Lab-list fix (the phone sweep had found the last Lab Entry row under the floating buttons: the flex-column `<body>` squeezed `#vipers-spacer` to 0; fixed with `flex: 0 0 auto` and bottom room on the list) |
| `wf-billing-exit` | no failures |

## 5a. Response to Codex's hospital review (`HOSPITAL-SYSTEM-REVIEW-af440fa.md`)

Each finding was checked against the code; all six are real. Fixed:

| Finding | Fix | Proof |
|---|---|---|
| Clinical / Documents logout redirects even if the sign-out failed | One `openmrsSignOut()` for both buttons: `DELETE /session` (8 s limit), then `GET /session` must say `authenticated:false`; 3 attempts; only then the sign-in page. Otherwise the button comes back and a warning says "Not signed out: the server did not confirm it…" | In the owner's Chrome with the DELETE forced to fail: page stayed, warning shown, still signed in as `demo.lab`; with the network back: signed out, server confirms |
| Billing logout redirects after 4 checks even if still signed in; no request timeout | Requests limited to 8 s; only an HTTP 401 from `/api/v1/auth/check` counts as signed out; otherwise `signingOut` is cleared, the button re-enabled, and the same warning shown | In Chrome with `/auth/logout` blocked: page stayed, warning after 3.8 s, Billing still works; network back: `/login`, server returns 401 |
| Test-data cleanup could touch a hospital's records | `cleanup-test-data.sh` takes the maintenance lock, then refuses unless the profile is `public-demo` (and refuses trials); the billing match is anchored to the test family names | On the server with a `production` profile file: "refusing…", exit 1. `unit-ops.py` asserts the order lock → profile → secrets |
| Fresh install has no wards/beds; branding re-run drops the In-Patient tile | `DEPLOYMENT.md` (B) now runs `11-inpatient.sh` after `07-branding.sh` (with a note to set the hospital's wards) and `10-qa-fixes.sh` after `06-crater.sh`. `07-branding.sh` keeps an existing `.adt` tile when it regenerates the Home files | `07-branding.sh` re-run on the live server: exit 0, `.adt` present in both Home files, files byte-identical before and after |
| Backup skips a writer whose state Docker cannot report | The state of every writer must be known before capture: running → paused (and verified paused); exited/created/dead/absent (confirmed by Docker's own list) → noted; anything else → abort before any dump, writers resumed, previous backup kept | Real backup `review-check` on the server: complete, all four writers running afterwards; `unit-ops.py` asserts the abort precedes the dumps |
| A started demo-expiry run can power off a converted production server | The expiry unit runs `vipers-expiry-run.sh`, which re-reads the profile under the maintenance lock right before `shutdown`; `production-mode.sh` stops a running expiry service and runs `shutdown -c` | `unit-ops.py` asserts lock → profile → shutdown order and the stop/cancel in the switch (no live power-off test on the demo) |
| Tests: prescription checked by name only | `wf-doctor.js` reads the newest drug order back and requires the dose, frequency and duration that were entered | `journey-multi.sh 1`: doctor 17/17 on both visits |
| Tests: one lab result could satisfy two orders | `journey-multi.sh` requires, for every lab order, a result obs with that order's concept (or in a group with it) in the same visit. Documents: Bahmni 2.0 stores an upload as a FHIR `DocumentReference` (tables `document_reference` / `document_reference_content`, file under the `bahmni-document-images` volume), not as obs; the check requires exactly one per uploading visit and that its file exists and is not empty | `journey-multi.sh 1`: every lab check passed; "the uploaded document is on the record and its file is stored": 1 document, 1 file |
| Tests: an older document satisfied the upload check | `wf-appt-docs.js` lists the patient's documents through FHIR (`/openmrs/ws/fhir2/R4/DocumentReference?patient=`) before uploading, requires exactly one new one, downloads it and compares the **picture** with the uploaded file: same size and every pixel equal (Bahmni re-encodes the PNG on save, 11,822 → 8,204 bytes, so a byte hash always differs) | Live: exactly one new document; "HTTP 200, 8204 bytes, 624x156 vs 624x156, 0 pixel(s) differ" |

Batch 2 on the live server (11–12 Dec, 23:40–00:10 EAT):

| Check | Result |
|---|---|
| `12-daily-wipe.sh` re-run | wipe timer gone (`not-found`), `vipers-wipe.path` active; the stale `"nightly":"03:00"` left in `reset-status/status.json` by the old installer is now removed by the installer |
| `14-biostatistics.sh` | timer every 20 s (`AccuracySec=1s`); an unchanged-data check takes 0.27 s; 184 days, 1,836 outpatient visits |
| Add-on image | `server.js` is built into `vipers/addons:1` (only `public/` is mounted), so the running add-on still reported `"nightly":"03:00"` after the file was replaced. Rebuilt with `vipers dc build vipers-addons` and recreated: `/vipers-gate/demo-reset` now returns no `nightly`; `unit-reset` all passed and `unit-stats-api` 21/21 on the new image |
| `wf-stats.js` | 20/20 (all periods, night mode, phone, 403 for Reception, 401 signed out) |
| `wf-reset-ui.js` | 7/7 (new wording: Reset demo, history stays, nothing erased automatically) |
| `journey-multi.sh 1` | reception 6/0, doctor 17/0 ×2, lab 4/0 ×2, billing 7/0 ×2, start-visit 2/0, ward 6/0; 0 consistency failures; the one UI failure (byte hash of the document) was the test's error, fixed as above and re-run: 2/2 |
| Chrome (owner's browser) | Live with a date box focused: the To box was clicked and left focused, a newer build was served, and the page redrew ("updated 00:20:23" → "00:30:02") with focus returned to the To box and the range kept. Daily wording: "12 on 11 Dec 2026, down 52% from 25 on 10 Dec 2026", "rising slowly, by less than one a day". "Live – updated … EAT" pill; Custom → From/To calendars limited to 11 Jun – today; 1–31 Oct gives 363 visits vs 307 in the 31 days before, shown day by day |

Not changed (need the owner or a target site, as Codex says): acceptance by named staff with their real roles, an off-site restore that recovers an encounter, prescription, lab result, bill and attachment, and local fonts for offline installs.

## 6. Changes since commit `af440fa` (uncommitted when this was written)

- **Home tiles:** one short description per tile, ending with "Next → <section>" in the tile's colour (`tileBriefs()`, `.vp-tile-brief`). Checked at desktop and phone width for Doctor, Reception and Administrator: 1–2 lines, inside the tile.
- **Home tiles in journey order, and Lab Entry for the Administrator** (owner, 12 Dec): the tiles' `order` numbers were never set to the journey (Reports was 3rd, Form Builder and In-Patient shared 4), and `VIPERS Demo Admin` lacked `app:lab-lite`, so the Administrator had no Lab Entry. `07-branding.sh` now gives every tile its own number in both Home files (Registration 1, Clinical 2, Lab Entry 3, In-Patient 4, Billing 5, Appointment Scheduling 6, Patient Documents 7, Reports 8, Admin 9, Form Builder 10; Biostatistics is appended last by `vipers.js`); `05-demo-accounts.sh` gives the admin role `app:lab-lite` with the lab result privileges. `wf-admin.js` now fails unless the admin sees all eleven sections in that order (passed live). Note: OpenMRS keeps a session's privileges from sign-in, so a role change shows only after signing in again.
- **Biostatistics sign-in card**, the last card (`goStats()`). A retry after a slow sign-in keeps the destination. The destination expires after 3 minutes and must be `/vipers-stats/`.
- **Log out on the older headers and on the "no privilege" page** (`legacyLogout()`, `.vp-legacy-logout`, `.vp-ll-solid`).
- **Biostatistics is live** (owner request): `vipers-stats.timer` runs every 20 s `stats-build.py --if-changed`, which compares a cheap fingerprint of the clinical and billing tables (row counts, newest ids, newest change times; two small queries) with the last build's and rebuilds (about 3.3 s) only when something changed, the day turned, or the file is 10 minutes old. The page asks every 20 s (an unchanged file answers 304), redraws only when `generated` changed, keeps the scroll position, holds new figures only while dates are actually being picked (a key, click or change in the last 8 s; a date box that merely keeps the focus does not stop updates, and focus is put back after the redraw), and catches up when the tab becomes visible. Seen live: the server rebuilt at 00:00:06 when the day turned. The header shows "Live – updated HH:MM:SS EAT" with a pulsing dot.
- **Biostatistics custom period** (owner request): a "Custom" button with From/To calendar inputs (limited to the data range, remembered in `localStorage`). The chosen dates are compared with the same number of days just before; charts break the range down by day (≤ 2 months), week (≤ 8 months), month or quarter; periods cut by the chosen dates are "part" and left out of trends. Core functions `rangeBuckets`, `rangePair`, `rangeUnit`, `rangeLabel` in `stats-core.js`, covered by 9 new checks in `tests/unit-stats.js` (41/41).
- **Biostatistics wording:** a single day reads "on 10 Dec 2026" (was "in 10 Dec 2026"); a significant trend that rounds to zero reads "rising slowly, by less than one a day" (was "rising by about 0 visits per day"); in a custom range a trend is "over the N complete days shown".
- **No nightly 3:00 am erase** (owner decision): `12-daily-wipe.sh` no longer installs `vipers-wipe.timer` (and removes an old one); only `vipers-wipe.path` (the Reset demo button) remains. Reset still restores the baseline with the six-month history rolled forward. All "erased nightly" wording is gone from the app, help, AI guide, `DEPLOYMENT.md` and `wf-reset-ui.js`. Consequence: without resets, the history's dates stay where the last reset put them, and visitors' entries stay until someone resets.
- **Config overlay re-applied on the live server** (container restart; no code change). **`scripts/07-branding.sh`** now restarts `bahmni-config` after writing the overlay and exits with an error if any overlay file is not live. It is also installed in the VM's kit copies.
- **Tests:**
  - `wf-cards.js`: the Biostatistics card is last and opens Biostatistics as `demo.admin`.
  - `wf-admin.js`: waits for the tiles and reads titles only.
  - `flows.js`: centres the new item row, then clicks the visible item option.
  - New probes in `/opt/vipers/tests` (not in the kit): `probe-ll.js`, `probe-ll2.js` (Log out on the older screens).
- **Tester documents** (`DEMO_CREDENTIALS.md`, `KNOWN_LIMITATIONS.md`, `CHROME_QA_PROMPT.md`) now give the live address `34-35-35-53`. They still gave the deleted project's `34-35-115-102`. Historical records (`TEST_RESULTS.md`, the old deployment report, `evidence/`) were left as written.

## 7. Known limitations (stock behaviour, not changed)

- Estimated birth dates show as 01/01 of the year on the patient banners.
- The Appointments toolbar date uses dd/mm, while its form uses mm/dd.
- The appointment form ignores the first Cancel click while a field has focus.
- Opening the **old** consultation pages by direct link for a patient without an open visit shows "Cannot read properties of undefined (reading 'visitType')". The Clinical tile leads to the v2 consultation, which works.
- Bahmni v2 loads IBM Plex fonts from `1.www.s81c.com`. **This must be solved for offline hospital installs:** serve the fonts locally or let the fallback fonts apply.
- Sign-in takes 2.2–3.0 s on the server (about 53 requests per role). The rest of the wait a visitor sees is network round trips. Lab Entry's first load is slow, about 14 s.

See also [../KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md).

## 8. Suggested review focus

1. **`paymentFormFix()`** (`vipers.js`). It depends on Crater internals:
   - the Pinia store ids `payment` and `customer`;
   - the actions `fetchCustomers` and `getNextNumber`;
   - the multiselect props `trackBy` (`name` or `invoice_number`) and `options`;
   - `document.body._vnode`.
   A Crater upgrade can break it silently. Consider a test that fails loudly when the stores or props change. The `customer_id` null-and-back trick must never run with an invoice chosen; confirm that guard.
2. **`billingSignOut()` and `openmrsSignOut()`** (changed for your findings). Billing holds back Crater's requests during sign-out (the XHR `send` returns early and `fetch` never resolves); each sign-out request has an 8 s limit, only a 401 from `/api/v1/auth/check` counts as signed out, and on failure `signingOut` is cleared and the button re-enabled. Check that no held-back request survives a failed sign-out, and that the OpenMRS path cannot redirect without `authenticated:false`.
3. **`liftAboveBottomBars()` and `pinned()`.** These place the floating buttons beside or above pinned bottom bars by heuristics: four layers of `elementsFromPoint`, then widening to the whole bar. Look for screens where they misplace the buttons.
4. **`legacyLogout()` and `goStats()`** (new today). `goStats` must only ever redirect to `/vipers-stats/`; check that the sessionStorage value cannot be abused.
5. **Live Biostatistics** (new). `stats-build.py fingerprint()`: can a real change (an edited obs, a voided order, an updated Crater payment) leave the fingerprint unchanged? The 10-minute rebuild is the backstop. `stats.js` `picking()/apply()/flush()`: new figures are held only within 8 s of a date-box action. Check that a held update is always applied later and that the redraw never resets the chosen range.
6. **`ux-sweep.js` leniency.** It now scrolls a covered control to the centre before reporting it, and skips controls parked beside the screen when the page does not scroll sideways. Check that this cannot hide a real defect.

## 9. Still open (need the owner)

1. A disposable target-like install through (B) and (C) of `DEPLOYMENT.md` with the production switch, and acceptance by named staff on it.
2. Off-site backup storage (`BACKUP_BUCKET`), and a clean-host restore that reconciles a clinical record, its bill and its attachment.
3. Local fonts for offline installs (section 7).
4. Committing and pushing the changes in sections 5a and 6 (the owner has not asked yet).
5. Without the nightly erase, the history's dates only move forward on Reset demo; after weeks without a reset the recent days look quiet. The owner accepted this trade-off; a weekly reminder or a "history ends on …" note are options if it matters.

## 10. Constraints

- Never install, clone or build on the owner's PC.
- Never write secrets, including the DeepSeek key, into the kit, logs or reports. The repository is **public**, so check every commit for credentials. The demo role passwords in the tests are public demo values and are intended.
- `vipers.js` and `vipers.css` stay ASCII-only.
- Keep the Crater copyright attribution line, as its licence requires.
- Demo data stays fictional and marked as demo. Baselines hold no visitor records. There is **no** automatic erase: do not add a scheduled wipe back (owner decision, 11 Dec); Reset demo is the only way visitors' entries are removed.
- Biostatistics must stay live (new figures within about 20 s of staff work) and keep the custom calendar period (owner requirement).
- `server.js` is built into the `vipers/addons:1` image: after changing it run `vipers dc build vipers-addons && vipers dc up -d --force-recreate vipers-addons` (only `public/` is mounted live).
- Do not touch the GCP projects `paperaid-ca172` or `gen-lang-client-0636860164`.
- Ask Vipers AI must always be clearly visible with its label (the owner's rule). `ux-sweep.js` enforces it.
- Commit and push only when the owner asks. Do not share the owner's e-mail address outside.
