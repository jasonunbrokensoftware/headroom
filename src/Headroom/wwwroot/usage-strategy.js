import { beamSchedule } from './usage-beam.js';
import { searchSchedule } from './usage-search.js';
import { capacityPolicy, uniqueAccounts, isFresh, isAccountLoading, fullResets, identityUncertain } from './usage-totals.js';

// One deadline covers the complete request, including every inventory variant.
export function computationBudget(milliseconds,clock=()=>performance.now()) {
  const at=end=>({expired:()=>clock()>=end,remaining:()=>Math.max(0,end-clock()),slice:ms=>at(Math.min(end,clock()+Math.max(0,ms)))});
  return at(clock()+Math.max(0,milliseconds));
}

export const DAY = 86400, EPS = 1e-8;
const finite = Number.isFinite;
export const mainQuota = q => (q.bucketId || q.bucket || '').toLowerCase() === 'codex';
export const weeklyQuota = q => q.windowMinutes === 10080 || (!q.windowMinutes && q.window === 'Weekly');
export const planCapacity = plan => Object.hasOwn(capacityPolicy.weights, plan)
  ? capacityPolicy.weights[plan] / capacityPolicy.referenceWeight : null;

export { fullResets } from './usage-totals.js';

// Both consumers use these same identities, current balances, eligibility rules,
// plan weights, and reset inventory. Times in the planner are days from now.
export function prepareUsage(accounts, nowMs) {
  const now = nowMs / 1000, selected = uniqueAccounts(accounts, nowMs), entries = [], excluded = [];
  for (const account of selected) {
    const omit = reason => excluded.push({id:account.id,email:account.email || account.name,reason});
    if (!isFresh(account,nowMs)) { omit('Refresh or sign in for a current reading.'); continue; }
    if(identityUncertain(account,accounts)) {omit('Confirm the workspace identity before combining this account.');continue;}
    const usage = account.usage, quotas = (usage.quotas || []).filter(mainQuota);
    if (!quotas.length || quotas.some(q => !finite(q.remaining) || q.remaining<0 || q.remaining>100)) { omit('Main allowance is unavailable.'); continue; }
    if (quotas.some(q => finite(q.resetsAt) && q.resetsAt <= now)) { omit('A refill is due; waiting for a confirmed balance.'); continue; }
    const weeks = quotas.filter(weeklyQuota), week = weeks.length === 1 ? weeks[0] : null;
    if (weeks.length > 1) { omit('Weekly allowances are ambiguous.'); continue; }
    const plan = week?.plan || account.plan, capacity = planCapacity(plan);
    const covered = q => ['pro','prolite','promax'].includes(plan) ? weeklyQuota(q) :
      ['plus','business'].includes(plan) && (weeklyQuota(q) || q.windowMinutes === 300);
    const depleted = quotas.filter(q => q.remaining <= 0), short = quotas.filter(q => !weeklyQuota(q));
    if (usage.ordinaryUsageAllowed == null) { omit('The service has not confirmed permission to use this account.'); continue; }
    if (quotas.some(q=>q.spendControlReached===true) || quotas.some(q => q.limitReached && q.limitReached !== 'rate_limit_reached') ||
        (usage.ordinaryUsageAllowed === false && !depleted.length)) {
      omit('Usage is restricted by the service.'); continue;
    }
    const {resets,unknown} = fullResets(usage,now);
    const availableAt = Math.max(0,...short.filter(q => q.remaining <= 0).map(q =>
      finite(q.resetsAt) ? (q.resetsAt-now)/DAY : Infinity));
    const qualifying=quotas.filter(q=>covered(q) && q.remaining<80);
    const usable = usage.ordinaryUsageAllowed===true && !depleted.length, redeemable = resets.length > 0 && qualifying.length>0 && depleted.every(covered);
    // Without a forecast, eligibility lasts until the last currently
    // qualifying window refills. Keep unknown dates unknown.
    const eligibleUntil=redeemable && qualifying.every(q=>finite(q.resetsAt))
      ? Math.max(...qualifying.map(q=>q.resetsAt)) : null;
    const model = week && capacity ? {id:account.id,capacity,
      balance:Math.max(0,Math.min(100,week.remaining))/100*capacity,
      next:week.remaining===100 && week.windowState!=='anchored'?Infinity:finite(week.resetsAt)?(week.resetsAt-now)/DAY:Infinity, availableAt,
      pendingWindow:week.remaining===100 && week.windowState!=='anchored',
      unknownWeeklyClock:!finite(week.resetsAt),
      // A moving date is evidence, not proof: integer telemetry can hide first use.
      uncertainWindow:!finite(week.resetsAt) || (week.remaining===100 && week.windowState!=='anchored'),
      resetClearsBlock:short.filter(q=>q.remaining<=0).every(covered), resetAllowed:covered(week),
      shortEligibleUntil:Math.max(0,...short.filter(q=>covered(q)&&q.remaining<80).map(q=>finite(q.resetsAt)?(q.resetsAt-now)/DAY:EPS)),
      useDeadline:Math.min(Infinity,...short.filter(q=>q.remaining>0 && finite(q.resetsAt)).map(q=>(q.resetsAt-now)/DAY)),
      resets:covered(week)?resets.map(r=>r.expiresAt===null?Infinity:(r.expiresAt-now)/DAY):[]} : null;
    entries.push({account,quotas,week,capacity,resets,unknown,usable,redeemable,eligibleUntil,model,shortWindows:short.length>0});
  }
  return {selected,entries,excluded,pending:selected.filter(isAccountLoading).length};
}

