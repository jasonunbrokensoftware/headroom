import assert from 'node:assert/strict';
import {make,history,sec,D,now} from './audit-134/fixture.mjs';
import {verifySchedule} from './audit-schedule-verifier.mjs';
import {replay} from './fresh-audit/ledger.mjs';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';
import {computationBudget,prepareUsage,planUsage} from '../src/Headroom/wwwroot/usage-strategy.js';

const step=(id,start,end,action='use',spendingId=id)=>({id,spendingId,action,day:start/1440,until:end/1440});
const verify=(models,rate,p)=>{
  verifySchedule(models,rate,p);
  replay(models,p.steps,rate,p.days);
};
let checked=0;
const misses=[];
function compare(accounts,rate,steps,label,primary=false) {
  const reference={steps,redemptions:steps.filter(s=>s.action==='redeem').length,days:steps.at(-1).until};
  const m=prepareUsage(accounts,now).entries.map(e=>e.model);
  verify(m,rate,reference);
  function check(p,order) {
    checked++;
    verify(m,rate,p);
    const row=recommendUsage(order,now,rate,p).next;
    assert.equal(row.action,p.first.action);
    assert.equal(row.id,p.first.id);
    for(const s of p.steps)if(s.action==='redeem')assert.ok(s.day<s.redemptionDeadline);
    if(p.days<reference.days-1e-8 || primary && (row.action!=='use'||row.id!=='a'))
      misses.push({label,days:p.days,expected:reference.days,id:row.id,action:row.action});
  }
  if(!primary) return check(planUsage(m,rate),accounts);
  for(const order of [accounts,[...accounts].reverse()]) {
    const histories=order.map(a=>{
      const h=history(a.id,a.id==='c'?0:a.plan==='plus'?5:12.5);
      h.intervals[0].plan=a.plan;
      return h;
    });
    for(const budget of [null,computationBudget(10000)]) {
      const f=forecastUsage(order,histories,now,1,true,budget);
      assert.ok(Math.abs(f.rate-rate)<1e-10);
      check(f,order);
    }
  }
  const off=planUsage(m,rate,30,false);
  verify(m.map(a=>({...a,resets:[]})),rate,off);
  assert.equal(off.redemptions,0);
}

// A and B must each work below 80%. Leaving B too little time causes
// a gap just before C refills. Its full day is reachable at minute 3059.
for(const refill of [3054,3055,3056,3057,3058,3059]) {
  const pair=[make('a',85,6*D,[7200]),make('b',86,6*D,[10800]),make('c',0,refill*60)];
  const path=[step('a',0,83),step('a',83,179,'redeem','b'),step('b',179,1619,'redeem'),step('a',1619,refill)];
  if(refill<3059)path.push(step('a',refill,3059));
  path.push(step('c',3059,4499));
  compare(pair,1,path,'weekly refill '+refill,refill===3057);
}
for(const delay of [0,30,90])for(const pct of [84,86,88,90])for(const expiry of [180,205,240,265,290]) {
  const t=Math.min(119,Math.floor(expiry-1-(pct-80)*14.4-2)),u=expiry-1;
  if(t<74)continue;
  const pair=[make('a',85,6*D,[7200]),make('b',pct,6*D+delay*60,[expiry*60])];
  compare(pair,1,[step('a',0,t),step('a',t,u,'redeem','b'),step('b',u,u+1440,'redeem'),
    step('a',u+1440,u+2880)],'threshold '+[delay,pct,expiry]);
}
console.log('Weekly misses',misses.length,misses.slice(0,1));
const weekly=misses.length;

// Each reset may depend on weekly usage or on its own short window.
// The later account still has useful allowance after the first redemption.
for(const kind of ['weekly-weekly','weekly-short','short-weekly','short-short'])
for(const first of [60,120,180])for(const second of [211,240,300]){
  const pair=kind.split('-').map((q,i)=>{
    const id=i?'b':'a',end=i?second:first,short=q==='short';
    const a=make(id,short?90:50,6*D,[(short?330:end)*60],'plus');
    a.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:short?50:95,resetsAt:sec+(short?end:299)*60,plan:'plus'});
    return a;
  });
  const t=first-1,u=second-1;
  compare(pair,.04,[step('a',0,t),step('a',t,u,'redeem','b'),step('b',u,u+3600,'redeem'),
    step('a',u+3600,u+7200)],kind+' '+[first,second],kind==='weekly-short'&&first===60&&second===240);
}
// Three competing credits, with the last two below-80% thresholds
// both requiring work before the first credit would have expired.
const triple=[make('a',50,6*D,[96*60]),make('b',84,6*D,[120*60]),make('c',86,6*D,[196*60])];
compare(triple,1,[step('a',0,37),step('a',37,102,'redeem','b'),step('b',102,195,'redeem','c'),
  step('c',195,1635,'redeem'),step('a',1635,3075),step('b',3075,4515)],'three credits');
