# Second fresh audit of Headroom 1.2.10

These historical findings are resolved in [1.2.11](logic-audit-resolution-1.2.11.md). The evidence below describes the audited 1.2.10 baseline.

Reviewed December 12, 2026. Production baseline: `ea2033151a1449b3936967273abc797fdb72b88b` (`v1.2.10`). This pass began at audit commit `4b17839` on `audit/recheck-1.2.10`; the production source is unchanged from the release. No installed app, user data, main-branch source or release was modified.

**Verdict: one additional low-severity presentation-logic defect.** The new comparisons found no additional allowance-arithmetic, eligibility or scheduling failure. The three findings in the [preceding audit](logic-audit-recheck-1.2.10.md) remain open; this pass does not count them as new discoveries. There are four open findings across these two audits.

## F4 — A forecast horizon becomes an apparently finite runway after a clock tick

**Low priority.** `src/Headroom/wwwroot/app.js:14` adjusts cached forecast durations as time passes. `shownForecast()` subtracts elapsed time from `days`, including when the result has status `covered` and `days: 30` means the search reached its horizon without finding an interruption. The `runway()` formatter at line 227 only prints `30+ days` when the numeric value remains at least 30.

A stable measured fixture has one Pro 100 account, 50% remaining, an automatic refill in one day, and a pace of 0.1 allowances/day. The real scheduler returns `status: 'covered'`, `days: 30`, and “No weekly shortage projected within 30 days.” The UI initially displays `30+ days`. After one normal one-second clock tick, without any change in accounts, history or strategy, it displays `≈ 30 days` because the cached duration becomes `29.999988425925928`.

The actual Vue interface and worker reproduce this. The explanatory message still says no shortage is projected, which reduces the severity, but the headline now looks like an exhaustion estimate. Neither the scheduler nor the elapsed second established an exhaustion date. A refresh may briefly restore the plus marker before the next tick removes it again.

Evidence:

- `tests/audit-132/display.mjs` uses production UI methods and the real forecast calculation. Its aligned initial control passes and the post-tick assertion fails on Windows and Linux.
- `tests/audit-132/browser.mjs` reproduces the rendered transition in headless Edge: `30+ days` to `≈ 30 days`. It closes the browser and private loopback server afterward.
- Existing cache-expiry, clock-rollback, reconnect, stale-reply and worker-cancellation controls pass.

Fix direction: preserve the fact that a result is a lower bound at the forecast horizon. Format covered results using that status or an explicit bound marker; only ordinary predicted-shortage durations should become countdowns to exhaustion. Preserve cache aging and invalidation for actual events. This defect does not change the computed pace, chosen account or schedule.

## New verification

All new account data is synthetic. No prompts were sent and no resets were redeemed.

| Check | Windows | Linux |
| --- | --- | --- |
| 288 cross-module permission, quota-plan, reset-scope, expiry and eligibility cases | Pass | Pass |
| 48 new multiple-reset scheduling comparisons | Pass | Pass |
| Two independent accounting ledgers for reference and production schedules | Pass | Pass |
| Covered-result UI-method initial control | Pass | Pass |
| Covered-result UI-method post-tick assertion | Fails, F4 | Fails, F4 |
| Actual rendered forecast-horizon assertion | Fails, F4 | Not run |
| Existing UI-state controls (nine cases) | Pass | Not rerun |
| Existing worker cancellation/error/cleanup controls | Pass | Not rerun |

The eligibility matrix covers Plus, Pro 100, Pro 200 and Pro 500; weekly balances 0%, 79%, 80% and 100%; 5-hour balances 0%, 50% and 100%; confirmed, denied and unavailable usage permission; and resets either valid or exactly at expiry. It independently derives immediate-use and reset eligibility from the service rules. Unrelated-model restrictions must not block the main allowance, and a known quota-level plan must control weighting when account-level metadata is unknown. Partial early redemption is not recommended by the no-pace fallback.

The scheduling seed is `0x132e91a7`. Each case has two accounts with one or two banked resets apiece, varying capacities, partial/full balances, pending/anchored weekly clocks and repeated/distinct expiration times. The independent minute-unit reference runs over eight days. All 48 cases completed; none was skipped or exhausted its reference budget. Production never returned a shorter runway than the reference in these cases. Both reference and production traces passed both independent ledgers, including capacity conservation, eligibility, strict expiry and displaced refill dates.

The complete Windows release gate passed in the preceding audit on the identical production source. It was not rerun wholesale in this pass. This report distinguishes that earlier baseline result from the new checks and targeted controls above. Logs for this pass are retained in ignored `artifacts/audit-1.2.10-second-*.log` files.

## Review scope and limits

The fresh review followed service parsing, identity and duplicate selection, retained history, totals and reset inventory, forecast input preparation, fallback and measured recommendations, all three scheduling implementations, worker budgets, response ordering, cache aging and displayed explanations. It revisited the earlier findings to avoid counting them twice.

Current [OpenAI reset guidance](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex) still describes manual eligibility below 80%, plan-specific covered allowances, preservation of already-full allowances, replacement of affected automatic-refill schedules, and expiry as a redemption deadline. The new eligibility checks apply those rules. Plan weights remain the app's dated capacity policy, not a fresh measurement of absolute service entitlements.

Finite tests and manual review do not prove global scheduling optimality or absence of every defect. This pass does not claim that the user's installed accounts are experiencing any of the synthetic failures. It also does not reclassify the three preceding defects as fixed merely because these different checks pass.

## Reproduction

From the repository root, with Node 24:

```text
node tests/audit-132/boundaries.mjs
node tests/audit-132/schedules.mjs
node tests/audit-132/display.mjs
node tests/audit-132/browser.mjs
node tests/recheck-audit/ui-state.mjs
node tests/forecast-worker.mjs
```

`display.mjs` and `browser.mjs` intentionally exit 1 on the audited version. The browser command needs `HEADROOM_PLAYWRIGHT_PATH` and `HEADROOM_BROWSER` pointing to Playwright and Edge/Chromium; it runs headlessly without controlling the desktop. Linux ran the first three commands against the identical release source in WSL.