const compareNumber = (a,b) => a === b ? 0 : a < b ? -1 : 1;
const clone = accounts => accounts.map(a=>({...a,resets:[...a.resets]}));
const usable = (a,time) => a.balance > EPS && a.availableAt <= time + EPS;
// A weekly refill and a short restriction can clear in either order.
// Keep the actual weekly event in the trace even if work must wait.
const unlock = a => Math.max(a.next,a.availableAt??0);
const redeemable = (a,time) => a.resetAllowed !== false && a.resets.length > 0 &&
  (a.balance < .8*a.capacity-EPS || a.availableAt > time + EPS || (a.shortEligibleUntil??0)>time) &&
  (a.availableAt <= time + EPS || a.resetClearsBlock === true);
function expiryScore(a,time,rate) {
  // Only deadlines before the next free refill can justify preparing a reset now.
  let score = Infinity;
  for (let i=0;i<a.resets.length;i++) if (a.resets[i] < a.next)
    score = Math.min(score,a.resets[i] - (a.balance+i*a.capacity)/rate);
  return score;
}
const renewalPolicy = policy => policy==='renew' || policy==='renew-capacity';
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
      // Compare draining a credited balance in time for its next expiry,
      // then starting the replacement clock while other balances are usable.
      if(renewalPolicy(policy) && a.resets.length && a.resetAllowed!==false) {
        // A balance-based priority can switch away from a large plan just
        // before it empties. Also compare priority by the full allowance so
        // its larger replacement can begin the next seven-day clock sooner.
        const amount=policy==='renew-capacity'?a.capacity:a.balance;
        if(c.action==='use')return [0,Math.min(deadline,a.resets[0]-amount/rate),0,a.id];
        if(a.balance<=EPS && a.resets[0]<a.next)return [-1,a.resets[0],0,a.id];
      }
      if (c.action==='use') return [0,policy==='expiry'||policy==='rescue'||policy==='last-chance'?Math.min(deadline,expiry):deadline,0,a.id];
      // Rescue is a candidate, never an unconditional final-hour override. The
      // complete rollout must beat preserving ordinary allowance/free refills.
      const rescue=(policy==='rescue'||policy==='last-chance') && a.resets[0]<a.next && a.resets[0]<=time+(policy==='rescue'?1/24:5/1440)+EPS;
      // Prefer moving the most distant refill when expiry isn't binding. Other
      // capacities/expirations are evaluated by the alternate rollouts below.
      return [rescue?-1:ready?1:0,policy==='deadline'?a.resets[0]:-Math.min(7,Math.max(0,a.next-time)),a.resets[0],a.id];
    };
    const a=key(x),b=key(y);
    return compareNumber(a[0],b[0]) || compareNumber(a[1],b[1]) || compareNumber(a[2],b[2]) || a[3].localeCompare(b[3]);
  });
}

// A short window can qualify the first reset. Later credits may instead
// require spending the replenished weekly allowance below the threshold.
function timingPolicies(account) {
  if(!account?.resets.length)return [];
  if(!(account.shortEligibleUntil>0))return ['weekly'];
  return account.resets.length>1 ? ['window','successive','weekly'] : ['window','weekly'];
}

function* alternativeStarts(variant,rate,timed) {
  if(!timed) {
    yield {policy:'renew',first:null};
    yield {policy:'renew-capacity',first:null};
    return;
  }
  const choices=actions(variant,0,rate,'weekly');
  // Keep the ordinary switching strategy, including the option to redeem
  // immediately before planning subsequent credits.
  const target=choices[0]?.a;
  for(const policy of timingPolicies(target)) {
    yield {policy,first:null};
    if(usable(target,0) && redeemable(target,0))
      yield {policy,first:{id:target.id,action:'redeem'}};
  }
  // The default choice may have no credits at all. Try each feasible
  // starting action on each credited account, independent of roster order.
  for(const {a,id,action} of choices) {
    for(const policy of timingPolicies(a))
      yield {policy,first:{id,action,followCredits:true}};
  }
}

