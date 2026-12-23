# VIPERS HOSPITAL: handoff for the next session

**Read this first.** It says where the work stands, what is next and how to work safely. It is updated and committed after
every phase. The full system description is in [CODEX-FULL-HANDOFF-2026-12-11.md](CODEX-FULL-HANDOFF-2026-12-11.md); the
audit being worked through is [HOSPITAL-AUDIT-2026-12-12.md](HOSPITAL-AUDIT-2026-12-12.md).

## 1. The project in short

VIPERS HOSPITAL is Bahmni Lite 2.0 (OpenMRS, the older AngularJS screens, the newer React screens, Lab Entry) with Crater
for billing in UGX, rebranded and extended by our own layer. It is a sales demo for Motion Imprints Technologies (Uganda).
Hospitals will later run it offline on their own network.

- Live: https://demo.34-35-35-53.sslip.io and https://billing.34-35-35-53.sslip.io (demo logins: [DEMO_CREDENTIALS.md](../DEMO_CREDENTIALS.md))
- Server: Google Cloud project `vipers-hospital-demo2`, VM `vipers-hospital-vm`, zone `africa-south1-a`
- Code: this folder, branch `audit-fixes-2026-12-12`. `main` is older. The GitHub repository is PUBLIC.

## 2. Progress

| Phase | What | Status |
|---|---|---|
| 1 | Audit 1: appointment times | Done, verified live (3 clean rounds of `wf-appt-time.js`) |
| 2 | Audit 2: discharge closes the visit; printed papers | Done, verified live (`wf-inpatient.js`, `wf-prints.js`) |
| 3 | Audit 3: Administrator Documents, tile order | Done, verified live (`wf-role-navigation.js`, `wf-admin.js`) |
| 4 | Audit 5: interrupted sessions, live statistics | Done, verified (`dec12-resilience.js`, `dec12-refresh.py`) |
| 5a | Audit 4: money safety (duplicates, overpayment, wrong patient, cashier deletes) | Done, verified live (`wf-billing-safety.js`, 20 of 20; 9 checks failed before the fix) |
| 5b | Audit 4: items per visit and reconciliation | Done, verified live (`journey-multi.sh 2`: every suite and total passed) |
| 6 | Audit 7: older tests must fail on missing outcomes | Done; one rare server error still open, see section 4 |
| 7 | Full run of every suite | Done, see section 4 |
| 8 | Fresh walk through every section in a real browser (22 Dec) | Done, see section 4b |
| 9 | Audit 6: offline install, second backup, restore | Done, proven on a clean server without internet (22 Dec), see section 4c |

## 3. Billing

Reproduced on the stock system: four cashiers taking one 20,000 bill together stored 80,000; the same payment was stored
three times; overpayment, zero, negative amounts and another patient's invoice were accepted; the cashier could delete payments.

Fixed on the server, so every browser is covered:

- `scripts/crater-guard.py` patches four of Crater's own files when `stage-mounts.sh` runs; they are mounted by
  `docker-compose.vipers.yml` from `/opt/vipers/branding/crater-guard`. Each save is one transaction behind a lock and is
  checked again inside it. An unknown Crater version stops the setup instead of being patched by guesswork.
- `scripts/crater-policy.sh`: hospital number on invoices and receipts; cashiers can not delete money records. The database
  holds these, so it runs at setup, after every demo reset and from the 15-minute guard.
- `scripts/billing-test-cleanup.sh` removes what the test made (ids on its MADE line); it refuses anything not a test patient's.

- `scripts/billing-reconcile.py` (read-only; `tests/unit-reconcile.py` plants 10 kinds of error and finds each): money faults
  exit 1; visits without a bill, ordered but not billed and billed but not ordered are listed for review. On 12 Dec the whole
  demo had 0 money faults; the review list is mostly bills made by the older tests.
- `wf-billing.js CASE=malaria|followup` bills what the doctor ordered in that case, chooses Cash and checks the stored
  payment and the receipt PDF. `journey-multi.sh` runs the reconciliation for each of its patients.
- Invoice and receipt PDFs no longer start with 203 stray bytes (a Crater fault; strict readers refused saved files).

- **Wrong patient's receipt (Crater fault, fixed 12 Dec evening):** document links that differ only in capital letters opened the
  first match, which could be another patient's. `crater-policy.sh` makes those columns case-sensitive;
  `billing-links-check.sh` checks every link.

