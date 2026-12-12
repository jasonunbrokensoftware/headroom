import assert from 'node:assert/strict';
import {caseWorkers} from './case-workers.mjs';
import {planUsage,runwayUpperBound} from '../src/Headroom/wwwroot/usage-strategy.js';
import {historySeries} from '../src/Headroom/wwwroot/usage-history.js';
import {replay} from './fresh-audit/ledger.mjs';
import {verifySchedule} from './audit-schedule-verifier.mjs';
import {replayGrid} from './recheck-audit/grid-ledger.mjs';
import {oracle} from './fresh-audit/oracle.mjs';
import {oracle as baselineOracle} from './recheck-audit/oracle-baseline.mjs';
const selected=await caseWorkers(import.meta.url);
let seed=0xe19c274b;const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n);};
for(let test=0;test<100;test++) {
  const input=Array.from({length:2+random(2)},()=>{const c=[4,8,20][random(3)],b=random(c+1),n=1+random(28);return {c,b,n:b===c?null:n,e:Array.from({length:random(3)},()=>1+random(32)).sort((a,b)=>a-b)};});
  if(!selected(test))continue;
  // A different seed and inventory distribution from both earlier audits.
  // Every comparison must complete; budget exhaustion fails this suite.
  const reference=oracle(input,28,2000000);replayGrid(input,reference);
  const models=input.map((m,i)=>({id:String(i),capacity:m.c/4,balance:m.b/4,next:m.n===null?Infinity:m.n/4,pendingWindow:m.n===null,availableAt:0,resets:m.e.map(t=>t/4)}));
  assert.ok(runwayUpperBound(models,1,7)+1e-6>=reference.end/4,'supply bound excluded an independently feasible schedule');
  const actual=planUsage(models,1,7);
  replay(models,actual.steps,1,actual.days);verifySchedule(models,1,actual);
  assert.ok(actual.days+1e-6>=reference.end/4,JSON.stringify({test,input,actual:actual.days,reference:reference.end/4}));
  // Prove the compact oracle preserves the earlier exhaustive result on fresh
  // smaller problems, including full/pending clocks and multiple credits.
  const small=oracle(input,12,2000000),old=baselineOracle(input,12);
  assert.equal(small.end,old.end,'oracle canonicalization changed the optimum');
  replayGrid(input,small);replayGrid(input,old);
}
console.log('PASS assigned fresh oracle cases, independent trace replay, and baseline-oracle equivalence (25 of 100)');

const models=[{id:'a',capacity:1,balance:0,next:3,availableAt:0,resets:[.001]},{id:'b',capacity:1,balance:0,next:3,availableAt:0,resets:[.001]}];
const steps=[{id:'a',spendingId:'a',action:'redeem',day:0,until:0},{id:'b',spendingId:'b',action:'redeem',day:0,until:0},{id:'a',spendingId:'a',action:'use',day:0,until:1},{id:'b',spendingId:'b',action:'use',day:1,until:2}];
replay(models,steps,1,2);verifySchedule(models,1,{steps,days:2,redemptions:2});
const actual=planUsage(models,1,2);assert.ok(actual.days>=2);replay(models,actual.steps,1,2);
const invalid=[{id:'a',spendingId:'a',action:'use',day:0,until:0}];
assert.throws(()=>replay(models,invalid,1,0),/only redemption/);
assert.throws(()=>verifySchedule(models,1,{steps:invalid,days:0,redemptions:0}),/only redemption/);
const late=[...steps.slice(0,2),{id:'a',spendingId:'a',action:'use',day:0,until:1.1}];
assert.throws(()=>replay(models,late,1,1.1),/overspending/);
console.log('PASS simultaneous expiring resets; zero-time use and overspending remain invalid');

const now=Date.parse('2026-12-11T23:00:00Z'),account={id:'a',email:'test@example.test',workspaceId:'a',signedIn:true,plan:'prolite'};
const rows=[null,{}, {date:'2026-02-31',tokens:3},{date:'2026-12-10',tokens:-1},{date:'2026-12-10',tokens:5},{date:'2026-12-10',tokens:7},{date:'2026-12-11',tokens:0}];
const chart=historySeries([account],[{accountId:'a',tokens:{days:rows}}],now,365,'tokens');
assert.deepEqual(chart[0].points.map(p=>p.value),[7,0]);
assert.deepEqual(historySeries([account],[{accountId:'a',tokens:{days:'bad'}}],now,365,'tokens')[0].points,[]);
console.log('PASS chart rejects malformed dates, nulls, duplicates and negative tokens while retaining zero');

// The former budget skip is now resolved without dropping or shortening it.
if(selected(61)) {
 const input=[{c:8,b:3,n:8,e:[22]},{c:4,b:0,n:5,e:[30]},{c:4,b:4,n:null,e:[21]}];
 const reference=oracle(input,56,2000000);assert.equal(reference.end,39);replayGrid(input,reference);
 console.log('PASS former skipped case 61: exact grid optimum 9.75 days');
}
