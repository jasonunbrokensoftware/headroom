# Fresh logic audit of Headroom 1.2.5

Date: December 11, 2026. Production baseline: `8adb13272b570c18f88edad6ef034e0f7290a2c1` (v1.2.5). Local audit branch: `audit/fresh-1.2.5`.

These baseline failures are preserved as the audit record. See the [1.2.6 resolution](logic-audit-resolution-1.2.6.md) for corrections and repeat-audit evidence.

## Verdict

**The release does not pass this fresh audit.** The previous release gate passes, but the new independent checks expose additional failures. Passing the earlier targeted examples was insufficient evidence of overall correctness.

There are **11 failing assertions across nine findings** below, plus measured browser evidence. The new JavaScript suite has 15 passing and eight failing checks; the C# suite has four passing and three failing checks. The same failures reproduce on Windows and Linux. Production source, installed applications, real accounts, and published releases were not changed by this audit.

This review covers usage parsing, identity/deduplication, capacity totals, history persistence and measurement, schedule feasibility and quality, forecast/recommendation consistency, presentation, and refresh/sign-in transitions. It is not a formal proof, a penetration test, or a new audit of native window/icon behavior.

## Method and evidence

Production code was read before consulting the prior audit expectations. A new exhaustive six-hour-grid oracle explores spending, account switching and eligible redemptions at every grid boundary. A separate continuous-time ledger verifies conservation, timing, eligibility, expiration and displaced refills. Neither imports the production scheduler's action-selection or normalization helpers. Negative controls prove that the ledger rejects overspending, expired redemption, exactly-80% redemption and use of a displaced refill.

Of 220 generated two-account cases, the oracle completed 200 and skipped 20 that exceeded its explicit 350,000-state budget. It found a better feasible schedule in **26 completed cases**. Fifteen misses have both initial balances below 100%, avoiding any ambiguity about a full allowance's initial running clock. The two saved regression witnesses use partially consumed balances and reproduce through the actual forecast and Use next pipeline. This deliberately constructed set is not a statistical estimate of real-world failure frequency. The grid establishes feasible lower bounds, not continuous-time global optima.

All 26 better-schedule witnesses and their production traces were independently replayed. Another **500 generated production schedules passed the new continuous ledger**. This is positive evidence for feasibility; it does not establish schedule quality. An additional 160 small no-reset Pro 100/Pro 200 cases and 600 added-account comparisons found no further counterexamples in those samples.

Parser and history checks link the real production C# files. The sign-in test links the real AccountManager with a deterministic service double. Browser checks run a synthetic local server in headless Edge, without desktop capture or real accounts.

## Findings

### F1 — High: account switching and reset timing still miss substantially better schedules

Locations: `wwwroot/usage-strategy.js`, `actions`, `rollout` and `planUsage` (approximately lines 64–192). Tests: S19 and S39 in `tests/fresh-audit/checks.mjs`; complete witnesses in `witnesses.json`.

The planner tries different initial actions and reset subsets, but then follows a small set of fixed policies. Spending normally continues until exhaustion or an existing event. It does not systematically consider intermediate switches that start a new weekly clock earlier, or all useful future partial-redemption times. Exhaustively enumerating reset inventories does **not** exhaustively enumerate schedules.

**No banked resets required (S19):** demand is one Pro 100 allowance per day. A Pro 500 account has 95% remaining and refills in 5.75 days; a Pro 100 account has 75% remaining and refills in 1.75 days. Headroom projects **11.5 days** and recommends the smaller account first. The independent witness starts with the larger account and lasts **12.5 days**. Carefully timed intermediate switches start later weekly periods sooner. The saved per-step ledger verifies all free refills and spending.

**With expiring resets (S39):** at the same demand, A has capacity five, balance 4.75, a refill at day 4.25 and a banked reset expiring at day 4.75. B has capacity one, balance 0.25, a refill at day 2 and a banked reset expiring at day 3.5. Headroom projects **10.25 days**. A legal witness reaches **14 days**:

| Time in days | Action and resulting clock |
| --- | --- |
| 0–2 | Spend two units from A; B refills at day 2. |
| 2 | Redeem A at 55% remaining, discarding 2.75 units and canceling its day-4.25 refill. |
| 2–2.25 | Spend A; its next modeled weekly refill becomes day 9. |
| 2.25–3.25 | Spend B's full allowance. |
| 3.25 | Redeem B before expiry. Its old running weekly clock is canceled. |
| 3.25–8 | Finish A's restored balance. |
| 8–9 | Spend B's restored balance, starting B's next period at day 8. |
| 9–14 | A's day-9 refill supplies another five units. |

