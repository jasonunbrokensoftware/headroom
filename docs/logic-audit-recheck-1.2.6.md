# Headroom 1.2.6 logic re-audit

Date: December 11, 2026. Production baseline: `92e47942e5b37265f16e1d53454e71bd57b4e117` (`v1.2.6`). Local branch: `audit/recheck-1.2.6`.

Resolution: [Headroom 1.2.7](logic-audit-resolution-1.2.7.md) corrects the reproduced findings and records the repeat audit. The original findings below are preserved.

## Verdict

**Not clean.** The existing full release gate passes, but fresh tests expose **six distinct defects**, plus a separate, material limitation in the bounded strategy search. Passing the earlier checks did not establish general correctness.

The audit tests use synthetic accounts and isolated storage. Production code, installed applications, real accounts and history, main, and public releases were not changed. This report is not a claim that all remaining defects have been enumerated or that the scheduler is globally optimal.

## Confirmed defects

All six findings warrant correction. Their triggers and impact differ; the malformed-file cases are robustness failures, not evidence that the user's saved history is currently corrupt.

### 1. A plan change temporarily combines a new plan with an old quota

Location: `src/Headroom/AccountManager.cs:110` through the publication of the identity and the subsequent rate-limit request.

The same-account check compares email and workspace but omits the plan. A refresh publishes the newly read plan while retaining the previous usage and timestamp, before the new quota arrives. When that old quota has no explicit plan, the JavaScript capacity calculation falls back to the new account plan. For example, a 50% Pro 100 balance can temporarily be valued as 50% of Pro 500: 2.5 reference allowances instead of 0.5. A normal refresh with existing usage is not treated as initial loading.

**Reproduction:** C# test A1 uses the real AccountManager with a deterministic RPC stub. It pauses the rate-limit response after an identity plan change and inspects the intermediate snapshot. This fails on Windows and Linux.

**Correction direction:** publish identity/plan and quota coherently, or invalidate the old quota when its valuation context changes. Keeping the old coherent snapshot until replacement is also acceptable. Test both upgrades and downgrades with and without explicit quota-level plans.

### 2. Reconnecting can leave a cleared forecast behind a valid cache key

Location: `src/Headroom/wwwroot/app.js:74` and `:77`.

A connection error clears `analysisResult` but leaves `analysisKey` and `analysisExpires`. If the connection recovers with unchanged readings before expiry, the cache guard skips recalculation even though the result is gone. The forecast remains in its learning/calculating state until a cache deadline or material input change, potentially approaching a minute.

**Reproduction:** U1 executes the real application methods; B1 confirms the behavior in the actual Vue page after its connection alert disappears. The account data is still fresh. The same state test fails on Linux.

**Correction direction:** never accept a cache hit without a usable result; clear cache validity consistently on cancellation and disconnection.

### 3. A clock rollback can leave an invalid forecast visible

Location: `src/Headroom/wwwroot/app.js:12`.

The cached-display path checks the key and an upper expiry, but does not recheck the lower time bound. After the clock moves backward, an account reading can exceed the five-second future-reading tolerance while its cached forecast remains displayed. The low-level freshness check correctly rejects that reading; the cache bypasses that protection. This finding concerns the displayed forecast, not a demonstrated incorrect account choice after rollback.

**Reproduction:** U2 moves only the fixture clock by six seconds. B2 changes only the page's synthetic clock by two minutes and confirms the forecast remains visible. No system clock was changed. U2 also fails on Linux.

**Correction direction:** invalidate cached forecasts when the clock moves behind their calculation/source time bounds, and apply the same freshness contract to displayed results as to calculations.

### 4. Failed calculations restart on unchanged polling

Location: `src/Headroom/wwwroot/app.js:64`, `:77`, `:89`, and `:261`.

The clock watcher avoids retrying an analysis error, but the account watcher does not. Every three-second account poll replaces the array, and the cache guard explicitly allows another attempt when `analysisError` exists. Stable calculation failures consequently restart workers without changed inputs or a requested retry. This can cause repeated expensive work after a timeout; it is a resource/recovery defect, not a demonstrated arithmetic error.

