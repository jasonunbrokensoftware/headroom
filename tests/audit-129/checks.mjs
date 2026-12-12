import assert from 'node:assert/strict';
import {summarizeUsage,fullResets,uniqueAccounts} from '../../src/Headroom/wwwroot/usage-totals.js';
import {forecastUsage,commonPace,measurePace} from '../../src/Headroom/wwwroot/usage-history.js';
import {prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
import {account,aliasHistoryFixture,now,sec,DAY} from './fixtures.mjs';
let passed=0,failed=0;
function check(name,test){try{test();passed++;console.log('PASS '+name);}catch(error){failed++;console.log('FAIL '+name+': '+error.message);}}
check('I1 unknown-plan alias cannot duplicate a confirmed personal reset inventory',()=>{
 const a=account(),b=account('alias');for(const p of [a,b]){p.usage.resetCount=1;p.usage.resets=[{id:'r',resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+DAY}];}
 b.plan='unknown';b.usage.quotas[0].plan=null;b.updatedAt=new Date(now-1000).toISOString();
 const totals=summarizeUsage([a,b],now);assert.equal(totals.resetCount,1,'one reset is counted '+totals.resetCount+' times');
});
check('H1 a newer duplicate must not detach the same confirmed account from learned pace',()=>{
 const {accounts,histories}=aliasHistoryFixture();const baseline=forecastUsage([accounts[0]],histories,now),actual=forecastUsage(accounts,histories,now);
 assert.ok(Math.abs(actual.rate-baseline.rate)<1e-8,'rate changed from '+baseline.rate+' to '+actual.rate+' and runway from '+baseline.days+' to '+actual.days+' days');
});
check('H2 newest duplicate selection must not change retained pace as refresh order alternates',()=>{
 const {accounts,histories}=aliasHistoryFixture();const one=forecastUsage(accounts,histories,now);accounts[0].updatedAt=new Date(now+2000).toISOString();const two=forecastUsage(accounts,histories,now);
 assert.equal(one.rate,two.rate,'same resource and same balance alternate between '+one.rate+' and '+two.rate);
});
check('R1 duplicate refresh order cannot redirect Use next away from the established strategy',()=>{
 const {accounts,histories}=aliasHistoryFixture(),b=account('other');b.email='second@example.test';b.workspaceId=b.usage.accountId='other';b.historyIdentity='other';
 b.usage.quotas[0].remaining=20;b.usage.quotas[0].resetsAt=sec+6*DAY;b.usage.resetCount=1;b.usage.resets=[{id:'other-reset',resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+DAY/4}];
 const h=[...histories,{accountId:b.id,identity:'other',intervals:[{start:sec-7*3600,end:sec,plan:'prolite',consumedPercent:7/24*10}]}];
 const before=forecastUsage([accounts[0],b],h,now),after=forecastUsage([...accounts,b],h,now);
 const a=recommendUsage([accounts[0],b],now,before.rate,before),c=recommendUsage([...accounts,b],now,after.rate,after);
 assert.equal(a.next.id,'other','control should prepare the account whose reset expires in six hours');
 assert.equal(c.next.id,'other','duplicate changes the first account from the expiring-reset account to '+c.next.id);
});
check('C1 plan-weighted amounts and inventory are exact across all supported plan combinations',()=>{
 const plans={plus:.1,prolite:1,pro:2,promax:5};let comparisons=0;
 for(const [plan,capacity] of Object.entries(plans))for(const remaining of [0,1,50,79,80,99,100])for(const count of [0,1,3]) {
  const a=account();a.plan=a.usage.quotas[0].plan=plan;a.usage.quotas[0].remaining=remaining;
  a.usage.resetCount=count;a.usage.resets=Array.from({length:count},(_,i)=>({id:'r'+i,resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+(i+1)*DAY}));
  const s=summarizeUsage([a],now);assert.ok(Math.abs(s.weekly-capacity*remaining/100)<1e-10);assert.ok(Math.abs(s.banked-capacity*count)<1e-10);assert.equal(s.resetCount,count);comparisons++;
 }
 console.log('  '+comparisons+' independent capacity arithmetic comparisons');
});
check('C2 reset permutations, duplicate details and expiry boundaries preserve inventory',()=>{
 for(let i=0;i<40;i++) {
  const reset={id:'r',resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+(i-20)};
  const expected=i>20?1:0;
  for(const details of [[reset],[reset,reset],[reset,{...reset}].reverse()])assert.equal(fullResets({resetCount:1,resets:details},sec).resets.length,expected);
 }
});
check('C3 a real workspace change never borrows another account history',()=>{
 const {accounts,histories}=aliasHistoryFixture();const changed={...accounts[0],workspaceId:'different',historyIdentity:'different-history',usage:{...accounts[0].usage,accountId:'different'}};
 const p=measurePace(changed,histories.find(h=>h.identity===changed.historyIdentity),now);assert.equal(p.method,'window');assert.equal(uniqueAccounts([accounts[0],changed],now).length,2);
});
check('C4 disjoint monitored periods cannot become shared measured demand',()=>{
 const a=account(),b=account('b');b.workspaceId=b.usage.accountId='other';
 const h=[{accountId:'a',intervals:[{start:sec-DAY,end:sec-12*3600,plan:'prolite',consumedPercent:50}]},{accountId:'b',intervals:[{start:sec-12*3600,end:sec,plan:'prolite',consumedPercent:50}]}];
 assert.equal(commonPace([a,b],h,now).rate,null);assert.equal(forecastUsage([a,b],h,now).coverage,'mixed');
});
check('C5 manually calculated overlapping weighted pace excludes nonshared activity',()=>{
 const a=account(),b=account('b');b.workspaceId=b.usage.accountId='other';b.plan=b.usage.quotas[0].plan='pro';
 const h=[{accountId:'a',intervals:[{start:sec-DAY,end:sec-12*3600,plan:'prolite',consumedPercent:90},{start:sec-12*3600,end:sec,plan:'prolite',consumedPercent:25}]},
 {accountId:'b',intervals:[{start:sec-6*3600,end:sec,plan:'pro',consumedPercent:10}]}];
 const actual=commonPace([a,b],h,now);assert.equal(actual.hours,6);assert.ok(Math.abs(actual.rate-1.3)<1e-8);
});
check('C6 known permission, freshness and strict reset eligibility remain enforced',()=>{
 for(const allowed of [true,false,null])for(const remaining of [0,79.99,80,100]){
  const a=account();a.usage.ordinaryUsageAllowed=allowed;a.usage.quotas[0].remaining=remaining;
  a.usage.resetCount=1;a.usage.resets=[{id:'r',resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+DAY}];
  const prepared=prepareUsage([a],now);if(allowed===null||allowed===false&&remaining>0)assert.equal(prepared.entries.length,0);
  else assert.equal(prepared.entries[0].redeemable,remaining<80);
 }
 const a=account();a.updatedAt=new Date(now-90001).toISOString();assert.equal(prepareUsage([a],now).entries.length,0);
});
check('C7 Use next first actions agree with the forecast across confirmed and uncertain clocks',()=>{
 for(const state of ['anchored','pending','unknown'])for(const remaining of [0,50,100]) {
  const a=account();a.usage.quotas[0].remaining=remaining;a.usage.quotas[0].windowState=state;
  const h=[{accountId:'a',intervals:[{start:sec-DAY,end:sec,plan:'prolite',consumedPercent:50}]}];
  const f=forecastUsage([a],h,now),r=recommendUsage([a],now,f.rate,f);
  if(f.first){assert.equal(r.next.id,f.first.id);assert.equal(r.next.action,f.first.action);}else assert.equal(r.next,null);
 }
});
console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
