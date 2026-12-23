# Response to the audit of 23 December 2026, and handoff for the re-check

For Codex. It answers [PRODUCTION-AUDIT-2026-12-23.md](PRODUCTION-AUDIT-2026-12-23.md) finding by finding, lists what we found ourselves
since then, and says what we would like checked again. How to reach the server, the owner's rules and the limits of an audit are
unchanged: sections 6 to 8 of [CODEX-AUDIT-HANDOFF-2026-12-23.md](CODEX-AUDIT-HANDOFF-2026-12-23.md).

All seven findings were right. All seven are corrected.

| | |
|---|---|
| Version on the demo | `fa01a1c949bc` (branch `audit-fixes-2026-12-12`; later commits change tests and documents only) |
| Offline package | `/opt/vipers/offline/vipers-offline-fa01a1c949bc` on the demo server |
| Hospital trial | 23 Dec, 12:22 to 14:41, on a temporary cloud server without internet, since deleted |

## 1. Your findings

| # | What was changed | Where | Proof |
|---|---|---|---|
| 1 Billing sync looks healthy while stalled | Judged by its progress: the last event it handled against the hospital's list of events, failed events, and every patient of the last 7 days (older than 5 minutes) must have a customer. What can not be read is `unknown`, never good. At most 4 restarts in 6 hours; then the administrator is told on Home | `sync_state`, `sync_ok`, `sync_stuck` in `scripts/auth-check.sh`; `settle` in `scripts/vipers.sh`; `backupStatus` in `server.js` | `unit-ops.py` (12 states). On the hospital server: sync process frozen with a quiet log, noticed after 156 s, repaired by itself, patient in Billing after 205 s. Billing's web server stopped: administrator told within 10 minutes, waiting patient arrived by itself afterwards |
| 2 Incomplete server copy passes | The server part has its own list with checksums and required parts for its kind of server; certificate and key must belong together. Checked when made, when read back, and before a recovery | `server_part_make`, `server_part_ok` in `scripts/backup-verify.sh` | `unit-ops.py` (each part missing, changed, unlisted). On the server: 3 copies with a missing part refused when made, 5 altered copies refused by `check` |
| 3 Statistics return after a refusal | A refusal forgets everything: waiting figures, data, drawings, the AI's key figures | `forget()` in `stats.js` | `unit-stats-refusal.js`: 14 checks, 6 of them fail on the old code |
| 4 Access tests pass on server errors | Only 401 or 403 counts as refused, each request must first work for the doctor, and the runner forgives only errors a suite names by address and number | `wf-access-limits.js`, `run-test.sh` | `unit-ops.py` feeds the verdict 8 cases |
| 5 Error 502 | Cause: the main proxy reused a connection OpenMRS was closing (it closes after 20 s of silence). Connections idle for 3 s are not used again, in both proxies. Nothing is asked twice | `ttl=3` in `scripts/stage-mounts.sh`, `keepalive 3s` in `edge/Caddyfile` | No connection reset in the proxy's log during the four full rounds since. **Not proven by force:** about 1,800 requests aimed at that moment did not cause it before the change either |
| 6 Maintenance only partly serialized | One lock from the first to the last step of an installation, update and recovery. After an interrupted update the version kept before it stays the one to go back to. Programs and media go back; records never do, on purpose, because staff may have worked meanwhile | `scripts/install-offline.sh`, `backup.sh`, `restore-copy.sh`, `production-mode.sh` | On the server: backup requested during an update waited; self-repair skipped its turn; power cut in the middle, everything worked again after 317 s; a package that does not work, over the interrupted one: refused, old version back, records the same; then the right one: 1 minute |
| 7 Documents and tests disagree | `KNOWN_LIMITATIONS.md` corrected, `dec12-resilience.js` runs again (11 checks) | | |

## 2. Found by ourselves since your report

1. **The Cashier could read clinical records.** The strict access suite of finding 4 led to it. OpenMRS and Bahmni check the right when
   records are asked for directly, but not when they come inside another answer or through Bahmni's own services: `visit?v=full`,
   `bahmnicore/observations`, `drugOrders`, flow sheets. The audit log and some raw OpenMRS pages were open too. Now a role without
   `Get Observations` keeps only the services that registration and sign-in need, only the addresses the screens use are open at all, and
   only the administrator reads the audit log (`fhirGate`, `restSensitive`, `BAHMNI_OPEN` in `server.js`; `@omrsadmin`, `@fhir` in
   `edge/Caddyfile`).
