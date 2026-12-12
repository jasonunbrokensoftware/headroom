// New seed/distribution; both reference and production traces must pass two
// independent ledgers. Budget exhaustion is a failure, never a skipped case.
import {caseWorkers} from '../case-workers.mjs';
import assert from 'node:assert/strict';
import {clockOracle} from '../clock-oracle.mjs';
import {planUsage,runwayUpperBound} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {replay} from '../fresh-audit/ledger.mjs';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
const selected=await caseWorkers(import.meta.url);
let seed=0x5fc128b9;
const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n);};
for(let test=0;test<64;test++){
 const input=Array.from({length:2},()=>{
  const c=[1440,2160,3600,5040,6480][rand(5)],pending=rand(2)===0;
  return {c,b:pending?c:rand(c/360+1)*360,n:pending?null:(1+rand(24))*360,e:test<40?[]:[(1+rand(28))*360]};
 });
 if(!selected(test))continue;
 const ref=clockOracle(input,14*1440,2000000);
 const models=input.map((a,i)=>({id:String(i),capacity:a.c/1440,balance:a.b/1440,next:a.n===null?Infinity:a.n/1440,pendingWindow:a.n===null,availableAt:0,resets:a.e.map(e=>e/1440)}));
 const steps=ref.path.map(s=>({id:String(s.i),spendingId:String(s.i),action:s.reset?'redeem':'use',day:s.from/1440,until:s.to/1440}));
 const reference={steps,days:ref.end/1440,redemptions:ref.path.filter(s=>s.reset).length};
 replay(models,steps,1,reference.days);verifySchedule(models,1,reference);
 const p=planUsage(models,1,14);replay(models,p.steps,1,p.days);verifySchedule(models,1,p);
 assert.ok(runwayUpperBound(models,1,14)+1e-6>=reference.days,'bound excludes a feasible schedule');
 assert.ok(p.days+1e-6>=reference.days,JSON.stringify({test,input,production:p.days,reference:reference.days,path:ref.path}));
}
console.log('PASS partition: 16 of 64 new minute-clock reference comparisons; no skipped cases');
for(let test=0;test<96;test++){
 const models=Array.from({length:1+rand(5)},(_,i)=>{
  const capacity=[.1,1,2,5][rand(4)],pending=rand(3)===0;
  const block=rand(5)===0?(1+rand(120))/1440:0;
  return {id:String(i),capacity,balance:pending?capacity:capacity*rand(100)/100,next:pending?Infinity:(1+rand(700))/100,pendingWindow:pending,availableAt:block,resetAllowed:true,resetClearsBlock:rand(2)===0,resets:Array.from({length:rand(2)},()=>[.001,1/24,.5,3,7,14][rand(6)]).sort((a,b)=>a-b)};
 });
 const rate=(5+rand(300))/100;if(!selected(test))continue;
 const p=planUsage(models,rate,14);assert.ok(Number.isFinite(p.days));replay(models,p.steps,rate,p.days);verifySchedule(models,rate,p);
}
console.log('PASS partition: 24 of 96 new mixed blocked/pending/expiry traces replayed independently');
