// Independent integer model. All amounts are seconds of work at a fixed
// pace. No planner, parser, scoring or fixture imports.
import assert from 'node:assert/strict';

const WEEK = 7 * 86400;

function validate(accounts, horizon, quantum) {
  assert.ok(Number.isSafeInteger(quantum) && quantum > 0 && WEEK % quantum === 0);
  const aligned = t => Number.isSafeInteger(t) && t >= 0 && t % quantum === 0;
  assert.ok(accounts.length && aligned(horizon) && horizon > 0);
  assert.equal(new Set(accounts.map(a => a.id)).size, accounts.length);
  for (const a of accounts) {
    assert.ok(aligned(a.full) && a.full > 0 && aligned(a.left) && a.left <= a.full);
    assert.ok(a.due === null ? a.left === a.full : aligned(a.due) && a.due > 0);
    assert.ok(aligned(a.blocked) && aligned(a.qualifies));
    assert.ok(a.credits.every((t,i) => aligned(t) && t > 0 && (!i || t >= a.credits[i-1])));
  }
}

function rank(a,b) {
  return a.end - b.end || b.used - a.used || b.discarded - a.discarded;
}

// Enumerate every legal work slot and every zero-time redemption. A reset
// strictly reduces credit count and work advances time, so this is a DAG.
// The key retains account order and all clocks, even when capacities tie.
export function optimum(accounts, horizon, quantum, margin = 60, maxStates = 200000) {
  validate(accounts, horizon, quantum);
  assert.ok(Number.isSafeInteger(margin) && margin >= 1);
  const memo = new Map();
  let visited = 0;
  function solve(time, raw) {
    const stop = {end:time, used:0, discarded:0, path:null, first:[]};
    if (time === horizon) return stop;
    let lost = 0;
    const state = raw.map((a,i) => {
      if (a.due !== time) return a;
      lost += a.left;
      return {...a, left:accounts[i].full, due:null};
    });
    const key = JSON.stringify([time,state]);
    // Discarded allowance at the incoming refill belongs to this path,
    // even when the post-refill state has previously been solved.
    if (!memo.has(key)) {
      if (++visited > maxStates) throw Error('Reference state limit exceeded');
      let best = stop;
      function extend(i, action, after, elapsed, discarded) {
        const next = state.slice();
        next[i] = after;
        const tail = solve(time + elapsed, next);
        const id = accounts[i].id;
        const candidate = {
          end:tail.end, used:tail.used + Number(action === 'redeem'),
          discarded:tail.discarded + discarded,
          path:{id, action, at:time, until:time + elapsed, next:tail.path},
          first:[{id,action}]
        };
        if (rank(candidate,best) > 0) best = candidate;
        else if (rank(candidate,best) === 0) best.first.push(...candidate.first);
      }
      for (const [i,a] of state.entries()) {
        const {full, blocked, qualifies, credits, clears} = accounts[i];
        const locked = !a.cleared && time < blocked;
        if (a.left >= quantum && !locked) {
          extend(i, 'use', {...a, left:a.left - quantum, due:a.due ?? time + WEEK}, quantum, 0);
        }
        if (locked && !clears) continue;
        // Skip only expired credits. When redeeming, the oldest live one
        // must be used. Waiting without consuming would break continuity.
        const slot = credits.findIndex((t,j) => j >= a.cursor && t > time);
        if (slot < 0) continue;
        const weeklyEnd = 5*a.left < 4*full ? a.due : 0;
        const shortEnd = a.cleared ? 0 : Math.max(qualifies, clears ? blocked : 0);
        const close = Math.min(credits[slot], Math.max(weeklyEnd, shortEnd));
        if (close - time < margin) continue;
        const partial = a.left < full;
        extend(i, 'redeem', {left:full, due:partial ? null : a.due,
          cursor:slot+1, cleared:true}, 0, partial ? a.left : 0);
      }
      memo.set(key,best);
    }
    const best = memo.get(key);
    return {...best, discarded:best.discarded + lost};
  }
  const solution = solve(0, accounts.map(a => ({left:a.left, due:a.due, cursor:0, cleared:false})));
  const steps = [];
  for (let p = solution.path; p; p = p.next) {
    steps.push({id:p.id, action:p.action, at:p.at, until:p.until});
  }
  const {end, used, discarded, first} = solution;
  return {end, used, discarded, first, steps, visited};
}

// Exact one-second solution for one active balance with one credit, followed
// by any number of empty, uncredited accounts. Only the first account can
// work before expiry. Deferring redemption by one second saves one second
// of balance and cannot make any later release unreachable. After expiry
// the supply can only increase at known unlock times. No second cycle.
export function refillChain(accounts, horizon, margin = 60) {
  validate(accounts, horizon, 1);
  assert.ok(horizon <= WEEK && Number.isSafeInteger(margin) && margin > 0);
  const [source,...others] = accounts;
  const [expiry] = source.credits;
  assert.ok(source.credits.length === 1 && source.due > horizon && !source.blocked);
  assert.ok(source.left > 0 && source.left*5 < source.full*4 && expiry < horizon);
  const release = a => Math.max(a.due, a.blocked);
  assert.ok(others.every(a => a.left === 0 && !a.credits.length && release(a) >= expiry));
  others.sort((a,b) => release(a) - release(b));
  function schedule(resetAt) {
    const steps = [];
    let time = 0;
    function work(id, amount) {
      const end = Math.min(time+amount, horizon);
      // Split at weekly events for independent trace verification, even
      // when a different account is working through that event.
      while (time < end) {
        const until = Math.min(end,...others.map(a=>a.due).filter(t=>t>time));
        steps.push({id,action:'use',at:time,until});
        time = until;
      }
    }
    if (resetAt !== null) {
      work(source.id,resetAt);
      steps.push({id:source.id,action:'redeem',at:time,until:time});
    }
    work(source.id,resetAt === null ? source.left : source.full);
    for (const a of others) {
      if (release(a) > time || time === horizon) break;
      work(a.id,a.full);
    }
    return {end:time, used:Number(resetAt !== null),
      discarded:resetAt === null ? 0 : source.left-resetAt, steps};
  }
  const ordinary = schedule(null);
  const last = Math.min(source.left,expiry-margin);
  if (last < 0) return ordinary;
  const restored = schedule(last);
  return rank(restored,ordinary) > 0 ? restored : ordinary;
}
