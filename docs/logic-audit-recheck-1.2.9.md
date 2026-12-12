# Fresh audit of Headroom 1.2.9

Reviewed December 11, 2026. Baseline: released `v1.2.9`, commit `5d1dc6b1ff69a9da26be593b7f41952d05b820f0`. The audit branch is `audit/recheck-1.2.9`. Production files, installed applications and user data were not modified. All new account data is synthetic.

**Verdict: three remaining defects reproduced.** The new accounting and scheduling comparisons found no infeasible schedule or missed reference result. There are, however, input-selection errors that change the pace and recommendations before scheduling begins. A separate calculation-budget defect prevents a valid ordinary-size forecast from reaching the interface.

## F1 — A duplicate profile can replace learned history with a short fallback

**High priority.** `UsageHistory.Identity` binds a newly created profile to email plus workspace, or local profile ID plus workspace when email is unavailable. A second login for the same confirmed personal workspace can therefore receive a different history key. `AccountIdentity.Resolve` then preserves that new key when email subsequently arrives. Meanwhile, `uniqueAccounts` chooses whichever duplicate has the freshest balance, and `matchingHistory` only uses that selected profile's history. The established account's longer history is ignored.

This is reproducible through the production parser, account manager and persistent storage. A saved account has seven hours of valid observations. An additional login with the same confirmed service account ID and plan, but initially missing email, gets zero hours. Later email arrival does not reconnect the older history. The old file remains intact.

In the real Vue interface, the same 50% Pro 100 balance changes from **1.2 allowances/day and 10 hours of runway** to **0.125 allowances/day and 30+ days** after the newer duplicate is selected. Alternating which profile refreshed last alternates between those estimates. The fallback is labeled extrapolated, but existing measured evidence should not have been discarded.

There is also a concrete Use next counterexample. Add another account with 20% remaining, an automatic refill in six days and a banked reset expiring in six hours. With the established history, the combined rate is 1.3 allowances/day and the recommendation prepares that expiring-reset account. Adding the duplicate changes the rate to 0.225 and sends the user to the other balance instead. No resource balance, deadline, or real workload changed.

