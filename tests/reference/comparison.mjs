import assert from 'node:assert/strict';
import {optimum, refillChain} from './solver.mjs';
import {checkTrace, checkPlan, compare} from './check.mjs';
import {account, selfTest} from './self-test.mjs';
import {speedChecks} from './speed.mjs';
import {make, history, now, sec} from '../audit-134/fixture.mjs';
import {planUsage, computationBudget} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {forecastUsage} from '../../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';

const day = 86400;
const horizon = 30*day;
const close = (x,y) => Math.abs(x-y) < 0.001;
const models = (roster, unit) => roster.map(a => ({
  id:a.id, capacity:a.full/unit, balance:a.left/unit,
  pendingWindow:a.due === null, next:a.due === null ? Infinity : a.due/day,
  availableAt:a.blocked/day, resetAllowed:true, resetClearsBlock:a.clears,
  shortEligibleUntil:a.qualifies/day, useDeadline:a.blocked || !a.qualifies ? Infinity : a.qualifies/day,
  resets:a.credits.map(t=>t/day)
}));

function context(label, roster, fn) {
  try { fn(); }
  catch (error) {
    console.error(label,JSON.stringify(roster));
    throw error;
  }
}

selfTest();
speedChecks();

// Enumerate a Cartesian product, preserving ties and both account orders.
// A grid optimum is a feasible lower bound when production may switch
// between grid points. A longer continuous result must still replay.
const slot = 6*3600;
const gridAccount = (id,full,left,due,expiry,options) => account(id,full*slot,left*slot,
  due === null ? null : due*slot,expiry.map(t=>t*slot),options);
let checked = 0, longer = 0, ties = 0, states = 0;
function grid(roster, slots) {
  context('grid '+slots,roster,()=>{
    const limit = slots*slot;
    const best = optimum(roster,limit,slot);
    checkTrace(roster,limit,best,60);
    const plan = planUsage(models(roster,day),1,limit/day);
    const actual = checkPlan(roster,limit,plan,day);
    compare(actual,best);
    if (matchesGrid(plan,actual,best)) {
      const first = best.first;
      if (first.length > 1) ties++;
      assert.ok(plan.first ? first.some(s=>s.id===plan.first.id && s.action===plan.first.action)
        : !first.length,'first action outside optimal set');
    }
    if (actual.end > best.end+0.001) longer++;
    checked++;
    states += best.visited;
  });
}

function matchesGrid(plan,actual,best) {
  return close(best.end,actual.end) && best.used === actual.used &&
    close(best.discarded,actual.discarded) &&
    plan.steps.every(s=>close(s.until*day,Math.round(s.until*day/slot)*slot));
}

for (const left of [0,1,3,4]) for (const due of [2,7,null]) {
  if (due === null && left !== 4) continue;
  for (const credits of [[],[2],[6],[3,8]]) {
    const a = gridAccount('a',4,left,due,credits);
    grid([a],14);
    for (const b of [
      gridAccount('b',4,0,5,[]),
      gridAccount('b',4,0,1,[],{blocked:4*slot,qualifies:4*slot}),
      gridAccount('b',8,2,4,[]),
      gridAccount('b',4,4,null,[]),
      gridAccount('b',4,1,6,[4])
    ]) {
      grid([a,b],14);
      grid([b,a],14);
    }
  }
}
for (const left of [0,1,3]) for (const block of [0,slot,3*slot]) {
  for (const clears of [true,false]) {
    grid([gridAccount('a',4,left,7,[2],{blocked:block,qualifies:clears?block:0,clears}),
      gridAccount('b',4,1,5,[])],12);
  }
}
// The same week can start at different instants, including after a
// qualifying short-window redemption on an already full balance.
for (const due of [null,3,22]) {
  grid([gridAccount('a',20,20,due,[]),gridAccount('b',12,12,null,[])],56);
  grid([gridAccount('a',20,20,due,[2],{blocked:3*slot,qualifies:3*slot})],48);
}
// Three simultaneous balances and competing deadlines. Rotate which ID
// is listed first, and keep the horizon short enough for full enumeration.
for (const left of [0,1,3]) for (const due of [2,5]) for (const expiry of [2,6]) {
  const roster = [gridAccount('a',4,left,7,[expiry]),gridAccount('b',4,1,due,[4]),
    gridAccount('c',4,2,6,[])];
  for (let i=0;i<3;i++) grid([...roster.slice(i),...roster.slice(0,i)],12);
}
assert.equal(checked,456);
assert.ok(ties>0 && longer>0);
console.log('PASS exhaustive comparison', {checked, states, longer, ties});

