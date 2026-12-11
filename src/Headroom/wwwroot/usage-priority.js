import { DAY, prepareUsage, fallbackOrder, planUsage } from './usage-strategy.js';

// Presentation of the shared plan's first action. No independent scheduling rule.
export function recommendUsage(accounts,nowMs,dailyRate=null,forecast=null) {
  const prepared=prepareUsage(accounts,nowMs), now=nowMs/1000;
  const result={status:'unavailable',next:null,order:[],excluded:[...prepared.excluded],warnings:[],
    pending:prepared.pending,measured:Number.isFinite(dailyRate)&&dailyRate>0,planned:false};
  if(result.pending) return {...result,status:'loading'};
  const entries=fallbackOrder(prepared.entries);
  for(const e of prepared.entries) {
    if(e.unknown) result.warnings.push({id:e.account.id,email:e.account.email,text:'Some reset details are unavailable; they cannot be ranked safely.'});
    if(!e.usable&&!e.redeemable) result.excluded.push({id:e.account.id,email:e.account.email,reason:'Usage is limited. Wait for a refill or check the account in Codex.'});
  }
  let plan=null;
  if(result.measured && prepared.entries.length && prepared.entries.every(e=>e.model) && !prepared.excluded.length) {
    plan=forecast?.first ? forecast : planUsage(prepared.entries.map(e=>e.model),dailyRate);
    result.planned=true;
  }
  for(const e of entries) {
    const {account,week,resets,capacity}=e;
    const action=plan?.first?.id===account.id?plan.first.action:e.usable?'use':'redeem';
    const nextWeekly=Number.isFinite(week?.resetsAt)?week.resetsAt:null;
    const expiry=resets.find(r=>Number.isFinite(r.expiresAt)&&r.expiresAt<(nextWeekly??Infinity));
    const refill=Math.min(Infinity,...e.quotas.filter(q=>q.remaining>0).map(q=>q.resetsAt??Infinity));
    const row={id:account.id,email:account.email||account.name,workspace:account.workspace,action,
      remaining:week?.remaining??null,nextWeekly,resetCount:resets.length,expiringCount:0,
      kind:'available',deadline:null,startBy:null,atRisk:false,urgent:false};
    if(Number.isFinite(action==='use'?refill:nextWeekly)) {row.kind='refill';row.deadline=action==='use'?refill:nextWeekly;}
    if(expiry && (action==='redeem'||expiry.expiresAt<refill)) {
      row.kind='expiry';row.deadline=expiry.expiresAt;
      const expiring=resets.filter(r=>Number.isFinite(r.expiresAt)&&r.expiresAt<(nextWeekly??Infinity));
      row.expiringCount=expiring.length;
      if(result.measured && capacity && week) row.startBy=Math.min(...expiring.map((r,i)=>
        r.expiresAt-(Math.max(0,Math.min(100,week.remaining))/100+i)*capacity/dailyRate*DAY));
      row.atRisk=row.startBy!==null && row.startBy<=now;
    }
    row.reason=action==='redeem'?'Redeem one full reset in Codex, then refresh Headroom before choosing where to work.':
      row.kind==='expiry'?'Use this balance to make room for an expiring reset.':
      row.kind==='refill'?'Use the remaining allowance before its next refill.':'This account has usable allowance.';
    if(plan?.first?.id===account.id && action==='use') {
      row.summary='Preserves more usage at your current pace.';
      row.reason='This is the first action in the same schedule used by the forecast. It compares usable balances, expiring resets, and the automatic refills redemption would replace.';
    }
    row.instruction=row.reason;
    if(action==='redeem' && nextWeekly!==null && week.remaining<100)
      row.caution='Redeeming replaces this scheduled weekly refill with a new weekly period. The new date is confirmed by Codex after use. If you can pause, waiting preserves the scheduled refill.';
    if(action==='redeem' && week?.remaining>0 && week.remaining<100)
      row.caution=(row.caution?row.caution+' ':'')+'Other covered allowance is still unspent; redemption will replace that balance too.';
    if(row.atRisk) row.caution=(row.caution?row.caution+' ':'')+'There may not be enough time to spend every allowance before the reset expires. Saving a reset is not always the best use of capacity.';
    result.order.push(row);
  }
  // Future entries are current choices, not a fixed sequence. Reevaluate after changes.
  if(plan?.first) result.order.sort((a,b)=>Number(b.id===plan.first.id)-Number(a.id===plan.first.id));
  result.next=result.order[0]??null;
  result.status=result.next?'ready':'unavailable';
  return result;
}