Evidence: `tests/audit-129/checks.mjs` H1/H2/R1; `tests/audit-129/Backend/Program.cs` H3/H4; `tests/audit-129/browser.mjs` H5. The backend findings reproduce on Windows and Linux. Nullable email is a supported [Codex account response](https://github.com/openai/codex/blob/rust-v0.159.0/codex-rs/app-server-protocol/src/protocol/v2/account.rs), not an invented malformed field.

Fix direction: resolve history by the same confirmed resource identity used for deduplication, including aliases created before email was available. Reconcile existing bindings conservatively, preserve files, and avoid double-counting overlapping intervals. Retain shared-workspace member isolation and rejection of genuinely different workspaces. Choosing the newest balance must not silently discard the best compatible historical evidence.

## F2 — An older unknown-plan alias is treated as another account

**Medium priority.** `accountIdentity` uses a personal-workspace key only when the current plan is recognized as personal. An alias reporting `unknown` with no quota-level plan uses the email/workspace key instead, even when a newer profile has the same email and confirmed service account ID with a verified personal plan.

Reproduction: a newer verified Pro 100 reading and a one-second-older alias, both with the same confirmed personal ID and the same single banked reset. Normalization reports two accounts, no duplicate, and a reset count of two. The main weighted capacity is not doubled in this case: the unsupported alias is excluded from that subtotal. But the extra unsupported row makes the entire combined forecast unavailable. The real interface confirms the failure despite the newer complete reading remaining valid.

Evidence: `tests/audit-129/checks.mjs` I1 and `tests/audit-129/browser.mjs` I2. [Codex's plan enum](https://github.com/openai/codex/blob/rust-v0.159.0/codex-rs/protocol/src/account.rs) explicitly includes `Unknown`.

Fix direction: separate confirmed identity from current entitlement metadata, normalize aliases before choosing the authoritative reading, and preserve the existing freshness rules. This does not authorize inventing a plan when the selected current entitlement is genuinely unknown.

## F3 — A realistic forecast exceeds the UI deadline and is discarded

**Medium priority.** Search budgets are per inventory variant, with unbounded wall-clock time inside the deeper searches. `forecastUsage` calculates both the selected pace and a 50%-busier scenario before returning. `ForecastClient` cancels the whole worker after 15 seconds, without receiving any best-so-far schedule. A refresh starts that work again in a new worker.

The following supported, distinct accounts at a combined pace of one Pro 100 allowance per day reproduce it:

| Plan | Weekly remaining | Automatic refill | Two banked resets expire |
| --- | ---: | ---: | --- |
| Pro 100 | 75% | 5 days | 2 and 3 days |
| Pro 200 | 12% | 5 days | 2 and 4 days |
| Pro 100 | 25% | 2.5 days | 3 and 5 days |

With the other audit jobs fully stopped, the actual interface cancels after approximately **15.18 seconds** and displays “The forecast took too long.” The same completed calculation outside the UI deadline takes approximately **67 seconds**, returns **10.24 days**, and passes both independent accounting ledgers. Its overview search reports about 6.5 million states across variants. The problem is not invalid input or an impossible schedule: a valid result is discarded before it reaches the interface. Use next consequently uses its disclosed no-pace fallback instead of the completed modeled strategy.

Evidence: `tests/audit-129/worker-load.mjs` fails through the actual Vue/worker/client path. `tests/audit-129/load-calculation.mjs` reproduces the completed calculation and verifies conservation and feasibility. Timing is specific to this Windows machine and runtime; the user-visible 15-second cancellation is deterministic for this fixture on this machine. A nearby 12.5% fixture also failed repeatedly; the retained regression uses integer percentages matching current telemetry.

Fix direction: give the entire request a shared computation budget and return a verified feasible best-so-far result before the client deadline, including time for the busier scenario. Keep cancellation and stale-input guards. Increasing every search budget or merely asking the user to refresh does not resolve the incompatible deadlines.

## Verification

- The complete existing Windows logic gate passes, including its 664 scheduling reference comparisons, 796 generated continuous feasibility checks, 54 hourly-grid benchmarks, UI-state/worker regressions and all four C# audit suites. Those checks did not cover the new failures below.
- New seed `0x129e7a51`: **48** two/three-account minute-reference comparisons over twelve days, plus **80** continuous schedules with strict expiry, block-clearing, eligibility and refill boundaries. Reference and production traces pass two independent accounting ledgers. No case was skipped; no reference budget was exhausted. These pass on Windows and Linux.
- **84** direct plan-weighted capacity comparisons, **120** reset-expiry/duplicate-order comparisons, independent weighted overlap arithmetic, disjoint-history controls, identity separation, permission/freshness boundaries and first-action consistency controls pass.
- New JavaScript findings/controls: **7 pass, 4 fail**; the failures represent F1/F2, including the Use next counterexample.
- New C# production-linked audit: **6 pass, 2 fail**; both failures represent F1. Seven hours of original history remain intact; 599/600/601-second monitoring-gap controls pass.
- Actual Vue/headless Edge findings/controls: **1 pass, 2 fail**, reproducing F1/F2 from the synthetic backend output.
- The separate real-worker load regression fails at the application deadline. Its completed calculation passes both independent ledgers; this is a responsiveness/result-delivery defect, not an infeasible trace.

The new failures are deliberately retained with failing assertions and nonzero exit codes. They are not marked successful or added as passing steps to the historical release gate. Logs are in ignored `artifacts/audit-1.2.9-*.log` files. No real prompts were sent and no resets were redeemed.

## Reproduction

Use modern Node.js (24 in this audit) and .NET 10 from the repository root:

```text
node tests/logic-gate.mjs --full
node tests/audit-129/checks.mjs
node tests/audit-129/schedules.mjs
dotnet run --project tests/audit-129/Backend/Audit129.csproj -c Release -r win-x64 --self-contained true -p:UseSharedCompilation=false
node tests/audit-129/browser.mjs
node tests/audit-129/worker-load.mjs
node tests/audit-129/load-calculation.mjs
```

Run the C# audit before the browser audit: it produces the synthetic fixture file used by the browser. Browser commands need `HEADROOM_PLAYWRIGHT_PATH` and `HEADROOM_BROWSER` pointing to Playwright and Edge/Chromium. They use a private loopback server, headless browser and frozen fixture clock; cleanup closes both. Linux uses `linux-x64` in a separate checkout.

## Coverage and limits

The review followed parsing and normalization through totals, freshness, reset scope/inventory, persisted history, pooled and fallback pace, forecast scheduling, Use next, worker cancellation and rendered explanations. It also rechecked the service's strict below-80% manual reset eligibility, preservation of an already-full allowance, replacement of affected automatic-refill schedules, and expiry as a redemption deadline against [OpenAI's reset guidance](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex).

Plan weights remain the application's explicitly dated policy, not a live entitlement lookup. The arithmetic checks validate application of those weights, not the service's current absolute allowance size. Finite reference comparisons do not establish continuous-time global optimality. Search bounds, rounded/delayed telemetry, unobserved activity, changing workload, separate model limits and future short-window consumption still limit forecast precision. The audit does not assert these synthetic failures are currently affecting the user's three installed accounts.
