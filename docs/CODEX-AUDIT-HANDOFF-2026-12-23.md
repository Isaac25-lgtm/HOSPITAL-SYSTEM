# Handoff to Codex: full audit of VIPERS HOSPITAL, 23 December 2026

## 1. What the owner wants

An independent audit of the **entire system** before people continue testing. Please find what we missed. Do not take our results
on trust: section 4 says what was run and when, section 5 says where we would look first if we wanted to prove ourselves wrong.

> **Afternoon of 23 December:** your report is in and answered. Start with [PRODUCTION-AUDIT-2026-12-23-RESPONSE.md](PRODUCTION-AUDIT-2026-12-23-RESPONSE.md);
> versions and results below are those of the morning. Sections 6 to 8 still apply.

Two separate answers are needed:

1. **Online demo:** may invited testers continue, with fictional patients? Yes, no, or yes after these fixes.
2. **Offline hospital version:** is it ready for a first trial installation at a real site? What must be done before real patients
   are entered?

This is an audit, not a repair job. Report faults; do not change the application, the live server's settings or `main`.
Section 7 has the limits, section 8 the form of the report.

## 2. What is being audited

| | |
|---|---|
| Code | This folder, branch `audit-fixes-2026-12-12`. The version that runs is `d34bc999594f`; later commits change tests and documents only. `main` is old |
| Demo | https://demo.34-35-35-53.sslip.io and https://billing.34-35-35-53.sslip.io. No passwords: click a role card |
| Server | Google Cloud project `vipers-hospital-demo2`, VM `vipers-hospital-vm`, zone `africa-south1-a` |
| Offline package | On that VM: `/opt/vipers/offline/vipers-offline-d34bc999594f` (2.8 GB), built from the same version |

The product is Bahmni Lite 2.0 (OpenMRS) with Crater for billing in UGX. Vendor code in the repository is not changed. Ours is:

| Part | Where |
|---|---|
| Layer put into every page: role cards, help, warnings, repairs of vendor faults | `edge/addons/public/vipers.js`, `vipers.css` |
| Gates, AI help, visitor tickets, hospital wording | `edge/addons/server.js`, `hospital-text.js`, `trial.js` |
| Web server: what is reachable, what is refused, retries | `edge/Caddyfile` (`scripts/lan-edge.py` makes the hospital's version from it) |
| Money guard, built into four Crater files when the server is set up | `scripts/crater-guard.py`, `crater-policy.sh` |
| Clinical settings, roles, wards | `scripts/clinic-policy.sh`, `05-demo-accounts.sh`, `11-inpatient.sh`, `config-overlay/` |
| Biostatistics | `scripts/stats-build.py`, `edge/addons/public/stats/` |
| Offline: package, installation, network, staff, backup copy, recovery | `scripts/offline-pack.sh`, `install-offline.sh`, `lan.sh`, `staff.sh`, `backup-copy.sh`, `restore-copy.sh`, `production-mode.sh` |
| Self-repair and updates | `scripts/vipers.sh` (`settle`), `settle.sh`, `auth-check.sh` (`services_ok`), `guard.sh`, `update.sh` |

Read next: [NEXT-SESSION-HANDOFF.md](NEXT-SESSION-HANDOFF.md) (the current detail on every subject), [OFFLINE-INSTALL.md](OFFLINE-INSTALL.md)
(what a hospital follows), your last audit [HOSPITAL-AUDIT-2026-12-12.md](HOSPITAL-AUDIT-2026-12-12.md).

**Older documents are partly out of date.** `KNOWN_LIMITATIONS.md` still says that temperature is in Fahrenheit, that the demo
switches itself off in November and that addresses are Indian; none of this is true now. Where documents disagree, believe the
code, then `NEXT-SESSION-HANDOFF.md`. Please list what else is wrong: some of these texts are meant for clients.

## 3. Your findings of 12 December and what became of them

| # | Your finding | What was done | Proof to check |
|---|---|---|---|
| 1 | Appointment time | Chosen times are kept; dates are day first; Kampala time | `wf-appt-time.js`, `unit-appt-guard.js` |
| 2 | Discharge and visit | Discharge closes the visit; papers print the right visit | `wf-inpatient.js`, `wf-prints.js` |
| 3 | Administrator Documents | Tile and permission agree | `wf-role-navigation.js` |
| 4 | Billing consistency | Server-side guard against double, excess and misdirected payments; reconciliation | `wf-billing-safety.js`, `billing-reconcile.py`, `billing-links-check.sh` |
| 5 | Interrupted sessions, statistics | Rebuilt request handling; bounded refresh | `docs/audit-support/dec12-resilience.js`, `dec12-refresh.py` |
| 6 | Offline installation and recovery | Built, then proven on an empty server without internet | Section 4 |
| 7 | Tests that pass on failure | One strict verdict for every suite in `run-test.sh` | Plant a fault and see it fail |

Also new since then: allergy warning when prescribing; temperature in Celsius with limits; a question before unsaved work is lost;
Ugandan names, phone numbers and districts; visitors clear only their own patients; no role can raise its own access through the web;
the `vipers-update` updater with automatic return; everything for offline hospitals.

## 4. What was tested, and when

**On the live demo, version `d34bc999594f`, 23 December, 10:18 to 11:00**

| Run | Result |
|---|---|
| `run-all.sh`: 17 suites | 246 of 246 checks; one request in the "ux" suite got an error 502 (section 6), and that suite passed when repeated |
| `ux-sweep.js`: every tile of every role, computer and phone | 55 checks each, passed |
| `wf-home-cards.js` (new) | 25 of 25 |
| `wf-billing-safety.js`: double, excess and misdirected payments | 19 of 19; its bills were removed again |
| `wf-mobile.js`: a patient's way on a phone | 6 of 6 |
| `wf-qa-fixes.js` | 14 of 14 |
| `billing-reconcile.py`: 1,933 visits, 1,829 invoices, 1,688 payments | 0 money faults |

**On the live demo, version `d3fd4443fc91`, the same morning** (the next version changed only the Home figures and the refused page)

| Run | Result |
|---|---|
| `visitor-clear-check.sh`: one visitor clears, every total compared | 13 of 13 |
| `security-check.sh` | 18 of 19 (the open one is in section 6) |
| `billing-links-check.sh`, `stats-check.py` | 3 of 3, 25 of 25 |
| `wf-spin-audit.js`, `wf-cards-*.js`, `wf-lab-worker.js`, `wf-loading.js`, `wf-stats.js`, `wf-consult-safety.js` | All passed |

**On a hospital server without internet** (temporary cloud VM, since deleted), 22 December, one uninterrupted round with the package
`d3fd4443fc91`. The present package differs from it only in the Home figures and the refused page, and has not itself been installed:
clean installation in 13 minutes; 16 suites, 186 checks; a lost hospital brought back from its encrypted copy in 8 minutes with every
count the same; update in 1 minute; the same 186 checks again. Separately on 22 Dec: a package with a planted fault was refused and
the old version put back; the server's number was changed and changed back; the power was cut and everything worked after 6 minutes.

The raw logs of these hospital runs were deleted with the test server, so they can not be re-read. They can be repeated:
the commands are in section 4c of `NEXT-SESSION-HANDOFF.md`.

## 5. Where we would look first

**Why we do not trust our own green results.** On 23 December, while preparing this handoff, we repeated suites that had not run since
12 December. The first figure on Home ("Patients in clinic now") led Reception, Laboratory and Cashier to a refused page without a
way back, and it had done so since 11 December: the sweep had seen that page and passed it. Look for other checks that pass for the
wrong reason, and for links nobody follows.

**Weak evidence**

1. **The recovered hospital was tiny:** 2 patients and 3 visits. Recovery, update and backup have not been tried with years of records;
   times, disk space and waiting limits may not hold.
2. **No real site equipment.** The browser was Chromium in a container with the names written into its hosts file. Nobody has tried a
   Windows computer or a phone that must find `vipers.local` by itself and trust the hospital's certificate, a hospital router, a real
   USB disk or a printer. The other browsers were not tried on the hospital version at all.
3. **Few people at once:** performance was measured with 6 users.
4. **Never tried:** `install.sh --training`; power lost in the middle of an update or a recovery; a full disk; a wrong clock after a
   power cut; many weeks of nightly backups and their clean-up.

**Code that deserves suspicion**

5. **`vipers settle`** decides by comparing start times, and recognises a stuck Billing sync by words in its log
   (`sync_stuck` in `auth-check.sh`). Can it restart something again and again, or during a busy moment? Can the sync be stuck
   without those words? It runs every 2 minutes. It exists because, on 22 Dec, two of our own repairs caused new faults that only
   a repeated full round showed.
6. **`services_ok`** is what installation, recovery and update believe. It proves that the services answer; it does not prove that a new
   patient reaches Billing. Compare it with what a hospital really needs.
7. **Sign-out race:** OpenMRS can answer 500 to a question asked in the very instant of a sign-out. The web server repeats only the two
   questions of the sign-in page. Is there a write that can be lost this way, and is the user told?
8. **Money:** a payment without an invoice (a deposit) is allowed, and a cashier may edit a saved payment. Both are Crater's own behaviour
   and wait for the owner's decision. Is everything else covered, also for two cashiers and for a lost connection?
9. **Access:** the protection against raising one's own role lives in the web server only (`accountGate`, `fhirGate`). Try to get round
   it: other paths, capital letters, double slashes, encoded characters, other content types, the hospital's port 9443, the server's
   number instead of its name. What can each role read that it should not?
10. **Allergy warning:** it works by names of medicines, not from a drug database, and its groups were not reviewed by a clinician. What
    does it miss? Does its wording promise too much?
11. **`vipers.js`** (about 2,200 lines) runs in every page, checks the screen on a timer and depends on the inner workings of Crater and
    Bahmni. What breaks silently after a vendor update? What slows an old computer?
12. **Hospital wording:** a live hospital must never show demo texts, role cards or "no password".
13. **Personal data:** patient details in logs, in the AI help's requests, in the browser after sign-out, in backups and error reports.

## 6. Known and open

Report these again only if you find them worse than described.

- The demo is open to anyone with the link, by the owner's decision. Testers share accounts and see each other's entries.
- Changing the two owner passwords and making the repository private wait for the owner.
- The demo's history ends on 11 December, so Biostatistics opens on empty days. Only a full reset moves it, and that erases testers'
  entries: the owner's decision.
- One request in the full run of 23 December got error 502: the main proxy (Apache, the vendor's settings) reused a connection at the
  moment OpenMRS closed it ("Connection reset by peer", 10:38:05). Rare and older than our changes. Please judge whether a **save** can
  meet it, and what the person then sees. A shorter lifetime for kept connections (`ttl`) would be the usual remedy.
- `security-check.sh` reports Google's default rule `default-allow-internal`, which allows SSH inside the project's own network. No other
  machine is in that project now.
- A payment can be saved without choosing how it was paid; its receipt then shows "-".
- Floating help buttons can cover a button at the bottom of a short screen.
- Patient numbers start with `ABC` everywhere.
- Test patients (family names Wftest, Mobtest) are on the demo.
- Bahmni Lite has no pharmacy stock, dispensing, analysers or imaging. Charges are not made from orders: the cashier builds the invoice.

## 7. How to work safely

**Access.** From this folder on the owner's PC: `.\vm.ps1 cmd "..."` runs one command on the server, `.\r.ps1 cmd|put|get` does the same
and repeats when the line drops (so use `vm.ps1` for anything that must not run twice). Double quotes do not survive inside `cmd`:
upload a script, run `sed -i 's/\r$//'` on it, then run it with sudo.

**Tests**, on the server in `/opt/vipers/scripts`:

    sudo VIPERS_EXPECTED_HOST=vipers-hospital-vm bash run-all.sh                    about 12 minutes
    sudo VIPERS_EXPECTED_HOST=vipers-hospital-vm bash run-test.sh wf-doctor.js PATIENT=<uuid>
    sudo vipers health
    sudo vipers-update status

`run-all.sh` wants `EMPTY_PATIENT=<uuid of a patient with an open visit and no medicines>` for the printed papers. `r.ps1` repeats a
command that ends with an error, so start test runs with `vm.ps1`. Check what is stored, not only what the screen says.

**Limits**

- Nothing is installed, cloned or built on the owner's PC. Leave no files on its drive C.
- Write only on fictional patients whose family name starts with Wftest or Mobtest. Other people's entries stay untouched.
- **No full reset of the demo** (`vipers.ps1 reset-demo`, `reset-demo.sh`), no `production-mode.sh`, `restore-copy.sh` or
  `install-offline.sh` on the demo server.
- No denial-of-service tests, and no heavy runs while the owner is showing the demo.
- A new test server costs money: ask the owner first. The audit of the offline part can begin from the code and the package.
- Never show, copy or write down anything from `/opt/vipers/secrets`, an API key or a password. **The repository is public**: a
  weakness that can be used against the live demo goes to the owner directly, not into a committed file.
- Do not touch other Google Cloud projects. Keep Crater's copyright line.
- Settled by the owner, not faults: no passwords on the demo; no scheduled erase; Ask Vipers AI always visible with its label;
  Biostatistics live with a free choice of period.

## 8. The report

Please write `docs/PRODUCTION-AUDIT-2026-12-23.md`:

1. The two answers of section 1, first.
2. Findings, most serious first. For each: what happens to a patient, a member of staff or the money; the exact steps and the stored
   data that show it; file and line; what you suggest. Mark each as **stops testing**, **stops a hospital** or **can wait**.
3. What you checked and found right, with the version and the time.
4. What you could not check, and why.

Worth covering in any case: one patient's whole way (registration, vitals, diagnosis, laboratory, prescription, bed, discharge, bill,
receipt, appointment, document, reports), compared with the databases; the same with two people at once and with a broken connection;
all six roles on a computer and a phone; dates around midnight Kampala time; everything reachable without signing in.