Left as Crater has it, for the owner to decide: a payment may be recorded without an invoice (a deposit), and a cashier may
still edit a payment. Nearly all payments of the synthetic history carry no payment mode, so their receipts show "-".

## 4. Tests

`run-test.sh` now gives one verdict for every `wf-*` and `ux-*` suite, whatever the suite itself does: a failed check, a crash,
an early end, no check at all, an uncaught page error or a server error (5xx) fails the run. Proven with planted faults.
A suite that causes errors on purpose prints a line starting `EXPECT_ERRORS `. `run-all.sh` counts that verdict too.

Found by the strict runner on 12 Dec, all hidden before, and fixed:

| Found | Fix |
|---|---|
| Ask Vipers AI: 2 of 5 answers cut mid-sentence, 1 empty | Limit 600, ends at a complete step, one second try (`server.js`, `edge.env`) |
| Ward Nurse, Administrator, Laboratory and Cashier never saw a patient photo (server error instead) | Privilege "Get Patient Photo" for every role (`05-demo-accounts.sh`) |
| The Cashier could read vital signs, ward notes and laboratory results through the server | Two privileges removed; FHIR observations (which OpenMRS never checks) stopped at the edge (`fhirGate` in `server.js`, `@fhir` in `edge/Caddyfile`) |
| The test runner showed both owner passwords in the process list | No owner password is given to tests any more |
| Script errors of the older screens were lost (`/log` answered 500) | Logged without patient details |
| Older tests: appointment typed faster than a person can; consultation opened for a patient not in clinic | Tests corrected |

| **Any signed-in user could make itself System Developer with one request** (an OpenMRS flaw: the new role is applied before the permission is checked) | Account, role and privilege changes are refused at the public address (`accountGate` in `server.js`, `@accounts` in `edge/Caddyfile`); own preferences still save |

`wf-access-limits.js` checks, with real role ids, that no role can raise its own access or change another account, and what the
Cashier can read. An earlier version used a malformed request and passed wrongly.

**Do not remove "Edit Users" from the roles:** Bahmni needs it during sign-in. Removing it stopped sign-in on the live demo on
12 Dec from about 12:55 to 13:20. Try role changes on one account first and run `wf-role-navigation.js` before applying them to all.

**For a hospital installation:** the account block works only at the public edge. Anyone who can reach OpenMRS directly
(ports 8443/8080 on the server) could still use the flaw, so those must stay closed to the hospital network.

Full run of 12 Dec, 12:05 to 12:45, all under the strict runner: 15 of 16 suites of `run-all.sh`, the 10 other suites, both
screen sweeps' 58 screens and the money tests passed. What it still reported:

| Reported | Meaning |
|---|---|
| `wf-appt-time.js`: patient box empty after typing | The form rebuilds itself as it loads and wipes text typed in that instant; the tests now look and retype, as a person would |
| `wf-spin-audit.js`: "403" in Billing | The audit opened Expenses, which a cashier may not; removed from the audit |
| `ux-sweep.js`: one server error on `/openmrs/ws/rest/v1/session` while signing in | **Open.** Seen twice in about 40 runs; the sign-in carried on and every screen passed. Look for a NullPointerException in the OpenMRS log at that second |

Run `run-all.sh` with `EMPTY_PATIENT=<uuid of a patient whose last visit has no medicines>`.

## 4a. Clearing on the shared demo (owner's request, 12 Dec)

Visitors no longer reset the demo for everyone. Each browser carries a random ticket (cookie `vp_visitor`); the two requests
that create a patient (FHIR `Patient` and `patientprofile`) pass through `registerPatient` in `server.js`, which notes the patient
for that ticket. "Clear my patients" sends only the ticket; `scripts/visitor-clear.sh` on the host (started by
`vipers-clear.path`) removes those patients with everything attached, in seconds, while the system stays up. It refuses any
patient registered before the last full reset. Entries made on other patients are not removed.
Proof: `visitor-clear-check.sh` (two visitors, every database and total compared), `unit-visitor.js`.

The full reset is the owner's: `.\vipers.ps1 reset-demo` (everyone's entries go; about 5 minutes offline).

## 4b. Found by hand on 22 December, fixed and live

