# Headroom 1.2.7 — re-audit resolution

Reviewed December 11, 2026. Baseline: v1.2.6, commit `92e47942e5b37265f16e1d53454e71bd57b4e117`. The [original re-audit](logic-audit-recheck-1.2.6.md) retains the failing reproductions and historical results.

All six reproduced defects and all four saved scheduling counterexamples are corrected. The full logic gate passes on Windows x64 and Linux x64. Additional headless interface, native packaging, portable-update and installed Flatpak checks pass. These results provide concrete regression evidence; they are not a proof that every possible input or future provider behavior is correct.

## Corrections

| Finding | Correction and verification |
| --- | --- |
| 1. A changed plan temporarily valued an old quota using the new allowance | AccountManager invalidates the quota and its timestamp when the plan changes. Tests pause the real manager between identity and quota responses, covering upgrades, downgrades, explicit and absent quota plans, and a failed quota request. |
| 2. Reconnect could leave a cleared forecast behind a valid cache key | A cache hit requires an actual result. Invalidation clears the result, key and expiry together. Unchanged valid readings recalculate after reconnect in the actual Vue page. |
| 3. Clock rollback could leave a now-invalid forecast visible | Cached results have a lower time bound as well as an expiry. Rollback invalidates the display and supersedes in-flight work; a late reply cannot restore the obsolete result. Tests change only fixture clocks. |
| 4. Failed workers restarted on unchanged polling | Failed input keys remain failed until relevant inputs change or the user explicitly refreshes. Repeated identical polls do not create new workers. Both permitted retry paths are checked. |
| 5. Malformed persisted token history could break rendering or repair | The backend validates calendar dates, null rows, nonnegative counts and lifetime totals, deduplicates dates, and retains intact records. Valid service data can repair the saved history. The chart independently rejects malformed inputs. Restart, mixed corruption and actual-page rendering are covered. |
| 6. Cards labeled expired full resets as available | Cards use the same canonical reset validation and reading freshness as totals and planning. Known expired resets are excluded; incomplete inventory is identified rather than invented. |

Scheduling now interleaves spending and redemption decisions, supports consecutive instantaneous redemptions without inventing consumption or starting a weekly clock, and keeps several different renewal timelines in the search. A breadth-limited search ranks partial paths using feasible completions and retains those completions as candidate schedules. The previous rollout policies and depth-first candidates remain available.

Search budgets depend on each inventory variant's own complexity. Adding an optional reset preserves the previously searched variants and their budgets within complete subset enumeration. A conservative supply upper bound avoids more search only when an independently feasible candidate already reaches that bound. The bound grants optimistic full credit value and earliest recurring refills; it is never displayed as a forecast.

Native package checks also caught a missing HTTP route for the newly embedded `usage-beam.js` module. The route is corrected. The Windows and installed Flatpak API tests now explicitly verify every worker module's response and JavaScript content type.

## Fresh audit and release evidence

- **480 generated independent scheduling comparisons pass:** the earlier 220 cases, all 160 re-audit cases, and 100 cases from a new seed. There are **zero missed reference schedules and zero skipped comparisons**. The first two suites use a 14-day reference horizon; the new suite uses seven days. Continuous production schedules are replayed separately for feasibility.
- The reference solver is independent of production scheduling and normalization helpers. Its target-feasibility search is checked against the preserved original exhaustive oracle on **100 additional three-day comparisons**. The previously unresolved case 61 now proves a best grid runway of **9.75 days** in 3,734 joint states, matching production. Its former state-budget skip is a permanent regression case. The release gate treats a skipped re-audit comparison as a failure.
- All **four saved witnesses** pass through `forecastUsage`, `recommendUsage`, independent replay, and the real rendered worker. Their modeled runways are **20, 14.5, 15.5 and 14.25 days**, each meeting the independently feasible 14-day lower bound. Case 73 was found during the stronger follow-up search and added to the original three fixtures. These values are test results, not current-account predictions or proven 30-day optima.
- The re-audit passes **9 JavaScript state checks, 8 production-linked C# checks, and 5 actual-page browser checks**. The plan-transition check includes eight upgrade/downgrade/failure combinations. Earlier fresh-audit checks (23 JavaScript and 7 C#), earlier audit checks (18 JavaScript and 17 C#), **54 hourly-grid benchmarks**, and **700 independently replayed generated schedules** also pass.
- Existing strategy, extra-reset monotonicity, identity-order, shared-first-action, data-freshness, history and worker-lifecycle regressions pass. Negative controls still reject overspending, expired redemption, redemption at exactly 80%, and use of a displaced automatic reset. Zero-duration steps are accepted only for genuine redemptions, never ordinary use.
- Actual worker calculations for the four saved regressions complete in approximately **1–8 seconds**, with under **46 ms maximum timer delay** in the recorded Windows run. The existing 15-second timeout remains in place. Eight-account responsiveness and layouts from 520 to 2560 pixels pass without desktop capture.
- Windows Native AOT packaging, embedded assets/API, fixed Graphite artwork, portable credentials, theme persistence and in-place update tests pass. An isolated copy of existing allowance observations retains the learned pace and roughly 160 common observed hours without rewriting the saved logs or copying sign-in credentials.
- Linux Native AOT and Flatpak builds pass. Installed Flatpak APIs, dependency resolution, private storage, host Codex integration, launcher/AppStream validation, and isolated KDE foreground/background/tray/no-tray cases pass in Ubuntu 24.04 WSL 2.

Run `node tests/logic-gate.mjs --full` for the logic gate. Native packaging and headless browser checks are additional release gates. The preserved fixtures, independent ledgers, oracle controls and explicit failure states remain in the repository.

## Remaining model boundaries

The objective is uninterrupted modeled usage at a constant estimated pace over 30 days. The scheduler returns the best feasible candidate found, not a guaranteed continuous-time optimum. Complete reset-subset enumeration is limited to eight credits and twelve accounts; later-decision searches are also bounded. Search limitations remain visible. A worker timeout reports a failure rather than displaying an outdated result.

The model excludes future earned resets, paid credits, separate model quotas and future short-window consumption. Missing clocks, unsupported capacities and incomplete observations remain conditional or unavailable. Static plan weights are estimates. Rounded service readings, observation gaps, exhausted-account demand and changing workload limit forecasts.

Redemption can displace an automatic refill; an already-full covered allowance is not restarted. Modeled new weekly periods start with positive usage, not with a zero-duration redemption. This first-use rule remains an assumption where the service has not confirmed a running clock; live service reset dates remain authoritative. See the [previous resolution's provider references](logic-audit-resolution-1.2.6.md#model-boundaries).

Existing accounts and intact saved history need no migration or new learning period.
