import assert from 'node:assert/strict';
import {verifySchedule} from './audit-schedule-verifier.mjs';
import {replay} from './fresh-audit/ledger.mjs';
import {planUsage, computationBudget} from '../src/Headroom/wwwroot/usage-strategy.js';

// Perturb the three-account case across the point where one more automatic
// refill can be reached. Construct a feasible schedule without planner helpers.
function witness(models, rate, reverse) {
  const m=structuredClone(models), steps=[];
  const halfHour=1/48;
  let t=0;
  function refill() {
    for(const a of m) if(a.next<=t+1e-9) {
      assert.ok(a.balance<1e-8);
      a.balance=a.capacity;
      a.next=Infinity;
    }
  }
  function use(i,stop=Infinity,reset=false) {
    refill();
    const a=m[i];
    if(reset) {
      assert.ok(a.balance<1e-8 && a.resets.shift()>t);
      a.balance=a.capacity;
      a.next=Infinity;
    }
    const end=Math.min(stop,t+a.balance/rate);
    while(t<end-1e-9) {
      refill();
      if(!Number.isFinite(a.next))a.next=t+7;
      const until=Math.min(end,...m.map(x=>x.next));
      steps.push({id:a.id,spendingId:a.id,day:t,until,action:reset?'redeem':'use'});
      reset=false;
      a.balance-=(until-t)*rate;
      t=until;
    }
  }
  // Empty the first two accounts, then give the uncredited account a
  // half hour of work after its first refill to start its new clock.
  use(reverse?1:0);
  use(reverse?0:1);
  use(2,models[1].next+halfHour);
  use(1,t+halfHour);
  use(2);
  for(const i of [0,2]) {
    use(i);
    use(i,t+halfHour,true);
  }
  // Activate each unused renewal, then use the earliest running balance.
  for(let i=0;i<50;i++) {
    refill();
    const waiting=m.findIndex(a=>a.next===Infinity && a.balance>1e-8);
    if(waiting>=0){use(waiting,t+halfHour);continue;}
    const active=m.filter(a=>a.balance>1e-8).sort((a,b)=>a.next-b.next);
    if(!active.length)return {days:t,redemptions:2,steps};
    use(m.indexOf(active[0]),Math.min(...m.map(a=>a.next)));
  }
  throw Error('unfinished reference schedule');
}

let missed=0;
for(let n=0;n<24;n++) {
  const shift=(n%8-4)*.025, rate=.71658+.001*(n-12);
  const input=[[2,1.82,4.43+shift,[11.49+shift]],[1,.97,4.438+shift,[]],[1,.99,6.99+Math.min(0,shift),[11.505+shift]]];
  const models=input.map(([capacity,balance,next,resets],i)=>({
    capacity,balance,next,resets,id:'case'+(3-i+n)%3,availableAt:0,pendingWindow:false,
    shortEligibleUntil:0,useDeadline:Infinity,resetAllowed:true,resetClearsBlock:true
  }));
  const minimum=witness(models,rate,n%2===0);
  // A deterministic clock limits the amount of search, independent of CPU speed.
  let ticks=0;
  const actual=planUsage(models,rate,30,true,computationBudget(1000,()=>ticks++/50));
  for(const p of [minimum,actual]){
    verifySchedule(models,rate,p);
    replay(models,p.steps,rate,p.days);
  }
  if(actual.days+1e-8<minimum.days){console.error('missed renewal',n,actual.days,minimum.days);missed++;}
}
assert.equal(missed,0);
console.log('PASS 24 three-account schedules with varied pace, clock alignment and account order');
