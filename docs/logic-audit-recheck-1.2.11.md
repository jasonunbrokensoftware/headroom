# Headroom 1.2.11 usage audit

December 13, 2026 · Source commit `00823a6cd2946254e1b0485c68d54611923ed620` on main. The local Windows installation was still on 1.2.10. These results concern the released 1.2.11 code and synthetic accounts. The audit left the installation and personal data untouched.

**Five reproducible issues and two specific opportunities to improve scheduling.** Fix the refresh race and the missed first use first. Either can change advice about spending a reset. No failure below requires reading a real account or redeeming a reset.

## F1. A newer balance can trigger reset advice based on the prior history revision

**High.** In `wwwroot/app.js`, `load()` updates the accounts and starts an asynchronous history request. The watchers can immediately submit the new balances with the previous history. The `historyLoaded` flag is still true, and neither `requestForecasts()` nor the recommendation requires `historyRevision === historyWanted`. The result can become visible if the worker finishes first. The prior 1.2.11 fix aligns the clock **after** a response arrives. This case occurs **before** it arrives.

In headless Edge, the actual Vue interface and forecast worker used two Pro 100 accounts. A reported 6% then 5%, B reported 1% then 0%. B had a free refill in six hours and a banked reset expiring in one hour. Both history responses came from the production C# recorder. Delaying the second response reproduced this sequence.

| Phase | Common coverage | Daily pace | Visible advice | Runway |
| --- | ---: | ---: | --- | ---: |
| Before balance change | 359 min | 1.0873 extrapolated | Use B | 23.62 h |
| Fresh balances, old history | 359 min | 1.0981 extrapolated | Reset B | 22.95 h |
| Same balances, new history | 360 min | 0.2 measured | Use A | 5.25 d |

Five percentage points used across six hours equals 0.2 allowances per day. A's remaining 0.05 lasts exactly six hours, enough to reach B's free refill. The earlier advice would needlessly replace that schedule. The intermediate result is labeled extrapolated, but the main action is still directly actionable. This is a timing hazard, not a claim about its frequency. Keep the recommendation and forecast in a loading state until the current history is accepted. Retain explicit error/fallback handling.

## F2. The first measured decline can disappear as the weekly clock starts

**High.** `UsageHistory.cs`, `Intervals()` (lines 346–351) accepts identical reset dates or two full balances. After seven idle hours of moving week estimates, the first request reduces the balance from 100% to 90%. Its actual seven-day schedule starts 45 seconds after the last full reading. A later unchanged reading confirms the new date. The plan, reset count and account stay the same, and the readings have no long gap.

The recorder retains 7 h 5 min of idle coverage and loses the entire ten-point decline. The forecast reports a measured pace of zero and gives no estimate. Offsets of 1, 45 and 60 seconds reproduce this. An unchanged date retains all 10 points and yields 2.6625 days in the control. The exact service start time can be uncertain. The visible decrease is still evidence of consumption. Recognize a corroborated moving-full to active transition or explicitly flag incomplete evidence. Keep excluding ambiguous partial-to-partial changes, plan changes, long gaps and reset-count changes.

## F3. Quarantined clock-rollback readings can reappear on restart

**Medium.** `UsageHistory.Record()` (lines 190–220) moves a future point out of memory and writes quarantine, then can return through the sampling throttle before rewriting the active log. With 75% recorded at time zero, 25% at minute nine, and a clock correction to minute two reporting 75% again, both the active log and quarantine contain the rejected point. Without another successful write before restart, a read at minute ten returns 25% from disk versus 75% in memory, adding 50 points of artificial consumption.

Reproduced with corrected timestamps 0, 30, 59, 60, 120 and 299 seconds after the original point. The 300-second control compacts the file and succeeds. Complete the quarantine rewrite independently of whether the latest poll merits a new observation. This concerns allowance observations, separate from token report ordering.

## F4. A forecast computed at exactly 90 seconds can outlive its inputs

