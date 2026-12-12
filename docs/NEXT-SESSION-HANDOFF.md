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
| 5 | Audit 4: billing | **In progress**, see section 3 |
| 6 | Audit 7: older tests must fail on missing outcomes | Partly done, see section 4 |
| 7 | Full run (`run-all.sh`, `journey-multi.sh`), then the final report | To do |
| - | Audit 6: offline install, off-site backup, restore proof | **Parked by the owner (12 Dec 2026). Do not start.** |

## 3. Billing: what is known

Read from Crater's own code (`bahmni-lite-crater-php-1`, `/var/www/app`), not yet reproduced by a test:

- Invoice and payment numbers are checked as unique only by a query before saving. The tables have no unique index, so two
  saves arriving together can both pass.
- `Payment::createPayment` reduces the invoice balance before it inserts the payment, so a failed insert can leave a wrong balance.
- `PaymentRequest` does not refuse an amount larger than what is due, nor a payment for another patient's invoice.
- Data today is consistent: every payment has an invoice, no duplicate numbers, every balance equals total minus payments.
- A patient's hospital number is stored in the billing customer's `contact_name`.

Plan: (a) `wf-billing-safety.js` that fails on the present behaviour: double click, lost reply then retry, simultaneous
identical saves, overpayment, another patient's invoice; (b) fix on the server side, where every browser is covered;
(c) different items per visit in `journey-multi.sh`, compared with what that visit's doctor ordered; (d) a read-only
reconciliation script: visits without an invoice, invoices without a visit, balances that do not add up.

## 4. Tests: what is left

- `wf-billing.js` uses the same three items whatever was ordered.
- `wf-appt-docs.js` accepts any appointment; it must check the one it made (see how `wf-appt-time.js` reads it back).
- `run-all.sh` was changed to add suites and to count a crashed suite as failed. That version has not been run yet.
- Older `wf-*.js` suites print a RESULTS line but exit 0 even when a check fails.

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

## 6. Owner's rules

- Online testing first; offline later. No scheduled wipe: Reset demo only, keep the six-month synthetic history.
- Ask Vipers AI is always visible with its label. Biostatistics stays live (about 20 seconds) with the custom period.
- Write tests only on fictional patients (family names starting Wftest or Mobtest). No heavy test runs while the owner is demonstrating.
- Never show or copy `/opt/vipers/secrets`. Never put a key or password in a file, log or report.
- Do not touch the owner's other Google Cloud projects. Keep Crater's copyright line.
- Commit after every phase and update this file. Ask before changing `main`.

## 7. Waiting for the owner

- The public repository shows the owner's email and a billing account number (`CLEANUP.md`, `CLOUD_COSTS.md`, commit
  authors). Simplest fix: make the repository private. The owner said "later".
- A restore test on a separate clean server costs a little money and needs approval (part of the parked phase).
