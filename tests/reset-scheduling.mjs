import assert from 'node:assert/strict';
import { make, history, now, sec, D } from './audit-134/fixture.mjs';
import { verifySchedule } from './audit-schedule-verifier.mjs';
import { replay } from './fresh-audit/ledger.mjs';
import { uiModel } from './ui-model.mjs';
import { prepareUsage, planUsage, computationBudget } from '../src/Headroom/wwwroot/usage-strategy.js';
import { forecastUsage } from '../src/Headroom/wwwroot/usage-history.js';
import { recommendUsage } from '../src/Headroom/wwwroot/usage-priority.js';

function check(ok, label) {
  console.log((ok ? 'PASS ' : 'FAIL ') + label);
  if (!ok) process.exitCode = 1;
}
function verified(models, rate, result) {
  verifySchedule(models, rate, result);
  replay(models, result.steps, rate, result.days);
  return result.days;
}

// A fixed, independently constructed 30-minute work schedule. Each entry
// ends at an absolute day from the snapshot. Never regenerate from the planner.
const input = [[2,1.82,4.43,[11.49]], [1,.97,4.438,[]], [1,.99,6.99,[11.505]]];
const models = input.map(([capacity,balance,next,resets], i) => ({
  capacity,balance,next,resets,id:String(i),availableAt:0,pendingWindow:false,
  resetAllowed:true,resetClearsBlock:true,useDeadline:Infinity,shortEligibleUntil:0
}));
const rate = .71658;
const stops = [
  [0,2.539842027407966], [1,3.8934940969605627], [2,4.43], [2,4.438],
  [2,4.458833333333333], [1,4.479666666666666], [2,5.295889851796031],
  [0,6.99], [0,8.08692504674984], [0,8.107758380083174,true],
  [2,9.50327597756008], [2,9.524109310893413,true], [1,10.898793575036985],
  [0,11.458833333333333], [1,11.479666666666667], [0,13.689828769990793],
  [2,15.064513034134364], [1,15.08692504674984], [0,15.107758380083174],
  [1,16.460030631611268], [0,16.50327597756008], [2,16.52410931089341],
  [0,18.45883333333333], [1,18.479666666666663], [0,19.271899159898407],
  [2,20.646583424041978], [1,22.02126768818555]
];
const steps = stops.map(([id,until,reset], i) => ({
  id:String(id),spendingId:String(id),action:reset?'redeem':'use',day:i?stops[i-1][1]:0,until
}));
const floor = verified(models,rate,{days:steps.at(-1).until,redemptions:2,steps});
for (const limited of [false,true]) {
  const p = planUsage(models,rate,30,true,limited ? computationBudget(1000) : null);
  check(verified(models,rate,p) >= floor-1e-8, 'A three-account schedule (' +
    (limited?'budgeted':'deterministic') + ') reached ' + p.days + ' days against ' + floor);
}

// One short-window opportunity followed by weekly eligibility. Both
// redemptions leave a full minute to act and precede automatic renewal.
const a=make('a',90,6*D,[6*3600,63*3600],'plus'), h=history('a',10);
a.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:50,resetsAt:sec+4*3600,plan:'plus'});
h.intervals[0].plan='plus';
const m=prepareUsage([a],now).entries.map(e=>e.model);
const f=forecastUsage([a],[h],now,1,true,computationBudget(10000));
const alternative={days:7379/1440,redemptions:2,steps:[[0,239],[239,3779],[3779,7379]].map(([start,stop])=>
  ({id:'a',spendingId:'a',action:start===0?'use':'redeem',day:start/1440,until:stop/1440}))};
assert.ok(Math.abs(f.rate-.04)<1e-9);
check(verified(m,f.rate,f)>=verified(m,f.rate,alternative)-1e-8 &&
  recommendUsage([a],now,f.rate,f).next.action==='use','B use the balance first and reach at least 122 h 59 min');
// Move the second expiry across depletion. The first credit can be spent a
// minute before short eligibility closes. The next can wait until depletion
// or a minute before its own deadline, whichever comes first.
for(let short=1;short<=5;short++) for(let last=60;last<=65;last++) {
  const cutoff=short*60-1, second=Math.min(cutoff+3600,last*60-1);
  const account={...m[0],shortEligibleUntil:short/24,useDeadline:short/24,resets:[6/24,last/24]};
  const path=[[0,cutoff],[cutoff,second],[second,second+3600]].map(([start,end])=>({
    id:'a',spendingId:'a',action:start===0?'use':'redeem',day:start/1440,until:end/1440
  }));
  const minimum=verified([account],f.rate,{days:path.at(-1).until,redemptions:2,steps:path});
  const candidate=planUsage([account],f.rate);
  assert.ok(verified([account],f.rate,candidate)>=minimum-1e-8,'short '+short+' h, second expiry '+last+' h');
}
console.log('PASS 30 successive credit schedules on either side of depletion');

const pair=[make('a',90,6*D,[8670]),make('b',50,6*D)], records=[history('a',25),history('b',0)];
for (const n of [1,2]) {
  const q=forecastUsage(pair.slice(0,n),records.slice(0,n),now,1,true,computationBudget(10000));
  const s=q.steps.find(s=>s.action==='redeem');
  assert.ok(s && s.day<s.resetExpiresAt);
  const margin=(s.resetExpiresAt-s.day)*D;
  check(margin<60 && /less than a minute/.test(q.message),
    'C warn for '+n+' account(s) with '+Math.round(margin)+' seconds to spare');
}
// The same credit is safe for exactly one minute, then crosses the warning
// threshold even while the cached forecast is valid.
const {app}=await uiModel([make('a',0,6*D,[70])],[records[0]],now);
await app.loadHistory();
await app.requestForecasts();
app.now=now+10000;
assert.doesNotMatch(app.overviewForecast.message,/less than a minute/);
app.now+=1000;
assert.match(app.overviewForecast.message,/less than a minute/);
app.now=now;
for(const [seconds,tight] of [[59,true],[60,false],[61,false]]) {
  const blocked={id:'x',capacity:.1,balance:.1,next:6,availableAt:seconds/D,
    resetClearsBlock:true,shortEligibleUntil:seconds/D,resets:[1]};
  const p=planUsage([blocked],.1);
  assert.equal(p.first.action,'redeem');
  assert.equal(p.steps[0].tightTiming,tight,'short-window margin '+seconds);
}
console.log('PASS C live warning boundary and covered short blocks');
for(const [seconds,expected] of [[-1,'Awaiting refresh'],[0,'Awaiting refresh'],[1,'1s'],[6,'6s'],
  [59,'59s'],[60,'1m'],[61,'1m 1s'],[8670,'2h 24m 30s']]) {
  check(app.timeLeft(sec+seconds)===expected,'D '+seconds+' seconds display as '+expected);
}
assert.equal(app.timeLeft(null),'Time unknown');
app.now+=1;
assert.equal(app.timeLeft(sec+1),'<1s');
assert.equal(app.timeLeft(sec+60),'59s');
assert.equal(app.timeLeft(sec+86400+60),'1d');