console.log('Other misses',misses.length-weekly,misses.slice(weekly,weekly+1));
assert.equal(misses.length,0,'missed competing deadline schedule');
console.log('PASS',checked,'joint deadline cases with two independent ledgers');

// A second reset must leave enough work to drop the restored balance below
// 80% before the third expiry. Reproduce with and without an idle account.
const empty={id:'idle',capacity:2,balance:0,next:6.9,availableAt:0,resets:[]};
for(const seconds of [54000,93600,113400]) for(const first of [47,360,3600]) {
  const rate=5*D/seconds;
  const last=seconds+12367;
  const a={id:'x',capacity:5,balance:.5,next:6.88,availableAt:0,
    resets:[first,seconds+3538,last].map(t=>t/D)};
  const t=first<=60?0:first-60, u=Math.min(t+seconds,last-180-seconds/5);
  const v=Math.min(u+seconds,last-60);
  const path=[...(t?[step('x',0,t/60)]:[]),step('x',t/60,u/60,'redeem'),
    step('x',u/60,v/60,'redeem'),step('x',v/60,(v+seconds)/60,'redeem')];
  const proof={days:(v+seconds)/D,steps:path,redemptions:3};
  verify([a],rate,proof);
  for(const roster of [[a],[a,empty]]) {
    const p=planUsage(roster,rate,30,true,computationBudget(10000));
    verify(roster,rate,p);
    assert.ok(p.days>=proof.days-1e-8,'insufficient time reserved for successive credits '+[seconds,first,roster.length]);
    if(first===47 && seconds===93600)assert.equal(p.first.action,'redeem');
  }
}
console.log('PASS 18 same-account chains with independent redemption times');

// A covered short window already qualifies. A synthetic threshold crossing
// one second from now must not defer a credit that expires in three seconds.
const urgent={id:'x',capacity:.1,balance:.08,next:6.88,availableAt:0,
  shortEligibleUntil:9414/D,useDeadline:9414/D,resets:[3/D,300000/D]};
for(const roster of [[urgent],[urgent,empty]]) {
  const plan=planUsage(roster,.1);
  verify(roster,.1,plan);
  assert.equal(plan.first.action,'redeem');
  assert.equal(plan.first.tightTiming,true);
}
console.log('PASS immediate eligibility at the weekly threshold with an expiring short-window credit');

// Seven hours per full balance. Redeeming three times (0, 5041, 10082)
// was found only when an exhausted peer was present. The original balance
// already reaches 10082, so only the last redemption is needed.
{
  const x=make('x',80,Math.round(6.88*D),[27,9522,10126],'plus');
  x.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:50,resetsAt:sec+4182,plan:'plus'});
  const peer=make('o',0,6.9*D,[],'pro');
  const record=a=>{
    const h=history(a.id,a===x?100:0,7);
    h.intervals[0].plan=a.plan;
    return h;
  };
  const witness={days:35282/D,redemptions:1,steps:[
    step('x',0,10082/60),step('x',10082/60,35282/60,'redeem')
  ]};
  // A refill at depletion must still extend the schedule. The previous
  // two redemptions remain unnecessary on either side of this boundary.
  for(const seconds of [35281,35282,35283,35325,35326,62000]) {
    const returning=make('o',0,seconds,[],'plus');
    const m=prepareUsage([returning,x],now).entries.map(e=>e.model);
    const p=planUsage(m,.1*D/25200);
    verify(m,.1*D/25200,p);
    // A later reset can still bridge another 43 seconds. At 35326
    // the necessary redemption would be exactly at expiry and is invalid.
    assert.equal(Math.round(p.days*D),seconds<35326?Math.max(35282,seconds)+25200:35282);
    assert.equal(p.first.action,'use');
    assert.equal(p.redemptions,1);
    if(seconds>=35326)assert.equal(Math.round(p.recovery*D),seconds);
  }
  for(const timed of [false,true]) {
    let solo;
    for(const roster of [[x],[x,peer],[peer,x]]) {
      const m=prepareUsage(roster,now).entries.map(e=>e.model);
      const f=forecastUsage(roster,roster.map(record),now,1,true,timed?computationBudget(10000):null);
      const next=recommendUsage(roster,now,f.rate,f).next;
      verify(m,f.rate,witness);
      verify(m,f.rate,f);
      assert.ok(f.days>=witness.days-1e-8,'retain the longer feasible schedule even without a peer');
      assert.equal(f.redemptions,1,'skip unnecessary early resets');
      assert.equal(f.first.action,'use');
      assert.equal(next.id,'x');
      assert.equal(next.action,'use');
      assert.equal(next.expiringCount,1);
      const reset=f.steps.find(s=>s.action==='redeem');
      assert.equal(Math.round(reset.resetExpiresAt*D),10126);
      assert.equal(reset.tightTiming,true);
      assert.match(f.message,/less than a minute/);
      solo??=f;
      assert.deepEqual(f.steps,solo.steps);
      assert.equal(f.days,solo.days);
      assert.equal(f.waste,solo.waste);
      if(roster.length===2)assert.equal(f.recovery,6.9);
    }
  }
}
console.log('PASS idle account preserves the one-reset schedule, first action and timing warning');

