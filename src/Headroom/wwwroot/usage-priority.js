import { isFresh, isAccountLoading, uniqueAccounts, capacityPolicy } from './usage-totals.js';

const DAY = 86400, HOUR = 3600;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const mainQuota = q => (q.bucketId || q.bucket || '').toLowerCase() === 'codex';
const weekly = q => q.windowMinutes === 10080 || (!q.windowMinutes && q.window === 'Weekly');
const fraction = n => Math.max(0, Math.min(100, n)) / 100;

// These are redemption deadlines, not deadlines to consume the restored allowance.
// Only identified, verified full resets within the authoritative count are usable.
function fullResets(usage, now) {
  if (!Number.isInteger(usage.resetCount) || usage.resetCount < 0) return { resets: [], uncertain: true };
  const seen = new Set();
  const details = (usage.resets || []).filter(r => {
    if (!r.id || seen.has(r.id)) return false;
    seen.add(r.id); return true;
  });
  const expired = details.filter(r => finite(r.expiresAt) && r.expiresAt <= now).length;
  const count = Math.max(0, usage.resetCount - expired);
  const resets = details.filter(r => r.resetType === 'codexRateLimits' &&
    (r.expiresAt === null || (finite(r.expiresAt) && r.expiresAt > now)))
    .sort((a,b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity)).slice(0,count);
  return { resets, uncertain: count > resets.length };
}

