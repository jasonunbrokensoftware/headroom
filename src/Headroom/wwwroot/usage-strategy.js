import { capacityPolicy, uniqueAccounts, isFresh, isAccountLoading } from './usage-totals.js';

export const DAY = 86400, EPS = 1e-8;
const finite = Number.isFinite;
export const mainQuota = q => (q.bucketId || q.bucket || '').toLowerCase() === 'codex';
export const weeklyQuota = q => q.windowMinutes === 10080 || (!q.windowMinutes && q.window === 'Weekly');
export const planCapacity = plan => Object.hasOwn(capacityPolicy.weights, plan)
  ? capacityPolicy.weights[plan] / capacityPolicy.referenceWeight : null;

// A missing expiry is unknown; an explicit null means no expiry. Never invent
// reset capacity from a count, duplicate identities, or an unrecognized type.
export function fullResets(usage, now) {
  if (!Number.isInteger(usage.resetCount) || usage.resetCount < 0) return { resets: [], unknown: 1 };
  const seen = new Set(), details = (usage.resets || []).filter(r => {
    if (!r.id || seen.has(r.id)) return false;
    seen.add(r.id); return true;
  });
  const count = Math.max(0, usage.resetCount - details.filter(r => finite(r.expiresAt) && r.expiresAt <= now).length);
  const resets = details.filter(r => r.resetType === 'codexRateLimits' &&
    (r.expiresAt === null || (finite(r.expiresAt) && r.expiresAt > now)))
    .sort((a,b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity) || a.id.localeCompare(b.id)).slice(0,count);
  return { resets, unknown: Math.max(0,count - resets.length) };
}

// Both consumers use these same identities, current balances, eligibility rules,
// plan weights, and reset inventory. Times in the planner are days from now.
export function prepareUsage(accounts, nowMs) {
  const now = nowMs / 1000, selected = uniqueAccounts(accounts, nowMs), entries = [], excluded = [];
  for (const account of selected) {
    const omit = reason => excluded.push({id:account.id,email:account.email || account.name,reason});
    if (!isFresh(account,nowMs)) { omit('Refresh or sign in for a current reading.'); continue; }
    const usage = account.usage, quotas = (usage.quotas || []).filter(mainQuota);
    if (!quotas.length || quotas.some(q => !finite(q.remaining))) { omit('Main allowance is unavailable.'); continue; }
    if (quotas.some(q => finite(q.resetsAt) && q.resetsAt <= now)) { omit('A refill is due; waiting for a confirmed balance.'); continue; }
    const weeks = quotas.filter(weeklyQuota), week = weeks.length === 1 ? weeks[0] : null;
    if (weeks.length > 1) { omit('Weekly allowances are ambiguous.'); continue; }
    const plan = week?.plan || account.plan, capacity = planCapacity(plan);
    const covered = q => ['pro','prolite','promax'].includes(plan) ? weeklyQuota(q) :
      ['plus','business'].includes(plan) && (weeklyQuota(q) || q.windowMinutes === 300);
    const depleted = quotas.filter(q => q.remaining <= 0), short = quotas.filter(q => !weeklyQuota(q));
    if (quotas.some(q => q.limitReached && q.limitReached !== 'rate_limit_reached') ||
        (usage.ordinaryUsageAllowed === false && !depleted.length)) {
      omit('Usage is restricted by the service.'); continue;
    }
    const {resets,unknown} = fullResets(usage,now);
    const availableAt = Math.max(0,...short.filter(q => q.remaining <= 0).map(q =>
      finite(q.resetsAt) ? (q.resetsAt-now)/DAY : Infinity));
    const usable = !depleted.length, redeemable = resets.length > 0 && depleted.length > 0 && depleted.every(covered);
    const model = week && capacity ? {id:account.id,capacity,
      balance:Math.max(0,Math.min(100,week.remaining))/100*capacity,
      next:finite(week.resetsAt)?(week.resetsAt-now)/DAY:Infinity, availableAt,
      resetClearsBlock:short.every(covered), resetAllowed:covered(week),
      useDeadline:Math.min(Infinity,...short.filter(q=>q.remaining>0 && finite(q.resetsAt)).map(q=>(q.resetsAt-now)/DAY)),
      resets:covered(week)?resets.map(r=>r.expiresAt===null?Infinity:(r.expiresAt-now)/DAY):[]} : null;
    entries.push({account,quotas,week,capacity,resets,unknown,usable,redeemable,model,shortWindows:short.length>0});
  }
  return {selected,entries,excluded,pending:selected.filter(isAccountLoading).length};
}

