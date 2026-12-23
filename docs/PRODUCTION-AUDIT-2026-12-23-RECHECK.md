# Production audit recheck · 23 December 2026

**Online demo — yes.** Invited testers can continue using fictional patients. Keep shared roles and shared records confined to the demo.

**Offline site trial — yes for an isolated rehearsal with fictional records. No for real patients.** Test the exact package on site before trusting it with records. The previous clean installation used another revision. The recovery and sync cases below must be addressed before live use.

## Scope and evidence

Branch audit-fixes-2026-12-12 at c0bd0de, application fa01a1c949bc. Review started around 15:28 EAT on 23 December. Later commits only changed tests and documents. Installer source was identical between 3d9aaf626f76 and fa01a1c949bc. The demo held one package at the expected path. All five checksum entries passed. The package installer and sampled deployed files matched normalized source, including server.js in the running container, vipers.js, stats.js, auth-check.sh, backup-verify.sh and run-test.sh.

## Seven original findings

| Finding | Recheck | Evidence |
|---|---|---|
| 1. Billing sync | Partial · stops a hospital | Progress, failures and missing customers are now checked. Three additional cases below still gave misleading verdicts. |
| 2. Server backup | Partial · stops a hospital | The new manifest detects later removal and checks the certificate pair. Missing source files can still change which files are required. |
| 3. Statistics after refusal | Verified for the reported case | All 14 refusal tests passed. stats.js lines 818 and 867 clear data, pending redraw, summaries and exported figures. |
| 4. Access test verdicts | Original test defect corrected | wf-access-limits.js lines 40–59 requires explicit refusal. run-test.sh narrows expected errors. Linux verdict fixtures passed. This does not establish least privilege for every role. |
| 5. Intermittent 502 | Mitigated, cause unconfirmed | stage-mounts.sh lines 56–61 and edge/Caddyfile use three-second idle limits. The saved UX result was 28/28. No controlled before/after reproduction. |
| 6. Maintenance | Main lock fixed, operating limits remain | install-offline.sh lines 25–26 and 104–121, restore-copy.sh lines 19–21 and backup.sh line 9 share the lock and preserve rollback material. No fresh power-cut trial. |
| 7. Documents and tests | Reopened · can wait for demo | Two current test scripts fail before their first assertions after the address changes. Details below. |

## Remaining findings in priority order

**Stops a hospital — incomplete original configuration can still yield a verified copy.** In a disposable, network-disabled Linux container I used the synthetic production LAN tree from tests/unit-ops.py. After a successful control, I removed hospital/answers.env before creating the next copy. Creation returned 0 and verification passed. Removing edge/lan.env as well produced another accepted copy, now marked online-live. No real backup or key was used. scripts/backup-verify.sh lines 6–21 derives the server kind from the presence of the file it needs to check. The hospital directory is optional. scripts/restore-copy.sh lines 26–32 can therefore skip restoring the original certificate authority and uses the replacement server's LAN settings. A replacement server may require enrolling devices again or lose site configuration. Record the expected installation type separately, require the original settings for that type, validate custom names and verify previously enrolled clients during recovery. Test omissions before packaging as well as after it.

**Stops a hospital — sync readiness can be wrong in both directions.** I ran the actual shell functions against simulated database answers, a 500-second process age and no logged refusal. No live worker was stopped.

- Two failed events, no marker, zero patient events and a registered patient returned idle and successful readiness. scripts/auth-check.sh lines 36–38 returns early before checking failures or registrations. Require a genuinely empty hospital before accepting idle.
- One pending event aged minus 600 seconds returned ok and successful readiness. A clock error can mask lag. Classify implausible timestamps as unknown and flag clock drift.
- Backlog falling from 20 pending at 310 seconds to 10 at 180 seconds still made both samples eligible for restart. Lines 37 and 58 use age alone. scripts/vipers.sh lines 30–33 limits restarts but a recovering worker can still be interrupted. Compare the marker and backlog over time before restarting. Verify a slowing queue, a draining queue and recovery after a clock correction.

**Stops a hospital — agree and enforce the Reception and Laboratory data boundaries.** Restrict both before real use. Reception needs demographics, visits and scheduling. Laboratory needs assigned orders, relevant context and results. Agree exceptions with site leads and enforce the approved rights in the backend. scripts/05-demo-accounts.sh lines 85–90 assigns inherited roles and edge/addons/server.js lines 610–628 uses a broad observation privilege. The handoff reports both roles retain clinical reads. This recheck did not retrieve clinical content through those roles. Run allowed and refused controls for each named role on both address families before switching. Retain the Cashier controls.

**Operational risk — gate availability and manual maintenance.** The add-on checks a session with an eight-second deadline, caches decisions for 30 seconds and can return 503 when verification fails (server.js lines 526 and 619–622). A slow dependency can delay protected screens. Test a degraded add-on in isolation and show staff an actionable retry state. Keep authorization enforced during outages. Manual network reconfiguration via scripts/lan.sh lines 9–45 does not itself take the operations lock and can reconfigure running services. Serialize external invocations with the same inherited lock. Lock acquisition is bounded, but individual Docker operations can still outlast the wait. Do not assume all maintenance completes within 30 minutes.

**Can wait for demo — regression harness drift.** Run node tests/unit-overlay.js and node docs/audit-support/dec12-resilience.js on this checkout. The first omits here() and the second extracts a top-level return from vipers.js line 53. Both fail unchanged. Supplying the real here() helper and excluding only the early browser redirect from the isolated fixture in memory gave 4/4 and 11/11. These are test harness failures. Add both unmodified commands to release checks after repairing them. scripts/update.sh lines 49–53 does not run either.

## Test record and limits

- 20 of 21 unmodified unit suites passed, with 339 PASS lines including 25 from the Linux operations suite. The other unit suite was unit-overlay. The separate diagnosis refresh fixture passed. The resilience audit script failed as described above.
- The saved server summary confirms 290/290 across the 17 regular suites including access 47/47. The same run recorded addresses 18/32 and an overall failure. A later address run must be tracked separately. The latest access test changed after the release, so that saved result cannot certify the newer assertions.
- The reported offline 264/264, restore, power cut and update remain operator evidence. That VM and its logs are gone. No new paid VM, live fault injection, patient writes, restore, deployments or application edits were performed. No independent all-path permission guarantee, full-site load measurement, clinical allergy review or physical printer, USB and mobile trust test was completed.

## New address decision

Independent desktop Chromium rerun from 15:31:32 to 15:33:10 EAT on the demo, using the current wf-addresses.js with a read-only test mount and disposable output. **36/36 passed, zero reported page or server errors, exit 0.** Reception, Doctor, Laboratory, Ward Nurse, Cashier and Administrator each used the new login, Home links and logout. The browser test skips the separate Billing link. It checks navigation, not every rendered label or every save. The Caddy rewrites at edge/Caddyfile lines 102–131 map the two UI prefixes to the existing applications. Clinical API checks remain separate. No independent mobile alias run or exhaustive equivalence check was performed.

Use the new addresses for invitations now. Keep old bookmarks working. Before making the change universal, test mobile navigation, direct bookmarks, Billing return, logout and named-role permissions on the actual hospital LAN. Keep licence credits intact. Retain a combined green report for the exact release and test revision.
