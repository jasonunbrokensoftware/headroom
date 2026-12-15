import assert from 'node:assert/strict';
import {make,history,now,D,sec} from './audit-134/fixture.mjs';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {uiModel} from './ui-model.mjs';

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

// A one-hour Fast session still fits at equality. The live clock must
// retire both Fast rates on the next tick, without disturbing the worker.
for(const [left,pct,factor] of [[90,2,2.5],[1.2,5,2]]) {
  for(const delay of [0,1,30,59,60]) {
    const a=make('a',left,3600+delay), h=history('a',pct,12);
    const {app,requests}=await uiModel([a],[h],now);
    await app.loadHistory();
    await app.requestForecasts();
    const initial=app.analysisResult, calls=requests.length;
    assert.equal(app.speedAdvice.factor,factor);
    for(const ms of [delay*1000,delay*1000+1,59999].filter(ms=>ms<60000)) {
      app.now=now+ms;
      await app.requestForecasts();
      const fresh=forecastUsage([a],[h],app.now);
      assert.equal(app.speedAdvice.factor,fresh.speed.factor,'refill in '+(3600+delay)+'s at elapsed '+ms+'ms');
      assert.equal(app.speedAdvice.reason,fresh.speed.reason);
      assert.equal(app.overviewForecast.speed.factor,fresh.speed.factor);
      assert.equal(app.recommendation.next.id,'a');
      assert.equal(app.analysisResult,initial);
      assert.equal(requests.length,calls);
    }
    app.now=now+60000;
    await app.requestForecasts();
    assert.equal(requests.length,calls+1,'retain the normal one-minute refresh');
    assert.equal(app.speedAdvice.factor,delay===60?factor:1);
  }
}
console.log('PASS both Fast rates follow the refill boundary without rerunning the forecast');

// Time may advance while the worker is still running. The result's
// original timestamp, not its arrival, determines the remaining interval.
{
  const {app,client}=await uiModel([make('a',90,3601)],[history('a',2,12)],now);
  const run=client.run;
  client.run=async payload=>{
    const result=await run(payload);
    app.now=now+2000;
    return result;
  };
  await app.loadHistory();
  await app.requestForecasts();
  assert.equal(app.analysisResult.overview.speed.factor,2.5,'worker saw more than an hour');
  assert.equal(app.speedAdvice.factor,1,'late reply cannot revive Fast');
  assert.equal(app.recommendation.next.id,'a');
}

// An unrelated refill can split the timeline while work stays on A.
// It must not trigger a false switch to Standard.
{
  const {app}=await uiModel([make('a',60,4*D),make('b',0,3601)],
    [history('a',5,12),history('b',0,12)],now);
  await app.loadHistory();
  await app.requestForecasts();
  app.now=now+2000;
  assert.equal(app.recommendation.next.id,'a');
  assert.equal(app.speedAdvice.factor,2.5);
  for(const [key,value] of [['stopped',true],['historyError','offline'],['connectionError','offline'],
      ['historyWanted','revision-2'],['analysisBusy',true]]) {
    const old=app[key];
    app[key]=value;
    assert.ok(!app.speedAdvice,'no stale advice when '+key);
    app[key]=old;
  }
}
console.log('PASS delayed worker, unrelated refill and stale speed advice guards');
