# Headroom logic audit — December 11, 2026

The baseline findings below are preserved as the audit record. See [the 1.2.5 resolution](logic-audit-resolution-1.2.5.md) for corrections and passing release gates.

## Verdict

**Version 1.2.4 does not pass this audit.** It should not be certified as reliably choosing the best account/reset strategy. The failure is more specific than “everything is wrong”: tested schedules conserve allowance and cancel displaced refills correctly, but the search can miss substantially better schedules, and some of the data and UI certainty rules are unsound.

Baseline: `5e174e1d7b04cb154096e3eae022cb0d22c460c8` (v1.2.4).
Audit branch: `audit/usage-logic`.

This branch adds reproducible checks and this report. It does **not** change production algorithms, the installed application, account data, main, or published releases. No model requests, account switches, or reset redemptions were made. The audit used CLI/file access and a headless browser, with no desktop control or capture.

There are **12 failing audit checks**, grouped into eight findings below, plus the initial-window modeling gap documented separately. Several concern malformed or unavailable data and are distinguished from demonstrated scheduling failures. These are deliberately failing tests, not a claimed passing release gate.

## Findings

### F1 — High: eligible partial-balance resets are excluded from the search

Code: `src/Headroom/wwwroot/usage-strategy.js`, `prepareUsage` and `redeemable`.
Reproduction: `tests/logic-audit.mjs`, A1.

The planner normally requires exhaustion before it will consider redemption. This is a product policy, not the service's eligibility rule. It can make an expiring reset impossible to use in the simulation even when redemption is permitted and useful.

Hand-derived example, scaled to one full weekly allowance:

- Remaining: 10%; consumption: 10% per hour.
- Automatic refill: six days away; one banked reset expires in one hour.
- Headroom projects one hour, because exhaustion coincides with expiration.
- Redeeming immediately restores 100%, displaces the old refill, and provides ten uninterrupted hours. No double-counted refill or future earned reset is needed.

An independent exhaustive hourly-grid oracle found better feasible schedules in **17 of 54** deliberately selected single-account cases. This is a targeted regression set, not a statistical failure rate for real accounts. The grid provides a feasible lower bound for the continuous problem; it is not a claim to solve every continuous schedule exactly.

Required correction: consider legal, beneficial redemption below the service threshold, including the discarded balance and displaced refill. Do not replace the current rule with an unconditional “redeem before expiry” rule.

### F2 — High: a future redemption opportunity can be skipped

Code: `usage-strategy.js`, `actions` and `rollout` event construction.
Reproduction: A2.

Two equal-capacity accounts, daily use of one allowance:

- A has 0.2 remaining, a free refill in six days, and a banked reset expiring at day 0.3.
- B has 1.0 remaining and a free refill in six days.

Headroom returns **1.2 days**. A feasible schedule is to spend A until day 0.2, redeem A before day 0.3, then spend B and restored A: **2.2 days**.

At day 0.2 the rescue policy still sees more than one hour before expiration and favors existing balances. It can then advance directly to expiration. Trying different first actions does not repair this later decision. This case needs no partial-balance redemption, so fixing F1 alone is insufficient.

Required correction: make future redemption decisions part of the search/event model. Test decisions after the first action, not only initial account ranking.

### F3 — High: an additional optional reset can make the selected result worse

Code: `usage-strategy.js`, `planUsage` bounded policy portfolio.
Reproduction: A9; independent replay in `tests/audit-schedule-verifier.mjs`.

The fixed fixture uses supported relative capacities 2, 5, and 1. Adding a reset on the third account changes the forecast from **6.6818 days to 4.4091 days**. The old schedule remains legal when the extra reset is ignored; the independent replay verifies that fact.

The current test that enabling *all* resets is no worse than disabling *all* resets does not cover this. Keeping one no-redemption candidate does not preserve better strategies that use some existing resets while ignoring a new one.

