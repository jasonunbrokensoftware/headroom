import assert from 'node:assert/strict';
import {D} from './fixture.mjs';
import {planUsage,computationBudget} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';

// Independent one-credit reference. Use integer seconds of work, with the free
// refill later than either possible depletion. Scan each possible redemption
// second without calling the planner or its deadline and eligibility helpers.
// Retain up to a minute for acting, or half of a shorter open interval.
function reference(full,initial,expiry,short) {
  let first=null, best=initial;
  for (let t=0;t<=initial && t<expiry;t++) {
    const weekly=(initial-t)*5<full*4;
    if (!weekly && t>=short) { first=null; continue; }
    first??=t;
    const end=weekly?expiry:Math.min(expiry,short);
    const margin=Math.min(60,Math.ceil((end-first+(weekly?1:0))/2));
    if(t<=end-margin)best=Math.max(best,t+full);
  }
  return best;
}

let failures=0;
for (const shortCase of [true,false]) {
  const full=shortCase?216000:86400,initial=full*9/10;
  const cutoff=full/10;
  const cases=shortCase?[30,120,3600,14400,17999]:[-1,0,1,2,15,30,59,60,61,90,120,121];
  const missed=[];
  for(const delta of cases) {
    const expiry=shortCase?21600:cutoff+delta, short=shortCase?delta:0;
    const expected=reference(full,initial,expiry,short);
    const capacity=shortCase ? .1 : 1,rate=capacity*D/full;
    const model={id:'account',capacity,balance:capacity*.9,next:6,availableAt:0,
      shortEligibleUntil:short/D,useDeadline:shortCase?short/D:Infinity,resets:[expiry/D]};
    for(const budget of [null,computationBudget(1000)]) {
      const plan=planUsage([model],rate,7,true,budget);
      verifySchedule([model],rate,plan);
      replay([model],plan.steps,rate,plan.days);
      const seconds=plan.days*D;
      assert.ok(seconds<=Math.max(initial,Math.min(expiry,shortCase?short:expiry)+full)+1e-5);
      if(seconds+1e-5<expected)missed.push({delta,expected,seconds,budget:!!budget});
      if(!shortCase && delta<=0)assert.equal(plan.redemptions,0);
      if(plan.redemptions) {
        const when=plan.steps.find(s=>s.action==='redeem').day*D;
        assert.ok(when<expiry && (shortCase?when<short:when>cutoff));
      }
      const disabled=planUsage([model],rate,7,false);
      assert.equal(disabled.redemptions,0);
      assert.ok(Math.abs(disabled.days*D-initial)<1e-5);
    }
  }
  console.log(missed.length?'FAIL':'PASS',shortCase?'S1':'S2',cases.length*2,'deadline comparisons',JSON.stringify(missed));
  failures+=missed.length;
}
assert.equal(failures,0);