// Deterministic, explainable deadline scheduling within the currently reported
// windows. Pace is optional and must be measured, pooled, and in the same allowance
// units as capacityPolicy. No future earned resets, tokens, or paid credits are guessed.
export function recommendUsage(accounts, nowMs, dailyRate = null) {
  const now = nowMs / 1000, selected = uniqueAccounts(accounts, nowMs);
  const result = { status: 'unavailable', next: null, order: [], excluded: [], warnings: [],
    pending: selected.filter(isAccountLoading).length, measured: finite(dailyRate) && dailyRate > 0 };
  if (result.pending) return { ...result, status: 'loading' };
  const rate = result.measured ? dailyRate / DAY : null;
  for (const account of selected) {
    const omit = reason => result.excluded.push({ id: account.id, email: account.email || account.name, reason });
    if (!isFresh(account, nowMs)) { omit('Refresh or sign in for a current reading.'); continue; }
    const usage = account.usage, quotas = (usage.quotas || []).filter(mainQuota);
    if (!quotas.length || quotas.some(q => !finite(q.remaining))) { omit('Main allowance is unavailable.'); continue; }
    if (quotas.some(q => finite(q.resetsAt) && q.resetsAt <= now)) { omit('A refill is due; waiting for a confirmed balance.'); continue; }
    const weeks = quotas.filter(weekly), week = weeks.length === 1 ? weeks[0] : null;
    if (weeks.length > 1) { omit('Weekly allowances are ambiguous.'); continue; }
    const plan = week?.plan || account.plan;
    const weight = Object.hasOwn(capacityPolicy.weights, plan) ? capacityPolicy.weights[plan] / capacityPolicy.referenceWeight : null;
    const balance = week ? fraction(week.remaining) : null;
    const nextWeekly = finite(week?.resetsAt) ? week.resetsAt : Infinity;
    const { resets, uncertain } = fullResets(usage, now);
    if (uncertain) result.warnings.push({ id: account.id, email: account.email || account.name,
      text: 'Some reset details are unavailable; they cannot be ranked safely.' });
    const covered = q => ['pro','prolite','promax'].includes(plan) ? weekly(q) :
      ['plus','business'].includes(plan) ? weekly(q) || q.windowMinutes === 300 : false;
    const depleted = quotas.filter(q => q.remaining <= 0);
    const blockedReason = quotas.some(q => q.limitReached && q.limitReached !== 'rate_limit_reached');
    const canRedeem = resets.length > 0 && depleted.length > 0 && depleted.every(covered) && !blockedReason;
    const usable = !depleted.length && usage.ordinaryUsageAllowed !== false && !blockedReason;
    if (!usable && !canRedeem) { omit('Usage is limited. Wait for a refill or check the account in Codex.'); continue; }
    const row = { id: account.id, email: account.email || account.name, workspace: account.workspace,
      action: usable ? 'use' : 'redeem', remaining: week?.remaining ?? null, kind: 'available',
      deadline: null, startBy: null, score: Infinity, resetCount: resets.length, expiringCount: 0,
      atRisk: false, urgent: false, nextWeekly: finite(nextWeekly) ? nextWeekly : null,
      reason: usable ? 'Available now; no confirmed upcoming deadline.' : 'No usable allowance remains. Redeem one full reset to continue.',
      instruction: usable ? 'Use this account in Codex, then follow the updated recommendation.' :
        'In Codex, select this account and redeem one full reset. Refresh Headroom before redeeming another.' };
    const events = [];
    if (usable) {
      for (const q of quotas.filter(q => q.remaining > 0 && finite(q.resetsAt))) {
        const work = weekly(q) && weight ? fraction(q.remaining) * weight : null;
        const startBy = rate && work !== null ? q.resetsAt - work / rate : null;
        // Current balances are divisible: spend the earliest-refilling balance
        // first, even when a later, larger balance would take longer to finish.
        events.push({ kind: 'refill', deadline: q.resetsAt, startBy, score: q.resetsAt,
          atRisk: startBy !== null && startBy <= now,
          reason: `${q.window || 'Main'} allowance refills next. Spend its remaining balance before the window renews.` });
      }
    }
    // A scheduled weekly refill before expiry changes the balance we would have to
    // spend. Defer that reset's lead-time calculation until the refill is observed.
    const expiring = resets.filter(r => finite(r.expiresAt) && r.expiresAt < nextWeekly);
    for (const [i,reset] of expiring.entries()) {
      const work = balance !== null && weight ? (balance + i) * weight : null;
      const startBy = rate && work !== null ? reset.expiresAt - work / rate : null;
      events.push({ kind: 'expiry', deadline: reset.expiresAt, startBy, score: startBy ?? reset.expiresAt,
        expiringCount: i + 1, atRisk: startBy !== null && startBy <= now,
        reason: i ? `${i + 1} full resets must be redeemed by this deadline. Use each allowance before redeeming the next.` :
          finite(nextWeekly) ? 'A full reset expires before the next weekly refill. Use the current allowance first, then redeem it.' :
            'A full reset has an upcoming redemption deadline. Use the current allowance first, then redeem it.' });
    }
    events.sort((a,b) => a.score - b.score || a.deadline - b.deadline || a.kind.localeCompare(b.kind));
    if (events.length) Object.assign(row, events[0]);
    if (!usable) {
      row.reason = expiring.length ? 'Redeem a full reset before it expires, then use the restored allowance.' :
        'Redeem one full reset if you need more usage before the next refill.';
      // Redemption of an empty, eligible account costs no allowance. Surface that
      // small manual action during its final hour even if another balance is urgent.
      row.urgent = expiring.some(r => r.expiresAt <= now + HOUR);
      if (row.urgent) {
        row.deadline = expiring[0].expiresAt;
        row.kind = 'expiry';
      }
      if (!events.length) {
        row.deadline = finite(nextWeekly) ? nextWeekly : null;
        row.kind = finite(nextWeekly) ? 'refill' : 'available';
        row.score = resets[0]?.expiresAt ?? Infinity;
      }
    } else if (row.kind === 'expiry') {
      row.instruction = 'Use the allowance first. Redeem the earliest-expiring full reset in Codex before its deadline; redemption does not stack with unused allowance.';
    }
    if (row.atRisk) row.caution = 'At your measured pace, there may not be enough time to spend all of this allowance before the deadline.';
    if (row.kind === 'expiry' && usable) row.caution = (row.caution ? row.caution + ' ' : '') +
      'If expiry is close, check redemption in Codex. Manual redemption requires a covered allowance below 80% and may replace unused allowance.';
    if (!usable && finite(nextWeekly)) row.caution = (row.caution ? row.caution + ' ' : '') +
      'A full reset can replace the scheduled refill. Wait for that refill if you do not need usage now.';
    if (!usable && quotas.some(q => covered(q) && q.remaining > 0)) row.caution = (row.caution ? row.caution + ' ' : '') +
      'Other covered allowance is still unspent; redemption will replace that balance too.';
    result.order.push(row);
  }
  result.order.sort((a,b) => {
    const group = r => r.urgent ? 0 : r.action === 'use' ? 1 : 2;
    return group(a) - group(b) || a.score - b.score || (a.deadline ?? Infinity) - (b.deadline ?? Infinity) || a.id.localeCompare(b.id);
  });
  result.next = result.order[0] ?? null;
  result.status = result.next ? 'ready' : 'unavailable';
  return result;
}