Required correction: retain and evaluate feasible alternatives that ignore individual reset options. Use independently replayed traces and small exhaustive cases to evaluate search quality. A bounded heuristic must be described as best-found, not a verified global optimum.

### F4 — High: unknown permission and explicit restrictions are not handled conservatively

Code: `src/Headroom/Models.cs`, `UsageParser`; `usage-strategy.js`, `prepareUsage`.
Reproductions: A10 and C# B3.

The installed Codex app-server schema describes `ordinaryUsageAllowed: null` as unavailable and says recovery must not be inferred from percentages or reset times. Headroom still labels an account with positive percentages and null permission as usable. It also discards the bucket's explicit `spendControlReached` field: otherwise identical restricted and unrestricted responses become identical Headroom data.

This does not establish that the service allowed forbidden work, or that the user's current accounts are restricted. Headroom does not execute the work. It establishes that the recommendation can claim availability that its source has not confirmed.

Required correction: preserve permission and spend-control evidence; separate visible inventory from confirmed usability. Test denied → unknown → allowed transitions. Review the transient clearing of `Error` at the beginning of `AccountManager.RefreshEntryAsync`; a pending refresh is not evidence of recovery.

### F5 — Medium: independently sampled account rates are presented as a measured pooled pace

Code: `usage-history.js`, `measurePace` and `forecastUsage`; `UsageHistory.cs`, `ObservedDay`.
Reproduction: A3.

Each account divides its consumption by its own monitored hours, potentially using different dates, the seven-day window, retained 30-day history, or a current-window fallback. The results are added. This can be a stationary-rate estimate, but is not necessarily a directly observed combined work rate.

The test has A observed for six hours yesterday and B for six hours today, with one allowance consumed in each sample. Headroom reports eight allowances/day with the “measured” classification, although there is no jointly observed interval. The API's daily aggregates lose the interval boundaries needed to determine overlap; equal daily coverage durations alone would not solve this.

A read-only comparison on the user's current logs found closely aligned coverage and very little difference between the current estimator and an overlap-based calculation. That validates the current coverage, not the general estimator. No private log records or account identifiers are included in this branch.

Required correction: expose sufficient interval coverage to estimate combined consumption over common monitored time, or explicitly identify and quantify an extrapolated mixed-coverage estimate. Preserve valid prior history across resets. Do not substitute a new short burst merely because a quota resets.

### F6 — Medium: totals, parsing, and the planner disagree about unknown resets

Code: `Models.cs`, reset-detail parsing; `usage-totals.js`, reset loop; `usage-strategy.js`, `fullResets`.
Reproductions: A6 and C# B1.

- A reset without an ID is counted as verified capacity in totals, but rejected by the planner. This is a malformed/legacy-data handling case; the current schema requires an ID.
- The C# parser maps both a missing expiry and explicit null to the same nullable field. The frontend's intended distinction—missing is unknown, explicit null is non-expiring—cannot survive that mapping. `expiresAt` is optional in the generated schema, so omission is a relevant contract boundary, not just an impossible fixture.

Required correction: use one canonical reset inventory for totals, recommendations, and forecasts. Preserve whether expiry information was supplied. Unknown eligibility/expiry must remain unknown unless the provider contract explicitly establishes a safe interpretation. Keep the available count, detailed identities, and locally elapsed expirations distinct.

### F7 — Medium: recommendation explanations can contradict the chosen schedule

Code: `usage-priority.js`, `startBy`, `atRisk`, and summary generation; `index.html`, recommendation details.
Reproduction: A7.

The selected plan can use zero banked resets while the UI still computes an expiration-preparation deadline and says to start now to make room for a reset. That deadline is derived independently from inventory, not from the selected plan's redemptions.

“Preserves more usage at your current pace” is also unconditional for the selected use action; no strict advantage over alternatives is required. Remaining “account order” rows are fallback rankings of current choices, not the later sequence in the forecast. The forecast-basis sentence says the last seven days even when retained-history details correctly disclose up to 30 days.