**Reproduction:** U3 observes repeated calls on identical data. B3 injects a deterministic worker error into the real Vue page and observes repeated worker creation during unchanged polling. U3 fails on both platforms.

**Correction direction:** record failed input keys and use an explicit retry policy or backoff. Meaningful input changes and Refresh must remain able to retry.

### 5. Malformed persisted token history bypasses validation and can break rendering

Locations: `src/Headroom/UsageHistory.cs:63`, `:146`, and `src/Headroom/wwwroot/usage-history.js:123`.

Stored allowance observations are validated, but stored token days are deserialized without equivalent validation. Duplicate dates make the next valid service import throw in `ToDictionary`, so the file does not repair itself. Null rows reach the chart code and throw when it reads `date`. Invalid calendar dates and negative counts also escape as chart inputs. The Activity view is still rendered while hidden, so a null token row can disrupt a dashboard render even when Overview is selected.

**Reproduction:** C# H1, H2, and H3 cover duplicate dates, null rows, and invalid values. All three fail on Windows and Linux. B4 confirms the rendering exception in the real Vue page. Valid restart/upsert controls pass.

**Correction direction:** validate and normalize stored token history before returning or merging it, preserve intact rows, and allow fresh service data to recover damaged entries. Add defensive chart validation as a second boundary.

### 6. Account cards label expired full resets as available

Location: `src/Headroom/wwwroot/index.html:92`.

The card displays the raw service `resetCount` with the label “available.” The capacity and strategy helpers correctly exclude a known expired reset as time passes, but the card does not. Between refreshes it can therefore show one available while the canonical usable count is zero.

**Reproduction:** B5 supplies a fresh account snapshot with one credit whose known expiry has passed. The actual Vue card shows `1 available`. This is a display inconsistency; the demonstrated case does not add phantom capacity to the planner.

**Correction direction:** distinguish reported banked inventory from currently valid/usable resets, using the same validation rules as totals. Missing or ambiguous metadata must remain unknown rather than becoming invented availability.

## Bounded-search quality: three counterexamples

The fresh comparison uses a different deterministic seed and a normalized random generator, two or three accounts, varied supported plan sizes, and pending first-use clocks for full initial balances. It independently replays both the production schedule and the reference path. It checks expiry, the strict redemption threshold, consumption, first-use anchoring, and displacement of the old weekly refill. Consecutive instantaneous redemptions are supported by the independent checker.

Of 160 cases, the reference solver completed 154 and reached its own state budget on six. Those six are **unresolved comparisons**, not passes. Production marked 17 cases as limited search. Three completed reference cases demonstrate a longer feasible runway:

| Saved case | Actual forecast pipeline | Independently feasible runway | Production warning |
| --- | ---: | ---: | --- |
| Q26 | 9.75 days | At least 14 days | Limited search |
| Q65 | 12.25 days | At least 14 days | Limited search |
| Q159 | 13.5 days | At least 14 days | Limited search |

The witnesses also reproduce through `forecastUsage` with its normal 30-day horizon and `recommendUsage`, rather than only through the lower-level planner. The reference solver stops at 14 days, so 14 is a feasible lower bound, not a proven optimum.

Q26 starts with these three accounts, consuming one Pro 100 equivalent per day:

| Account | Weekly capacity | Current balance | Automatic refill | One full reset expires |
| --- | ---: | ---: | ---: | ---: |
| A | 2 | 1.25 | In 3 days | In 3.5 days |
| B | 1 | 0.75 | In 3.75 days | In 6 days |
| C | 2 | 1.5 | In 3.25 days | In 0.75 days |

The reference path redeems A's credit after exhausting its balance at day 1.25. The production path waits until approximately day 3.458, after A's automatic refill, and displaces a different refill date. The complete paths are preserved in the fixtures so that later timing and switching choices can be checked, not inferred from that first difference alone.

