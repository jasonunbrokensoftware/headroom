import {caseWorkers} from './case-workers.mjs';
const checkCase=await caseWorkers(import.meta.url);
import assert from 'node:assert/strict';
import {planUsage,prepareUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';
const now=Date.parse('2026-12-11T18:00:00Z'), DAY=86400;
const model=(id,balance,next,resets=[])=>({id,capacity:1,balance,next,resets,availableAt:0});
const account=m=>({id:m.id,email:m.id+'@example.com',workspace:'Personal',workspaceId:m.id,plan:'prolite',signedIn:true,updatedAt:new Date(now).toISOString(),error:null,
  usage:{ordinaryUsageAllowed:m.balance>0,quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',remaining:m.balance*100,resetsAt:now/1000+m.next*DAY}],resetCount:m.resets.length,
    resets:m.resets.map((d,i)=>({id:m.id+i,resetType:'codexRateLimits',expiresAt:Number.isFinite(d)?now/1000+d*DAY:null}))}});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const near=[model('a',0,2/24,[.5/24]),model('b',1,1)];
const original=structuredClone(near), plan=planUsage(near,.5);
close(plan.days,5); assert.equal(plan.first.id,'b');assert.equal(plan.first.action,'use');assert.equal(plan.redemptions,0);
assert.deepEqual(near,original,'Planning does not mutate live data');
close(plan.days,planUsage(near,.5,30,false).days);
const accounts=near.map(account), histories=accounts.map(a=>({accountId:a.id,observedDays:[{date:'2026-12-11',plan:'prolite',consumedPercent:6.25,coveredSeconds:21600}]}));
const forecast=forecastUsage(accounts,histories,now);
close(forecast.rate,.5);close(forecast.days,5);
assert.equal(recommendUsage(accounts,now,forecast.rate,forecast).next.id,forecast.first.id);
assert.equal(recommendUsage(accounts,now,forecast.rate).next.id,forecast.first.id);
console.log('PASS reported four-versus-five-day regression and forecast/recommendation agreement');

const empty=[model('a',0,2/24,[5]),model('b',0,6,[6])];
const needed=planUsage(empty,.5);
assert.equal(needed.first.id,'b');assert.equal(needed.first.action,'redeem');close(needed.days,6);
assert.equal(needed.steps[0].displaced,6);assert.equal(needed.steps[0].nextRefill,7);
const shifted=planUsage([model('a',.1,.5,[.4])],1);
close(shifted.days,1.1);close(shifted.steps.find(s=>s.action==='redeem').nextRefill,7.1);
assert.equal(shifted.redemptions,1,'The old day-0.5 refill is canceled, not counted again');
console.log('PASS choosing which refill to displace and canceling the original date');

const rescue=planUsage([model('a',0,6,[.01]),model('b',.1,6)],1);
close(rescue.days,1.1);assert.equal(rescue.first.action,'redeem');
assert.equal(rescue.steps[0].spendingId,'b','Redeeming does not require wasting an earlier expiring balance');
assert.equal(rescue.steps[0].nextRefill,Infinity,'An unused reset has no invented running weekly clock');
close(rescue.steps.find(s=>s.spendingId==='a').nextRefill,7.1);
assert.equal(planUsage([model('a',.1,6,[.05])],1).redemptions,1,'A useful partial reset can extend uninterrupted usage');
console.log('PASS beneficial expiring reset and first-use anchoring');

let plus=account(model('short',1,2,[1]));plus.plan='plus';plus.usage.ordinaryUsageAllowed=false;
plus.usage.quotas.push({bucketId:'codex',window:'5 hours',windowMinutes:300,remaining:0,resetsAt:now/1000+3600});
let prepared=prepareUsage([plus],now), shortPlan=planUsage(prepared.entries.map(e=>e.model),1);
assert.equal(shortPlan.first.action,'redeem');assert.equal(shortPlan.steps[0].displaced,null);
assert.equal(shortPlan.steps[0].nextRefill,2,'Weekly 100% is untouched by a short-window-only reset');
plus.plan='pro';prepared=prepareUsage([plus],now);shortPlan=planUsage(prepared.entries.map(e=>e.model),1);
assert.equal(shortPlan.days,0,'Pro weekly reset cannot unblock a short-window limit');
assert.equal(recommendUsage([plus],now,1).next,null);
console.log('PASS plan-specific scope and already-full weekly exception');

// Optional reset inventory must never shorten the selected forecast. Fixed seed
// exercises different capacities, short blocks, expirations, and refill dates.
let seed=731; const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
for(let i=0;i<100;i++) {
  const input=Array.from({length:1+Math.floor(random()*5)},(_,j)=>({...model(String(j),random(),.05+random()*6,
    Array.from({length:Math.floor(random()*3)},()=>.01+random()*10)),capacity:1+Math.floor(random()*3)}));
  const rate=.2+random()*4; if(!checkCase(i))continue;
  const p=planUsage(input,rate), without=planUsage(input,rate,30,false);
  assert.ok(p.days+1e-7>=without.days,`Optional resets reduced runway in case ${i}`);
  const reverse=planUsage([...input].reverse(),rate);
  close(reverse.days,p.days);assert.deepEqual(reverse.first,p.first,'Order must not depend on input enumeration');
  const raw=input.map(account), normalized=prepareUsage(raw,now).entries.map(e=>e.model);
  const f=planUsage(normalized,rate), r=recommendUsage(raw,now,rate);
  assert.equal(r.next?.id??null,f.first?.id??null);assert.equal(r.next?.action??null,f.first?.action??null);
}
console.log('PASS assigned seeded monotonicity, identity-order, and shared-first-action cases (25 of 100)');
