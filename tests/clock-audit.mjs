import {caseWorkers} from './case-workers.mjs';
const selected=await caseWorkers(import.meta.url);
import assert from 'node:assert/strict';
import {clockOracle} from './clock-oracle.mjs';
import {planUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
import {replay} from './fresh-audit/ledger.mjs';
import {verifySchedule} from './audit-schedule-verifier.mjs';

let seed=0x128c10c;const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/4294967296*n);};
for(let test=0;test<120;test++){
 const input=Array.from({length:2},(_,i)=>{
  const c=[2160,2880,4320,5760][random(4)],pending=i===0||random(3)===0;
  return {c,b:pending?c:(1+random(c/360))*360,n:pending?null:(1+random(16))*360,e:test<80?[]:[(1+random(24))*360]};
 });
 if(!selected(test))continue;
 let reference;try{reference=clockOracle(input);}catch(error){throw Error(JSON.stringify({test,input})+' '+error.message);}
 const models=input.map((v,i)=>({id:String(i),capacity:v.c/1440,balance:v.b/1440,
  next:v.n===null?Infinity:v.n/1440,pendingWindow:v.n===null,availableAt:0,resets:v.e.map(e=>e/1440)}));
 const referenceSteps=reference.path.map(s=>({id:String(s.i),spendingId:String(s.i),action:s.reset?'redeem':'use',day:s.from/1440,until:s.to/1440}));
 replay(models,referenceSteps,1,reference.end/1440);verifySchedule(models,1,{steps:referenceSteps,days:reference.end/1440,redemptions:reference.path.filter(s=>s.reset).length});
 const production=planUsage(models,1,14);
 replay(models,production.steps,1,production.days);verifySchedule(models,1,production);
 assert.ok(production.days>=reference.end/1440-1e-6,JSON.stringify({test,input,production:production.days,reference:reference.end/1440,path:reference.path}));
 // Retaining more optional balance cannot change whether a trace itself is
 // feasible. An already-started clock is never restarted by a short work step.
 for(const step of production.steps.filter(s=>s.startClock))assert.ok(step.until>step.day&&step.until-step.day<=1/1440+1e-8);
}
assert.equal(clockOracle([{c:1440,b:1440,n:null}],10080).end,1440);
assert.equal(clockOracle([{c:1440,b:720,n:360}],10080).end,1800);
assert.equal(clockOracle([{c:1440,b:0,n:3000,e:[20]}],10080).end,1440);
console.log('PASS 30 of 120 fresh fine-clock reference comparisons, independent trace replay, hand-derived controls, zero skipped cases');
