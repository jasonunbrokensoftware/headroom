import assert from 'node:assert/strict';
import {make,history,now} from '../audit-134/fixture.mjs';
import {forecastUsage} from '../../src/Headroom/wwwroot/usage-history.js';

// Each weekly balance can supply any part of its availability interval.
// Reserve the first Fast hour, then check every subset of the remaining
// demand intervals against its total reachable supply (the max-flow
// min-cut condition). No production scheduling or greedy allocation helpers.
// One Pro 100 allowance = 100,000,000 units. A decline of p hundredths of a
// percent over six hours costs 2,000*p units/hour including the 20% buffer.
function coversWeek(rows, first, p, factor) {
  const hourly = 2000*p;
  const premium = hourly*factor;
  if (first.left < premium || first.due < 1) return false;
  const ends = [...new Set([1,168,...rows.map(a=>a.due).filter(h=>h>1 && h<168)])].sort((a,b)=>a-b);
  const slices = ends.slice(1).map((end,i)=>({start:ends[i],end}));
  const supplies = rows.flatMap(a=>[
    {start:0,end:a.due,amount:a.left-(a===first ? premium : 0)},
    {start:a.due,end:168,amount:a.full}
  ]);
  for (let mask=1; mask<2**slices.length; mask++) {
    const demand = slices.filter((_,i)=>mask & (1<<i));
    const hours = demand.reduce((sum,s)=>sum+s.end-s.start,0);
    const reachable = supplies.filter(a=>demand.some(s=>a.start<=s.start && a.end>=s.end));
    if (hours*hourly > reachable.reduce((sum,a)=>sum+a.amount,0)) return false;
  }
  return true;
}

export function speedChecks() {
  let seed = 0xdec15;
  const rand = n => {
    seed = (Math.imul(1664525,seed)+1013904223)>>>0;
    return Math.floor(seed/4294967296*n);
  };
  const results = {1:0,2:0,2.5:0};
  for (let i=0;i<240;i++) {
    const rows = Array.from({length:1+rand(4)},(_,j)=>{
      const weight = [1,2,5][j===0 ? 0 : rand(3)];
      const pct = j===0 ? 1+rand(99) : rand(100);
      return {id:'p'+j,plan:({1:'prolite',2:'pro',5:'promax'})[weight],
        full:100000000*weight,left:1000000*weight*pct,pct,due:1+rand(168)};
    });
    // Broad paces and cases one hundredth of a percent apart near the cutoff.
    const p = i<9 ? 242+i : 10+rand(3200);
    if (i<9) rows.splice(0,rows.length,{id:'p0',plan:'prolite',full:100000000,left:60000000,pct:60,due:120});
    const accounts = rows.map(a=>make(a.id,a.pct,a.due*3600,[],a.plan));
    const histories = rows.map((a,j)=>{
      const h = history(a.id,j===0?p/100:0,6);
      h.intervals[0].plan = a.plan;
      return h;
    });
    const f = forecastUsage(accounts,histories,now);
    assert.ok(Math.abs(f.rate-p/2500)<1e-10);
    const first = rows.find(a=>a.id===f.first.id);
    const uninterrupted = f.steps.filter(s=>s.day*24<1-1e-9)
      .every(s=>s.action==='use' && s.spendingId===first.id);
    const expected = uninterrupted && coversWeek(rows,first,p,2.5) ? 2.5 :
      uninterrupted && coversWeek(rows,first,p,2) ? 2 : 1;
    if (expected>1) assert.ok(f.days>=7,'covered week missed in forecast');
    assert.equal(f.speed?.factor,expected,JSON.stringify({i,p,first:first.id,rows}));
    results[expected]++;
  }
  assert.ok(Object.values(results).every(n=>n>0));
  console.log('PASS 240 Fast decisions against independent supply cuts',results);
}
