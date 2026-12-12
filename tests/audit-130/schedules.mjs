import assert from 'node:assert/strict';
import {caseWorkers} from '../case-workers.mjs';
import {clockOracle} from '../clock-oracle.mjs';
import {planUsage,runwayUpperBound} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';
const selected=await caseWorkers(import.meta.url);
let seed=0x130ef047;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n);};
for(let test=0;test<48;test++){
 const input=Array.from({length:test<32?2:3},(_,i)=>{
  const c=[1440,2880,7200][rand(3)],pending=rand(3)===0;
  return {c,b:pending?c:rand(5)*c/4,n:pending?null:[360,1440,4320,10080][rand(4)],e:test%3===0&&i===0?[[359,1441,4320,10079][rand(4)]]:[]};
 });
 if(!selected(test))continue;
 const horizon=12*1440,ref=clockOracle(input,horizon,3000000);
 const models=input.map((a,i)=>({id:String(i),capacity:a.c/1440,balance:a.b/1440,next:a.n===null?Infinity:a.n/1440,pendingWindow:a.n===null,availableAt:0,resets:a.e.map(e=>e/1440)}));
 const trace={days:ref.end/1440,steps:ref.path.map(s=>({id:String(s.i),spendingId:String(s.i),action:s.reset?'redeem':'use',day:s.from/1440,until:s.to/1440})),redemptions:ref.path.filter(s=>s.reset).length};
 verifySchedule(models,1,trace);replay(models,trace.steps,1,trace.days);
 const actual=planUsage(models,1,12);verifySchedule(models,1,actual);replay(models,actual.steps,1,actual.days);
 assert.ok(actual.days+1e-6>=trace.days,JSON.stringify({test,input,days:actual.days,reference:trace.days,referencePath:ref.path}));
 assert.ok(runwayUpperBound(models,1,12)+1e-6>=trace.days);
}
console.log('PASS partition: 12 of 48 new two/three-account minute-reference comparisons; zero skipped cases');
for(let test=0;test<80;test++){
 const models=Array.from({length:1+rand(5)},(_,i)=>{const capacity=[.1,1,2,5][rand(4)],pending=rand(4)===0;return {id:String(i),capacity,balance:pending?capacity:capacity*rand(101)/100,next:pending?Infinity:[1/1440,1/24,.5,2,7][rand(5)],pendingWindow:pending,availableAt:rand(5)===0?.25:0,resetClearsBlock:rand(2)===0,resetAllowed:rand(5)!==0,shortEligibleUntil:rand(3)===0?1/24:0,resets:rand(2)?[[1/86400,1/1440,1/24,3,7][rand(5)]]:[]};});
 const rate=(5+rand(400))/100;if(!selected(test))continue;
 const actual=planUsage(models,rate,12);assert.ok(Number.isFinite(actual.days));verifySchedule(models,rate,actual);replay(models,actual.steps,rate,actual.days);
}
console.log('PASS partition: 20 of 80 new continuous schedules with expiry, eligibility and block boundaries');