const compareNumber = (a,b) => a === b ? 0 : a < b ? -1 : 1;
const clone = accounts => accounts.map(a=>({...a,resets:[...a.resets]}));
const usable = (a,time) => a.balance > EPS && a.availableAt <= time + EPS;
const redeemable = (a,time) => a.resetAllowed !== false && a.resets.length > 0 &&
  (a.balance <= EPS || a.availableAt > time + EPS) &&
  (a.availableAt <= time + EPS || a.resetClearsBlock === true);
function expiryScore(a,time,rate) {
  // Only deadlines before the next free refill can justify preparing a reset now.
  let score = Infinity;
  for (let i=0;i<a.resets.length;i++) if (a.resets[i] < a.next)
    score = Math.min(score,a.resets[i] - (a.balance+i*a.capacity)/rate);
  return score;
}
function actions(accounts,time,rate,policy) {
  const choices = [];
  for (const a of accounts) {
    if (usable(a,time)) choices.push({id:a.id,action:'use',a});
    if (policy !== 'none' && redeemable(a,time)) choices.push({id:a.id,action:'redeem',a});
  }
  const ready = choices.some(c=>c.action==='use');
  return choices.sort((x,y)=>{
    const key = c => {
      const a=c.a, expiry=expiryScore(a,time,rate), deadline=Math.min(a.next,a.useDeadline??Infinity);
      if (c.action==='use') return [0,policy==='expiry'||policy==='rescue'?Math.min(deadline,expiry):deadline,0,a.id];
      // Rescue is a candidate, never an unconditional final-hour override. The
      // complete rollout must beat preserving ordinary allowance/free refills.
      const rescue=policy==='rescue' && a.resets[0]<a.next && a.resets[0]<=time+1/24;
      // Prefer moving the most distant refill when expiry isn't binding. Other
      // capacities/expirations are evaluated by the alternate rollouts below.
      return [rescue?-1:ready?1:0,policy==='deadline'?a.resets[0]:-Math.min(7,Math.max(0,a.next-time)),a.resets[0],a.id];
    };
    const a=key(x),b=key(y);
    return compareNumber(a[0],b[0]) || compareNumber(a[1],b[1]) || compareNumber(a[2],b[2]) || a[3].localeCompare(b[3]);
  });
}

