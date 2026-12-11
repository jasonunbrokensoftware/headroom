import {caseWorkers} from './case-workers.mjs';
const checkCase=await caseWorkers(import.meta.url);
import assert from 'node:assert/strict';
import {verifySchedule} from './audit-schedule-verifier.mjs';
import {planUsage,prepareUsage,fullResets} from '../src/Headroom/wwwroot/usage-strategy.js';
import {forecastUsage,measurePace} from '../src/Headroom/wwwroot/usage-history.js';
import {summarizeUsage,isFresh} from '../src/Headroom/wwwroot/usage-totals.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';
const now=Date.parse('2026-12-11T20:00:00Z'), DAY=86400;
const model=(id,balance,next,resets=[])=>({id,capacity:1,balance,next,resets,availableAt:0});
const account=m=>({id:m.id,email:m.id+'@example.com',workspace:'Personal',workspaceId:m.id,plan:'prolite',signedIn:true,updatedAt:new Date(now).toISOString(),error:null,
  usage:{ordinaryUsageAllowed:m.balance>0,quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,remaining:m.balance*100,resetsAt:now/1000+m.next*DAY}],resetCount:m.resets.length,
    resets:m.resets.map((d,i)=>({id:m.id+i,resetType:'codexRateLimits',expiresAt:Number.isFinite(d)?now/1000+d*DAY:null}))}});
let failures=0,passes=0;
function check(name,fn) {try {fn();passes++;console.log('PASS '+name);}catch(e){failures++;console.log('FAIL '+name+'\n  '+e.message);}}
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-7,`actual ${actual}; expected ${expected}`);

