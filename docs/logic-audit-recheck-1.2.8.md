# Fresh audit of Headroom 1.2.8

Reviewed December 11, 2026. Audited baseline: tag `v1.2.8`, commit `eaea9d9488781ad2b2c0a866f6a2e2fec899378e`. Work is on the local `audit/recheck-1.2.8` branch. Production code, installed applications, user accounts, and user history were not changed.

**Verdict: four remaining defects reproduced.** The additional scheduling reference comparisons found no new infeasible schedule or missed reference result. That does not make the application defect-free: account normalization and window-state interpretation can give the scheduler incorrect inputs, and one overview label overstates certainty.

## Findings

### F1 — Missing email can double-count an identified personal account

**Priority: high.** `wwwroot/usage-totals.js`, `accountIdentity`, returns a profile-specific identity as soon as email is absent, before considering the confirmed workspace ID. Two profiles for the same personal workspace therefore become separate resources when one or both emails are missing. This affects totals and the selected model set used by the forecast and recommendation.

Reproduction: two fresh Pro 100 profiles, the same `workspaceId` and `usage.accountId`, both reporting the same 50% balance. With one email absent, the actual Vue capacity card shows **1** allowance instead of **0.5**. The same failure occurs with both emails absent. This is not a hypothetical malformed percentage: the Codex protocol permits a nullable account email.

Evidence: `tests/audit-128/checks.mjs` I1 (two variants), `tests/audit-128/browser.mjs` I1. Reproduced in Node on Windows/Linux and the actual Vue interface in headless Edge. Fix direction: use confirmed personal account/workspace identity when available, or exclude an ambiguous duplicate; do not manufacture independent capacity from a local profile ID. Preserve separation of genuinely different workspaces and shared-workspace restrictions.

### F2 — Optional identity metadata can detach already collected history

**Priority: high.** `AccountManager.RefreshEntryAsync` replaces saved identity fields with absent values from `account/read`. `UsageHistory.Identity` hashes those mutable fields, and `AccountManager.History` excludes every configuration without an email. A temporary metadata omission can consequently select a new history file or hide history altogether even when the service still reports the same account ID.

Two production-linked C# reproductions seed seven hours of valid history and refresh the same signed-in account:

- Return `workspaceRouting: null` (permitted by the Codex protocol), while `account/rateLimits/read.accountId` still confirms the existing personal workspace: the history key changes and the seven hours disappear from the returned pace data.
- Omit email while retaining the confirmed workspace ID: `/history`'s underlying account list becomes empty for that account.

The old files are not deleted, but the application no longer uses them and may fall back to a new-window estimate or learning state. This is separate from the previously fixed normal-reset history bug. It has not been attributed to the user's current live accounts.

Evidence: `tests/audit-128/Backend/Program.cs` I2/I3, reproduced on Windows and Linux. Controls verify restart retention, rejection of conflicting usage IDs, and isolation of a genuinely different confirmed workspace. Fix direction: bind history to a confirmed stable identity; reconcile optional metadata only when the same identity is established. Do not blindly retain an old identity through sign-out or a real workspace switch.

### F3 — Older moving estimates override newer evidence that a full clock has started

**Priority: medium.** `UsageHistory.WithWindowState` treats *any* differing full-allowance deadline among the last six readings within ten minutes as proof of `pending`. A newer fixed deadline does not override that older movement. `prepareUsage` then treats `pending` as an unstarted clock without its uncertainty flag.

Reproduction: moving estimates at t=0 and t=60; a first request at t=120 starts the weekly clock, consumes 0.4%, and is exposed as 0% used by the integer telemetry; at t=420 the reset date remains fixed at t=120 + seven days. Production still returns `pending`. Codex's protocol explicitly rounds fractional used percentages, so a displayed 100% is compatible with a running clock. The model can shift that clock's start forward and offer unnecessary clock-start work, without identifying this particular inference as uncertain.

Evidence: `tests/audit-128/Backend/Program.cs` W1 on Windows/Linux. C4 checks that genuinely moving estimates and non-full anchored clocks still have their intended classifications. Fix direction: weigh the newest chronological evidence, and preserve uncertainty when rounding or delayed telemetry prevents a firm conclusion. Do not equate a fixed 100% reading with definitive proof of either an unused or a running period.

### F4 — Overview “Next reset” includes unstarted/uncertain weekly estimates

**Priority: medium.** `summarizeUsage` takes the earliest raw weekly `resetsAt` regardless of `windowState`. `index.html` labels it “Next reset.” For a sole full/pending account, the real interface says **Next reset: 7d** while that account's row correctly says **Estimated refill**. It is a presentation defect; the strategy model already excludes that raw date as an anchored refill.

Evidence: `tests/audit-128/checks.mjs` D1 (pending and unknown variants) and `tests/audit-128/browser.mjs` D1. Fix direction: distinguish confirmed running reset dates from moving estimates in the overview, including mixed-account cases. Preserve confirmed dates for anchored full accounts.

## Verification