// Each boundary refill makes the next one reachable. A later fourth
// account changes only the time work can resume. Test both cache orders.
{
  const a={...empty,id:'a',balance:.5,capacity:1,next:6};
  const b={...empty,id:'b',capacity:1,next:.5};
  const c={...empty,id:'c',capacity:1,next:1.5};
  const d={...empty,id:'d',capacity:1,next:2.5+1/D};
  for(const roster of [[d,b,c,a],[c,a,b],[a,b,c,d]]) {
    const p=planUsage(roster,1);
    verify(roster,1,p);
    assert.equal(p.days,2.5);
    assert.equal(p.recovery,roster.includes(d)?d.next:6);
  }
  const credit={...d,resets:[.25]};
  const withCredit=planUsage([credit],1);
  verify([credit],1,withCredit);
  assert.equal(withCredit.first.action,'redeem');
  assert.equal(planUsage([credit],1,30,false).recovery,d.next);
}
console.log('PASS cascaded refills, recovery cache and an exhausted account with a usable credit');

// A spent account's short-window timer cannot supply weekly allowance.
// If the normal one-minute margin would miss a free refill by seconds,
// only the weekly refill itself determines the extra time needed.
for(const [full,pct,expiry] of [[46800,40,17101],[43200,30,11976]]) {
  const a={...empty,id:'x',balance:pct/100,capacity:1,resets:[expiry/D]};
  const normal=expiry-60+full,rate=D/full;
  for(const delay of [0,1,29,59,60,3600])for(const clock of [0,1,29,59]) {
    const peer={...empty,capacity:1,next:(normal+delay)/D,useDeadline:(expiry-60+clock)/D};
    const p=planUsage([a,peer],rate);
    verify([a,peer],rate,p);
    const bridge=delay>0 && delay<60;
    const reset=p.steps.find(s=>s.action==='redeem');
    assert.equal(Math.round(reset.day*D),expiry-60+(bridge?delay:0));
    assert.equal(reset.tightTiming,bridge);
    assert.equal(Math.round(p.days*D),normal+(delay<60?delay+full:0));
    assert.equal(p.first.action,'use');
  }
}
console.log('PASS ignore unrelated short clocks and reach refills strictly before reset expiry');

// The original 73% lasts until second 168192. Skip the first expiring
// credit and still reach the second, then drain it and redeem the third.
// Checking only the last redemption would miss this shorter prefix.
{
  const x={id:'x',capacity:.1,balance:.073,next:574755/D,availableAt:0,
    shortEligibleUntil:8752/D,useDeadline:8752/D,resets:[31211/D,67721/D,752607/D]};
  const rate=.1*D/230400;
  const witness={days:528481/D,redemptions:2,steps:[
    step('x',0,67681/60),step('x',67681/60,298081/60,'redeem'),
    step('x',298081/60,528481/60,'redeem')
  ]};
  for(const roster of [[x],[x,empty],[empty,x]])for(const timed of [false,true]) {
    const p=planUsage(roster,rate,30,true,timed?computationBudget(10000):null);
    verify(roster,rate,witness);
    verify(roster,rate,p);
    assert.ok(p.days>=witness.days-1e-8);
    assert.equal(p.first.action,'use');
    assert.equal(p.redemptions,2,'skip the redundant first credit even when the last one is needed');
    assert.deepEqual(p.steps.filter(s=>s.action==='redeem').map(s=>Math.round(s.resetExpiresAt*D)),[67721,752607]);
  }
}
console.log('PASS preserve the two necessary resets without spending the redundant first one');
