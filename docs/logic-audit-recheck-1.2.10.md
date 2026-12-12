# Fresh audit of Headroom 1.2.10

These historical findings are resolved in [1.2.11](logic-audit-resolution-1.2.11.md). The evidence below describes the audited 1.2.10 baseline.

Reviewed December 12, 2026. Baseline: released `v1.2.10`, commit `ea2033151a1449b3936967273abc797fdb72b88b`. Local audit branch: `audit/recheck-1.2.10`. Production source, installed applications and user data were not modified. All new fixtures are synthetic.

**Verdict: three remaining defects reproduced.** One can change the displayed forecast and Use next. Two affect historical charts after compatible account histories are merged. The complete existing Windows logic gate passes; it does not cover these new combinations. Fresh scheduling reference comparisons and independent allowance/pace arithmetic pass on Windows and Linux.

## F1 — New history is evaluated against an older UI clock

**High priority.** In `src/Headroom/wwwroot/app.js:128`, `loadHistory()` records its response time in `historyAt` without advancing `now`. `requestForecasts()` at line 84 sends that older `now` to the worker. In `usage-history.js:71`, `commonPace()` rejects an entire interval when its endpoint is later than that time. Since the backend compacts adjacent equal-rate intervals, a half-second mismatch can discard seven hours of valid measurements.

The fixture represents normal polling, not a future-dated or corrupt file. A Pro 100 account falls from 100% to 16% in one-percentage-point declines every five minutes over seven hours. An unchanged 17% poll one minute before the last decline is fresh but is not appended again, as intended. The account endpoint returns that reading; the history endpoint then sees the new 16% observation. The production backend confirms these readings produce the compacted interval used in the test.

With the same last reported 17% balance and an automatic refill in three days:

| Calculation | Learned coverage | Pace, Pro 100 allowances/day | Displayed runway |
| --- | ---: | ---: | ---: |
| Response time includes the new history | 7 hours | 2.88 | 1.42 hours |
| UI clock is 500 ms older than the history | 0 hours | 0.2075 | 19.66 hours |

The latter result is labeled extrapolated, but established history should not be discarded. Advancing the ordinary clock does not immediately repair the result: the unchanged input key reuses the cached forecast. A newer account/history revision or cache expiry can correct it. Normal three-second account polling may therefore shorten the visible error; this is a response-ordering race, not a claim that every forecast stays wrong indefinitely.

There is also a concrete recommendation change. Add a second Pro 100 account with no balance, an automatic refill in six hours and a full reset expiring in 72 minutes. Its concurrent seven-hour history records no consumption. At the measured pace, the last reported first-account balance lasts 85 minutes, so consuming it fully would miss the reset. The aligned calculation recommends **Reset next: account B**, accounts for displacing its six-hour refill, and returns **9.75 hours**. The stale-clock calculation instead displays **Use next: account A** and approximately **30 days**. Both outcomes reproduce through the real Vue UI and worker in headless Edge.

Evidence:

- `tests/audit-131/ui-time.mjs`: production UI methods pass the older clock to the real calculation and reuse the bad result after a clock tick.
- `tests/audit-131/recommendation.mjs`: fixed two-account counterexample; independent resource arithmetic and both schedule ledgers validate the aligned result.
- `tests/audit-131/browser.mjs`: aligned one/two-account controls pass; corresponding later-history responses fail in the real interface.
- `tests/audit-131/Backend/Program.cs`, C4: ordinary backend polling produces the exact compacted history interval.

Fix direction: evaluate a newly received history response with a coherent current calculation time and invalidate any older in-flight/cache result as needed. Preserve actual future-data rejection, clock-rollback handling and stale-result guards. Do not fix this by accepting arbitrarily future-dated observations.

## F2 — An unrelated token download can undo a historical correction

**Medium priority.** `UsageHistory.cs:265` chooses daily token values across aliases using each file's overall `TokenHistory.UpdatedAt`. `ImportTokens()` at line 227 advances that timestamp after any download, even when a particular historical date is absent from the response. An old value can therefore acquire a newer apparent priority without being re-reported.

Two confirmed aliases contain 100 and then a corrected 125 tokens for December 10. The merged view correctly selects 125. The canonical alias then receives a valid partial response containing only December 12's 50 tokens. Its overall timestamp advances, and December 10 silently changes back to **100**. That regression survives restart; there was no new report for December 10. Partial upserts and retaining omitted dates are supported existing import behavior.

Evidence: backend C1 verifies the initial 125, H2 fails after the unrelated-date refresh, H3 fails after restart, and C2 verifies the newly reported day remains correct. Windows and Linux reproduce the same result. H2/H3 are two assertions for this one defect.

This affects service-reported token history. Raw tokens are not used to calculate subscription pace, runway or Use next, so the reproduced failure does not directly change those calculations.

