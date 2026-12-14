# Headroom regression baseline

December 13, 2026

## Reproduction and acceptance criteria

The [original audit](logic-audit-recheck-1.2.11.md) describes the fixtures. Commit `10866ac` froze the expanded checks against the unchanged 1.2.11 application (`00823a6`). Each of the seven cases failed before the fixes. The application changes end at `afd09b4`. The native test builds include `717b932`, which also makes the older search fail on skipped cases. The saved outcomes were added in `7d29c4f` without changing the application.

| Case | 1.2.11 behavior | Required behavior | Fix |
| --- | --- | --- | --- |
| F1 | A refresh temporarily recommends spending B’s reset and reports 22.95 hours | Withhold advice and both forecasts until corresponding history arrives. Then recommend A and show 5.25 days. | `c1e5217` |
| F2 | Sliding full balances count as idle, but the first ten-point drop vanishes | For a verified sliding estimate and a weekly start between the two polls, retain 10 points over 426 monitored minutes. The fixture yields 2.6625 days. | `2728291` |
| F3 | After a clock correction, restarting restores a rejected 25% balance | Both memory and disk retain 75%. The rejected observation stays in quarantine. Check delays of 0, 30, 59, 60, 120, 299 and 300 seconds. | `c1c2e9a` |
| F4 | A forecast started at exactly 90 seconds remains visible after expiry | The balance and cached forecast agree at 89,999, 90,000 and 90,001 milliseconds and at the five-second future tolerance. | `6bfdb22` |
| F5 | A positive Plus balance of 4% displays as zero | Show 0.004 in Pro 100 equivalents. Retain true zero and the unavailable state. | `0940656` |
| S1 | Redeem immediately for 60 hours | Use the existing balance first. The model gives 63 hours 59 minutes, exceeding the independently replayed 63-hour schedule. | `866b9b9` |
| S2 | The one-minute offset misses the entire 30-second opportunity | The model reaches 26 hours 24 minutes 15 seconds. The UI flags the narrow margin and avoids rounding past the deadline. | `8cf8123`, `3071ac2` |

F2 uses two consecutive full readings whose reset estimates advanced with the observation clock. A date change alone remains insufficient. The checks also reject a gap over ten minutes, fixed prior dates, partial-to-partial jumps, changed plans or reset counts, and evidence from the future. Replaying existing observations requires no history migration.

## What the comparisons caught during development

- A scheduler candidate treated a free refill as a reason to redeem early. In seeded case 454, a later reset could give the same runway with one fewer redemption. The independent replay in `tests/audit-134/windows.mjs` verifies that alternative. Commit `a2d0576` preserves the free refill.
- The existing `tests/audit-regressions.mjs` caught an already eligible Plus credit being deferred inside its last minute. Commit `afd09b4` corrects the planner. The original assertion is unchanged. New checks cover 15, 59, 60, 61 and 121 seconds.
- The old minute-only display showed 2 h 25 min for a modeled redemption 2 h 24 min 15 s away. That would be after expiry. A headless test checks the actual displayed text and warning.

## Fixed comparison set

The same 1,250 single-account inputs were evaluated with credits enabled and disabled at a 14-day horizon. These deterministic cases include different capacities, rates, balances, clock states, free renewals, credit inventories and short-window cutoffs. The two implementations in `tests/audit-schedule-verifier.mjs` and `tests/fresh-audit/ledger.mjs` replayed both versions’ schedules.

| Final result compared with 1.2.11 | Cases |
| --- | ---: |
| Same runway, reset count, discarded allowance and first action within tolerance | 2,167 |
| Longer modeled runway | 332 |
| Same runway and reset count with less discarded allowance | 1 |
| Shorter runway | 0 |

In the changed cases, 28 first actions switched from redeeming to using the current balance. None switched from using the balance to redeeming. This comparison concerns the fixed synthetic set and the deterministic planner. It does not describe the frequency of changes on real accounts.

The checked-in [baseline](../tests/audit-134/feasible-schedules.json) stores verified feasible outcomes. Each row has two triples of runway in seconds, reset count and discarded allowance, first with credits and then without. [The replay test](../tests/audit-134/baseline.mjs) reconstructs the inputs from seed `0xdec13000`. It checks both ledgers and the comparison order of longer runway, then fewer resets, then less waste. An improvement may pass. A regression fails. The test never rewrites the file. Replacing an expectation requires a documented change to the underlying assumptions or independently verified evidence that the prior outcome was invalid.