The two schedules use exactly the same period-start assumptions as production. No canceled refill, future promotional reset, purchased credit or extra allowance is invented.

**Correction direction:** broaden future decision exploration, including clock-starting intermediate switches. Validate against independent multi-account search and publish search limitations/quality bounds. Adding another policy tailored only to these two examples would not resolve the underlying coverage gap.

### F2 — High: cached pace can be attached to a different signed-in account

Locations: `wwwroot/app.js:61–80`; `usage-history.js:79–108`; `index.html:64`. Tests U1–U3, plus `browser.mjs`.

The frontend matches history by the local profile ID, but that ID survives signing into another account. An account/workspace change does not invalidate old cached history. If the new history request is slow or fails, the new account can inherit the old account's measured pace. In headless Edge, switching the fixture identity while failing history reads leaves the new account with the old **five-day, “Measured pace”** result.

Two related synchronization defects are separately reproduced: an older overlapping `/accounts` request can overwrite a newer response; a history revision received while a history request is busy is marked handled even though `loadHistory` returns without fetching it. Cached forecasts also stay presented during a connection failure while Use next correctly asks for reconnection. An activity-page history warning does not identify the overview result as stale or prevent cross-account reuse.

**Correction direction:** bind data to account/workspace identity and revision, discard superseded responses, clear incompatible caches, and retain/retry pending history revisions. Cached history may remain useful, but it must be visibly dated and must never belong to a different identity.

### F3 — Medium: beginning sign-in revives authentication-failed cached usage

Location: `AccountManager.cs:162`, `StartLoginAsync`. C# test: “starting sign-in cannot revive authentication-failed usage.”

After a recent successful reading followed by an authentication failure, starting sign-in sets `Error = null` while retaining `SignedIn`, `Usage` and `UpdatedAt`. Until that reading ages past 90 seconds, `isFresh` can accept it again even though sign-in has not succeeded. Busy state is not an exclusion criterion. This reproduces through the real account manager with a synthetic transport.

**Correction direction:** preserve the disqualifying state or invalidate the old authenticated usage until a successful sign-in and fresh reading. A pending authentication attempt is not proof of recovery.

### F4 — Medium: inconsistent identity rules can double-count an account the UI says is counted once

Locations: `usage-totals.js:13–26`; `app.js:158`. Test D1.

Two profiles with the same email and Personal workspace, one with a workspace ID and one without it, are flagged as duplicates by the card logic. The aggregate keys them differently and counts both, contradicting “Duplicate account and workspace · counted once.” The forecast also uses this aggregation identity function.

**Correction direction:** use one identity-resolution policy across display, totals and forecasting. Missing routing must be explicitly uncertain; do not blindly merge genuinely different workspaces with the same display name.

### F5 — Medium: missing weekly reset dates become unqualified shortage dates

Locations: `usage-strategy.js:39–41`; `usage-history.js:108`. Test D3.

For a partially used weekly allowance with `resetsAt = null`, preparation silently substitutes `Infinity` and leaves `uncertainWindow = false`. With 40% remaining and a measured 0.25 allowances/day, the result is **1.6 days**, presented as a measured shortage forecast. A valid but unknown automatic refill could occur before that shortage. The service schema explicitly permits a null deadline.

**Correction direction:** preserve uncertainty for partially used windows too. A balance-only lower bound is useful if labeled as such; an unknown automatic-refill schedule cannot establish a first interruption date.

### F6 — Medium: a future observation blocks new history after a clock correction

Location: `UsageHistory.cs:71–76`. C# clock-correction test.

`Record` compares the new timestamp to the last saved observation and returns whenever the difference is less than 60 seconds, including a negative difference. A clock briefly advanced ten days and then corrected therefore suppresses new observations until that future timestamp is reached. Read-time filtering hides future readings but does not repair this write-path blockage.

**Correction direction:** quarantine future observations and compare against the latest valid predecessor. Test clock rollback and restart, rather than only filtering a read result.

### F7 — Medium: a malformed saved observation disables otherwise intact history