// Compare actual dashboard advice on competing accounts. The planner is
// free to choose a different witness if its continuous path is better.
let advice = 0, uniquelyBest = 0;
const choices = new Set();
for (const left of [0,1,2,3]) for (const expiry of [2,5]) for (const peer of [
  gridAccount('b',4,0,3,[]),gridAccount('b',4,1,2,[]),
  gridAccount('b',4,2,4,[7]),gridAccount('b',8,1,1,[])
]) for (const reverse of [false,true]) {
  const roster = [gridAccount('a',4,left,15,[expiry]),peer];
  if (reverse) roster.reverse();
  context('Use next',roster,()=>{
    const best = optimum(roster,horizon,slot);
    checkTrace(roster,horizon,best,60);
    const accounts = roster.map(a=>make(a.id,100*a.left/a.full,a.due,a.credits,
      a.full === day ? 'prolite' : 'pro'));
    const histories = accounts.map(a=>{
      const h = history(a.id,a.id === 'a' ? 25 : 0);
      h.intervals[0].plan = a.plan;
      return h;
    });
    const f = forecastUsage(accounts,histories,now);
    assert.equal(f.rate,1);
    const actual = checkPlan(roster,horizon,f,day);
    compare(actual,best);
    const rec = recommendUsage(accounts,now,f.rate,f);
    assert.equal(rec.planned,true);
    assert.equal(rec.next.id,f.first.id);
    assert.equal(rec.next.action,f.first.action);
    choices.add(rec.next.id+' '+rec.next.action);
    if (matchesGrid(f,actual,best) && best.first.length === 1) {
      assert.deepEqual({id:rec.next.id,action:rec.next.action},best.first[0]);
      uniquelyBest++;
    }
    advice++;
  });
}
assert.equal(advice,64);
assert.ok(uniquelyBest > 0 && ['a use','b use','a redeem'].every(k=>choices.has(k)));
console.log('PASS competing Use next choices', {advice, uniquelyBest});

// End-to-end through raw plan readings and measured history. Vary the
// number of earlier refills, both orders of the weekly and Plus clocks,
// and every second through the last polling interval. The reference is
// evaluated twice and both schedules are checked independently.
let cases = 0, warnings = 0;
const misses = [], pairs = new Map();
function chain(early, clock, delay, reverse) {
  const plus = clock !== 'weekly';
  const unit = plus ? 14400 : 43200;
  const expiry = plus ? 3600 : 7200;
  const unlock = expiry-60 + (early+1)*unit + delay;
  const a = account('a',unit,unit*0.4,6*day,[expiry]);
  const peers = Array.from({length:early},(_,i)=>account('b'+i,unit,0,10800+3600*i));
  const block = plus ? clock === 'weekly first' ? unlock : 3600 : 0;
  const last = account('z',plus?unit/10:unit,0,clock==='weekly first'?3600:unlock,[],
    {blocked:block,qualifies:block});
  const roster = [a,...peers,last];
  context('chain '+clock+' delay '+delay,roster,()=>{
    const safe = refillChain(roster,5*day,60);
    const legal = refillChain(roster,5*day,1);
    checkTrace(roster,5*day,safe,60);
    checkTrace(roster,5*day,legal,1);
    assert.ok(legal.end >= safe.end);
    const accounts = roster.map(row=>{
      const plan = row === last && plus ? 'plus' : 'prolite';
      const raw = make(row.id,100*row.left/row.full,row.due,row.credits,plan);
      if (row.blocked) raw.usage.quotas.push({bucketId:'codex',windowMinutes:300,
        remaining:0,resetsAt:sec+row.blocked,plan});
      return raw;
    });
    if (reverse) accounts.reverse();
    const histories = accounts.map(raw=>{
      const h = history(raw.id,raw.id==='a'?50:0,plus?7:6);
      h.intervals[0].plan = raw.plan;
      if (plus && raw.id==='a') h.intervals = [
        {start:sec-21690,end:sec-7290,consumedPercent:100,plan:raw.plan},
        {start:sec-7200,end:sec,consumedPercent:50,plan:raw.plan}
      ];
      return h;
    });
    const f = forecastUsage(accounts,histories,now,1,true,reverse?computationBudget(10000):null);
    assert.ok(Math.abs(f.rate-day/unit)<1e-9);
    const rec = recommendUsage(accounts,now,f.rate,f).next;
    assert.equal(rec.id,'a');
    assert.equal(rec.action,'use');
    const actual = checkPlan(roster,horizon,f,unit);
    assert.equal(f.first.id,rec.id);
    assert.equal(f.first.action,rec.action);
    compare(actual,safe);
    assert.equal(actual.used,1);
    // A fractional second might cross a release that the last integer
    // second misses. These cases have integral releases and capacities.
    assert.ok(actual.end <= legal.end + 1.001,'exceeds continuous supply');
    assert.equal(!!actual.tight,/less than a minute/.test(f.message));
    warnings += Number(!!actual.tight);
    // Preserve the full minute unless a tighter legal handoff adds the
    // final account. Then give the user every second of margin possible.
    const bridge = safe.end < unlock && legal.end >= unlock;
    const expectedAt = expiry-60 + (bridge ? delay : 0);
    const expectedEnd = bridge ? unlock+last.full : safe.end;
    const step = f.steps.find(s=>s.action==='redeem');
    const at = step.day*day;
    assert.ok(at < expiry);
    assert.ok(close(rec.redeemAt-sec,at));
    if (actual.end < unlock-0.001) assert.ok(close(f.recovery*day,unlock));
    const outcome = {at:Math.round(at), end:Math.round(actual.end), tight:!!actual.tight};
    if (!close(at,expectedAt) || !close(actual.end,expectedEnd) || outcome.tight!==bridge ||
        (bridge && !f.steps.some(s=>s.spendingId==='z' && close(s.day*day,unlock)))) {
      misses.push({clock,early,delay,reverse,expectedAt,expectedEnd,...outcome});
    }
    if (plus) {
      const key = [delay,reverse].join('/');
      if (clock==='weekly first') pairs.set(key,outcome);
      else if (JSON.stringify(pairs.get(key))!==JSON.stringify(outcome))
        misses.push({clock:'swapped clocks',delay,reverse,weeklyFirst:pairs.get(key),shortFirst:outcome});
    }
    cases++;
  });
}
for (const reverse of [false,true]) for (const delay of [-1,...Array.from({length:62},(_,i)=>i)]) {
  for (const early of [0,1,2]) chain(early,'weekly',delay,reverse);
  for (const clock of ['weekly first','short first']) chain(0,clock,delay,reverse);
}
assert.equal(cases,630);
assert.equal(pairs.size,126);
for (const clock of ['weekly','weekly first','short first','swapped clocks']) {
  const errors = misses.filter(m=>m.clock===clock);
  if (errors.length) console.error('FAIL',clock,errors.length,errors.find(m=>m.delay===30)??errors[0]);
}
assert.equal(misses.length,0,'missed handoffs or inconsistent clock order');
assert.equal(warnings,590);
console.log('PASS second-by-second handoffs', {cases,warnings,clockPairs:pairs.size});