**Low.** `usage-totals.js` permits an age of exactly 90 seconds, while `app.js` (lines 89–91) ignores cache deadlines equal to the computation start. At 90 seconds, a valid 17% balance produced 1.42 h. At 100 seconds, the UI showed capacity unavailable and no recommended account but still showed a measured 1.41 h forecast. A fresh calculation at 90,001 ms correctly refuses the data. Check freshness at consumption or define a consistent first-invalid instant for cached results. This requires a calculation at the exact boundary and no intervening fresh result.

## F5. Small positive Plus capacity is displayed as zero

**Low.** The weighted calculation is correct. The shared two-decimal formatter in `app.js` (line 229) turns the final 1–4% of a Plus allowance into “0” in capacity units. With 4% left, the UI shows 0 capacity alongside Use next and 1.6 hours of runway. The actual quantity is 0.004 Pro 100 equivalents. Display a small positive bound or enough significant digits, preserving true zero and unknown separately.

## Two feasible schedules the single-account planner misses

These are **search-quality limitations**, not invalid debits or a proof that any schedule is globally optimal. The single-account path in `usage-strategy.js` uses rollout policies without the additional search used for multiple accounts. Both examples return `limitedSearch: false`. Both alternatives and the production traces pass two independent replay checks. The estimates use the app's constant-pace assumptions, including its exclusion of future short-window consumption.

- **S1. Plus short-window eligibility can justify waiting.** With 90% weekly, 50% five-hour, four hours to short-window renewal, six days to weekly renewal, a banked reset expiring in six hours and pace 0.04 units/day, the recommendation immediately redeems for 60 hours. Using the balance for three hours and then redeeming while the short window is still eligible gives 63 hours. The planner sees the short-window cutoff but lacks a candidate shortly before it. Include the last qualifying covered window when placing preparation points.
- **S2. A narrow eligibility interval can be skipped.** A Pro 100 account starts at 90%, pace one allowance/day, with six days to renewal. Its reset expires 8,670 seconds from now, 30 seconds after the modeled balance reaches 80%. The one-minute offset in the single-account rollout skips the entire legal interval. Production returns 21.6 h without a reset. In the continuous model, redeeming 15 seconds after crossing the threshold gives 26.404 h. Rounding, service lag and manual action make this a theoretical comparison. Do not promise a user that a 30-second opportunity can be captured.

The manual eligibility rule, applicable windows, replacement of affected schedules and strict redemption deadline follow [OpenAI's banked reset guidance](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex). [OpenAI's paid reset guidance](https://help.openai.com/en/articles/20001507-paid-weekly-work-and-codex-rate-limit-resets) explicitly describes first-request timing for paid resets. Unconfirmed future dates for other reset types remain model assumptions.

## Evidence and scope

The unmodified Windows release suite passed in an isolated archive of the baseline commit with `node tests/logic-gate.mjs --full --browser`, including the four previous regressions, eight production-linked C# suites and the real worker checks. The new probes ran on Windows. Linux was not retested during this audit.

The new checks passed 320 integer-based multi-account capacity comparisons, 144 independent concurrent-minute pace comparisons and 48 new two-account reference schedule comparisons with zero misses or skips. The scheduling cases use separately implemented replay ledgers to check both production and reference traces. These comparisons test the app's stated plan weights, not a measurement of current subscription entitlements.

Run from the repository root on Windows with .NET 10 and Node 24. The C# runner writes only artificial fixtures under `.test-data/audit-134`. Run it first, then run both JavaScript checks even though the first command exits nonzero. Browser checks use the same `HEADROOM_PLAYWRIGHT_PATH` and `HEADROOM_BROWSER` variables as the existing suite, with a private server and a headless browser.

```text
dotnet run --project tests/audit-134/Backend/Audit134.csproj -c Release -r win-x64 --self-contained true -p:UseSharedCompilation=false
node tests/audit-134/crosscheck.mjs
node tests/audit-134/browser.mjs
```

All three new commands intentionally fail on 1.2.11. They are separate from the release gate. The audit changes only tests and this document. No live profiles, prompts, resets, app installation or release changes were involved.
