import assert from 'node:assert/strict';

// Continuous trace replay, separate from the integer optimizer. 'unit' is
// the number of seconds of work supplied by one Pro 100 weekly allowance.
const epsilon = 0.001;
const close = (a,b,label) => assert.ok(a === b ||
  (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= epsilon),
  `${label}: expected ${b}, received ${a}`);

export function checkTrace(accounts, horizon, result, margin = 0) {
  const ledger = new Map(accounts.map(a => [a.id,{...a,credits:[...a.credits]}]));
  let time = 0, used = 0, discarded = 0, tight = 0;
  for (const s of result.steps) {
    close(s.at,time,'discontinuous work');
    assert.ok(s.until >= s.at && s.until <= horizon + epsilon, 'invalid step duration');
    for (const a of ledger.values()) {
      if (a.due !== null && a.due <= time+epsilon) {
        discarded += a.left;
        a.left = a.full;
        a.due = null;
      }
    }
    const target = ledger.get(s.id);
    assert.ok(target,'unknown account');
    assert.ok(s.until > time || (s.action === 'redeem' && s.until === time),
      'backwards step or zero-time work');
    if (s.action === 'redeem') {
      const a = target;
      const limit = a.due ?? Infinity;
      const blocked = a.blocked > time+epsilon;
      assert.ok(!blocked || a.clears,'uncovered restriction');
      const weekly = a.left < 0.8*a.full - epsilon ? limit : 0;
      const cutoff = Math.max(weekly,a.qualifies,blocked ? a.blocked : 0);
      assert.ok(cutoff > time+epsilon,'ineligible redemption');
      while (a.credits[0] <= time+epsilon) a.credits.shift();
      assert.ok(a.credits.length,'expired or missing credit');
      const expires = a.credits.shift();
      const deadline = Math.min(cutoff,expires);
      assert.ok(deadline-time >= margin-epsilon,'insufficient margin');
      const narrow = deadline-time < 60-epsilon;
      if (s.metadata) {
        close(s.metadata.expires,expires,'credit expiry');
        close(s.metadata.balance,a.left,'reset balance');
        close(s.metadata.displaced,a.left < a.full-epsilon ? limit : null,'displaced clock');
        close(s.metadata.deadline,deadline,'eligibility deadline');
        assert.equal(s.metadata.tight,narrow,'timing warning');
      }
      if (narrow) tight++;
      if (a.left < a.full-epsilon) {
        discarded += a.left;
        a.left = a.full;
        a.due = null;
      }
      a.blocked = a.qualifies = 0;
      used++;
    } else {
      assert.equal(s.action,'use');
      assert.equal(s.spend ?? s.id,s.id,'wrong work account');
    }
    if (s.until > time) {
      const work = ledger.get(s.spend ?? s.id);
      assert.ok(work && work.blocked <= time+epsilon,'unavailable account');
      work.due ??= time+604800;
      for (const a of ledger.values()) {
        assert.ok(a.due === null || a.due >= s.until-epsilon,'skipped weekly refill');
      }
      work.left -= s.until-time;
      assert.ok(work.left >= -epsilon,'overspent balance');
    }
    time = s.until;
  }
  close(time,result.end,'reported runway');
  assert.equal(used,result.used,'reset count');
  if (result.discarded !== undefined) close(result.discarded,discarded,'discarded allowance');
  return {end:time,used,discarded,tight};
}

export function checkPlan(accounts, horizon, plan, unit) {
  const seconds = t => t === null ? null : t*86400;
  assert.ok(Number.isFinite(plan.days) && Number.isFinite(plan.waste));
  for (const s of plan.steps) {
    assert.ok(Number.isFinite(s.day) && Number.isFinite(s.until) && s.spendingId != null);
  }
  const steps = plan.steps.map(s => ({
    id:s.id, action:s.action, spend:s.spendingId, at:seconds(s.day), until:seconds(s.until),
    metadata:s.action === 'redeem' ? {
      balance:s.previousBalance*unit, displaced:seconds(s.displaced),
      deadline:seconds(s.redemptionDeadline), expires:seconds(s.resetExpiresAt), tight:s.tightTiming
    } : null
  }));
  assert.equal(plan.first?.id,steps[0]?.id,'first account');
  assert.equal(plan.first?.action,steps[0]?.action,'first action');
  return checkTrace(accounts,horizon,{
    steps, end:seconds(plan.days), used:plan.redemptions, discarded:plan.waste*unit
  });
}

// A feasible schedule is a lower bound for the continuous planner. Enforce
// reset and waste limits on equal or shorter results. Never waive legality.
export function compare(actual, reference, {bounded=false} = {}) {
  const loss = reference.end - actual.end;
  const tolerance = bounded ? Math.min(300,0.001*reference.end) : 0;
  assert.ok(loss <= tolerance+epsilon,`lost ${loss}s vs feasible schedule (limit ${tolerance}s)`);
  if (loss >= -epsilon) {
    assert.ok(actual.used <= reference.used,'unnecessary reset');
    if (actual.used === reference.used) {
      assert.ok(actual.discarded <= reference.discarded+tolerance+epsilon,'excess discard');
    }
  }
  return Math.max(0,loss);
}
