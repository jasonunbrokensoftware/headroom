// Relative plan capacities, not API prices or an estimate of tokens/tasks/hours.
// Published Nov 8, 2026 by OpenAI's Codex lead; reviewed Nov 11, 2026:
// https://x.com/thsottiaux/status/2119296267545419987
// Reset scope: https://help.openai.com/en/articles/20001498-how-resets-work-in-codex
export const capacityPolicy = Object.freeze({ reviewed: '2026-11-11', reference: 'Pro 100', referenceWeight: 10,
  weights: Object.freeze({ plus: 1, prolite: 10, pro: 20, promax: 50 }) });

export const isAccountLoading = account => !account.updatedAt && !account.error;
export const isFresh = (account, now) => !!(account.signedIn && account.usage && !account.error && account.updatedAt &&
  Number.isFinite(Date.parse(account.updatedAt)) && now - Date.parse(account.updatedAt) >= -5000 && now - Date.parse(account.updatedAt) <= 90000);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const fraction = value => Math.max(0, Math.min(100, value)) / 100;
// A confirmed personal workspace identifies the allowance even when email is
// absent. Shared workspaces still need a member identity. Missing routing may
// bridge by email only when exactly one known personal workspace matches.
export const accountIdentity = (account, accounts = []) => {
  const email=account.email?.trim().toLowerCase();
  const personal=a=>{
    const weeks=(a.usage?.quotas||[]).filter(q=>(q.bucketId||q.bucket||'').toLowerCase()==='codex' &&
      (q.windowMinutes===10080 || (!q.windowMinutes && q.window==='Weekly')));
    // Use the same authoritative quota plan as the capacity calculation.
    const plan=(weeks.length===1?weeks[0].plan:null)||a.plan;
    return !plan||plan==='unknown'?a.personalWorkspace??null:['free','go','plus','prolite','pro','promax'].includes(plan);
  };
  const routing=a=>a.workspaceId || a.usage?.accountId || null;
  const conflicting=a=>a.workspaceId && a.usage?.accountId && a.workspaceId!==a.usage.accountId;
  const unknown=()=>JSON.stringify(['unconfirmed',account.id]);
  if(conflicting(account)) return unknown();
  const workspace=routing(account);
  const scope=personal(account);
  const sameMember=a=>!email || !a.email || a.email.trim().toLowerCase()===email;
  const personalEvidence=scope===true || scope===null && accounts.some(a=>routing(a)===workspace && !conflicting(a) && personal(a)===true && sameMember(a));
  if(personalEvidence && workspace) return JSON.stringify(['personal-workspace',workspace]);
  if(!email) return unknown();
  if(workspace) return JSON.stringify([email,'workspace',workspace]);
  if(personal(account) && account.workspace==='Personal') {
    const known=[...new Set(accounts.filter(a=>a.email?.trim().toLowerCase()===email && personal(a) && !conflicting(a) && routing(a)).map(routing))];
    if(known.length===1) return JSON.stringify(['personal-workspace',known[0]]);
    if(!known.length) return JSON.stringify([email,'personal']);
  }
  return unknown();
};
export const historyBinding = account => JSON.stringify([account.id,account.email?.trim().toLowerCase()??null,account.workspaceId??null,account.workspaceId?null:account.workspace??null]);
export const identityUncertain = (account,accounts) => accountIdentity(account,accounts).startsWith('["unconfirmed",');
export function uniqueAccounts(accounts, now) {
  const unique = new Map();
  for (const account of accounts) {
    const key = accountIdentity(account, accounts), previous = unique.get(key);
    if (!previous || Number(isFresh(account, now)) > Number(isFresh(previous, now)) ||
      (isFresh(account, now) === isFresh(previous, now) && (Date.parse(account.updatedAt) || 0) > (Date.parse(previous.updatedAt) || 0)))
      unique.set(key, account);
  }
  return [...unique.values()];
}

// Canonical verified reset inventory, shared by totals, forecast, and Use next.
export function fullResets(usage, now) {
  if (!Number.isInteger(usage.resetCount) || usage.resetCount < 0) return {resets:[],unknown:1,count:null,expired:0};
  const seen=new Map();
  for(const r of usage.resets || []) {
    if(typeof r.id!=='string' || !r.id.trim()) continue;
    const previous=seen.get(r.id);
    // Conflicting duplicates are not evidence of either version.
    if(previous && (previous.resetType!==r.resetType || previous.expiresAt!==r.expiresAt || previous.expiryKnown!==r.expiryKnown)) seen.set(r.id,{id:r.id});
    else if(!previous) seen.set(r.id,r);
  }
  const details=[...seen.values()];
  // An impossible detail/count combination is not proof that every reset is
  // gone. Keep it unknown until a coherent service snapshot arrives.
  if(details.length>usage.resetCount) return {resets:[],unknown:Math.max(1,usage.resetCount),count:null,expired:0,conflict:true};
  const expired=Math.min(usage.resetCount,details.filter(r=>finite(r.expiresAt)&&r.expiresAt<=now).length);
  const count=usage.resetCount-expired;
  const resets=details.filter(r=>r.resetType==='codexRateLimits' && r.expiryKnown!==false &&
    (r.expiresAt===null || (finite(r.expiresAt)&&r.expiresAt>now)))
    .sort((a,b)=>(a.expiresAt??Infinity)-(b.expiresAt??Infinity)||a.id.localeCompare(b.id)).slice(0,count);
  return {resets,unknown:count-resets.length,count,expired};
}