- Existing full Windows gate passes, including its 600 independent scheduling reference comparisons, 700 generated continuous feasibility replays, 54 hourly-grid benchmarks, earlier defect regressions, Vue-state/worker checks and production-linked C# audits. These historical checks did not cover the new findings below.
- New deterministic seed `0x5fc128b9`: **64** two-account minute-clock reference comparisons over 14 days, including 24 cases with expiring credits. Every reference and production trace passes two independent ledgers. **No missed reference result, no skipped case, no exhausted reference budget.** The reference search is independent of production scheduling helpers; it establishes optima only within its documented action grid.
- **96** additional continuous schedules over 14 days, with one to five accounts, varied capacities, pending clocks, blocked accounts, cleared/uncleared blocks and close expiry boundaries. Both ledgers accept every returned trace. This validates feasibility, not global optimality.
- Both new scheduling suites pass on Windows and Linux/WSL.
- New JavaScript boundary checks: **11 pass, 4 fail** (F1/F4 variants), identical on Windows/Linux.
- New C# audit linked to production parser, account manager and history: **4 pass, 3 fail** (F2/F3), identical on Windows/Linux. It replaces Codex RPC with synthetic responses and uses fresh temporary storage.
- Actual Vue/headless Edge: **1 pass, 2 fail**, independently confirming F1/F4 in rendered text. No desktop capture or control was used.
- Released Windows native self-tests pass, including history, startup paint/background policy, native icon resources, tray notification handling, and persistence. Linux native self-tests pass. These are isolated tests, not an interactive desktop certification.
- Windows and Linux native API/account lifecycle tests pass: session/origin authentication, embedded worker assets, history responses, adding/canceling sign-in, rejecting concurrent logins, removing disposable profiles, persistence, native executable format and clean shutdown. Tests use disposable signed-out profiles, not user credentials or user account data.

Fresh failing checks intentionally retain their normal assertions and nonzero exit status. They are separate audit commands, not silently marked successful or added as broken steps to the historical release gate. They should become release regressions as the defects are corrected.

## Reproduction commands

Use the modern Node runtime (24 used in this audit) and .NET 10. On Windows, the commands run from the repository root:

```text
node tests/logic-gate.mjs --full
node tests/audit-128/checks.mjs
node tests/audit-128/schedules.mjs
dotnet run --project tests/audit-128/Backend/Audit128.csproj -c Release -r win-x64 --self-contained true -p:UseSharedCompilation=false
node tests/audit-128/browser.mjs
```

For the browser command, set `HEADROOM_PLAYWRIGHT_PATH` to the installed Playwright package and `HEADROOM_BROWSER` to the Edge executable. Browser checks serve only synthetic data on an ephemeral loopback port and close their browser/server in `finally`. Linux C# uses `linux-x64`; use a separate `--artifacts-path` when sharing a checkout between operating systems. Test logs are under ignored `artifacts/audit-1.2.8-*.log` locally.

## Review coverage and remaining limits

The review covered service parsing, plan weights, account deduplication, freshness, reset inventory/expiry/eligibility, weekly-clock transitions, discarded balances and displaced refills, shared recommendation/forecast selection, history persistence/coverage, token charts, async Vue loading/cache/retry paths, account lifecycle, portable storage, and startup/tray policies. Source review is not a guarantee that every native or external-service behavior was exercised.

OpenAI's current allowance-doubling language was cross-checked against the repository's November capacity research: it describes the increase already reflected in the 10/20/50 versus Plus table. No new multiplier change was established, so this audit does **not** report stale weights as a defect. The table remains an explicit estimate, not a live entitlement lookup.

Scheduling remains a bounded search for uninterrupted usage at a constant measured pace. A 30-day result, a feasible trace, and matching finite-grid references are not proof of global optimality. One minute at averaged daily pace is a planning approximation for a small clock-start request, not a fixed cost promised by Codex. Rounded percentages, delayed telemetry, observation gaps, future workload/model changes and additional usage constraints limit precision. New future resets, purchased credits, separate-model quotas and future short-window consumption are not turned into guaranteed runway. No real requests were sent to consume allowance or redeem resets during this audit.

## External evidence checked

- [OpenAI reset behavior](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex): period-start estimates, reset eligibility/scope, replacement of weekly schedules, and expiration as a redemption deadline.
- [OpenAI Pro tier guidance](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers) and [dated November 8 capacity clarification](https://planyield.dev/changes/2026-11-08-codex-pro-multiples-staff/): the doubling is already reflected in the documented November ratios; the latter is secondary corroboration of the staff post, not an independently published entitlement API.
- [Codex v0.159.0 account protocol](https://github.com/openai/codex/blob/rust-v0.159.0/codex-rs/app-server-protocol/src/protocol/v2/account.rs): optional email and integer rounding of fractional usage percentages. The associated [precision issue](https://github.com/openai/codex/issues/49645) explains the telemetry limitation. This audit establishes a supported plausible input sequence, not a claim that a specific user's latest request followed it.
