# Headroom 1.2.10 — alias history and bounded forecast delivery

Reviewed December 11, 2026. This resolves all three findings in the [fresh 1.2.9 audit](logic-audit-recheck-1.2.9.md). The original reproductions remain in the repository, now with passing assertions.

## Corrections

**F1: fresh balances no longer choose which history survives.** Compatible aliases of the same confirmed resource share a persistent history binding. Existing observation and token files stay intact. Supported-plan evidence takes priority over unknown-plan evidence at each overlapping instant; among usable sources, longer validated coverage wins; disjoint coverage is retained, gaps stay gaps, and the same instant is never counted twice. Daily token downloads are upserted rather than summed across aliases. The registry reconnects history after restart, a changed personal email, or removing and re-adding a confirmed account. The frontend also reconciles compatible histories from older installations before measuring pace or drawing graphs. Different workspaces and shared-workspace members stay separate.

**F2: incomplete plan metadata does not create another inventory.** Confirmed personal identity evidence can normalize an older unknown-plan alias before selecting the freshest balance. This fixes doubled reset counts and the unnecessary unavailable forecast. Identity evidence does not invent a current entitlement: if the authoritative current reading has no supported plan, its capacity remains unavailable.

**F3: the complete worker request has a deadline.** A ten-second calculation budget covers the overview, selected-account/scenario detail and busier-pace calculations together, leaving room before the client's fifteen-second cancellation. Rollouts, beam search and depth search observe that budget. A completed feasible seed is retained; an interrupted partial rollout cannot become a claimed runway. Deadline-limited results keep the visible limited-search explanation. They do not enter the unbudgeted search caches. Use next consumes the first action of the same returned overview schedule.

This is a responsiveness/quality tradeoff, not a claim that ten seconds proves the best possible schedule. The original six-reset fixture now reaches the interface at about ten seconds with a feasible 9.74-day schedule in the measured run. The earlier approximately 67-second unbudgeted calculation found 10.24 days. Both traces pass independent accounting; the shorter bounded search explicitly says its strategy is limited.

## Fresh audit

The fresh review reproduced one further variant of F1: a longer mixed-plan source could mask a supported-plan interval from another alias. Both the C# and JavaScript overlap selectors were corrected, the independent overlap oracle was expanded to mixed known/unknown plans, and all affected suites were rerun. The complete platform gates passed; after this refinement, the unchanged exhaustive scheduling suites were retained and all six backend suites plus affected identity/history/UI checks were rerun on the final source.

The follow-up review checked parsing and confirmed identity, persistent bindings and restart, interval ownership and overlap, supported-plan weighting, freshness and permission, reset inventory and expiry, displaced automatic resets, pending full clocks, paced scheduling, recommendation consistency, worker cancellation and rendered output. It uses synthetic data, separate expected arithmetic and two independently implemented schedule ledgers.

- The original audit's eleven JavaScript checks, eight production-linked C# checks and three actual Vue checks now pass, including the changed Use next counterexample.
- New seed `0x130a6c29`: 32 alias/metadata/order variants, 240 independent integer-second history-overlap comparisons, and 64 schedules with injected computation deadlines. Returned traces are replayed by both accounting implementations. Cache isolation and forecast/recommendation agreement are checked separately.
- Fourteen new C# persistence checks cover exact overlapping/disjoint coverage, consumption, byte preservation of source files, token upserts, restart/re-add, changed email, unknown entitlement, workspace/member isolation, exact interval boundaries, invalid binding paths and failed atomic writes.
- New seed `0x130ef047`: 48 two/three-account minute-reference comparisons over twelve days and 80 continuous schedules with eligibility, blocks, expiry and refill boundaries. No reference case is skipped. The earlier 1.2.9 seed is now also a mandatory release gate.
- The complete gate passes on Windows and Linux: 760 independent scheduling comparisons, 956 generated continuous feasibility checks, 54 hourly-grid benchmarks, all existing logic regressions and six C# suites. Deadline-injection cases are additional to those totals.
- Headless browser checks cover layouts from 520 to 2560 pixels, loading/error/retry states, themes, identity changes, stale readings, reconnect, clock rollback, token history, expired resets and an eight-account roster.
- All five saved difficult scheduling witnesses still pass their reference lower bounds through the actual worker and rendered interface. The separate real-worker deadline regression checks the default overview and two distinct overview/detail requests. Both accounting ledgers accept every resulting schedule, and Use next agrees with the overview's first action.

Run `node tests/logic-gate.mjs --full` with modern Node.js and .NET 10 on Windows or Linux. The gate includes both `audit-129` and `audit-130`. Additional browser checks are `tests/audit-129/browser.mjs`, `tests/audit-129/worker-load.mjs`, `tests/audit-130/worker.mjs` and `tests/recheck-audit/worker-quality.mjs`, alongside the existing layout/browser suites. Browser tests use `HEADROOM_PLAYWRIGHT_PATH` and `HEADROOM_BROWSER`. Run the gate before the 1.2.9 browser test to produce its synthetic backend fixture.

Native Windows and Linux builds, portable/backend checks, version/source identity, Flatpak installation/integration, private Linux desktop/tray tests and AppStream validation are separate deployment gates. Publication happens only after those gates pass. Logs are retained locally under ignored `artifacts/*1.2.10*` files.

## Limits and data safety

No unresolved defect was found in the completed audit cases. Finite tests cannot establish correctness for every possible input or continuous-time global optimality. Search is bounded and depends on the available computation time. Plan ratios remain the application's explicitly dated estimate, not a live absolute entitlement. Service telemetry can be rounded or delayed, and changing workload, unobserved activity, future short-window consumption, separate model quotas, future earned resets and purchased credits still limit forecast precision.

History bindings are stored in `data/history/bindings.json` beside the existing portable data. Legacy logs are preserved; only compatible, confirmed resources may be associated. The Windows updater preserves installed file identity, settings, credentials and history. All audit work uses synthetic accounts and no model prompts or reset redemptions. Linux checks use WSL and private test displays, not the user's unavailable remote Linux machine.