function rollout(input,rate,horizon,policy,first=null,trace=false) {
  const accounts=clone(input), points=[], steps=[];
  let time=0,redemptions=0,waste=0,firstAction=null;
  const record=()=>{if(trace) points.push({day:time,value:accounts.reduce((s,a)=>s+a.balance+a.capacity*a.resets.length,0)});};
  record();
  for(let iteration=0;iteration<10000 && time<horizon-EPS;iteration++) {
    for(const a of accounts) {
      a.resets=a.resets.filter(t=>t>time+EPS);
      if(a.next<=time+EPS) {
        waste+=a.balance; a.balance=a.capacity;
        // A new, unused period starts with work, rather than providing imaginary
        // repeating refills while an account sits untouched.
        a.next=Infinity; a.pendingWindow=true;
      }
    }
    const choices=actions(accounts,time,rate,policy);
    const chosen=iteration===0 && first ? choices.find(c=>c.id===first.id && c.action===first.action) : choices[0];
    if(!chosen) {
      const recovery=Math.min(Infinity,...accounts.flatMap(a=>[a.next,a.balance>EPS?a.availableAt:Infinity]).filter(t=>t>time+EPS));
      return {days:time,recovery:finite(recovery)?recovery:null,redemptions,waste,first:firstAction,points,steps};
    }
    const a=chosen.a, action={id:a.id,action:chosen.action,day:time};
    firstAction??=action;
    if(chosen.action==='redeem') {
      action.displaced=a.balance<a.capacity-EPS?a.next:null;
      action.previousBalance=a.balance;
      a.resets.shift(); redemptions++;
      if(a.balance<a.capacity-EPS) {waste+=a.balance;a.balance=a.capacity;a.pendingWindow=true;a.next=Infinity;}
      a.availableAt=time;
    }
    // Reconsider immediately after redemption: another balance may refill sooner.
    // The first action is still redemption; no fabricated usage is needed to bank it.
    let spending=a;
    if(chosen.action==='redeem') {
      spending=actions(accounts,time,rate,'preserve').find(c=>c.action==='use')?.a || a;
    }
    if(spending.pendingWindow) {spending.next=time+7;spending.pendingWindow=false;}
    const events=accounts.flatMap(b=>[b.next,b.availableAt,b.useDeadline??Infinity,...(policy==='none'?[]:b.resets)]);
    if(policy==='expiry'||policy==='rescue') for(const b of accounts) events.push(expiryScore(b,time,rate));
    const next=Math.min(horizon,...events.filter(t=>t>time+EPS));
    const duration=Math.min(spending.balance/rate,next-time);
    if(!(duration>EPS)) return {days:null,recovery:null,redemptions,waste,first:firstAction,points,steps};
    if(trace) steps.push({...action,spendingId:spending.id,until:time+duration,nextRefill:a.next});
    record();spending.balance=Math.max(0,spending.balance-duration*rate);time+=duration;record();
  }
  return {days:time>=horizon-EPS?horizon:null,recovery:null,redemptions,waste,first:firstAction,points,steps};
}

// Bounded policy/first-action lookahead, not an exact optimizer. Every candidate
// models displaced refills. A no-redemption candidate is always retained, so
// enabling optional resets cannot shorten the selected uninterrupted runway.
export function planUsage(input,dailyRate,horizon=30,useResets=true) {
  const models=input.map((a,i)=>({...a,id:a.id??String(i),resets:useResets?[...a.resets].sort((a,b)=>a-b):[]}))
    .sort((a,b)=>a.id.localeCompare(b.id));
  if(!(dailyRate>0)) return {days:null,recovery:null,points:[],steps:[],redemptions:0,first:null};
  const policies=useResets?['none','preserve','expiry','deadline','rescue']:['none'];
  let best=null;
  const better=(a,b)=> !b || (a.days??-1)>(b.days??-1)+EPS ||
    (Math.abs((a.days??-1)-(b.days??-1))<EPS && (a.redemptions<b.redemptions ||
      (a.redemptions===b.redemptions && a.waste<b.waste-EPS)));
  for(const policy of policies) {
    // Compare every current choice for ordinary account counts. On very large
    // lists use a bounded diverse shortlist, retaining all policy baseline runs.
    const all=actions(models,0,dailyRate,policy);
    const limit=Math.max(1,Math.min(16,Math.floor(128/Math.max(1,models.length))));
    const starts=[null,...all.slice(0,limit).map(c=>({id:c.id,action:c.action}))];
    for(const first of starts) {
      const result=rollout(models,dailyRate,horizon,policy,first);
      if(better(result,best?.result)) best={policy,first,result};
    }
  }
  return {...rollout(models,dailyRate,horizon,best.policy,best.first,true),strategy:best.policy};
}

// Before a pace is known, retain usable balances and nearby free refills. Never
// claim that an expiring reset is worth redeeming without evaluating demand.
export function fallbackOrder(entries) {
  return entries.filter(e=>e.usable||e.redeemable).sort((a,b)=>{
    const group=e=>e.usable?0:1;
    const next=e=>Math.min(Infinity,...e.quotas.filter(q=>e.usable?q.remaining>0:weeklyQuota(q)).map(q=>q.resetsAt??Infinity));
    return group(a)-group(b) || compareNumber(a.usable?next(a):-next(a),b.usable?next(b):-next(b)) ||
      compareNumber(a.resets[0]?.expiresAt??Infinity,b.resets[0]?.expiresAt??Infinity) || a.account.id.localeCompare(b.account.id);
  });
}