| Found | Fix |
|---|---|
| A medicine could be prescribed to a patient allergic to it, without a word | Warning in the form and a question at Done (`ALLERGY_GROUPS` in `vipers.js`; `unit-allergy.js`, `wf-consult-safety.js`). Name-based reminder, not a drug database: a clinician should review the groups |
| 03/04 typed for 3 April was stored as 4 March | `default_dateFormat` was never set (`clinic-policy.sh`); the appointment form is patched (`appointments-dates.py`) |
| Temperature in Fahrenheit without limits: 37 was accepted | Celsius, 25 to 45; stored readings converted (`clinic-policy.sh`) |
| Billing ran on India time: from 21:30 invoices got tomorrow's date | `crater-policy.sh` |
| Lab Entry showed "Bahmni" and no Log out to anyone who had opened it before | Its background worker served an old saved page; replaced by `lab-sw.js` (`wf-lab-worker.js`). Fresh test browsers can not see this kind of fault |
| Home or Log out threw away a half-entered consultation or registration | Asks first (`unsaved()` in `vipers.js`) |
| Names like Ng'ang'a refused; phone number demanded; Indian address fields and districts | `07-branding.sh`, `clinic-policy.sh`, `uganda-districts.tsv` |
| Biostatistics without Log out; Reports drop-downs cut in half; raw key on Admin | `vipers.js`, `vipers.css` |
| A hospital's live server would have said DEMO ENVIRONMENT | `liveSite()` in `vipers.js` (not yet seen on a live server) |
| Reconfiguring a server would have dropped the billing guard (an old second copy of the compose file) | One copy only; `02-configure.sh` refuses a file without the guard |

The demo's history ends on 11 December because nobody has used it since; Biostatistics therefore opens on zeros. A full reset
(`.\vipers.ps1 reset-demo`) moves the history to end yesterday. It also removes what testers entered, so it is the owner's decision.

## 4c. Offline installation

- `offline-pack.sh` on the demo server builds `/opt/vipers/offline/vipers-offline-<version>` (2.8 GB): images, Ubuntu packages, kit,
  checksums. It refuses to finish if a password is inside. **Rebuild it after every change.**
- `install-offline.sh` (in the package as `install.sh`) installs everything with one command; guide: [OFFLINE-INSTALL.md](OFFLINE-INSTALL.md).
- `lan.sh`: names, numbers and this server's own certificate authority. `staff.sh` (`vipers-staff`): staff accounts, because the web
  can not change accounts. `backup-copy.sh` / `restore-copy.sh`: encrypted second copy and bringing it back.
- **Run on a clean Ubuntu 24.04 server without internet on 22 Dec 2026** (temporary VM `vipers-offline-test` and its network
  rules, deleted afterwards).
- Faults that only the real run showed, all corrected: the scheduled-jobs step needed a removed file; the reason for a stop was not
  on the screen; Caddy's own redirect hid the `/setup` page; `nfs-common` opened port 111; the guard created the public demo accounts
  for a minute during installation; help, guide and About spoke of cards and "no password"; staff were greeted as "Staff"; some
  screens asked an internet site for a font; nothing on the screen told anyone that the second backup had failed; the sign-in failed
  without a reason while the system was starting.
- Power cut (server switched off hard): everything including Billing works again by itself in 6 minutes, with a notice on the page meanwhile.
- `install.sh --update` brings a newer package to a hospital in use: records saved first, everything checked, old version put back on
  failure. It refuses a package with other Bahmni releases (that needs a planned upgrade).
- Suites against a hospital server, from another machine on its network:
  `run-test.sh X.js LAN=1 IP=<number> HOSTMAP=vipers.local=<number>,vipers-billing.local=<number> BASE=https://vipers.local
  BILLING=https://vipers-billing.local HOSPITAL=Name_with_underscores STAFF='{"demo.doctor":["user","password"],...}'`.
  `wf-hospital.js` is the acceptance test of an installation. With `LAN=1` any request to the internet fails the suite (`OUTSIDE`).
- Rare error 500 at sign-in: cause found (a sign-out in the same instant wipes a temporary permission OpenMRS needs). The edge asks
  the sign-in page's two questions once more; `wf-session-race.js` proves it (22 to 39 errors in 720 before, none after). Other
  questions asked in the very instant of a sign-out can still get that error.
