import assert from 'node:assert/strict';
import {make,history,now,sec,D} from './audit-134/fixture.mjs';
import {verifySchedule} from './audit-schedule-verifier.mjs';
import {replay} from './fresh-audit/ledger.mjs';
import {uiModel} from './ui-model.mjs';
import {computationBudget,prepareUsage,planUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';

const H=3600, empty=make('empty',0,6*D), idle=history('empty',0);
const plusHistory=history('p',10);
plusHistory.intervals[0].plan='plus';
function plus(left,short,refill,credits) {
  const p=make('p',left,6*D,credits,'plus');
  p.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:short,resetsAt:sec+refill,plan:'plus'});
  p.usage.ordinaryUsageAllowed=short>0 && left>0;
  return p;
}
function verify(models,rate,schedule) {
  verifySchedule(models,rate,schedule);
  replay(models,schedule.steps,rate,schedule.days);
}

// Fixed minute-by-minute lower bounds. No extra account refills before the
// last step. Adding its zero consumption must leave the shared rate intact.
function compare(account,record,rate,minutes) {
  const steps=minutes.map((end,i)=>({id:account.id,spendingId:account.id,
    day:i?minutes[i-1]/1440:0,until:end/1440,action:i?'redeem':'use'}));
  const witness={steps,redemptions:steps.length-1,days:steps.at(-1).until};
  assert.ok(witness.days<6);
  let solo,ok=true;
  for(const [accounts,records] of [
    [[account],[record]],[[account,empty],[record,idle]],[[empty,account],[idle,record]]
  ]) {
    const models=prepareUsage(accounts,now).entries.map(e=>e.model);
    const f=forecastUsage(accounts,records,now,1,true,computationBudget(10000));
    const rec=recommendUsage(accounts,now,f.rate,f);
    assert.ok(Math.abs(f.rate-rate)<1e-10);
    verify(models,rate,witness);
    verify(models,rate,f);
    assert.equal(rec.next.id,account.id);
    assert.equal(rec.next.action,f.first.action);
    solo??=f;
    ok &&= f.days>=Math.max(witness.days,solo.days)-1e-8 && rec.next.action==='use' &&
      f.redemptions<=solo.redemptions && f.waste<=solo.waste+1e-8;
  }
  return ok;
}
function check(label,ok) {
  console.log((ok?'PASS ':'FAIL ')+label);
  if(!ok)process.exitCode=1;
}
let pairs=0;
for(let short=1;short<=5;short++) for(let last=60;last<=65;last++) {
  const first=short*60-1,second=Math.min(first+3600,last*60-1);
  if(compare(plus(90,50,short*H,[6*H,last*H]),plusHistory,.04,[first,second,second+3600]))pairs++;
}
check(pairs+' of 30 successive reset pairs retain the usable balance in both roster orders',pairs===30);
let weekly=0;
for(const pct of [5,20,50,79,80,90]) for(const hours of [3,4,6,8,10,12]) {
  const when=hours*60-1,remaining=pct/100-when/1440;
  if(remaining<=0 || remaining>=.8)continue;
  if(compare(make('x',pct,6*D,[hours*H]),history('x',25),1,[when,when+1440]))weekly++;
}
check(weekly+' of 26 weekly deadlines retain the single-account minimum in both roster orders',weekly===26);

// An empty account may contribute later. Keep it in the simulation, including
// at the exact point of depletion. No credit may be used with resets off.
const active=plus(90,50,4*H,[6*H,63*H]);
for(const refill of [2*H,54*H,120*H,6*D]) {
  const models=prepareUsage([active,make('other',0,refill),empty],now).entries.map(e=>e.model);
  const plan=planUsage(models,.04,30,true,computationBudget(1000));
  verify(models,.04,plan);
  if(refill<=120*H)assert.equal(plan.days,30);
  else check('two empty accounts preserve the 122 h 59 min schedule',plan.days>=7379/1440-1e-8);
  const off=planUsage(models,.04,30,false);
  assert.equal(off.redemptions,0);
  assert.equal(off.days,refill<=54*H?30:2.25);
  verify(models.map(a=>({...a,resets:[]})),.04,off);
}
console.log('PASS returning allowances, simultaneous depletion and resets disabled');

// The only way to start may itself be a reset. At two full balances per
// day a second credit expiring at hour six can be used at minute 359.
// A blocked Plus account and a fully spent weekly account both qualify.
for(const account of [make('x',0,6*D,[H,6*H]),plus(90,0,H,[H,6*H])]) {
  const models=prepareUsage([account,empty],now).entries.map(e=>e.model);
  const rate=models[0].capacity*2,id=account.id;
  const witness={days:1079/1440,redemptions:2,steps:[0,359].map((start,i)=>({
    id,spendingId:id,day:start/1440,until:(i?1079:359)/1440,action:'redeem'
  }))};
  verify(models,rate,witness);
  for(const budget of [null,computationBudget(1000)]) {
    const p=planUsage(models,rate,30,true,budget);
    verify(models,rate,p);
    check(id+' keeps precise timing after an immediate reset, budget '+!!budget,
      p.first.action==='redeem' && p.first.id===id && p.days>=witness.days-1e-8);
  }
}

const blocked=plus(90,0,75,[D]);
const {app}=await uiModel([blocked],[plusHistory],now);
await app.loadHistory();
await app.requestForecasts();
for(const seconds of [0,15,16,46,74]) {
  app.now=now+seconds*1000;
  await app.requestForecasts();
  const row=app.recommendation.next;
  assert.equal(row.action,'redeem');
  check('current eligibility ends in '+(75-seconds)+'s with credit still valid',
    row.kind==='eligibility' && row.deadline===sec+75 && row.creditExpiresAt===sec+D);
  assert.equal(/less than a minute/.test(app.overviewForecast.message),seconds>15);
}
app.now=now+75000;
await app.requestForecasts();
assert.equal(app.recommendation.next,null);
assert.equal(app.overviewForecastReady,false);

// Expiry can bind first, or the credit may have no expiry. Exactly 80%
// weekly is ineligible. Below it, short-window recovery alone does not
// end eligibility. The same rules must hold before pace has been learned.
for(const rate of [.04,null]) {
  for(const left of [80,90,100]) for(const expiry of [29,75,D,null]) {
    const a=plus(left,0,75,[expiry]);
    const row=recommendUsage([a],now,rate).next;
    assert.equal(row.action,'redeem');
    const expiresFirst=expiry!=null && expiry<=75;
    check('weekly '+left+'%, credit '+expiry+'s, rate '+rate,
      row.kind===(expiresFirst?'expiry':'eligibility') && row.deadline===sec+(expiresFirst?expiry:75));
  }
  const stillEligible=recommendUsage([plus(79,0,75,[D])],now,rate).next;
  assert.equal(stillEligible.kind,'expiry');
  assert.equal(stillEligible.deadline,sec+D);
}