Fix direction: retain freshness/provenance at the daily-value level, or reconcile aliases so a newer download cannot promote unchanged stale dates over newer known corrections. Preserve authoritative downward corrections when the service actually reports them; taking the maximum is not a sound general fix.

## F3 — A historical balance bucket can keep the older alias observation

**Low priority.** `UsageHistory.cs:262–264` first orders sources by total known-plan coverage, takes each source's final observation within a fifteen-minute bucket, and then uses `DistinctBy` on the bucket. Source coverage wins over timestamp.

A source with seven hours of coverage ends at 18:00 with 80% remaining. A compatible alias has observations at 18:02 and 18:12, ending with 60%. At 18:14, the merged history still returns **18:00 / 80%** for that bucket instead of **18:12 / 60%**. Confidence in another part of the history cannot make this the newest reading.

Evidence: backend H1 fails on Windows and Linux. C3 confirms interval coverage still totals exactly 430 minutes, without doubling overlaps or filling gaps. This finding concerns downsampled allowance/reset charts; it does not directly replace the live account card or the interval-based forecast.

Fix direction: merge compatible observations before selecting the newest point in each chart bucket. Retain deterministic conflict handling for equal timestamps and the separate conservative rules for pace intervals.

## Verification

- **Existing full Windows gate: pass**, including broader independent searches, UI/worker regressions and all six production-linked C# suites.
- **84 new capacity/reset comparisons: pass** on Windows and Linux. The cases cover all four supported plan weights, 0–100% boundaries, strict reset expiry and duplicate reset details. Expected allowance units are independent of the production policy object.
- **96 new common-pace comparisons: pass** on both platforms. An independent minute ledger measures only concurrent observed time, with plan weighting, gaps and varying rates.
- **48 new minute-reference scheduling comparisons: pass** on both platforms, seed `0x131c9a27`, two/three accounts and twelve-day horizons. No case was skipped or exhausted the reference budget. Reference and production traces pass two independent accounting ledgers.
- **80 new continuous scheduling feasibility cases: pass** on both platforms, including expiry, eligibility, service blocks and pending weekly clocks.
- **12 real-worker requests across four difficult saved scenarios: pass** on Windows. Overview runway and first action agreed across default, per-account and faster-detail controls; all returned schedules replayed successfully. Observed request times were approximately 0.95–8.4 seconds. These observations do not establish a universal wall-clock guarantee.
- **New backend findings/controls: 4 pass, 3 fail**, on both platforms. Three failing assertions represent F2 and F3, including F2's restart check.
- **New actual-browser findings/controls: 2 pass, 2 fail**, on Windows. Both failures represent F1; headless browser and private loopback server were closed afterward.
- **UI-method and fixed recommendation regressions: fail as expected**, on Windows and Linux, reproducing F1. The aligned recommendation's arithmetic and independent ledger controls pass.

Failures are retained as failing assertions with nonzero exit codes. They were not reclassified as passing release checks. Linux ran the new calculation/backend cases against the same release source; the complete historical release gate and actual-browser cases were rerun on Windows only. Logs are retained in ignored `artifacts/audit-1.2.10-*.log` files. No prompts were sent and no resets were redeemed.

## Reproduction

From the repository root, using modern Node.js and .NET 10:

```text
node tests/logic-gate.mjs --full
node tests/audit-131/accounting.mjs
node tests/audit-131/schedules.mjs
node tests/audit-131/ui-time.mjs
node tests/audit-131/recommendation.mjs
dotnet run --project tests/audit-131/Backend/Audit131.csproj -c Release -r win-x64 --self-contained true -p:UseSharedCompilation=false
node tests/audit-131/browser.mjs
node tests/audit-131/worker-probe.mjs
```

The UI-method, recommendation, backend and browser commands intentionally exit 1 on the audited version. Browser commands need `HEADROOM_PLAYWRIGHT_PATH` and `HEADROOM_BROWSER` pointing to Playwright and Edge/Chromium. They do not control the desktop. Linux uses `linux-x64` in a separate checkout; Node 24 and .NET 10 were used on both platforms.

## Scope and limits

The review followed service input and identity normalization through weighted totals, reset inventory/eligibility, retained history, alias reconciliation, pooled/fallback pace, scheduling, Use next, worker deadlines, UI response ordering and charts. It rechecked affected-window schedule replacement, strict below-80% manual reset eligibility, preservation of already-full allowances and expiration as a redemption deadline against [OpenAI's reset guidance](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex).

Plan weights remain the application's dated policy, not a live entitlement lookup. The accounting tests verify their application, not the service's absolute capacity. Finite tests cannot prove continuous-time global optimality or absence of every defect. Search limits, delayed/rounded telemetry, monitoring gaps, changing workload and unmodeled future short-window consumption still limit precision. This audit does not assert that the synthetic failures are currently occurring in the user's installed accounts.
