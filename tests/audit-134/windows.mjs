import assert from 'node:assert/strict';
import {D} from './fixture.mjs';
import {planUsage,computationBudget} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';
import './baseline.mjs';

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

// The first two credits expire before a free refill on day two. The last one
// can still be used after that refill. Spending an extra credit now cannot
// extend the schedule past the day of the last redemption plus five days.
const last=299041/D, rate=.1*.2;
const original={id:'a',capacity:.1,balance:.081,next:2,availableAt:0,
  shortEligibleUntil:30/D,useDeadline:30/D,resets:[4319/D,73102/D,last]};
const at=last-60/D;
const expected={days:at+5,redemptions:1,steps:[
  {id:'a',spendingId:'a',action:'use',day:0,until:2},
  {id:'a',spendingId:'a',action:'use',day:2,until:at},
  {id:'a',spendingId:'a',action:'redeem',day:at,until:at+5}
]};
for(const schedule of [expected,planUsage([original],rate,14),planUsage([original],rate,30,true,computationBudget(1000))]) {
  verifySchedule([original],rate,schedule);
  replay([original],schedule.steps,rate,schedule.days);
  assert.ok(schedule.days+1e-8>=expected.days);
  assert.equal(schedule.steps[0].action,'use');
  assert.equal(schedule.redemptions,1);
}
console.log('PASS preserve a free refill when a later reset gives equal runway with fewer redemptions');

// If a credit is already usable and expires before the next normal poll,
// deliberately waiting for another reading can lose it altogether.
for(const expires of [15,59,60,61,121]) {
  const plus={...original,balance:.09,shortEligibleUntil:3600/D,useDeadline:3600/D,resets:[expires/D]};
  const plan=planUsage([plus],1);
  verifySchedule([plus],1,plan);
  replay([plus],plan.steps,1,plan.days);
  assert.equal(plan.redemptions,1);
  assert.equal(plan.first.action,expires<=60?'redeem':'use');
  assert.ok(plan.steps.find(s=>s.action==='redeem').day*D<expires);
}
console.log('PASS keep immediately eligible credits inside the final refresh interval');