## December 14 additions

[Reset scheduling](../tests/reset-scheduling.mjs) and the [rendered checks](../tests/audit-134/browser.mjs) reproduced all four failures before the fixes. The original 2,500 outcomes remain unchanged. The following are synthetic inputs and minimum acceptable outcomes.

| Case | Original result | Required result |
| --- | --- | --- |
| Three accounts with two banked resets | 20.633 days in the deterministic search | At least 22.021267688 days, including the budgeted calculation. Replay the independent 30-minute work schedule and the selected schedule in both ledgers. |
| Short eligibility followed by weekly eligibility | Immediate redemption and 120 hours | Start by using the existing allowance and reach at least 122 hours 59 minutes. Check 30 pairs of deadlines around depletion. |
| Multi-account reset timing | No warning with 29 seconds to spare | Warn in the rendered forecast. Keep the single-account control and test the exact one-minute boundary, including cached calculations. |
| Countdown during the last minute | Six seconds shown as one minute | Count down through six seconds and one second, then remove the expired action. Check sub-second and exact-minute boundaries. |

The [renewal boundary checks](../tests/renewal-boundaries.mjs) vary pace, account order, and refill alignment across 24 scenarios. Seven exposed a missed later refill in the first revision. The independent schedule spends the two earliest balances, activates the uncredited account after refill and spends the larger newly available allowance before the smaller one. Each schedule must be feasible under both ledgers. The production planner may select any order that reaches the verified duration. A synthetic clock bounds the search independently of machine speed.

## Empty accounts and reset deadlines

[The roster and eligibility tests](../tests/reset-opportunities.mjs) replay 30 successive-reset schedules and 26 weekly schedules, first alone and then with an exhausted account in both orders. The added account contributes no demand or allowance before the interruption. The first choice, projected duration, number of credits and discarded capacity must remain at least as favorable as the original. Two independent ledgers validate the reference and selected schedules. Other tests cover a returning account, an initial redemption after depletion or a short-window block, and disabled credits.

The [browser checks](../tests/audit-134/browser.mjs) require the overview and account order to agree on the 75-second eligibility cutoff even though the credit expires in a day. They check the warning at 60, 59 and 29 seconds and the removal of expired advice. The model tests also cover missing expiry dates, ties, the 80% threshold, and recommendations before pace is known.

## Multiple usable accounts

The [multi-account deadline checks](../tests/multi-account-deadlines.mjs) construct feasible work schedules directly from the balances and deadlines. Both independent ledgers replay the reference and the selected strategy. They cover 72 weekly-refill combinations and 150 successive-credit combinations. The two examples below also run in both account orders, with and without a calculation budget, and through the [rendered interface](../tests/audit-134/browser.mjs).

| Scenario | Preview.3 | Minimum verified schedule |
| --- | --- | --- |
| A has 50% and a credit that expires at minute 240. B has 5% and refills at minute 1,749. A full allowance lasts one day. | Redeem at minute 235. Work stops at minute 1,747. | Redeem at minute 239. Use B to reach its free refill. Reach at least minute 3,189. |
| A has 90% weekly, short eligibility for four hours, and credits expiring at hours 6 and 65. B has 1%. A full allowance lasts 60 hours. | Redeem immediately. Work stops at minute 7,236. | Use A before redeeming at minute 239. Account for both credits and B's 36 minutes. Reach at least minute 7,475. |

The older candidate strategies remain available. The additional timing comparisons use the same priority order of longest duration, fewest resets and least discarded capacity.

## Running the checks

From the repository root, use `node tests/logic-gate.mjs --full` with the [development prerequisites](../README.md#development-checks). The full gate requires the rendered checks. Partial worker partitions and skipped independent reference cases fail the gate.

The additional cases include 320 integer capacity comparisons, 144 minute-by-minute shared usage calculations, 48 two-account reference schedules, and 34 single-account deadline comparisons with and without a calculation budget. The single-account reference enumerates eligible seconds independently of the planner. These feasible examples check the model under its stated assumptions. They cannot prove global optimality, predict a changing workload, or guarantee the user can redeem during a brief interval. See [the scheduling method](usage-priority.txt).