// Plan a sequence across accounts, reserving enough work for later credits
// to become eligible. Compare short-window and weekly eligibility while
// keeping each account's free renewal as a decision point.
function jointDeadlines(accounts,time,rate,preferShort,reserveChain) {
  const jobs=[];
  for(const a of accounts) {
    if(!usable(a,time) || a.resetAllowed===false || !a.resets.length)continue;
    const short=(preferShort || a.resets[0]<=time+1/1440+EPS) && a.shortEligibleUntil>time+EPS;
    let close=Math.min(a.resets[0],short?a.shortEligibleUntil:Infinity);
    if(reserveChain) {
      // Each later redemption on this account needs another >20% of a
      // full allowance. Move this deadline back far enough to do that
      // work, even when the current balance could last until depletion.
      const interval=(.2*a.capacity+2*EPS)/rate+1/1440;
      for(let i=1;i<a.resets.length;i++)close=Math.min(close,a.resets[i]-i*interval);
    }
    if(!finite(close) || a.next<=close+EPS)continue;
    const work=short || a.balance<.8*a.capacity-EPS ? 0 :
      Math.max(0,(a.balance-.8*a.capacity)/rate)+2*EPS/rate;
    if(close<=time+work+EPS)continue;
    jobs.push({a,close,work});
  }
  jobs.sort((x,y)=>x.close-y.close || x.work-y.work || x.a.id.localeCompare(y.a.id));
  // Distribute the safety margin over the available slack. In particular,
  // never wait through the last minute of an already usable credit.
  let required=0,margin=1/1440;
  for(const [i,job] of jobs.entries()) {
    required+=job.work;
    margin=Math.min(margin,(job.close-time-required)/(2*(i+1)));
  }
  if(margin<=EPS)return null;
  let start=Infinity;
  for(let i=jobs.length-1;i>=0;i--) {
    const job=jobs[i];
    job.at=Math.min(job.close-margin,start);
    if(job.work===0 && job.a.resets[0]<=time+1/1440+EPS)job.at=time;
    start=job.at-job.work-margin;
  }
  return jobs[0]??null;
}

// Leave a minute to act, or half a shorter opportunity.
function redemptionPoint(a,time,rate,shortWindow) {
  if(!a.resets.length || !usable(a,time) || a.resetAllowed===false)return null;
  // Don't defer an already usable credit into its final polling interval.
  // Keep immediate redemption and preserving the free refill as alternatives.
  if(a.resets[0]<=time+1/1440+EPS && redeemable(a,time))return null;
  const close=Math.min(shortWindow ? a.shortEligibleUntil??0 : Infinity,a.resets[0]);
  // A free refill is a new decision point. When it comes first, wait for
  // it and recompute eligibility from the restored balance. It is not a
  // deadline for spending a credit that will still be valid afterward.
  if(a.next<=close+EPS)return null;
  const opening=shortWindow ? time : time+Math.max(0,a.balance-.8*a.capacity)/rate;
  // Exactly 80% is ineligible. The actual action is checked again by
  // redeemable() after spending, including when a refill intervenes.
  // At exact depletion the credit has already expired. Only a strictly
  // later deadline lets us drain the full balance before redeeming.
  if(close<=opening+EPS || close>time+a.balance/rate+EPS)return null;
  return close-Math.min(1/1440,(close-opening)/2);
}

