import assert from 'node:assert/strict';
import {planUsage,prepareUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';
import {replay} from './fresh-audit/ledger.mjs';
import {clockOracle} from './clock-oracle.mjs';
import {verifySchedule} from './audit-schedule-verifier.mjs';

export const models=[{id:'a',capacity:1,balance:1,next:Infinity,pendingWindow:true,availableAt:0,resets:[]},
 {id:'b',capacity:2,balance:.61,next:1,availableAt:0,resets:[]}];
export const rate=.499;
export function fixture(input=models,pace=rate){
 const now=Date.parse('2026-12-11T23:00:00Z'),seconds=now/1000;
 const accounts=input.map(m=>({id:m.id,email:m.id+'@example.test',workspace:'Personal',workspaceId:m.id,
  plan:m.capacity===1?'prolite':'pro',signedIn:true,error:null,busy:false,updatedAt:new Date(now).toISOString(),
  usage:{ordinaryUsageAllowed:true,resetCount:m.resets.length,resets:m.resets.map((e,i)=>({id:m.id+i,resetType:'codexRateLimits',expiryKnown:true,expiresAt:seconds+e*86400})),
   quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,remaining:m.balance/m.capacity*100,
    resetsAt:seconds+(m.pendingWindow?7:m.next)*86400,windowState:m.pendingWindow?'pending':'anchored'}]}}));
 const histories=accounts.map((a,i)=>({accountId:a.id,intervals:[{start:seconds-86400,end:seconds,plan:a.plan,
  consumedPercent:100*pace/accounts.length/input[i].capacity}]}));
 return {accounts,histories,now};
}
const steps=[];const use=(id,from,to)=>steps.push({id,spendingId:id,action:'use',day:from,until:to});
use('a',0,.001);use('b',.001,1);use('b',1,1.001);
const aEmpty=1.001+(1-rate*.001)/rate;use('a',1.001,aEmpty);
use('b',aEmpty,7);use('a',7,8);use('b',8,8+2/rate);
const lowerBound=8+2/rate+(1-rate)/rate;use('a',8+2/rate,lowerBound);
replay(models,steps,rate,lowerBound);verifySchedule(models,rate,{days:lowerBound,steps,redemptions:0});
const actual=planUsage(models,rate);
replay(models,actual.steps,rate,actual.days);verifySchedule(models,rate,actual);
assert.ok(actual.days>=lowerBound-1e-7,`Missed clock-start schedule: ${actual.days} vs ${lowerBound}`);
assert.equal(actual.first.id,'a');assert.equal(actual.first.action,'use');assert.equal(actual.first.startClock,true);
assert.ok(actual.steps[0].until>0&&actual.steps[0].until<5/1440,'A real short use starts the clock');
assert.equal(actual.steps[1].spendingId,'b','Return to the allowance with the approaching refill');
assert.equal(actual.redemptions,0,'Starting a clock does not spend a reset credit');
assert.equal(actual.clockStartMinutes,1,'The short-work assumption is explicit');
const {accounts,histories,now}=fixture();
const forecast=forecastUsage(accounts,histories,now),next=recommendUsage(accounts,now,forecast.rate,forecast);
assert.ok(forecast.days>=lowerBound-1e-7);
assert.equal(next.next.id,forecast.first.id);assert.equal(next.next.action,forecast.first.action);
assert.equal(next.next.startClock,true);assert.match(next.next.summary,/clock/i);assert.match(next.next.summary,/refresh/i);
assert.equal(next.next.nextWeekly,null,'An unstarted clock has no promised calendar deadline');
const blocked=structuredClone(accounts);blocked[0].usage.ordinaryUsageAllowed=false;
assert.ok(!prepareUsage(blocked,now).entries.some(e=>e.account.id==='a'),'Blocked work cannot start a clock');
const noTime=[{id:'a',spendingId:'a',action:'use',day:0,until:0}];
assert.throws(()=>replay(models,noTime,rate,0),/only redemption/);
assert.throws(()=>verifySchedule(models,rate,{days:0,steps:noTime,redemptions:0}),/only redemption/);
console.log('PASS clock-start witness, independent conservation, shared forecast/recommendation, and explicit brief-work instruction');

// The fresh fine-clock audit found this later-redemption case. Scale the
// independent minute-unit input to supported Pro 200/Pro 100 capacities.
const later=[{id:'a',capacity:2,balance:2,next:Infinity,pendingWindow:true,availableAt:0,resets:[4]},
 {id:'b',capacity:1,balance:1,next:Infinity,pendingWindow:true,availableAt:0,resets:[3.75]}];
const laterFixture=fixture(later,2/3),reference=clockOracle([{c:4320,b:4320,n:null,e:[5760]},{c:2160,b:2160,n:null,e:[5400]}]);
const laterForecast=forecastUsage(laterFixture.accounts,laterFixture.histories,laterFixture.now);
replay(later,laterForecast.steps,2/3,laterForecast.days);verifySchedule(later,2/3,laterForecast);
assert.ok(laterForecast.days>=reference.end/1440-1e-6,'Later clock starts must retain the independent reset witness');
const laterNext=recommendUsage(laterFixture.accounts,laterFixture.now,laterForecast.rate,laterForecast);
assert.equal(laterNext.next.id,laterForecast.first.id);assert.equal(laterNext.next.action,laterForecast.first.action);
console.log('PASS clock starts after later redemption retain the saved fine-clock reference schedule');
