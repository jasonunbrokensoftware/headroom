import assert from 'node:assert/strict';

// A second implementation of the accounting rules, not a planner. Replay a
// proposed schedule without importing production helpers. It checks feasibility,
// strict redemption deadlines, conservation, and displaced refill dates.
export function verifySchedule(initial,rate,result) {
  const accounts=structuredClone(initial).map(a=>({...a,pending:!!a.pendingWindow,next:a.pendingWindow?Infinity:a.next,resets:[...a.resets].sort((a,b)=>a-b)}));
  const eps=1e-6;let time=0,redemptions=0,gained=0,consumed=0;
  const initialBalance=accounts.reduce((s,a)=>s+a.balance,0);
  for(const step of result.steps) {
    assert.ok(Math.abs(time-step.day)<eps,'uninterrupted schedule has a time gap');
    for(const a of accounts) {
      a.resets=a.resets.filter(expiry=>expiry>time+1e-8);
      if(a.next<=time+1e-8){gained+=a.capacity-a.balance;a.balance=a.capacity;a.next=Infinity;a.pending=true;}
    }
    const target=accounts.find(a=>a.id===step.id);
    assert.ok(target,'unknown action account');
    if(step.action==='redeem') {
      assert.ok(target.resets.length,'redemption needs an unexpired reset');
      assert.ok(target.resetAllowed!==false,'reset cannot restore this quota');
      assert.ok(target.balance/target.capacity<.8 || (target.shortEligibleUntil??0)>time || (target.availableAt>time && target.resetClearsBlock),'manual redemption needs a covered allowance below 80%');
      assert.ok(target.availableAt<=time+eps || target.resetClearsBlock,'reset cannot remove an uncovered restriction');
      if(target.balance<target.capacity-eps){gained+=target.capacity-target.balance;target.balance=target.capacity;target.next=Infinity;target.pending=true;}
      target.resets.shift();target.availableAt=time;target.shortEligibleUntil=0;redemptions++;
    }else assert.equal(step.action,'use');
    const spending=accounts.find(a=>a.id===step.spendingId);
    assert.ok(spending && spending.availableAt<=time+eps,'spending account is blocked');
    if(step.until>time && spending.pending){spending.next=time+7;spending.pending=false;}
    assert.ok(step.until>time || step.until===time && step.action==='redeem','only redemption may take zero time');
    for(const a of accounts)assert.ok(!(a.next>time+eps && a.next<step.until-eps),'a scheduled refill was skipped');
    const debit=(step.until-time)*rate;
    assert.ok(debit<=spending.balance+eps,'cannot spend allowance not present');
    spending.balance-=debit;consumed+=debit;time=step.until;
  }
  assert.ok(Math.abs(time-result.days)<eps,'reported runway differs from executed schedule');
  assert.equal(redemptions,result.redemptions);
  assert.ok(Math.abs(initialBalance+gained-consumed-accounts.reduce((s,a)=>s+a.balance,0))<eps,'allowance is not conserved');
  return true;
}