// Independent, exhaustive finite-grid oracle. No production scheduling helpers.
// Time is in hours; consumption is one integer unit per hour. At each hour it
// enumerates every legal redemption and spending choice. This is exact on this
// grid, and only a FEASIBLE LOWER BOUND for the continuous production problem.
export function gridOracle(initial,horizon=48,allowPartial=true) {
  const memo=new Map();
  const search=(t,raw)=>{
    if(t>=horizon)return horizon;
    const state=raw.map(a=>({...a,resets:a.resets.filter(e=>e>t)}));
    for(const a of state)if(a.next!==null && a.next<=t){a.balance=a.capacity;a.next=null;}
    const key=t+JSON.stringify(state);if(memo.has(key))return memo.get(key);
    let best=t;
    for(let i=0;i<state.length;i++) {
      const a=state[i];
      if(a.balance>=1){const next=structuredClone(state);if(next[i].next===null)next[i].next=t+168;next[i].balance--;best=Math.max(best,search(t+1,next));}
      if(a.resets.length && (allowPartial?a.balance/a.capacity<.8:a.balance===0)) {
        const next=structuredClone(state);next[i].resets.shift();next[i].balance=a.capacity;next[i].next=null;best=Math.max(best,search(t,next));
      }
    }
    memo.set(key,best);return best;
  };
  return {hours:search(0,initial),states:memo.size};
}
check('A1: do not lose an expiring reset solely because balance is not exhausted',()=>{
  const input=[{capacity:10,balance:1,next:144,resets:[1]}];
  const bound=gridOracle(input,24);
  const actual=planUsage(input.map((a,i)=>({...a,id:String(i),next:a.next/24,resets:a.resets.map(e=>e/24),availableAt:0})),24,1).days*24;
  assert.ok(actual>=bound.hours-1e-7,`planner ${actual} hours; independently feasible ${bound.hours} hours by redeeming below 80% before expiry`);
});
check('A2: reset rescue is reconsidered before expiration, not only at the next depletion',()=>{
  const input=[model('a',.2,6,[.3]),model('b',1,6)];
  const p=planUsage(input,1);
  assert.ok(p.days>=2.2-1e-7,`planner ${p.days} days; spend A for 0.2 days, redeem before 0.3, then spend B and A: 2.2 days`);
});
check('A3: pooled pace does not combine disjoint observation periods',()=>{
  const aa=[account(model('a',.5,6)),account(model('b',.5,6))];
  // Only A was monitored yesterday, only B today. Each used one allowance in
  // six hours. No evidence says both consumption rates were simultaneous.
  const hh=[{accountId:'a',observedDays:[{date:'2026-12-10',plan:'prolite',consumedPercent:100,coveredSeconds:21600}]},
    {accountId:'b',observedDays:[{date:'2026-12-11',plan:'prolite',consumedPercent:100,coveredSeconds:21600}]}];
  const f=forecastUsage(aa,hh,now);
  assert.ok(f.rate===null || f.early,`pooled rate ${f.rate}/day is presented as measured without shared observation time`);
});
check('A4: future observations cannot qualify as learned pace',()=>{
  const p=measurePace(account(model('a',.5,6)),{observedDays:[{date:'2027-12-01',plan:'prolite',consumedPercent:100,coveredSeconds:86400}]},now);
  assert.notEqual(p.method,'observed','future history was accepted as learned evidence');
});
check('A5: a clock rollback must not make old readings fresh indefinitely',()=>{
  const a=account(model('a',.5,6));a.updatedAt=new Date(now+86400000).toISOString();
  assert.equal(isFresh(a,now),false,'a reading dated tomorrow is accepted as current');
});
check('A6: totals and scheduling must agree about an unidentified reset',()=>{
  const a=account(model('a',.5,6,[2]));delete a.usage.resets[0].id;
  const total=summarizeUsage([a],now), normalized=prepareUsage([a],now);
  assert.equal(total.valuedResets,normalized.entries[0].resets.length,`totals values ${total.valuedResets}; planner verifies ${normalized.entries[0].resets.length}`);
});
check('A7: recommendation explanation must describe the winning schedule',()=>{
  const aa=[account(model('a',.1,6,[.05]))],r=recommendUsage(aa,now,1),p=planUsage(prepareUsage(aa,now).entries.map(e=>e.model),1);
  assert.ok(!(r.next.atRisk && p.redemptions===0),`UI says start now for expiring reset; the chosen plan redeems ${p.redemptions}`);
});
check('A8: fallback does not suggest a speculative reset when weekly balance is unknown',()=>{
  const a=account(model('a',0,6,[2]));a.usage.quotas[0].remaining=null;
  assert.equal(recommendUsage([a],now).next,null);
});
check('C1: displaced reset is not counted a second time',()=>{close(planUsage([model('a',.1,.5,[.4])],1).days,1.1);});
check('C2: a near free refill can be worth more than saving a banked reset',()=>{
 const p=planUsage([model('a',0,2/24,[.5/24]),model('b',1,1)],.5);close(p.days,5);assert.equal(p.redemptions,0);
});
check('C3: learned pace remains after reset',()=>{
 const a=account(model('a',1,7)), h={observedDays:[{date:'2026-12-10',plan:'prolite',consumedPercent:30,coveredSeconds:86400}]};close(measurePace(a,h,now).rate,.3);
});
check('C4: explicit expiry and duplicate IDs do not create extra usable resets',()=>{
 const usage={resetCount:2,resets:[{id:'a',resetType:'codexRateLimits',expiresAt:now/1000-1},{id:'b',resetType:'codexRateLimits',expiresAt:null},{id:'b',resetType:'codexRateLimits',expiresAt:null}]};
 assert.equal(fullResets(usage,now/1000).resets.length,1);
});
check('A9: an additional optional reset must not worsen the recommendation search',()=>{
 const input=[{id:'a',capacity:2,balance:.3,next:4.4,resets:[9.2],availableAt:0},{id:'b',capacity:5,balance:.9,next:1.3,resets:[3.6],availableAt:0},{id:'c',capacity:1,balance:.5,next:3.1,resets:[],availableAt:0}];
 const before=planUsage(input,2.2), extra=structuredClone(input);extra[2].resets=[2.5];
 // Independent replay proves the original schedule is still legal with the
 // extra reset simply ignored. No optimum assumption is needed for this check.
 verifySchedule(extra,2.2,before);
 const after=planUsage(extra,2.2);
 assert.ok(after.days>=before.days-1e-7,`extra reset lowers forecast from ${before.days} to ${after.days} days, although the old plan remains feasible`);
});
check('C6: assigned seeded schedules conserve allowance and are feasible (50 of 200)',()=>{
 let seed=411;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
 for(let i=0;i<200;i++) {
  const input=Array.from({length:1+Math.floor(rand()*4)},(_,j)=>({id:String(j),capacity:[1,2,5][Math.floor(rand()*3)],balance:rand(),next:.05+rand()*6,resets:Array.from({length:Math.floor(rand()*3)},()=>.01+rand()*12),availableAt:0}));
  const rate=.2+rand()*4;if(!checkCase(i))continue;const result=planUsage(input,rate);assert.notEqual(result.days,null,'planner must return a usable result for this valid fixture');verifySchedule(input,rate,result);
 }
});
check('A10: unknown service permission cannot certify an account as usable',()=>{
 const a=account(model('a',.5,6));a.usage.ordinaryUsageAllowed=null;
 // The current app-server schema explicitly calls null unavailable and forbids
 // inferring recovery from percentages/reset times. A UI may show inventory,
 // but cannot label this a confirmed usable account after a restriction.
 assert.ok(!recommendUsage([a],now).next,'unknown permission is presented as confirmed usable allowance');
});
check('C7: independent oracle agrees with hand-derived controls and the 80% boundary',()=>{
 const single=(balance,next,resets=[])=>[{capacity:10,balance,next,resets}];
 assert.equal(gridOracle(single(10,144),24).hours,10);
 assert.equal(gridOracle(single(0,2),24).hours,0);
 assert.equal(gridOracle(single(2,2),24).hours,12);
 assert.equal(gridOracle(single(8,144,[1]),24).hours,8);
 assert.equal(gridOracle(single(8,144,[2]),24).hours,11);
 const input=[model('a',.5,6)],p=planUsage(input,1);verifySchedule(input,1,p);
 const bad=structuredClone(p);bad.steps[0].until=.6;bad.days=.6;
 assert.throws(()=>verifySchedule(input,1,bad),/cannot spend allowance/,'verifier rejects fabricated consumption');
});
check('C8: a moving unused-window estimate is not interchangeable with an anchored date',()=>{
 const input=[model('a',1,7),model('b',.5,1)],firm=planUsage(input,.3);
 const pending=structuredClone(input);pending[0].pendingWindow=true;pending[0].next=Infinity;
 const unstarted=planUsage(pending,.3);
 assert.ok(firm.days>=11-1e-7,'retain the previously verified anchored lower bound');assert.ok(unstarted.days>=23/3-1e-7,'retain the previously verified pending lower bound');
 verifySchedule(input,.3,firm);verifySchedule(pending,.3,unstarted);
 assert.throws(()=>verifySchedule(pending,.3,firm),/(cannot spend allowance|a scheduled refill was skipped)/,'the fixed-date trace cannot be executed when the initial period has not started');
 console.log('MODEL CHECK: both schedules meet their independently verified lower bounds; an anchored trace is rejected for an unstarted clock');
});
let missed=0,total=0,largest=null;
for(const balance of [0,1,3,7,8,10])for(const refill of [2,8,20])for(const expiry of [1,4,12]) {
 const input=[{capacity:10,balance,next:refill,resets:[expiry]}], oracle=gridOracle(input,48);
 const p=planUsage([{...input[0],id:'a',next:refill/24,resets:[expiry/24],availableAt:0}],24,2);
 total++;
 if(p.days*24<oracle.hours-1e-7){missed++;const loss=oracle.hours-p.days*24;if(!largest||loss>largest.loss)largest={balance,refill,expiry,plannerHours:p.days*24,feasibleHours:oracle.hours,loss};}
}
check('A11: every independent hourly-grid benchmark is met or exceeded',()=>assert.equal(missed,0));
console.log(JSON.stringify({independentGrid:{cases:total,missedFeasibleSchedules:missed,largest},passes,failures}));
process.exitCode=failures?1:0;
