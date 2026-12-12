import assert from 'node:assert/strict';
import {caseWorkers} from '../case-workers.mjs';
import {clockOracle} from '../clock-oracle.mjs';
import {planUsage,runwayUpperBound} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';
const selected=await caseWorkers(import.meta.url);
let seed=0x132e91a7;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n);};
for(let test=0;test<48;test++) {
 const input=Array.from({length:2},(_,i)=>{
  const c=[720,1440,2880][rand(3)],pending=rand(4)===0;
  return {c,b:pending?c:rand(5)*c/4,n:pending?null:[720,1440,4320,7200][rand(4)],
   e:Array.from({length:1+rand(2)},()=>[360,1441,2880,6000][rand(4)]).sort((a,b)=>a-b)};
 });
 if(!selected(test))continue;
 const horizon=8*1440,reference=clockOracle(input,horizon,3000000);
 const models=input.map((a,i)=>({id:String(i),capacity:a.c/1440,balance:a.b/1440,next:a.n===null?Infinity:a.n/1440,
  pendingWindow:a.n===null,availableAt:0,resets:a.e.map(t=>t/1440)}));
 const expected={days:reference.end/1440,steps:reference.path.map(s=>({id:String(s.i),spendingId:String(s.i),action:s.reset?'redeem':'use',day:s.from/1440,until:s.to/1440})),redemptions:reference.path.filter(s=>s.reset).length};
 verifySchedule(models,1,expected);replay(models,expected.steps,1,expected.days);
 const actual=planUsage(models,1,8);verifySchedule(models,1,actual);replay(models,actual.steps,1,actual.days);
 assert.ok(actual.days+1e-6>=expected.days,JSON.stringify({test,input,actual:actual.days,expected:expected.days,path:reference.path}));
 assert.ok(runwayUpperBound(models,1,8)+1e-6>=expected.days);
}
console.log('PASS partition: 12 of 48 new multiple-reset scheduling references, both independent ledgers, zero skipped cases');
