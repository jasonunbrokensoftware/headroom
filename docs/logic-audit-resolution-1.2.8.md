# Headroom 1.2.8 — starting weekly clocks before switching accounts

Reviewed December 11, 2026. Baseline: v1.2.7, commit `a5fbf3a06e42909251a8a8a377365670adb76c21`.

## Finding and correction

A full unused weekly allowance does not have a running seven-day clock. Its first Work/Codex request starts the new period. Version 1.2.7 modeled that rule, but its six-hour search checkpoints could miss a useful sequence: briefly use the full account to start its clock, then return to a different account whose balance refills sooner. Merely understanding the clock rule did not ensure that the scheduler considered this strategy.

The saved two-account witness consumes 0.499 Pro 100 allowances per day. Account A has a full Pro 100 allowance with no running clock. Account B has 0.61 allowances left out of a Pro 200 capacity and refills in one day. Version 1.2.7 found approximately **7.012 days**. An independently replayed brief-use-and-switch schedule provides at least **13.012 days**. The new planner finds approximately **13.023 days** through the actual forecast, recommendation and rendered worker. These are synthetic test results, not a prediction for the user's accounts or a claim of global optimality.

The change adds brief-work candidates to the rollout policies and separate breadth/depth searches. They can start clocks initially, after automatic refills, and after banked reset redemptions. Earlier candidates and their search budgets remain available. Work consumes allowance at the modeled pace; zero-duration work remains invalid. Only a real positive-duration use anchors the next weekly clock. Reset expiry, redemption eligibility, discarded balances and displaced automatic refills retain their existing rules.

When this strategy wins, **Use next** says to do a small task to start the clock and refresh before switching accounts. It does not present the unused account's estimated calendar date as a confirmed deadline. The forecast details disclose the brief-work assumption. No requests are sent, accounts switched, or resets redeemed automatically.

## Repeat-audit evidence

- The original witness is a permanent regression and passes through `planUsage`, `forecastUsage`, `recommendUsage`, both independent continuous ledgers, and the rendered Vue worker. The first account and action agree across forecast and recommendation.
- A new independent minute-unit reference search compares **120 generated two-account cases over a 14-day horizon**, including **40 cases with expiring resets**. All complete with **zero missed reference schedules and zero skipped cases**. It has no production scheduler imports; hand-derived controls check idle full clocks, automatic refills and banked resets. Every reference path and production path is replayed independently. Budget exhaustion is a test failure, not a pass.
- That new audit found an additional later-redemption witness during development. It is retained as a separate supported-plan regression. Additional brief-use depth search corrects the missed schedule.
- The full Windows x64 and Linux x64 logic gates pass, including the existing **480 independent scheduling comparisons**, **700 generated continuous feasibility replays**, **54 hourly-grid benchmarks**, reset-inventory monotonicity, freshness/cache/identity/history regressions, and production-linked C# audits. Together with the new suite, there are **600 independent reference comparisons**, with no misses or skips.
- All five rendered-worker witnesses pass under the unchanged 15-second timeout. The new clock-start witness takes approximately **0.2 seconds**, and the longest saved witness approximately **8.2 seconds** in the final source run. Maximum main-thread timer delay is under **45 ms**. Earlier testing under simultaneous builds and audits exposed excessive extra search cost; the added work for larger account sets is bounded separately without reducing earlier candidate budgets.
- Headless layout checks at 520–2560 pixels, eight-account responsiveness, reconnect/clock rollback/retry behavior, malformed chart history and expired-reset card checks pass.
- Windows Native AOT packaging/API, portable credentials/settings, embedded icons and in-place update checks pass. Linux native and installed Flatpak API, Codex integration, dependency, launcher/AppStream and isolated KDE foreground/background/tray/no-tray checks pass in Ubuntu 24.04 WSL 2.
- Read-only calculations against the existing three-account snapshot reuse roughly 160 jointly observed hours and keep the recommendation consistent with the forecast. Accounts and learned history need no migration or new learning period.

Run `node tests/logic-gate.mjs --full` for the complete logic gate. Native package and headless browser checks are additional release gates. No desktop capture is used.

## Assumptions and limits

A brief clock start models **up to one minute of work at the selected estimated pace**, shortened by an earlier event or depletion. It is not a claim that one request always costs that amount, that requests are free, or that every task completes within a minute. Actual request usage can alter the schedule; the user must refresh after working and rely on confirmed service readings. A percentage rounded to 100% alone does not prove that a clock is unstarted.

The scheduling objective remains uninterrupted modeled usage at constant pace over 30 days. Search is bounded, including complete reset-subset enumeration only up to eight credits and twelve accounts. Search limits remain visible. The minute candidate supplements the existing event/checkpoint search; it is not exhaustive continuous-time optimization. Passing this audit does not prove every possible future input correct.

Future earned resets, paid credits, separate model quotas and future short-window consumption remain excluded. Model weights, observation gaps, varying tasks and uncertain window evidence retain the limitations described in the [1.2.7 audit resolution](logic-audit-resolution-1.2.7.md).

OpenAI documents that a new weekly period starts with the first request after a reset, and warns that displayed dates can move before a period begins: [Work/Codex allowance guidance](https://help.openai.com/en/articles/20001516-managing-usage-with-gpt-6-astra-in-work-and-codex), [reset behavior](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex).