Required correction: derive reasons and deadlines from the actual selected action/trace; distinguish a tie from demonstrated benefit, and alternatives from a promised sequence. Show the actual observation window. This is part of correctness, not merely wording polish.

### F8 — Low/medium: invalid time and value inputs can appear authoritative

Code: `usage-totals.js`, `isFresh`; `usage-history.js`, history filtering; `Models.cs`, remaining-percent parsing.
Reproductions: A4, A5, and C# B2.

- A reading dated tomorrow is accepted as fresh because freshness only checks an upper age bound. A system-clock correction can create this condition.
- A history day in the future qualifies as measured evidence because only a lower date bound is applied.
- A negative raw used percentage becomes 100% available through clamping, rather than an unknown/invalid reading. This is a defensive malformed-input case; it was not observed in the user's data.

Required correction: bound timestamps against the evaluation time with a documented clock-skew tolerance, validate history values/coverage, and distinguish invalid raw percentages from legitimate exhausted allowances.

### Initial-window state: a further modeling gap

`prepareUsage` treats an initial full allowance's displayed reset date as a fixed future event. The planner supports pending first-use periods after a simulated refill/redemption, but the initial normalization supplies no such distinction. The service can show moving estimated dates before use; observed full allowances alone do not establish that a clock is running.

Control C8 illustrates the difference: with A full and showing day 7, B at 50% refilling on day 1, and demand 0.3/day, the fixed-date candidate runs 11 days. The candidate with A explicitly not yet started runs 7.6667 days. Independent replay rejects the 11-day trace under that initial pending state: it spends A's refill before it exists. The 7.6667 figure is not an upper bound on every possible strategy; this check establishes that the same chosen trace is not feasible under both states.

The user's read-only logs contained one visibly moving full-window estimate. Evaluating that state explicitly did not change the current selected days or first account. This does not resolve the general model gap. Preserve initial-window evidence and distinguish estimates from anchored dates, or show conditional scenarios where that distinction cannot be established.

## What passed, and what that establishes

- Existing `totals`, `history`, `strategy`, `priority`, and `ui` JavaScript suites all passed against the unchanged baseline.
- Existing headless layout/state checks passed, including loading and unavailable-data UI paths.
- The linked production C# history tests passed, including persistence, midnight splitting, token-history upserts, skipped ambiguous transitions, and recovery of idle time while a full allowance's estimated refill date moves.
- The history fix retains learned pace across resets; the audit did not find account-history deletion or require relearning after each reset.
- Independent replay of **200 seeded valid weekly schedules** found no allowance-conservation, redemption-deadline, or displaced-refill violation within the modeled rules.
- Hand-derived controls verify that a displaced automatic refill is not counted twice, and that preserving a nearby free refill can beat saving a banked reset.
- The independent oracle was checked against no-reset, exact-refill-boundary, exhausted-account, and strict-80%-eligibility examples. The trace verifier rejects an intentionally impossible spend.

These passes establish narrower properties. They do not establish that the chosen schedule is optimal, that future workload is stationary, or that a service snapshot cannot omit relevant information. In particular, the old strategy test explicitly expects a partially used account's expiring reset to go unused. That test encoded the policy behind F1 instead of checking the best feasible outcome.

## Provider evidence and remaining modeling limits

Reviewed on December 11, 2026:

- [OpenAI: How resets work in Codex](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex). Manual banked redemption requires a covered allowance below 80%. Covered partially used allowances refill; already-full ones are not restarted. A restarted period replaces its old schedule. Expiration is a redemption deadline.
- [OpenAI: Paid weekly Work and Codex resets](https://help.openai.com/en/articles/20001507-paid-weekly-work-and-codex-rate-limit-resets). Explicitly describes the weekly clock beginning with first use after a paid reset. Headroom applies a first-use assumption in its broader forecast; live confirmed dates take precedence.
- [OpenAI: About ChatGPT Pro tiers](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers). Confirms differing allowances and changes to tiers, but does not enumerate all exact ratios used by Headroom.
- Installed `codex-cli 0.177.0-alpha.2.1`, schema generated with `codex app-server generate-json-schema`. Checked `GetAccountRateLimitsResponse`, `RateLimitSnapshot`, `RateLimitWindow`, `RateLimitResetCredit`, and `RateLimitResetCreditsSummary`. Schemas were generated without reading credentials or redeeming anything.

The November ratios are **not proven wrong by this audit**. The older capacity document already references the doubling of some tiers; a recently updated help page does not prove another doubling occurred. Do not change weights by doubling them again. The original numeric source remains [the November 8 post](https://x.com/thsottiaux/status/2119296267545419987); direct retrieval was unavailable during this audit. The app already describes them as estimates, but no exact live absolute account quota is available to certify these conversions. Keep provenance and effective-date assumptions explicit.

Other limits that remain even after deterministic bugs are fixed:

- The objective is uninterrupted work at a constant estimated rate over 30 days. It is not the same as maximizing all usage over an unlimited future, or optimizing a known work/sleep calendar.
- Future short-window consumption, separate model limits, promotional resets, new earned resets, purchased credits, plan changes, and changes in model/speed mix are not modeled. Present weekly-capacity scenarios accordingly.
- Rounded observations and unobserved intervals cannot establish all consumption. Hidden refill/use activity between samples and demand suppressed by exhausted accounts cannot be reconstructed with certainty.
- Historical percentages weighted using one static plan-ratio table are conditional on those ratios being applicable to the observation dates.
- The first-use behavior of every future automatic/banked reset is a modeling assumption where the source does not establish a firm date. Preserve this uncertainty; do not invent an exact entitlement schedule.

## Required release gate

1. Repair the scheduling decision model for F1/F2 and the alternative search for F3. Demonstrate the fixes against independent feasible schedules and the exhaustive small-case oracle, not just rewritten production-based expectations.
2. Normalize reset inventory, permissions, restrictions, timestamps, initial-window confidence, and invalid/unknown values once, consistently across all consumers.
3. Correct or explicitly qualify mixed-coverage pace estimates. Preserve existing history and the 1.2.4 idle-history recovery.
4. Generate recommendation explanations from the actual selected schedule and evidence. Show what the number measures and what remains uncertain.
5. Turn the failing audit checks into passing regression gates without weakening their stated invariants. Extend coverage for multiple simultaneous expirations/refills, threshold boundaries, missing data, plan changes, and adding optional inventory.
6. Re-run native Windows and Linux builds plus isolated API/packaging tests after production changes. Use a read-only historical replay before installing anything. No release can honestly promise 100% predictive accuracy; deterministic accounting and supported decision rules can be tested much more rigorously than they were.

## Reproduction

Use a modern Node.js (the audited runtime was 24.24.0):

```text
node tests/logic-audit.mjs
```

Expected on the baseline: 8 named passing checks, 9 failing checks; 17/54 oracle cases miss a better feasible schedule. Exit code 1 is intentional while findings remain unresolved.

The C# harness links production `Models.cs`, `UsageHistory.cs`, and `HistoryTests.cs`; only unrelated JSON-context types are stubbed. It uses synthetic data in temporary storage.

```text
dotnet run --project tests/LogicAudit/LogicAudit.csproj -c Release -r win-x64 --self-contained true -p:UseSharedCompilation=false
```

Expected on the baseline: 11 passing checks, 3 failing checks; exit code 1. The isolated runner uses the same .NET 10.0.15 runtime version as the application. It does not launch the desktop app.

The audit is cross-platform logic work, executed on Windows. No new Linux package or Windows executable was built or published because production code was not changed and the correctness gate is failing.
