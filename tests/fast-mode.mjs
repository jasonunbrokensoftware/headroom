import assert from 'node:assert/strict';
import {make,history,now,D,sec} from './audit-134/fixture.mjs';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';

const normal=make('a',90,6*D);
const speed=(a=normal,h=history('a',2),...options)=>forecastUsage([a],[h],now,...options).speed?.factor;
assert.equal(speed(),2.5);
assert.equal(speed(normal,history('a',5)),1);
assert.equal(speed(make('a',90,6*D,[2*D,4*D]),history('a',5)),1,'no reliance on banked resets');
assert.equal(speed(make('a',90,1800)),1,'weekly deadline in half an hour');
assert.equal(speed(make('a',0,6*D,[D])),undefined,'redeem first');
assert.equal(speed(make('a',100,7*D),history('a',3.1)),1,'floating clock cannot refill inside this week');
assert.equal(speed(make('a',100,7*D)),2.5,'enough without any refill');
const unknown=make('a',90,6*D);
unknown.usage.quotas[0].resetsAt=null;
assert.equal(speed(unknown),1);
const short=make('a',90,6*D);
short.usage.quotas.push({bucketId:'codex',remaining:80,windowMinutes:300,resetsAt:sec+5*3600});
assert.equal(speed(short),1);
const plus=history('a',1);
plus.intervals[0].plan='plus';
assert.equal(speed(make('a',90,6*D,[],'plus'),plus),1,'Plus can have an unmeasured short limit');

// 60% must last five days until the first refill. Demand at a buffered daily
// rate r is r*(5 + (factor-1)/24). The next full balance covers days 6 and 7.
for (const [pct,factor] of [[2.46,2.5],[2.47,2],[2.485,1]]) {
  const account=make('a',60,5*D);
  assert.equal(speed(account,history('a',pct)),factor);
}
const accounts=[make('a',2,D),make('b',90,6*D)];
const histories=[history('a',2),history('b',1)];
const projection=forecastUsage(accounts,histories,now);
assert.equal(projection.first.id,'a');
assert.equal(projection.speed.factor,2.5,'second account can bridge the first refill');
assert.equal(forecastUsage(accounts.toReversed(),histories,now).speed.factor,2.5);
// At 12% per day, the hour costs 1.2% or 1.5% after the 20% buffer.
assert.equal(forecastUsage([make('a',1.2,D),accounts[1]],histories,now).speed.factor,2,'first account must cover the entire Fast hour');
assert.equal(forecastUsage([make('a',.8,D),accounts[1]],histories,now).speed.factor,1);
assert.equal(forecastUsage(accounts, [history('a',1,5),histories[1]],now).speed, null,'extrapolated pace');
assert.equal(speed(normal,history('a',0)),undefined,'no pace');
assert.equal(speed({...normal,updatedAt:new Date(now-120000).toISOString()}),undefined);
assert.equal(speed(normal,history('a',2),1.5),undefined,'scenario pace is not Fast');
assert.equal(speed(normal,history('a',2),1,false),undefined,'custom scenario');
const old=history('a',1);
old.intervals[0].start-=10*D;
old.intervals[0].end-=10*D;
assert.equal(speed(normal,old),undefined,'retained history alone');
console.log('PASS speed guidance, cost thresholds, weekly coverage, schedule conflicts, data quality and custom scenarios');