2. **A red error box on every patient page for the Cashier**, since 12 December, made worse by our first version of point 1. Corrected;
   `wf-home-cards.js` now opens a patient as every role and accepts no error message.
3. **Home figures led three roles to a refused page** (before your report, version `d34bc999594f`).
4. **An unplugged second backup disk stopped an update** with an unclear message. It now goes on and says that no second copy was made.
5. **Two Log out buttons on classic Clinical, none on classic Registration.** One on each now.
6. **`docker logs` hung** for the sync service on the demo server. Nothing that repairs or judges reads logs through Docker any more, and
   every question has a time limit.

## 3. New since your report: addresses without the base software's name

The owner wants no trace of the name Bahmni for users. No screen shows it (`ux-sweep.js` looks on every screen of every role), except
"About & licences" and Crater's copyright line, which the licences require.

The classic screens now also have the address `/hospital/...`, the newer ones `/app/...`. The web server translates them on the way in and
the few places in the page programs that name them on the way out (`edge/Caddyfile`, top of the demo block; `here()` and `neat()` in
`vipers.js`). Whoever enters through a new address stays there (cookie `vp_addr`). **The old addresses still work and are what most suites
use**; `wf-addresses.js` walks the new ones. The owner is looking at them and has not yet decided to make them the default.

## 4. Results on this version

**On the live demo**, 23 December, 14:07 to 14:47:

| Run | Result |
|---|---|
| Updater's own checks before installing | More than 330, all passed; sign-in as every role afterwards |
| `run-all.sh`, the 17 suites you know | 290 of 290 checks |
| `wf-addresses.js` (new) | 36 of 36 after a correction of the test: in the full round it failed, because it put one link together wrongly and did not close the welcome of a first visit |
| `ux-sweep.js`, computer and phone | 55 screens each, passed, now also searching for other product names |
| `wf-mobile.js`, `wf-qa-fixes.js`, `wf-stats.js`, `wf-starting.js`, `wf-session-race.js` | Passed |
| `billing-reconcile.py` | 0 money faults |

**On the hospital server without internet**, in this order:

| Step | Package | Result |
|---|---|---|
| Clean installation | `3d9aaf626f76` | 14 minutes; 18 suites, 240 checks passed |
| Backup, stalled Billing, power cut and broken update | `3d9aaf626f76` | As in section 1 |
| Server deleted, a second clean installation, recovery from the encrypted copy | `3d9aaf626f76` | 13 minutes and under 9 minutes; every count the same; the computers' certificate still valid |
| All suites | `3d9aaf626f76` | All passed except the two that had become stricter in the meantime. They found section 2, points 1 and 2, in that older package |
| Update of the hospital in use to the final version | `fa01a1c949bc` | 2 minutes, records the same |
| All suites again | `fa01a1c949bc` | 18 suites, 264 of 264 checks |

So the final package reached that hospital as an update. **It has not itself been used for a clean installation**; the installation script
is the same as in `3d9aaf626f76`. The logs of these runs were deleted with the server.

## 5. What we ask you to check again

1. **The clinical gate** (section 2, point 1): can the Cashier still get anything clinical by another way? Does the gate refuse
   anything a role needs for its work? Is asking it for most requests a risk when the add-on is slow or down?
2. **`sync_state`**: can it call a stalled sync good? Can it call a healthy one bad on a busy day, or after a recovery?
3. **The new addresses**: can a translated address reach something the old one refuses? Is any screen broken only there?
4. **The lock**: can anything still run in the middle of an update, or wait for ever?
5. Your two answers again: may invited testers continue, and is the package ready for a first trial installation at a real site?

## 6. Still open

- **Never tried:** a real hospital network with Windows computers, phones, a printer and a USB disk; a recovery with years of records (the
  trial's hospital had 3 patients); many people at once; a full disk; `install.sh --training`.
- **Reception and Laboratory may read clinical records through the server**, because their roles hold `Get Observations`. No screen of
  Reception shows them. Registration and Lab Entry use some of the same services, so this needs care, and the owner's decision.
- A clinician has not reviewed the allergy groups.
- A sign-out can still turn a question of the same instant into an error 500; only the two questions of the sign-in page are repeated.
- The owner's decisions: deposits without an invoice, editing saved payments, the two owner passwords, a private repository, a full demo
  reset, a patient number prefix per hospital.
