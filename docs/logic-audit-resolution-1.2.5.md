# Logic audit resolution — Headroom 1.2.5

The [December 11 audit](logic-audit-2026-12-11.md) remains the record of version 1.2.4's failures. Version 1.2.5 corrects the reproduced cases and adds a release gate; it does not claim 100% predictive accuracy or a globally optimal continuous-time schedule.

| Finding | Correction and verification |
| --- | --- |
| F1: eligible partial resets omitted | The scheduler considers eligible partial redemptions and their lost balance/displaced refill. A1 passes; all 54 independent hourly-grid benchmarks are met or exceeded. |
| F2: future redemption skipped | Preparation/eligibility events trigger reconsideration before expiry while other balances remain. A2's 1.2-day result becomes a feasible 2.2-day strategy. |
| F3: extra reset worsens the search | Complete reset-inventory subset comparison preserves previous candidates for up to eight credits and twelve accounts. A9 passes, plus 100 added-inventory comparisons with independent replay. Larger inputs use an explicitly limited search, not a general monotonicity guarantee. |
| F4: unknown permission/restrictions | The parser preserves spend-control evidence; unknown permissions cannot certify usability. Refreshing retains previous errors until successful. A10 and B3 pass. |
| F5: incompatible observation periods | Pooled measured pace uses the intersection of actual monitored intervals. Recent/retained history survives resets; non-overlapping or insufficient data is labeled extrapolated. A3 and additional interval regressions pass. |
| F6: inconsistent unknown resets | Totals and planning share one verified inventory. Missing expiry, unidentified/conflicting details and unknown scope are excluded. A6 and B1 pass. |
| F7: misleading explanations | Reasons and planned reset timing come from the selected trace. Alternatives are not presented as a later execution sequence; no strict benefit is claimed for ties. A7 and a separate unused-reset urgency regression pass. |
| F8: invalid dates/percentages | Future history, malformed values and invalid coverage are rejected. Freshness has a bounded five-second skew allowance. A4, A5 and B2 pass. |
| Initial-window state | Moving full-window estimates retain pending state; unconfirmed full-window clocks are labeled conditional. Initial normalization and independent trace controls cover both states. |

The production C# history implementation is linked directly into the audit runner. Its 17 checks pass, including saved-log reconstruction without rewriting observations. The JavaScript audit has 18 passing named checks, zero failures, and zero missed feasible schedules in its 54-case targeted oracle set. Independent replay covers 200 seeded schedules; added-inventory comparisons replay both the old and new schedule against the larger inventory. The verifier checks conservation, eligibility, expiration, restrictions and displaced refills. Its own controls reject impossible spending.

Run the complete logic gate from the repository root with a modern Node.js and .NET 10 SDK:

```sh
node tests/logic-gate.mjs
```

Existing logic suites and headless layout/state checks also pass. Native Windows/Linux builds, isolated API tests and installed-Flatpak checks are additional deployment gates, not substitutes for the independent logic checks.

The search remains a best-found strategy over a 30-day constant-pace scenario. Larger inventories use a disclosed bounded search to keep the interface responsive. Future work, static plan-ratio accuracy, hidden consumption between readings and future short-window exhaustion cannot be certified by these tests. See [the scheduling method](usage-priority.txt) and [capacity assumptions](usage-capacity.txt).

No account migration, history reset, or reconnection is required. Existing portable logs are interpreted using the corrected rules.