function rollout(input,rate,horizon,policy,first=null,trace=false,startClocks=false,budget=null,planned=null) {
  const accounts=clone(input), points=[], steps=[];
  const focus=first?.followCredits ? accounts.find(a=>a.id===first.id) : null;
  const joint=policy.startsWith('joint-');
  let job=null;
  let time=0,redemptions=0,waste=0,firstAction=null;
  let redeemAt=planned?.day??null,redeemer=planned?accounts.find(a=>a.id===planned.id):null;
  const nextJob=()=>jointDeadlines(accounts,time,rate,policy.endsWith('window'),policy.startsWith('joint-chain-'));
  const record=()=>{if(trace) points.push({day:time,value:accounts.reduce((s,a)=>s+a.balance+a.capacity*a.resets.length,0)});};
  record();
  for(let iteration=0;iteration<10000 && time<horizon-EPS;iteration++) {
    if(budget?.expired()) return {days:null,recovery:null,redemptions,waste,first:firstAction,points,steps};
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
    let coordinated=null;
    if(joint) {
      // Retain the planned time through unrelated events. Rechecking a
      // shrinking interval each tick could postpone redemption indefinitely.
      if(!job || !usable(job.a,time) || job.close<=time+EPS)
        job=nextJob();
      coordinated=job && choices.find(c=>c.a===job.a && c.action===(job.at<=time+EPS?'redeem':'use'));
    }
    // A short real piece of work can start a full allowance's clock before
    // returning to balances with earlier deadlines. This is an additional
    // candidate policy, never a rule overriding the original schedules.
    if(startClocks && renewalPolicy(policy)) {
      // A reset will replace a credited account's clock. In this candidate,
      // start the other clocks first and let the credit deadlines order work.
      const start = c => c.action==='use' && !!c.a.pendingWindow && !c.a.resets.length;
      choices.sort((a,b)=>Number(start(b))-Number(start(a)));
    } else if(startClocks) choices.sort((a,b)=>Number(b.action==='use'&&b.a.pendingWindow)-Number(a.action==='use'&&a.a.pendingWindow));
    const scheduled=redeemAt!==null && time>=redeemAt-EPS;
    // Compare doing the work on one credited account through its deadlines.
    // Other accounts still refill and expire normally. A switch at an
    // unrelated event must not cancel a planned redemption on this path.
    const focused=focus?.resets.length && (choices.find(c=>c.a===focus && c.action==='use') ||
      choices.find(c=>c.a===focus && c.action==='redeem'));
    const chosen=iteration===0 && first ? choices.find(c=>c.id===first.id && c.action===first.action) :
      coordinated || (scheduled && choices.find(c=>c.action==='redeem' && c.a===redeemer)) || focused || choices[0];
    if(!chosen) {
      const recovery=Math.min(Infinity,...accounts.map(a=>a.balance>EPS?a.availableAt:unlock(a)).filter(t=>t>time+EPS));
      return {days:time,recovery:finite(recovery)?recovery:null,redemptions,waste,first:firstAction,points,steps};
    }
    const a=chosen.a, action={id:a.id,action:chosen.action,day:time};
    firstAction??=action;
    if(chosen.action==='redeem') {
      action.displaced=a.balance<a.capacity-EPS?a.next:null;
      action.previousBalance=a.balance;
      action.resetExpiresAt=a.resets[0];
      a.resets.shift(); redemptions++;
      if(a.balance<a.capacity-EPS) {waste+=a.balance;a.balance=a.capacity;a.pendingWindow=true;a.next=Infinity;}
      a.availableAt=time;a.shortEligibleUntil=0;
    }
    // Normally reconsider other balances immediately. The renewal candidate
    // starts the newly restored clock with actual work on that account.
    let spending=a;
    if(joint && chosen.action==='redeem') {
      // The next account can start qualifying immediately. Its work must
      // not start the clock on the account that just redeemed.
      job=nextJob();
      // Multiple credits can need immediate redemption. A zero-duration
      // reset is legal and must not anchor a clock or consume any balance.
      if(job && job.at<=time+EPS && redeemable(job.a,time)) {
        if(trace)steps.push({...action,spendingId:a.id,until:time,nextRefill:a.next});
        record();
        continue;
      }
      spending=job?.a || actions(accounts,time,rate,'preserve').find(c=>c.action==='use')?.a || a;
    } else if(chosen.action==='redeem' && !renewalPolicy(policy) && !(a===focus && a.resets.length)) {
      spending=actions(accounts,time,rate,'preserve').find(c=>c.action==='use')?.a || a;
    }
    const startingClock=startClocks && spending.pendingWindow;
    if(spending.pendingWindow) {spending.next=time+7;spending.pendingWindow=false;}
    if(startingClock && action.action==='use')action.startClock=true;
    const events=accounts.flatMap(b=>[b.next,b.availableAt,b.useDeadline??Infinity,...(policy==='none'?[]:b.resets)]);
    if(job)events.push(job.at);
    if(policy==='window' || policy==='weekly' || policy==='successive') {
      // Keep the chosen instant across intermediate events. Recomputing the
      // midpoint on every step would push the decision past its deadline.
      // A switch interrupts the assumed spending. Recompute for the new
      // account and never apply another account's target time to its credit.
      if(redeemAt===null || scheduled || chosen.action==='redeem' || redeemer!==spending) {
        redeemer=spending;
        const short=policy==='window' || (policy==='successive' && redemptions===0);
        redeemAt=redemptionPoint(spending,time,rate,short);
      }
    } else if(scheduled)redeemAt=null;
    if(redeemAt!==null)events.push(redeemAt);
    if(policy==='expiry'||policy==='rescue'||policy==='last-chance') for(const b of accounts) if(b!==spending) events.push(expiryScore(b,time,rate));
    // Reconsider before expiration even while another account still has balance.
    // Also stop shortly below the manual-redemption threshold, rather than
    // jumping over the only interval in which an expiring reset can be used.
    if(policy==='rescue'||policy==='last-chance') {
      const lead=policy==='rescue'?1/24:5/1440;
      for(const b of accounts) events.push(...b.resets.map(expiry=>expiry-lead));
      if(spending.resets.length && spending.balance>=.8*spending.capacity-EPS)
        events.push(time+(spending.balance-.8*spending.capacity)/rate+1/1440);
    }
    const next=Math.min(horizon,...events.filter(t=>t>time+EPS));
    const duration=Math.min(spending.balance/rate,next-time,startingClock?1/1440:Infinity);
    if(!(duration>EPS)) return {days:null,recovery:null,redemptions,waste,first:firstAction,points,steps};
    if(trace) steps.push({...action,spendingId:spending.id,until:time+duration,nextRefill:a.next});
    record();spending.balance=Math.max(0,spending.balance-duration*rate);time+=duration;record();
  }
  return {days:time>=horizon-EPS?horizon:null,recovery:null,redemptions,waste,first:firstAction,points,steps};
}