All three production traces passed independent feasibility replay: no overspending, expired-credit redemption, or double-counted displaced refill was found in these cases. Use next and the forecast agree on the first action. Q26's reference path also starts on A, so this example does **not** prove that the immediate account selection is wrong; it proves that the longer-term search misses a substantially better schedule.

The existing limited-search warning is honest. Nevertheless, the current search cannot promise maximum usable runway. Improving its incumbents/search ordering and retaining these feasible witnesses as quality checks is warranted. Removing the warning or declaring the resulting number optimal would not be justified.

## Validation record

| Check | Result in this audit |
| --- | --- |
| Existing Windows `tests/logic-gate.mjs --full` | Passed, including 220 earlier independent-search cases with no skips or misses |
| New UI-state checks, Windows and WSL Linux | 3 controls passed; 3 reproductions failed on each platform |
| New production-linked C# checks, Windows and WSL Linux | 2 controls passed; 4 reproductions failed on each platform |
| Real Vue page in headless Edge on Windows | All 5 targeted reproductions failed as described |
| New 160-case search | 154 completed reference comparisons, 6 budget skips, 3 quality misses |
| Saved end-to-end schedule quality cases, Windows and Linux | All 3 miss their independently feasible lower bound |
| Independent checker controls | Consecutive-redemption positive case and 5 invalid-path rejection controls passed |

Several tests exercise the same defect at different layers; these are six distinct defects, not the sum of failed assertions. The browser test used a local synthetic HTTP fixture and closed its browser. No desktop capture or control was used. The Linux check used WSL; it was not an installed Flatpak UI test or a new package build.

From the repository root, with modern Node and the .NET 10 toolchain:

```text
node tests/logic-gate.mjs --full
node tests/recheck-audit/ui-state.mjs
node tests/recheck-audit/quality.mjs
dotnet run --project tests/recheck-audit/Backend/RecheckAudit.csproj -c Release -r win-x64 --self-contained true -p:UseSharedCompilation=false
```

Use `linux-x64` for the C# test in Linux. For `browser.mjs`, set `HEADROOM_PLAYWRIGHT_PATH` to the Playwright package directory and `HEADROOM_BROWSER` to the Chromium/Edge executable. `search.mjs` regenerates the broader comparison; `witnesses.mjs` converts its output to the saved synthetic fixtures. `quality.mjs` needs no regeneration. The new reproduction scripts intentionally return failure against 1.2.6 and are not yet part of the existing release gate.

## Model assumptions and limits of this audit

The review covered parsing and identity, refresh transitions, persistence, history segmentation, allowance totals, reset eligibility/expiry, shared strategy and forecast logic, worker/cache lifecycle, and the relevant rendered states. It is a logic audit, not a security audit or an exhaustive review of operating-system window/tray integration.

OpenAI documents that redeeming a reset replaces the previous weekly refill schedule, and that covered windows and already-full behavior depend on the plan. The redemption deadline is distinct from the subsequent usage period. These semantics remain central to the scheduler. [OpenAI reset guidance](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex).

For paid weekly resets, OpenAI specifies that the new period begins with the first subsequent request. Headroom explicitly marks unconfirmed full-window timing as a scenario assumption and must confirm dates from subsequent readings. [Paid weekly reset guidance](https://help.openai.com/en/articles/20001507-paid-weekly-work-and-codex-rate-limit-resets).

Reference allowance weights remain dated estimates recorded in `docs/usage-capacity.txt`; the live percentage API does not provide an absolute compute entitlement. Current official Pro guidance discusses allowance changes but does not enumerate every numerical ratio used by Headroom. No new verified numerical replacement was established in this review. Model/task variation, future policy changes, unobserved work during monitoring gaps, and future credits remain limits on forecast accuracy. [Pro tier guidance](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers), [usage-limit guidance](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-usage-limits).

A clean result after correcting these findings would mean that the stated checks pass. It would still not establish a 100% guarantee or a proof of optimal scheduling for every possible account configuration.
