# Headroom 1.2.11 — closing the four 1.2.10 findings

This is the resolution ledger for the [first](logic-audit-recheck-1.2.10.md) and [second](logic-audit-second-recheck-1.2.10.md) fresh audits of 1.2.10. Those documents describe the old release, not unresolved findings in this version.

| Finding | Fix | Retained evidence |
| --- | --- | --- |
| F1: newer history evaluated at an older UI time | Accept a history response with one current receipt time for both the UI clock and history timestamp. Keep future-input rejection and stale-response guards. | `audit-131/ui-time.mjs`, `audit-131/recommendation.mjs`, actual UI/worker cases in `audit-131/browser.mjs` |
| F2: historical token corrections revert after an unrelated download | Track report time and receipt order per day and for the lifetime total. Partial downloads update only reported values. Reconcile the same way in C# and JavaScript. | `audit-131/Backend`, `audit-133/Backend`, `audit-133/checks.mjs` |
| F3: an older alias wins a chart bucket | Merge observations before choosing the newest observation in each fifteen-minute bucket. Use stable source ordering for exact timestamp ties. | `audit-131/Backend` and `audit-133/Backend` |
| F4: a covered horizon loses its plus marker | Preserve the bound for a result reaching the thirty-day horizon. Finite forecasts, including the busier comparison, age consistently until cache invalidation. | `audit-132/display.mjs`, `audit-132/browser.mjs`, `audit-133/checks.mjs` |

All four original reproductions pass. The timing fixture retains seven measured hours and shows approximately 1.42 hours of runway instead of 19.66. The two-account case recommends the expiring reset and shows 9.75 hours, instead of choosing the other account with an approximately thirty-day estimate. The chart reproductions retain the corrected 125-token day and the newest 60% balance. The covered forecast keeps its `30+ days` label after clock ticks.

The recommendation regression now exercises the production UI response path. The pure calculator is still required to reject intervals genuinely later than its supplied time; accepting those would mask the caller's bug. Its expected recommendation and resource arithmetic were not relaxed. The actual-browser reproduction retains its original expected results.

## History compatibility and ordering

`TokenDay` now stores optional `updatedAt` and `revision` fields. `TokenHistory` stores optional `lifetimeUpdatedAt` and `lifetimeRevision` fields. The top-level `updatedAt` remains the download timestamp. Old files load without a corruption warning: missing per-value times use the saved snapshot time, which is frozen before a later partial download. Previously unrecorded historical report times cannot be reconstructed; this migration uses the evidence actually present.

Receipts receive an ordering value greater than prior receipts for the known compatible aliases. This preserves real update order if the wall clock moves backward or two responses share a timestamp. Actual report times remain separately recorded. The ordering considers only compatible files already listed in the binding registry; it does not scan unrelated accounts. A larger numerical token total does not automatically win: later authoritative downward corrections and zeroes are retained.

Binding and reading do not rewrite source files. New downloads continue to use atomic replacement of the canonical token file. Original alias files and observation logs remain available. Account identities, credentials, interval coverage and the scheduling algorithms are unchanged by these fixes.

## Fresh review and permanent release gates

The follow-up review checked the fixes across ingestion, persistent state, alias reconciliation, the worker payload, cached results and rendered output. It added checks for delayed history receipts from one millisecond to one minute, genuine future data, clock rollback, cache reuse/expiry, legacy and current token records, missing pace intervals, input order, source immutability, absent daily/lifetime fields, partial downloads, downward corrections, zeroes, restart, equal-time chart conflicts, and future-dated aliases remaining superseded after wall time catches up.

Seventeen fresh production-linked C# boundary checks and the corresponding JavaScript variants pass. They supplement the original seven backend checks, the original UI-method/recommendation cases and five actual-browser timing/horizon cases. Previously passing controls for connection recovery, obsolete worker replies, cancellation, errors and cleanup remain intact.

The permanent gate now includes `audit-131`, `audit-132` and `audit-133`. Both complete platform gates are required on the fixed production source. They cover 856 independent scheduling reference comparisons, 1,036 generated continuous feasibility checks, the existing deadline-injection and hourly-grid cases, the arithmetic/history/identity/UI regressions, and eight production-linked C# suites. Reference and production schedules are checked by two separately implemented accounting ledgers. The Windows gate also runs the new actual-browser regressions and the real-worker deadline checks.

```text
node tests/logic-gate.mjs --full
node tests/logic-gate.mjs --full --browser
```

The second command requires `HEADROOM_PLAYWRIGHT_PATH` and `HEADROOM_BROWSER`. It uses a headless browser with synthetic loopback endpoints and does not control the desktop. Linux logic checks run in WSL; Linux desktop checks use private X11/Wayland displays and a private D-Bus session.

Native builds, single-EXE verification, portable/backend checks, embedded version/source identity, Linux desktop/tray tests, installed Flatpak integration, library resolution and AppStream validation are additional deployment gates. Published assets must match the verified source commit, and uploaded/downloaded release hashes must match the local builds. Logs are retained under ignored `artifacts/*1.2.11*` files.

To close this cycle, the four original assertions and the fresh boundary checks must all pass on the release code; a failing check blocks release. Once these gates pass, they are not repeatedly rerun without a new change or unresolved concern. Subsequent findings must identify a distinct reproducer or a regression of an existing case, not merely re-label the old audit's resolved observations.

## Limits

These checks do not prove correctness for every possible input or global scheduling optimality. Forecasts still depend on the app's dated plan weights, observed workload, rounded/delayed service telemetry, monitoring coverage and bounded search. Future short-window consumption, new reset grants and purchased credits remain outside the model. No new unresolved defect was found in the completed follow-up cases. All tests use synthetic data; no prompts are sent and no resets are redeemed.