- **Final round with the package `d3fd4443fc91`** (`/opt/vipers/offline` on the demo server), in one go: clean installation 13 minutes,
  16 suites (186 checks) passed, lost hospital brought back in 8 minutes, update in 1 minute, the same 186 checks passed again.
  Any change to these scripts needs that whole round again: on 22 Dec three faults showed only when it was repeated.
- **A lost hospital brought back** on the clean server from its encrypted copy: 7 to 9 minutes, all figures as before, staff sign in
  with their own passwords. The first try showed two faults that the figures did not: reports answered 500 (the records carry the
  reports account's password of the old server) and stored documents 502 (the documents service kept OpenMRS's old internal address).
  `services_ok` in `auth-check.sh` checks both in the restore, installer, both updaters and `vipers health`.
- **`vipers settle`:** the main proxy, the documents service and Billing's web server keep the internal addresses their partners had
  first; Docker may give a restarted service another one, and they then ask the wrong service (22 Dec: Billing answered for a stored
  document). `settle` restarts those whose partner started later, the proxy last. **Run it after anything that restarts services.**
  Restore, installer, both updaters, `lan.sh` and a timer every 2 minutes (`vipers-settle.timer`, `settle.sh`) do.
- **Billing sync stuck for ever** (found by the last clean installation, 22 Dec): the sync service had signed in while OpenMRS was still
  starting and kept that useless session, so no new patient reached Billing until it was restarted. It depends on seconds, so it can
  also follow a power cut. `settle` notices and restarts it; it then fetches everything it missed. `sync_ok` is part of `services_ok`.
