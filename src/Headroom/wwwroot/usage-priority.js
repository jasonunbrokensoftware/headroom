import { DAY, prepareUsage, fallbackOrder, planUsage } from './usage-strategy.js';

// Explanations are projections of the selected schedule, not a second scheduler.
export function recommendUsage(accounts,nowMs,dailyRate=null,forecast=null) {
  const prepared=prepareUsage(accounts,nowMs), now=nowMs/1000;
  const result={status:'unavailable',next:null,order:[],excluded:[...prepared.excluded],warnings:[],
    pending:prepared.pending,measured:Number.isFinite(dailyRate)&&dailyRate>0,planned:false};
  if(result.pending) return {...result,status:'loading'};
  const entries=fallbackOrder(prepared.entries);
  for(const e of prepared.entries) {
    if(e.unknown) result.warnings.push({id:e.account.id,email:e.account.email,text:'Some reset details are unavailable and excluded.'});
    if(!e.usable&&!e.redeemable) result.excluded.push({id:e.account.id,email:e.account.email,reason:'Usage is limited. Wait for a confirmed refill or check Codex.'});
  }
  let plan=null;
  if(result.measured && prepared.entries.length && prepared.entries.every(e=>e.model) && !prepared.excluded.length) {
    plan=forecast?.first ? forecast : planUsage(prepared.entries.map(e=>e.model),dailyRate);
    result.planned=!!plan?.first;
  }
  if(plan?.limitedSearch) result.warnings.push({id:'search',text:'The strategy search reached its limit. This is the best strategy found, not a guaranteed optimum.'});
  for(const e of entries) {
    const {account,week,resets}=e;
    const action=plan?.first?.id===account.id?plan.first.action:e.usable?'use':'redeem';
    const nextWeekly=Number.isFinite(week?.resetsAt)?week.resetsAt:null;
    const scheduled=(plan?.steps||[]).filter(s=>s.id===account.id&&s.action==='redeem');
    const scheduledExpiry=scheduled.find(s=>Number.isFinite(s.resetExpiresAt));
    const firm=e.quotas.filter(q=>q.remaining>0 && !(q.windowMinutes===10080&&q.remaining===100&&q.windowState!=='anchored'));
    const refill=Math.min(action==='redeem'?(nextWeekly??Infinity):Infinity,...firm.map(q=>q.resetsAt??Infinity));
    const row={id:account.id,email:account.email||account.name,workspace:account.workspace,action,
      remaining:week?.remaining??null,nextWeekly,resetCount:resets.length,expiringCount:scheduled.length,
      kind:'available',deadline:null,startBy:null,atRisk:false,urgent:false,redeemAt:null};
    if(Number.isFinite(refill)) {row.kind='refill';row.deadline=refill;}
    if(action==='redeem') {
      // The first planned action and the alternatives may have different
      // deadlines. A later projected redemption is not an instruction now.
      const step=plan?.first?.id===account.id ? scheduled[0] : null;
      const expiry=step ? now+step.resetExpiresAt*DAY : resets[0]?.expiresAt;
      const cutoff=step && Number.isFinite(step.redemptionDeadline)
        ? now+step.redemptionDeadline*DAY : e.eligibleUntil;
      row.creditExpiresAt=Number.isFinite(expiry)?expiry:null;
      if(row.creditExpiresAt!=null && (cutoff==null || expiry<=cutoff)) {
        row.kind='expiry';row.deadline=expiry;
      }else if(cutoff!=null) {
        row.kind=week?.remaining<80 && cutoff===nextWeekly?'refill':'eligibility';
        row.deadline=cutoff;
      }
    }else if(scheduledExpiry) {
      if(now+scheduledExpiry.resetExpiresAt*DAY<refill){row.kind='expiry';row.deadline=now+scheduledExpiry.resetExpiresAt*DAY;}
      row.redeemAt=now+scheduledExpiry.day*DAY;
    }
    row.reason=action==='redeem'?'Redeem one full reset in Codex, then refresh Headroom before choosing where to work.':
      scheduled.length?'The forecast uses this balance and later redeems a reset on this account.':
      Number.isFinite(refill)?'This account has allowance available before its scheduled refill.':'This account has confirmed usable allowance.';
    if(plan?.first?.id===account.id && action==='use') {
      row.summary=scheduled.length?'Start here; the forecast plans a reset later.':
        Number.isFinite(refill)?'Use this allowance before its scheduled refill.':'Start using this available allowance.';
      row.reason=scheduled.length?'The forecast starts here and later redeems a reset, accounting for the automatic refill that redemption replaces.':
        'The forecast starts here. It does not need a banked reset on this account in the selected schedule.';
    }
    if(plan?.first?.id===account.id && action==='use' && plan.first.startClock) {
      row.startClock=true;row.nextWeekly=null;
      row.summary='Do a small task to start its weekly clock if needed, then refresh before switching accounts.';
      row.reason='The selected forecast starts this clock with a brief piece of work before reconsidering other balances. It models up to one minute at your estimated pace; actual request usage varies.';
    }
    row.instruction=row.reason;
    if(action==='redeem' && week?.remaining<100 && nextWeekly!==null)
      row.caution='Redeeming replaces the current weekly refill schedule. Refresh afterward for the date confirmed by Codex. Waiting is another option if you can pause work.';
    if(action==='redeem' && week?.remaining>0 && week.remaining<100)
      row.caution=(row.caution?row.caution+' ':'')+'The remaining weekly allowance is discarded when this reset restores it to full.';
    if(e.model?.uncertainWindow)
      row.caution=(row.caution?row.caution+' ':'')+(e.model.unknownWeeklyClock?'The weekly refill time is unknown. This scenario does not assume an automatic refill before the remaining balance runs out.':'The full allowance has no confirmed running weekly clock. Its forecast assumes the period starts with use.');
    result.order.push(row);
  }
  if(plan?.first) result.order.sort((a,b)=>Number(b.id===plan.first.id)-Number(a.id===plan.first.id));
  result.next=result.order[0]??null;
  result.status=result.next?'ready':'unavailable';
  return result;
}
