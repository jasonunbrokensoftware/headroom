import assert from 'node:assert/strict';
// Continuous independent ledger: no imported production normalization or action rules.
export function replay(models,steps,rate,end){
 const a=structuredClone(models), epsilon=1e-6;let time=0;
 for(const s of steps){
  assert.ok(Math.abs(s.day-time)<epsilon,'gap in consumption');
  for(const v of a){v.resets=v.resets.filter(x=>x>s.day);if(v.next<=s.day+epsilon){v.balance=v.capacity;v.next=Infinity;v.pendingWindow=true;}}
  const target=a.find(x=>x.id===s.id),work=a.find(x=>x.id===s.spendingId);assert.ok(target&&work);
  if(s.action==='redeem'){
   assert.notEqual(target.resetAllowed,false,'unsupported reset');assert.ok(target.resets.length,'no unexpired credit');
   assert.ok(target.balance<.8*target.capacity-1e-9 || target.availableAt>s.day+epsilon || (target.shortEligibleUntil??0)>s.day,'redemption threshold');
   assert.ok(target.availableAt<=s.day+epsilon||target.resetClearsBlock,'reset cannot clear block');
   target.resets.shift();if(target.balance<target.capacity-epsilon){target.balance=target.capacity;target.next=Infinity;target.pendingWindow=true;}
   target.availableAt=s.day;target.shortEligibleUntil=0;
  }else assert.equal(s.action,'use');
  assert.ok(work.availableAt<=s.day+epsilon,'work is blocked');
  if(s.until>s.day && work.pendingWindow){work.next=s.day+7;work.pendingWindow=false;}
  const duration=s.until-s.day;assert.ok(duration>0 || duration===0 && s.action==='redeem', 'only redemption may take zero time');assert.ok(duration*rate<=work.balance+epsilon,'overspending');
  assert.ok(a.every(x=>x.next>=s.until-epsilon),'crossed automatic refill without handling it');
  work.balance-=duration*rate;time=s.until;
 }
 assert.ok(Math.abs(time-end)<epsilon,'reported runway differs from trace');return true;
}
