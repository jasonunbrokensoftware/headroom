import assert from 'node:assert/strict';
import {optimum,refillChain} from './solver.mjs';
import {checkTrace,checkPlan,compare} from './check.mjs';

export const account = (id,full,left,due,credits=[],options={}) =>
  ({id,full,left,due,credits,blocked:0,qualifies:0,clears:true,...options});

export function selfTest() {
  const a = account('a',10,8,30,[1]);
  const b = account('b',10,0,30);
  function expect(roster, end, used, discarded, first, horizon=25, quantum=1) {
    const r = optimum(roster,horizon,quantum,1);
    checkTrace(roster,horizon,r,1);
    assert.deepEqual([r.end,r.used,r.discarded],[end,used,discarded]);
    assert.deepEqual(r.first.map(s=>s.id+' '+s.action).sort(),first);
  }
  expect([a],8,0,0,['a use']); // exactly 80% is not below 80%
  expect([{...a,credits:[2]}],11,1,7,['a use']);
  expect([{...a,qualifies:1}],10,1,8,['a redeem']);
  expect([{...b,blocked:3,credits:[1],clears:false}],0,0,0,[]);
  expect([{...b,blocked:3,credits:[1]}],10,1,0,['b redeem']);
  expect([{...a,left:3,due:4,credits:[4]}],13,1,0,['a use']); // replaced clock
  expect([{...a,left:3,due:3,credits:[3]}],13,0,0,['a use']);
  expect([{...a,left:4,due:2,credits:[]}],12,0,2,['a use']);
  expect([{...a,left:10,blocked:1,qualifies:1,due:2}],12,1,8,['a redeem']);
  expect([{...a,left:1,credits:[2,12]}],21,2,0,['a use']);
  expect([a,{...a,id:'b'}],16,0,0,['a use','b use']);
  expect([a,{...a,id:'b',left:3,due:2,credits:[]}],20,0,1,['b use']);
  expect([{...b,credits:[1]},{...b,id:'c',credits:[1]}],20,2,0,['b redeem','c redeem']);
  // Clock starts with use. Either full account can start the sequence.
  const day = 86400;
  expect([account('a',4*day,4*day,null),account('b',3*day,3*day,null)],
    14*day,0,0,['a use','b use'],14*day,day);

  // Compare the independent formula to exhaustive single-second search.
  let pairs=0;
  for (const delay of [0,1,2,3,4,5]) for (const blocked of [false,true]) {
    const roster = [account('x',12,6,80,[5]),account('y',5,0,7),
      account('z',8,0,blocked?6:17+delay,[],{blocked:blocked?17+delay:0})];
    for (const margin of [1,2,3,5,6]) {
      const exhaustive = optimum(roster,40,1,margin);
      const chain = refillChain(roster,40,margin);
      for (const p of [exhaustive,chain]) checkTrace(roster,40,p,margin);
      compare(chain,exhaustive);
      compare(exhaustive,chain);
      pairs++;
    }
  }
  assert.equal(pairs,60);
  assert.throws(()=>optimum([a],25,1,1,1),/state limit/);
  assert.throws(()=>optimum([a],25,2),/assert/i);
  const good = optimum([{...a,left:3,credits:[4]}],25,1,1);
  const replay = (roster,change) => {
    const p = structuredClone(good);
    change(p);
    checkTrace(roster,25,p);
  };
  const sample = [{...a,left:3,credits:[4]}];
  assert.throws(()=>replay(sample,p=>p.steps[0].until=4),/overspent/);
  assert.throws(()=>replay(sample,p=>p.steps[1].at=2),/discontinuous/);
  assert.throws(()=>replay([{...sample[0],credits:[3]}],()=>{}),/expired/);
  assert.throws(()=>replay([{...sample[0],blocked:1}],()=>{}),/unavailable/);
  assert.throws(()=>replay(sample,p=>p.end++),/runway/);
  const metadata = {balance:0,displaced:30,expires:4,deadline:4,tight:true};
  for (const [change,reason] of [
    [{displaced:0},/displaced clock/], [{tight:false},/timing warning/],
    [{expires:5},/credit expiry/], [{deadline:5},/eligibility deadline/]
  ]) {
    assert.throws(()=>replay(sample,p=>{
      p.steps.find(s=>s.action==='redeem').metadata = {...metadata,...change};
    }),reason);
  }
  assert.throws(()=>checkTrace([a],25,{end:1,used:1,steps:[
    {id:'a',action:'redeem',at:0,until:1}
  ]}),/ineligible/);
  assert.throws(()=>checkTrace([{...a,due:2}],25,{end:3,used:0,steps:[
    {id:'a',action:'use',at:0,until:3}
  ]}),/skipped weekly/);
  assert.throws(()=>checkPlan(sample,25,{days:0,waste:0,steps:[],first:{id:'x'}},1),/first account/);
  assert.throws(()=>compare({...good,used:2},good),/unnecessary/);
  assert.throws(()=>compare({...good,discarded:1},good),/discard/);
  assert.throws(()=>compare({...good,end:good.end-1},good),/lost/);
  for (const [end,limit] of [[10000,10],[600000,300]]) {
    const ref = {...good,end};
    compare({...ref,end:end-limit},ref,{bounded:true});
    assert.throws(()=>compare({...ref,end:end-limit-1},ref,{bounded:true}),/lost/);
  }
  console.log('PASS analytic optima, 60 exhaustive chain checks, invalid traces and tolerance boundaries');
}
