import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';

// Frozen deterministic cases. Columns in the fixture are runway (seconds),
// redemption count and overwritten allowance, first with credits then without.
// These are feasible floors, not exact optima. Never regenerate during tests.
const rows=JSON.parse(readFileSync(new URL('./feasible-schedules.json',import.meta.url)));
assert.equal(rows.length,1250);
let seed=0xdec13000;
const rng=n=>Math.floor(((seed=(1664525*seed+1013904223)>>>0)/2**32)*n);
const days=n=>n/86400;
for (const [i,row] of rows.entries()) {
  const capacity=[.1,1,2,5][rng(4)],pct=[0,1,4,20,50,79,80,81,90,99,100][rng(11)];
  const rate=capacity*[.2,.4,.5,.75,1,1.5,2,4][rng(8)];
  const pendingWindow=pct===100 && rng(2)===1;
  const next=pendingWindow?Infinity:days([600,7200,10800,86400,172800,518400][rng(6)]);
  const first=Math.round(Math.max(0,(pct/100-.8)*capacity/rate)*86400);
  const reset=[first-1,first,first+1,first+30,first+60,first+120,7200,21600,28800,172800,Infinity][rng(11)];
  const resets=Array.from({length:rng(4)},(_,j)=>j?days(1+rng(8*86400)):days(Math.max(reset,1))).sort((a,b)=>a-b);
  const short=capacity===.1 ? days([0,30,3600,14400][rng(4)]) : 0;
  const model={id:'a',capacity,balance:capacity*pct/100,next,availableAt:0,pendingWindow,
    resets,shortEligibleUntil:short,useDeadline:short||Infinity};
  assert.equal(row.length,6);
  for (const active of [true,false]) {
    const label='case '+i+' resets '+active;
    const [seconds,count,waste]=row.slice(active?0:3);
    const models=active?[model]:[{...model,resets:[]}];
    const plan=planUsage([model],rate,14,active);
    assert.ok(Number.isFinite(plan.days),label);
    verifySchedule(models,rate,plan);
    replay(models,plan.steps,rate,plan.days);
    const gain=plan.days-days(seconds);
    assert.ok(gain>=-1e-8,label+' lost feasible runway');
    if(gain<=1e-8) {
      assert.ok(plan.redemptions<=count,label+' spent an extra reset');
      if(plan.redemptions===count)assert.ok(plan.waste<=waste+1e-8,label+' discarded more allowance');
    }
  }
}
console.log('PASS 2,500 frozen schedule comparisons with two independent replays per result');
