import assert from 'node:assert/strict';
import {uiModel} from '../ui-model.mjs';
import {now, D, make, history} from './fixture.mjs';

const account=make('a',17,3*D), records=[history('a',72)];
async function ready(at=now) {
  const f=await uiModel([account],records,at);
  await f.app.loadHistory();
  await f.app.requestForecasts();
  return f;
}

const cases=[];
async function check(name,test) {
  try { await test(); console.log('PASS '+name); }
  catch(error) { cases.push(name); console.error('FAIL '+name,error.message); }
}

await check('F1 wait for matching history and discard late results',async()=>{
  const {app,client,requests}=await ready();
  assert.ok(app.recommendation.next);
  const run=client.run;
  let finish;
  client.run=payload=>new Promise(resolve=>{finish=()=>run(payload).then(resolve);});
  app.analysisExpires=0;
  const obsolete=app.requestForecasts();
  app.historyWanted='revision-2';
  app.accounts[0].updatedAt=new Date(now+1000).toISOString();
  app.now+=1000;
  client.run=run;
  await app.requestForecasts();
  finish(); await obsolete;
  assert.equal(requests.length,2,'worker received mismatched history');
  assert.equal(app.recommendation.status,'loading');
  assert.equal(app.recommendation.next,null);
  assert.ok(app.overviewForecastLoading && app.forecastLoading);
  assert.equal(app.overviewForecast.days,null);
  assert.equal(app.forecast.days,null);
  app.api=async()=>{throw Error('offline');};
  await app.loadHistory();
  assert.equal(app.overviewForecast.status,'unavailable');
  assert.equal(app.recommendation.planned,false);
  assert.equal(app.forecastLoading,false);
  app.api=async()=>({accounts:records});
  await app.loadHistory(); await app.requestForecasts();
  assert.equal(requests.length,3);
  assert.equal(app.historyRevision,'revision-2');
  assert.equal(app.recommendation.planned,true);
  assert.ok(app.overviewForecastReady && app.forecastReady);
});

await check('F4 last valid and first invalid millisecond',async()=>{
  for(const ms of [89999,90000]) {
    const {app}=await ready(now+ms);
    assert.ok(app.overviewForecastReady);
    app.now=now+90000;
    assert.ok(app.overviewForecastReady && app.forecastReady);
    app.now++;
    assert.equal(app.overview.fresh,0);
    assert.equal(app.overviewForecast.days,null);
    assert.equal(app.forecast.days,null);
    assert.equal(app.recommendation.next,null);
    await app.requestForecasts();
    assert.equal(app.overviewForecastReady,false);
  }
  const {app}=await ready(now-5001);
  assert.equal(app.overviewForecastReady,false);
  app.now++;
  await app.requestForecasts();
  assert.equal(app.overviewForecastReady,true);
});

await check('F5 positive capacity never formats as zero',async()=>{
  const {app}=await ready();
  const fmt=new Intl.NumberFormat(undefined,{maximumFractionDigits:3});
  for(const left of [0,1,2,3,4,5,7,10,50,100]) {
    app.accounts=[make('p',left,5*D,[],'plus')];
    assert.equal(app.amount(app.overview.weekly),fmt.format(left/1000));
  }
  assert.notEqual(app.amount(0.00001),app.amount(0));
  assert.equal(app.amount(null),'Unavailable');
  assert.equal(app.amount(1.236),new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(1.236));
});

assert.deepEqual(cases,[]);