// Compare reset subsets as well as schedules. Within the complete inventory
// search, adding an optional reset preserves every prior candidate. Large
// inventories use a disclosed bounded search, never a claim of optimality.
function inventories(models) {
  const credits=models.flatMap((a,index)=>a.resets.map((expiry,slot)=>({index,slot,expiry})));
  if(credits.length<=8 && (models.length<=12 || !credits.length)) {
    return {limited:false,variants:Array.from({length:2**credits.length},(_,mask)=>models.map((a,index)=>({...a,
      resets:credits.filter((c,i)=>c.index===index&&(mask&2**i)).map(c=>c.expiry)})))};
  }
  const variants=[models,models.map(a=>({...a,resets:[]}))];
  // Keep complete per-account inventories, and alternatives ignoring each
  // account or individual credit. No tracking limit is imposed on account count.
  for(let i=0;i<models.length;i++) {
    variants.push(models.map((a,j)=>({...a,resets:i===j?[]:a.resets})));
    variants.push(models.map((a,j)=>({...a,resets:i===j?a.resets:[]})));
  }
  for(const c of credits.slice(0,64)) variants.push(models.map((a,i)=>({...a,resets:i===c.index?a.resets.filter((_,slot)=>slot!==c.slot):a.resets})));
  const limit=Math.max(4,Math.floor(256/Math.max(1,models.length)));
  return {limited:true,variants:variants.slice(0,limit)};
}
// This is an upper bound, never a forecast: allow every credit at full value
// and free refills on the earliest repeating clock, without expiry, discarded
// balances or restrictions. If a real trace reaches it, more search cannot help.
export function runwayUpperBound(models,rate,horizon=30) {
  if(!(rate>0)||!finite(rate)||!finite(horizon)||horizon<0)return horizon;
  let bound=horizon;
  for(let iteration=0;iteration<128;iteration++) {
    const supply=models.reduce((sum,a)=>{
      const earliest=Math.min(a.next,a.pendingWindow||a.resets.length?7:Infinity);
      return sum+a.balance+a.resets.length*a.capacity+
        Math.max(0,Math.ceil((bound-earliest+EPS)/7))*a.capacity;
    },0);
    if(!finite(supply)||supply<0)return horizon;
    const tighter=Math.min(bound,supply/rate);
    if(bound-tighter<=EPS)return bound;
    bound=tighter;
  }
  return bound;
}
// All strategies report the pre-redemption balance and displaced weekly
// refill. Derive the last eligible instant on the winning path, including
// zero-duration redemptions and continuations from the lookahead searches.
function markDeadlines(models,result) {
  if(!result.redemptions)return;
  const byId=new Map(models.map(a=>[a.id,a])), redeemed=new Set();
  result.steps=result.steps.map(step=>{
    if(step.action!=='redeem')return step;
    const a=byId.get(step.id);
    const weekly=step.previousBalance<.8*a.capacity-EPS ? step.displaced??Infinity : 0;
    // A covered short block can also qualify until it clears. The first
    // manual reset clears both sources of short-window eligibility.
    const short=redeemed.has(step.id)?0:Math.max(a.shortEligibleUntil??0,a.availableAt??0);
    redeemed.add(step.id);
    const deadline=Math.min(step.resetExpiresAt,Math.max(weekly,short));
    return {...step,redemptionDeadline:deadline,tightTiming:deadline-step.day<1/1440-EPS};
  });
  if(result.first?.action==='redeem')result.first={...result.first,tightTiming:result.steps[0].tightTiming};
}
const planCache=new Map(), searchCache=new Map();
export function planUsage(input,dailyRate,horizon=30,useResets=true,budget=null) {
  const roster=input.map((a,i)=>({...a,id:a.id??String(i),next:a.pendingWindow?Infinity:a.next,
    resets:useResets?[...a.resets].filter(e=>e>0).sort((a,b)=>a-b):[]})).sort((a,b)=>a.id.localeCompare(b.id));
  if(!(dailyRate>0) || !finite(dailyRate)) return {days:null,recovery:null,points:[],steps:[],redemptions:0,first:null};
  const key=JSON.stringify([roster,dailyRate,horizon],(_,v)=>v===Infinity?'Infinity':v);
  if(!budget && planCache.has(key)) return structuredClone(planCache.get(key));
  // A spent account without credits can only help at its next refill. Keep
  // every reachable refill (including exact depletion) and the first later
  // recovery, without changing search policies for unreachable accounts.
  const spent=a=>a.balance===0 && !a.resets.length;
  const ready=roster.filter(a=>!spent(a));
  const sole=ready.length===1?ready[0]:null;
  // While the weekly balance is zero, a shorter quota refreshing before
  // the weekly refill cannot unblock work or create a redemption choice.
  const waiting=roster.filter(spent).map(a=>({...a,
    availableAt:a.availableAt<=a.next?0:a.availableAt,
    shortEligibleUntil:a.shortEligibleUntil<=a.next?0:a.shortEligibleUntil,
    useDeadline:a.useDeadline<=a.next?Infinity:a.useDeadline
  })).sort((a,b)=>a.next-b.next);
  let recovery=Infinity;
  for(let i=0;ready.length && i<waiting.length;) {
    const bound=runwayUpperBound(ready,dailyRate,horizon);
    if(waiting[i].next>bound+EPS){
      for(;i<waiting.length;i++) recovery=Math.min(recovery,unlock(waiting[i]));
      break;
    }
    do {ready.push(waiting[i++]);} while(i<waiting.length && waiting[i].next<=bound+EPS);
  }
  const models=ready.length ? ready.sort((a,b)=>a.id.localeCompare(b.id)) : roster;
  const inventory=inventories(models);
  let best=budget?{variant:models,policy:'preserve',first:null,startClocks:false,result:rollout(models,dailyRate,horizon,'preserve')}:null;
  let budgetLimited=false;const scores=new Map(),rolloutBudget=budget?.slice(Math.min(1000,budget.remaining()*.2));
  const better=(a,b)=>{
    if(!b)return true;
    const gain=(a.days??-1)-(b.days??-1);
    if(Math.abs(gain)>EPS)return gain>0;
    return a.redemptions<b.redemptions || (a.redemptions===b.redemptions && a.waste<b.waste-EPS);
  };
  candidates: for(const variant of inventory.variants) {
    const policies=variant.some(a=>a.resets.length)?['preserve','expiry','deadline','rescue','last-chance']:['none'];
    if(variant.length===1)policies.push(...timingPolicies(variant[0]));
    for(const policy of policies) {
      const all=actions(variant,0,dailyRate,policy);
      const limit=Math.max(1,Math.min(16,Math.floor(128/Math.max(1,models.length))));
      const starts=[null,...all.slice(1,limit).map(c=>({id:c.id,action:c.action}))];
      for(const startClocks of [false,true]) for(const first of starts) {
        if(rolloutBudget?.expired()){budgetLimited=true;break candidates;}
        const result=rollout(variant,dailyRate,horizon,policy,first,false,startClocks,rolloutBudget);
        if(result.days!==null)scores.set(variant,Math.max(scores.get(variant)??-1,result.days));
        if(better(result,best?.result)) best={variant,policy,first,result,startClocks};
      }
    }
  }
  let result={...rollout(best.variant,dailyRate,horizon,best.policy,best.first,true,best.startClocks),strategy:best.policy,
    limitedSearch:inventory.limited,ignoredResets:models.reduce((s,a)=>s+a.resets.length,0)-best.variant.reduce((s,a)=>s+a.resets.length,0)};
  const ceiling=runwayUpperBound(models,dailyRate,horizon);
  // Keep these candidates separate from the search bounds and ordering.
  // A longer early rollout must not prune previous lower-waste alternatives.
  let alternative=null;
  if(models.some(a=>a.resets.length >= (models.length===1?2:1))) {
    // Finish the existing renewal choices before trying precise deadlines.
    // A variant may omit some credits but always retains all the accounts.
    alternatives: for(const timed of [false,true]) for(const variant of inventory.variants) {
      if(!variant.some(a=>a.resets.length))continue;
      const starts=models.length>1 ? alternativeStarts(variant,dailyRate,timed) : [];
      for(const {policy,first} of starts) {
        const projected=rollout(variant,dailyRate,horizon,policy,first,false,!timed,rolloutBudget);
        if(projected.days===null && rolloutBudget?.expired()){budgetLimited=true;break alternatives;}
        if(projected.days!==null && better(projected,alternative?.projected))
          alternative={variant,projected,policy,first,startClocks:!timed};
      }
      if(timed) {
        const modes=variant.some(a=>a.shortEligibleUntil>0) ? ['weekly','window'] : ['weekly'];
        const policies=[];
        if(variant.filter(a=>a.resets.length).length>1)policies.push(...modes.map(m=>'joint-'+m));
        if(variant.some(a=>a.resets.length>1))policies.push(...modes.map(m=>'joint-chain-'+m));
        for(const policy of policies) {
          const projected=rollout(variant,dailyRate,horizon,policy,null,false,false,rolloutBudget);
          if(projected.days===null && rolloutBudget?.expired()){budgetLimited=true;break alternatives;}
          if(projected.days!==null && better(projected,alternative?.projected))
            alternative={variant,projected,policy,first:null,startClocks:false};
        }
      }
    }
  }
  // Even one account can have several useful paths through the strict
  // weekly eligibility threshold. It gets the same lookahead with credits.
  if((models.length>1 || models[0]?.resets.length) && result.days<ceiling-EPS) {
    let limited=false,visited=0;
    // Each variant gets a deterministic budget based only on its own complexity.
    // Adding an optional credit therefore retains every earlier candidate,
    // including the improved future-decision candidates (not just rollouts).
    const variants=budget?inventory.variants.slice().sort((a,b)=>(scores.get(b)??-1)-(scores.get(a)??-1)||a.reduce((n,x)=>n+x.resets.length,0)-b.reduce((n,x)=>n+x.resets.length,0)):inventory.variants;
    for(const variant of variants) {
      if(budget?.expired()){budgetLimited=true;break;}
      const searchKey=JSON.stringify([variant,dailyRate,horizon],(_,v)=>v===Infinity?'Infinity':v);
      let search=budget?null:searchCache.get(searchKey);
      if(!search) {
        const creditCount=variant.reduce((sum,a)=>sum+a.resets.length,0);
        const complexity=2**Math.max(0,creditCount-3);
        const evaluate=(time,state,trace,allowClockStarts=false)=>{
          const remaining=variant.map((a,i)=>({...a,balance:state.b[i],next:state.next[i]-time,
            availableAt:Math.max(0,state.available[i]-time),shortEligibleUntil:Math.max(0,state.eligible[i]-time),
            useDeadline:(a.useDeadline??Infinity)-time,pendingWindow:state.pending[i],
            resets:a.resets.slice(state.index[i]).map(t=>t-time)}));
          let continuation=null,policy=null,clock=false;
          for(const startClocks of allowClockStarts?[false,true]:[false]) for(const candidate of creditCount?['preserve','expiry','rescue']:['none']) {
            const projected=rollout(remaining,dailyRate,horizon-time,candidate,null,false,startClocks,budget);
            if(better(projected,continuation)){continuation=projected;policy=candidate;clock=startClocks;}
          }
          return trace?rollout(remaining,dailyRate,horizon-time,policy,null,true,clock,budget):continuation;
        };
        const breadth=beamSchedule(variant,dailyRate,horizon,{width:models.length<=3?32:16,evaluate,stop:budget?.expired,
          maxStates:Math.max(2000,Math.floor((models.length<=3?60000:12000)/complexity))});
        search=breadth;
        const variantCeiling=runwayUpperBound(variant,dailyRate,horizon);
        if(!breadth.result || breadth.result.days<variantCeiling-EPS) {
          for(const order of ['account','renewal']) {
            const depth=searchSchedule(variant,dailyRate,horizon,{maxStates:Math.max(2000,Math.floor((order==='account'?(models.length<=2?150000:models.length===3?350000:12000):12000)/complexity)),maxMilliseconds:Infinity,order,stop:budget?.expired});
            search={limited:search.limited||depth.limited,visited:search.visited+depth.visited,
              result:depth.result&&(!search.result||better(depth.result,search.result))?depth.result:search.result};
            if(search.result?.days>=variantCeiling-EPS)break;
          }
        }
        if(!search.result || search.result.days<variantCeiling-EPS) {
          const clocks=beamSchedule(variant,dailyRate,horizon,{width:models.length<=2?32:16,startClocks:true,stop:budget?.expired,
            evaluate:(time,state,trace)=>evaluate(time,state,trace,true),
            maxStates:Math.max(1000,Math.floor((models.length<=2?12000:2000)/complexity))});
          search={limited:search.limited||clocks.limited,visited:search.visited+clocks.visited,
            result:clocks.result&&(!search.result||better(clocks.result,search.result))?clocks.result:search.result};
        }
        if(!search.result || search.result.days<variantCeiling-EPS) {
          const clocks=searchSchedule(variant,dailyRate,horizon,{startClocks:true,maxMilliseconds:Infinity,stop:budget?.expired,
            maxStates:Math.max(2000,Math.floor((models.length<=2?150000:2000)/complexity))});
          search={limited:search.limited||clocks.limited,visited:search.visited+clocks.visited,
            result:clocks.result&&(!search.result||better(clocks.result,search.result))?clocks.result:search.result};
        }
        if(!budget){if(searchCache.size>=128)searchCache.delete(searchCache.keys().next().value);searchCache.set(searchKey,search);}
      }
      limited ||= search.limited;visited+=search.visited;
      if(search.result && better(search.result,result)) result={...search.result,limitedSearch:inventory.limited,
        ignoredResets:models.reduce((s,a)=>s+a.resets.length,0)-variant.reduce((s,a)=>s+a.resets.length,0)};
      if(result.days>=ceiling-EPS)break;
    }
    result.limitedSearch ||= limited;result.searchLimited=limited;result.searchStates=visited;result.searchGridHours=6;
  }
  if(alternative && better(alternative.projected,result)) {
    const {variant,policy,first,startClocks}=alternative;
    result={...result,...rollout(variant,dailyRate,horizon,policy,first,true,startClocks),strategy:policy,
      ignoredResets:models.reduce((s,a,i)=>s+a.resets.length-variant[i].resets.length,0)};
  }
  // A threshold reached after several early credits is also a candidate
  // time for the original balance. Replay it from scratch, allowing earlier
  // credits to expire. Keep the same runway with fewer resets when possible.
  if(sole?.resets.length && usable(sole,0)) {
    const tryHold=day=>{
      if(!(day>EPS && day<sole.next-EPS && day<=sole.balance/dailyRate+EPS))return;
      const held=rollout(models,dailyRate,horizon,'preserve',null,true,false,null,{id:sole.id,day});
      if(better(held,result))result={...result,...held,strategy:'preserve',ignoredResets:0};
    };
    // The starting balance may reach an intermediate redemption even
    // when the very last one requires another full allowance.
    if(result.redemptions>1) {
      const resets=result.steps.filter(s=>s.action==='redeem');
      for(let i=resets.length-1;i>0;i--) {
        if(budget?.expired()){budgetLimited=true;break;}
        tryHold(resets[i].day);
      }
    }
    // After redeeming at t, the first full balance lasts until t + supply.
    // Every peer we can reach extends that supply. Keep the largest delay
    // required so far: a later handoff must still reach all earlier ones.
    // These times are candidates only. Replay against real weekly events,
    // restrictions and expiry before accepting any change to the plan.
    let supply=sole.capacity/dailyRate, at=0, tried=0;
    const returning=models.filter(spent).sort((a,b)=>unlock(a)-unlock(b));
    for(const peer of returning) {
      const refill=unlock(peer);
      if(refill>=horizon)break;
      at=Math.max(at,refill-supply);
      supply+=peer.capacity/dailyRate;
      if(refill<=result.days+EPS || at<=tried+EPS)continue;
      if(at>=sole.next-EPS || at>sole.balance/dailyRate+EPS)break;
      if(budget?.expired()){budgetLimited=true;break;}
      tried=at;
      const expiry=sole.resets.find(t=>t>at+EPS);
      if(expiry===undefined)break;
      // Keep the immediate option for a credit already in its last minute.
      if(expiry>1/1440+EPS || !redeemable(sole,0))tryHold(at);
    }
  }
  if(result.days<horizon-EPS && recovery<(result.recovery??Infinity))result.recovery=recovery;
  result.budgetLimited=!!budget && (budgetLimited || budget.expired());
  result.limitedSearch ||= result.budgetLimited;
  markDeadlines(models,result);
  // Keep the assumption visible rather than presenting a one-minute modeled
  // work interval as an exact request cost or promising a free activation.
  if(result.steps.some(step=>step.startClock))result.clockStartMinutes=1;
  if(result.first && result.steps[0]?.startClock)result.first={...result.first,startClock:true};
  if(!budget){if(planCache.size>=16)planCache.delete(planCache.keys().next().value);planCache.set(key,result);}return structuredClone(result);
}

// Before a pace is known, retain usable balances and nearby free refills. Never
// claim that an expiring reset is worth redeeming without evaluating demand.
export function fallbackOrder(entries) {
  return entries.filter(e=>e.usable||(e.redeemable&&e.quotas.some(q=>q.remaining===0))).sort((a,b)=>{
    const group=e=>e.usable?0:1;
    const next=e=>Math.min(Infinity,...e.quotas.filter(q=>!(weeklyQuota(q)&&q.remaining===100&&q.windowState!=='anchored')).filter(q=>e.usable?q.remaining>0:weeklyQuota(q)).map(q=>q.resetsAt??Infinity));
    return group(a)-group(b) || compareNumber(a.usable?next(a):-next(a),b.usable?next(b):-next(b)) ||
      compareNumber(a.resets[0]?.expiresAt??Infinity,b.resets[0]?.expiresAt??Infinity) || a.account.id.localeCompare(b.account.id);
  });
}