- **Update of a hospital in use:** 1 to 2 minutes, records the same. **A package that does not work** (planted fault in the web
  server's settings): refused after 5 minutes, old version back 1 minute later, records the same.
- After a restore from a copy made before 22 Dec the first `--update` asks for the hospital's name and address once.
- Another number for the server (`lan.sh set --ip`) and back: works, the certificate covers both.
- Not tried: `--training`; a real power cut in the middle of an update; a real USB disk and a hospital's own router.

## 5. How to work

- **Nothing is installed, cloned or built on the owner's PC.** It only sends commands; everything runs on the VM.
- `.\r.ps1 cmd "..."`, `.\r.ps1 put <local> <remote>`, `.\r.ps1 get <remote> <local>` (retries when the link drops).
  Put anything with quotes or `$` in a script file, upload it, run `sed -i 's/\r$//'` on it, then run it with sudo.
- Long jobs: `(sudo setsid nohup bash /root/bg.sh NAME 'bash /tmp/X.sh' >/dev/null 2>&1 &)`; log `/root/NAME.log`, ends with `EXIT-CODE=`.
- One test: `cd /opt/vipers/scripts && sudo VIPERS_EXPECTED_HOST=vipers-hospital-vm bash run-test.sh wf-x.js PATIENT=...`
- Screen layer (`vipers.js`, `vipers.css`): copy to `/opt/vipers/edge/addons/public/`, live at once. Keep both files plain ASCII.
- `server.js` is inside an image: `vipers dc build vipers-addons && vipers dc up -d --force-recreate vipers-addons`.
- Settings overlay: run `07-branding.sh` from `/root/vipers-hospital-deploy/scripts`. Always update that kit copy on the VM too.
- **Prove a test fails on the old behaviour before fixing.** Check stored data, not only the screen. Dates are Kampala time.

### Putting a version on the demo

Commit, then run `.\update.ps1` in this folder. It pushes the branch and tells the server to update itself; the PC's line may
drop after that. `.\update.ps1 status` shows where it stands, `.\update.ps1 back` puts the previous version back.

The server (`scripts/update.sh`, installed as `vipers-update`) fetches the version from GitHub, runs about 220 checks before
touching anything, installs it, then signs in as every role from outside. If anything fails, the previous version goes back.
Tried for real on 12 Dec: a good version (140 s), a code error (refused, nothing changed), and roles without the sign-in
permission (rolled back by itself in 6.5 minutes; the waiting limits were shortened afterwards). `back` uses the same steps as
the rollback but has not been run as its own command.

It does not run 02, 03 (`edge.env`), 04, 08, 09, 11, 12, 13 and 14; it says so when one of them changed. It refuses hospital
servers. If the repository becomes private, the server needs a read-only deploy key and `update.sh` must fetch with it.

## 6. Owner's rules

- Offline installation is the active work since 22 Dec. No scheduled wipe: Reset demo only, keep the six-month synthetic history.
- Ask Vipers AI is always visible with its label. Biostatistics stays live (about 20 seconds) with the custom period.
- Write tests only on fictional patients (family names starting Wftest or Mobtest). No heavy test runs while the owner is demonstrating.
- Never show or copy `/opt/vipers/secrets`. Never put a key or password in a file, log or report.
- Do not touch the owner's other Google Cloud projects. Keep Crater's copyright line.
- Commit after every phase and update this file. Ask before changing `main`.

## 6a. Codex's audit of 23 December

Its seven findings are corrected: [PRODUCTION-AUDIT-2026-12-23-RESPONSE.md](PRODUCTION-AUDIT-2026-12-23-RESPONSE.md) has every change, its
proof, what we found ourselves (the Cashier could read clinical records), the results, and what Codex is asked to check again. Demo and
package: `fa01a1c949bc`. Codex judged: online demo yes, offline rehearsal conditionally, real patients not yet.

- **The name Bahmni is not to be seen by users** (owner, 23 Dec). Screens are clean and `ux-sweep.js` watches them. The credits in "About &
  licences" and Crater's copyright line stay: the licences require them.
- New addresses `/hospital/...` and `/app/...` beside the old ones. **The owner is looking at them**; if approved, make them the default (front
  door, the hospital's start page in `lan-edge.py`, links in the documents) and let the suites use them.
- Any new service or address under `/openmrs` is closed until it is named in `@omrsadmin` (`edge/Caddyfile`); for a role without
  `Get Observations` also until it is named in `BAHMNI_OPEN` (`server.js`).

## 6b. Paused by the owner on 23 December: where to go on

Codex's [recheck](PRODUCTION-AUDIT-2026-12-23-RECHECK.md): demo yes, trial at a site with fictional data yes, real patients no. All its findings
were confirmed in the code. **None is corrected yet; nothing of this list is deployed.** The demo and the package stay `fa01a1c949bc`.

1. **Backup** (`backup-verify.sh`): the kind of server is guessed from the files that should be checked. Record it at installation, and let any
   trace of a hospital (`lan-ca`, `install-state/done`, profile, `site.json`) demand all parts, `hospital/answers.env` too. The recovery should
   also bring back the hospital's own names from the copy, not only the certificate.
2. **Billing sync** (`auth-check.sh`): `idle` only for a hospital without patients, events, failures and marker; a pending event from the future
   is `unknown`; restart only when the marker has not moved since the last look (a backlog that shrinks is left alone).
3. **Reception and Laboratory** read too much. Decide by role, not by `Get Observations`: full reading for `app:clinical` or `app:adt`. What the
   other two really use was recorded with `TRACE=1` (new option of `tests/lib.js`):
   - Reception: FHIR `Encounter?subject:Patient=`, `DocumentReference`; `bahmnicore/observations` for height, weight and BMI only;
     `encounter` with ids only, or of the type "Patient Document"; `bahmniencounter/find` (its body must be looked at);
     `visitDocument/uploadDocument`.
   - Laboratory: FHIR `DiagnosticReport` (also `$fetch-bundle`, `$submit-bundle`); `bahmnicore/orders`; `bahmnicore/sql`; `obs?concept=<one
     laboratory test>&v=full`; `visit` with encounters without observations; `order/<id>/fulfillerdetails`. (The rest of that recording
     belongs to the doctor's part of `wf-lab.js`.)
4. `lan.sh set` by hand should take the maintenance lock. When the add-on cannot check access (503), staff should see "try again".
5. `tests/unit-overlay.js` and `docs/audit-support/dec12-resilience.js` stopped working when `here()` and the early redirect came into
   `vipers.js`: repair both and add them to the checks of `update.sh`.
6. Afterwards the whole round on a clean hospital server again (ask the owner before creating the paid server).

The new addresses wait for the owner's domain name; do not ask before.

## 7. Waiting for the owner

- The two owner passwords (OpenMRS `superman`, Crater owner) should be changed; the owner said "for now no password" (22 Dec): do not keep asking. They were visible in the server's process list while
  tests ran, and appeared once in a Claude session on 12 Dec. They are not in this repository.
- The public repository shows the owner's email and a billing account number (`CLEANUP.md`, `CLOUD_COSTS.md`, commit
  authors). Simplest fix: make the repository private. The owner said "later".