Locations: `UsageHistory.cs:45` and `134`. C# malformed-observation test.

A syntactically valid JSON observation missing `usage` deserializes successfully and enters the log cache. Reading it dereferences the null usage object, throwing `NullReferenceException`; intact neighboring observations are no longer returned. Only JSON syntax exceptions are caught. This is a resilience case, not evidence that the user's existing files are corrupt.

**Correction direction:** validate complete observation structure when loading; skip/quarantine invalid rows and report a partial-history warning while retaining valid readings. Keep append/compaction tolerant of the same invalid shapes.

### F8 — Low: contradictory reset details are converted into certain zero inventory

Location: `usage-totals.js:39–45`. Test D2.

For `availableCount = 1` with one expired detail and one live detail, expired-count subtraction yields zero; the live reset disappears and `unknown = 0`. This is an inconsistent service snapshot/edge case, not an ordinary well-formed response. Headroom should retain the conflict as uncertainty instead of certifying that no resets exist.

### F9 — Medium: the complete inventory search can monopolize the interface thread

Locations: `usage-strategy.js:148–192`; `app.js:31` and `200`. Measurement: `browser.mjs`.

In headless Edge on this machine, the normal-plus-busier forecast pair took approximately 27 ms for four accounts/four resets, 340 ms for six/six, and **3,410 ms for eight/eight**. Advancing the clock by one second produced another **3,367 ms** calculation. The clock changes every second, absolute deadlines enter the cache key as relative values, and both forecasts run synchronously. The large-inventory bounded mode begins only beyond eight reset credits, so it does not protect this case.

**Correction direction:** move expensive search off the UI thread, bound elapsed work, and reuse plans between material data/decision changes. A result must retain its freshness and approximation status when computation is deferred. Timings are machine-specific evidence, not a portable fixed-duration assertion.

## What held up, and what remains uncertain

The fresh checks verified weighted common-interval arithmetic, clipped consumption and coverage, plan-change exclusion, unknown-permission exclusion, explicit spend-control blocking, unknown versus never-expiring reset parsing, freshness boundaries, and forecast/Use-next first-action agreement for complete input. Independent schedule replay found no allowance creation or canceled-refill reuse in the tested traces. Those passes should be retained.

OpenAI's current [reset documentation](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex) supports manual eligibility below 80% in a covered allowance, plan-specific reset scope, preservation of already-full windows, and replacement of the old schedule when a period restarts. It cautions that displayed future dates can be estimates. The fresh installed CLI schema (`codex-cli 0.177.0-alpha.2.1`) independently confirms nullable deadlines, unknown permission semantics, and capped reset-detail lists.

Exact cross-plan capacity ratios remain a dated policy assumption. Current [Pro guidance](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers) supports the ordering and past allowance changes, but does not enumerate Headroom's exact four weights. The original post and mirrors cited by the repository were unavailable during this audit. I therefore did not certify those ratios as current live entitlements. [Pricing guidance](https://learn.chatgpt.com/docs/pricing) also confirms that workload and model choices affect consumption. Rounded observations, unmonitored consumption, future short-window exhaustion and future usage behavior remain modeling limits, not proven quantities.

## Reproduce

From the repository root with modern Node.js and .NET 10:

```sh
node tests/fresh-audit/checks.mjs
dotnet run --project tests/fresh-audit/History/FreshAudit.csproj -c Release -r win-x64 --self-contained true -p:UseSharedCompilation=false
node tests/fresh-audit/ledger-samples.mjs
```

Use `linux-x64` on Linux. On unmodified v1.2.5, the first two commands intentionally exit nonzero with the audit failures. The ledger sample command passes. `node tests/logic-gate.mjs` still passes and therefore is insufficient as the sole release gate.

Optional broader search: `node tests/fresh-audit/search.mjs`. This can take several minutes and writes results under `.test-data`. Headless presentation/performance reproduction: `node tests/fresh-audit/browser.mjs`, with `HEADROOM_PLAYWRIGHT_PATH` and `HEADROOM_BROWSER` set as for the existing layout tests.

Recommended order: repair schedule exploration and identity/version binding first; address sign-in recovery and history resilience next; then unify uncertainty/deduplication and bound interactive computation. Keep the new counterexamples independently checked and add them to release gates when fixed. Do not interpret passing this finite audit as proof that every possible future schedule is optimal.
