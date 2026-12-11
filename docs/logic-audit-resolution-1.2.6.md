# Headroom 1.2.6 — fresh audit resolution

Reviewed December 11, 2026. Baseline: v1.2.5, commit `8adb13272b570c18f88edad6ef034e0f7290a2c1`. The [fresh audit](logic-audit-fresh-1.2.5.md) is retained unchanged apart from its resolution link.

All nine reproduced findings are corrected. The complete independent logic gate passes on Windows x64 and Linux x64. This is evidence from executable checks, independent replay, source review and packaging tests; it is not a proof that every possible input or future provider behavior is correct.

## Corrections

| Finding | Correction and verification |
| --- | --- |
| F1: better schedules missed after the first decision | Added bounded lookahead over later spending, account switches and eligible redemptions. Six-hour checkpoints are split by exact depletion, refill, expiry and restriction events. Retained all earlier policy candidates and apply the same deterministic budget to every reset-inventory subset. Both saved counterexamples now meet or exceed the independently verified lower bounds through the actual forecast and recommendation pipeline. |
| F2: stale forecasts and account/history races | Account response generations reject older responses. History is bound to the service account/workspace identity. A revision is acknowledged only after its history is successfully obtained; pending revisions are retried. Connection/history failures and identity changes invalidate measured forecasts. Browser and state-transition regressions verify these behaviors. |
| F3: sign-in revived an invalid reading | Starting sign-in clears signed-in/usage state while preserving the authentication error and original reading timestamp until success. The real AccountManager is exercised with a deterministic service double. |
| F4: duplicate warning disagreed with totals | Roster warnings, totals and planning use the same identity policy. Missing personal routing can be bridged only when exactly one known personal routing identity exists. Distinct explicit workspace IDs stay separate; ambiguous routing is excluded. |
| F5: unknown refill date presented as certain | Partial balances with missing weekly dates carry a conditional flag and explanation. The scenario does not invent an automatic refill before the remaining balance runs out. |
| F6: future history blocked new observations | Future records after a clock rollback are preserved in quarantine and removed from the active log. Valid observations can be recorded immediately; reconstruction after restart retains them. Future token-attempt timestamps no longer suppress refresh indefinitely. |
| F7: malformed records crashed history | Validate stored observations before aggregation. Invalid usage, null quotas, invalid percentages and invalid timestamps are skipped with an integrity warning and preserved in quarantine. Valid surrounding history remains available. |
| F8: contradictory reset inventory became zero | Conflicting count/detail inventory remains unknown and is excluded consistently from totals and planning. An authoritative zero cannot silently validate contradictory reset details. |
| F9: planner blocked the interface | Cancellable module worker performs forecasts. Material data/scenario changes invalidate results; the one-second clock does not rerun planning. Generation checks, worker termination, bounded result lifetimes and explicit error/retry states prevent obsolete results from being shown. |

## Repeat-audit evidence

The new independent oracle and ledger do not import the production scheduler's choice or normalization helpers. Saved witnesses and negative controls remain in the release gate.

- Fresh JavaScript checks: **23 passed, zero failures**. Fresh production-linked C# checks: **7 passed, zero failures**.
- Broader independent search: **220 completed cases, zero missed feasible schedules, zero skipped cases**. The baseline had 26 misses among 200 completed cases and skipped 20. The oracle now stops searching a state once it has a feasible path to its horizon, a proven upper bound; no cases or assertions were removed. This optimization matched the original exhaustive oracle on 100 additional small inputs.
- **500 fresh continuous schedules** pass the separate feasibility ledger. Negative controls reject overspending, expired redemption, redemption at exactly 80%, and use of a displaced automatic refill.
- Earlier independent audit: **18 JavaScript checks and 17 C# checks pass**, including the 54 small hourly-grid benchmarks and 200 generated conservation traces.
- Existing randomized strategy checks, **100 added-inventory comparisons**, shared-first-action checks, identity/permission/pace regressions and worker lifecycle checks pass.
- Headless layout checks pass from 520 through 2560 pixels. Browser regressions reject disconnected/identity-stale forecasts and keep the eight-account search responsive, with approximately **22 ms maximum timer delay** in the final Windows run. No desktop capture is used.
- Windows Native AOT packaging/backend and isolated saved-history replay pass. Linux native and Flatpak builds pass, including installed Flatpak APIs, dependency validation, AppStream/launcher validation, and isolated KDE desktop/tray checks in Ubuntu 24.04 WSL 2.

One earlier test (C8) asserted an exact heuristic runway. The new planner found a longer independently feasible schedule. Its assertion now requires at least the original verified lower bound, while retaining independent feasibility replay and the negative anchored-versus-pending-clock check. No failing feasibility check was removed.

Generated-case workers partition the seeded suites only after each complete input is generated. All 100 strategy, 200 earlier conservation and 500 fresh replay cases are retained, with unchanged assertions.

Run `node tests/logic-gate.mjs --full` before release. Native packaging and headless browser checks are additional gates.

## Model boundaries

The scheduler returns the best feasible strategy it finds, not a guaranteed continuous-time optimum. Complete reset-subset enumeration is limited to eight credits and twelve accounts; future-decision lookahead is also state-bounded. Search limits are surfaced. A worker time limit fails explicitly rather than freezing the UI or displaying a stale forecast.

The objective is uninterrupted modeled usage at a constant estimated pace over 30 days. The model excludes future earned resets, paid credits, separate model quotas and future short-window consumption. Missing clocks, unsupported plans and incomplete histories remain conditional or unavailable. Rounded service data, unobserved gaps, exhausted-account demand and changing workload limit accuracy. Static plan weights are estimates, not live absolute entitlements.

Reset rules were rechecked against OpenAI's [banked reset documentation](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex) and [paid weekly reset documentation](https://help.openai.com/en/articles/20001507-paid-weekly-work-and-codex-rate-limit-resets). Redemption can replace the old weekly schedule; already-full covered allowances are not restarted. First-use anchoring for modeled renewed periods remains an assumption where the service has not confirmed a running clock. The live service date remains authoritative.

Existing accounts and valid history require no migration or new learning period. Invalid/future observations are preserved for inspection rather than silently discarded.