export function summarizeUsage(accounts, now) {
  const selected = uniqueAccounts(accounts, now), rows = [];
  const result = { accounts: selected.length, duplicates: accounts.length - selected.length,
    pending: selected.filter(isAccountLoading).length, fresh: selected.filter(a => isFresh(a, now)).length,
    weekly: null, banked: null, potential: null, reporting: 0, excluded: 0,
    resetCount: null, valuedResets: 0, unvaluedResets: 0, expiredResets: 0, resetReporting: 0,
    expiresAt: null, nextReset: null, shortWindowBlocked: 0, permissionBlocked: 0, permissionUnknown: 0,
    creditBalance: null, creditReporting: 0, unlimitedCredits: 0, rows };
  for (const account of selected) {
    const row = { id: account.id, email: account.email, plan: account.plan, weekly: null, banked: null,
      resetCount: null, valuedResets: 0, reason: null };
    rows.push(row);
    if (!isFresh(account, now)) { row.reason = isAccountLoading(account) ? 'Checking account' : 'No current usage'; result.excluded++; continue; }
    if(identityUncertain(account,accounts)) {row.reason='Workspace identity unconfirmed';result.excluded++;continue;}
    const usage = account.usage;
    const main = (usage.quotas || []).filter(q => (q.bucketId || q.bucket || '').toLowerCase() === 'codex');
    const weekly = main.filter(q => q.windowMinutes === 10080 || (!q.windowMinutes && q.window === 'Weekly'));
    const quota = weekly.length === 1 ? weekly[0] : null;
    const plan = quota?.plan || account.plan;
    row.plan = plan;
    const weight = Object.hasOwn(capacityPolicy.weights, plan) ? capacityPolicy.weights[plan] : null;
    const resetCount = Number.isInteger(usage.resetCount) && usage.resetCount >= 0 ? usage.resetCount : null;
    const inventory=fullResets(usage,now/1000), eligible=inventory.resets.length;
    if (inventory.count !== null) {
      row.resetCount=inventory.count;
      result.resetCount=(result.resetCount??0)+inventory.count;
      result.resetReporting++;
      result.expiredResets+=inventory.expired;
    }
    for(const reset of inventory.resets) if(finite(reset.expiresAt)) result.expiresAt=Math.min(result.expiresAt??Infinity,reset.expiresAt);
    // Credits stay separate; shared workspace balances cannot be summed per member.
    if (weight) {
      if (usage.creditsUnlimited) result.unlimitedCredits++;
      else if (finite(usage.creditBalance)) { result.creditBalance = (result.creditBalance ?? 0) + usage.creditBalance; result.creditReporting++; }
    }
    if (main.some(q => q.windowMinutes > 0 && q.windowMinutes < 10080 && finite(q.remaining) && q.remaining <= 0))
      result.shortWindowBlocked++;
    if (usage.ordinaryUsageAllowed === false || main.some(q=>q.spendControlReached===true)) result.permissionBlocked++;
    else if (usage.ordinaryUsageAllowed == null) result.permissionUnknown++;
    if (!weight || !quota || (!finite(quota.remaining) || quota.remaining<0 || quota.remaining>100) || (quota.resetsAt != null && quota.resetsAt <= now / 1000)) {
      row.reason = !weight ? 'Plan capacity not verified' : 'Weekly balance unavailable';
      result.excluded++;
      result.unvaluedResets += inventory.unknown + eligible;
      continue;
    }
    row.weekly = weight * fraction(quota.remaining) / capacityPolicy.referenceWeight;
    if(usage.ordinaryUsageAllowed===false || main.some(q=>q.spendControlReached===true)) row.reason="Use restricted by the service";
    else if(usage.ordinaryUsageAllowed==null) row.reason="Usage permission unavailable";
    // A verified full reset restores UP TO one weekly allowance on that account.
    // Consume the existing allowance first; early redemption discards headroom.
    row.banked = inventory.count === null || (inventory.unknown > 0 && eligible === 0) ? null : weight * eligible / capacityPolicy.referenceWeight;
    row.valuedResets = eligible;
    result.weekly = (result.weekly ?? 0) + row.weekly;
    if (row.banked !== null) result.banked = (result.banked ?? 0) + row.banked;
    result.reporting++;
    result.valuedResets += eligible;
    result.unvaluedResets += inventory.unknown;
    // Full unused/uncertain periods have estimates, not scheduled renewals.
    if (finite(quota.resetsAt) && !(quota.remaining===100 && quota.windowState!=='anchored'))
      result.nextReset = Math.min(result.nextReset ?? Infinity, quota.resetsAt);
  }
  if (result.weekly !== null && result.banked !== null) result.potential = result.weekly + result.banked;
  result.partial = result.excluded > 0 || result.unvaluedResets > 0 || result.resetReporting < selected.length;
  return result;
}