// Both peers need part of the same margin. Delaying only to the first
// reachable one still leaves a second gap. The peers have unequal plans.
for (const gaps of [[1,30],[15,59],[30,30],[30,60],[60,61]]) {
  const unit = 43200, normal = 7140;
  const b = normal+unit+gaps[0], c = normal+3*unit+gaps[1];
  const roster = [account('x',unit,17280,6*day,[7200]),
    account('y',2*unit,0,b),account('z',unit,0,c)];
  const best = refillChain(roster,5*day,1);
  checkTrace(roster,5*day,best,1);
  const delay = gaps[0]>=60 ? 0 : gaps[1]>=60 ? gaps[0] : gaps[1];
  for (const input of [roster,[...roster].reverse()]) {
    const p = planUsage(models(input,unit),2);
    const actual = checkPlan(input,horizon,p,unit);
    assert.equal(actual.used,1);
    assert.ok(close(actual.end,best.end-(59-delay)));
    assert.ok(close(p.steps.find(s=>s.action==='redeem').day*day,normal+delay));
    assert.equal(!!actual.tight,delay>0);
  }
}
console.log('PASS successive tight handoffs with unequal capacities and strict expiry');

// Force the previously observed four-account early cutoff without relying
// on CPU speed. Witness: save the first credit at t=0 while working on 1,
// restore 1 with 60s left, spend 0, 2 and the free refill on 3, then use
// the second credit on 0 to reach the new week on 2.
{
  const rate = 0.34775, unit = day/rate;
  const roster = [
    account('0',.1*unit,.099*unit,332135,[1,620306],{qualifies:11103}),
    account('1',.1*unit,.067*unit,530987,[1,2700],{qualifies:4804}),
    account('2',unit,.67*unit,264023,[1]),
    account('3',.1*unit,0,202481,[],{qualifies:2588})
  ];
  const steps = [];
  let time = 0;
  function spend(spend,until,reset) {
    steps.push({id:reset ?? spend, action:reset ? 'redeem' : 'use', spend, at:time, until});
    time = until;
  }
  spend('1',2640,'0');
  spend('1',time+.1*unit,'1');
  spend('0',time+.1*unit);
  const depleted = time+.67*unit;
  spend('2',202481);
  spend('3',time+.1*unit);
  spend('2',depleted+.1*unit);
  const restored = time+.1*unit;
  spend('0',264023,'0');
  spend('0',restored);
  spend('2',time+unit);
  const witness = checkTrace(roster,horizon,{steps,end:time,used:3});
  const input = models(roster,unit);
  const complete = planUsage(input,rate);
  const actual = checkPlan(roster,horizon,complete,unit);
  compare(actual,witness);
  let ticks = 0;
  const early = planUsage(input,rate,30,true,computationBudget(10000,()=>ticks++/8));
  if (early.budgetLimited) assert.equal(early.limitedSearch,true);
  const result = checkPlan(roster,horizon,early,unit);
  assert.deepEqual(early.first,complete.first,'forced cutoff changed the immediate decision');
  const loss = compare(result,witness,{bounded:early.budgetLimited});
  console.log('PASS four-account comparison', {witnessSeconds:Math.round(time),
    unbudgetedSeconds:Math.round(actual.end), forcedCutoffLossSeconds:Math.round(loss)});
}
