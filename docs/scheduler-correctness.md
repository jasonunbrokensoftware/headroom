# How we check Headroom's scheduling decisions

The practical question is whether Headroom can keep work going without spending a reset unnecessarily or relying on a last-second action. We measure **time until the first interruption** at a fixed pace. A brief interruption can move that endpoint by hours even when the same allowance becomes usable a few seconds later. Report the length of that wait separately.

## Acceptance criteria

| Check | What fails the gate |
| --- | --- |
| Feasibility | A gap in a claimed continuous schedule, overdraft, use of a blocked account, invalid or expired redemption, skipped refill, wrong clock displacement, or an incorrect runway or reset count. |
| Recommendation | “Use next” disagrees with the verified first action. When the schedule lies on the reference grid and ties its score, the first action must belong to the set of optimal choices. Equal choices may appear in any order. |
| Quality | Falling short of an independently feasible full-minute schedule in the exact comparison cases. At equal duration, spending more resets fails. At equal duration and reset count, discarding more allowance fails. |
| Narrow timing | A reachable handoff is missed in the one-credit refill chains, the planner sacrifices more of the minute than required, or it omits the warning for a redemption with less than 60 seconds left before expiry or loss of eligibility. |
| Equivalent availability | Exchanging the weekly and short-window dates of an empty, uncredited account changes the planned redemption, warning or duration despite identical usable times. |
| Forced calculation cutoff | In the four-account stress case, a loss over **0.1% of the feasible duration or five minutes, whichever is smaller**, an extra reset on a shorter or equal plan, a changed first decision, or a timeout without disclosure. The unbudgeted comparison gets no quality tolerance. |
| Fast mode | The recommended speed differs from an independent allocation of weekly balances after paying for the first hour, or a switch or renewal interrupts that hour. |
| Test integrity | A reference search hits its state limit, an input is off the declared grid, a witness cannot be replayed, or a required comparison fails to run. |

The clock arithmetic allows 1 ms for converting fractional days to seconds. The optimization tolerance applies only to the forced cutoff case. It reflects a small fraction of the projection with a cap of five polling intervals, never permission to propose an illegal action. For a shorter or equal cutoff result with equal reset count, extra discarded work must also fit this time tolerance.

### How to interpret one minute

Headroom normally refreshes every minute. The practical reference reserves one complete polling interval for redemption. The second reference allows redemption at the last legal whole second. It still rejects redemption at expiry, even when depletion happens at exactly the same instant.

For example, A has 40% left, refills in six days and has a credit expiring in two hours. A full balance lasts 12 hours. Empty B refills in three hours and empty C in 25 h 59 min 30 s. Redeeming A at 1 h 59 min provides uninterrupted work until 25 h 59 min. Waiting another 30 seconds reaches C and extends the continuous schedule to 37 h 59 min 30 s. The first plan has a **30-second wait**. C's 12 hours of allowance are still available afterward.

For these chains the reference requires the planner to reach every refill the whole-second solution can reach. Reserve the full minute when possible. Otherwise delay just enough to reach the last feasible handoff, allowing for every earlier balance, and warn about the narrow timing. In the example, redeem at 1 h 59 min 30 s. Requiring the entire final minute would put redemption at expiry and must fail eligibility. If a later handoff is impossible, preserve the earlier reachable ones. This comparison assumes the credit is outside its final polling interval when planning begins.

The 630 cases cover offsets from one second before depletion to 61 seconds after it, both roster orders, zero to two earlier refills, and both orders of the weekly and short-window clocks. All 126 swapped-clock pairs must agree. Exactly 590 of these cases require a warning. Separate cases require one delay to bridge two successive gaps with different account sizes. None of these tests uses the forced calculation cutoff tolerance.

## What the reference proves

- [Exhaustive solver](../tests/reference/solver.mjs) uses integer seconds of work at constant pace. At each state it tries each legal account for one slot and each zero-time redemption. It consumes the oldest live credit, restores partial balances, preserves an already full weekly clock and starts a pending week only with work. Every step advances time or consumes a credit. Memoization retains the complete timed state. Each suffix ranks longer duration first, then fewer resets, then less discarded work. The resulting optimum is exact for the specified discrete choices.
- The six-hour grid covers multiple clocks, credit inventories, account orders, deadlines and ties. A fractional switch can beat the grid. In that case the grid is a lower bound and the independent replay must still verify the complete continuous plan.
- The second solver handles one eligible active account with one credit and empty peers that cannot work until that credit expires. There is no second weekly cycle. Before expiry all work must come from the active account, so the latest permitted redemption saves the most balance. Afterward, consume each reachable release in order, using the later of its weekly and short-window dates. Compare this with skipping the credit. This gives an exact whole-second answer for this family. Small cases cross-check the formula against exhaustive enumeration.
- [Trace checks](../tests/reference/check.mjs) recompute feasibility, consumed credits, lost balances and deadlines from the original inputs. [Self-tests](../tests/reference/self-test.mjs) include hand-calculated outcomes, intentionally corrupt schedules and examples on each side of the allowed cutoff.
- [Fast checks](../tests/reference/speed.mjs) use integer allowance units. After reserving the first hour on the chosen account, split the rest of the week at refill times. For every subset of those intervals, the available balances that overlap them must cover their total demand. This is the flow network cut condition. It uses the 20% buffer and excludes banked resets. Existing tests cover unsupported plans, stale data, clock changes and delayed results.
- [Comparisons](../tests/reference/comparison.mjs) exercise the planner directly, then use synthetic account readings and history through the production forecast and recommendation. The four-account test uses an independently constructed feasible schedule. It cannot certify a global optimum for arbitrary rosters.

## Running and maintaining the tests

Run `node tests/reference/comparison.mjs` with modern Node.js. Both `node tests/logic-gate.mjs` and `node tests/logic-gate.mjs --full` include it. The [existing regression baseline](logic-regression-baseline.md) and its stricter individual assertions remain in force.

When a comparison fails, keep the input and independently replay both schedules. Check legality first, then compare outcomes at the same pace and margin. Report the actual wait before usable allowance returns. A shorter forecast alone does not establish lost allowance. Add the smallest reproducing case to the suite. Changing a criterion requires documenting the changed assumption and its effects on previously verified examples.

These checks cover the stated model. They cannot predict changing provider rules, rounded readings, future work intensity or the time a person takes to redeem a credit.
