import assert from 'node:assert/strict';
import {measurePace,simulateRunway,forecastUsage,historySeries,plotHistory} from '../src/Headroom/wwwroot/usage-history.js';
const now=Date.parse('2026-11-11T22:00:00Z'), day=86400;
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const model=(balance,rateReset=6,resets=[])=>({capacity:1,balance,next:rateReset,availableAt:0,resets});
const account=(id,remaining=50,plan='prolite')=>({id,email:id+'@example.com',workspace:'Personal',workspaceId:id,plan,signedIn:true,updatedAt:new Date(now).toISOString(),error:null,
  usage:{ordinaryUsageAllowed:remaining>0,quotas:[{bucketId:'codex',windowMinutes:10080,windowState:'anchored',remaining,resetsAt:now/1000+3.5*day}],resetCount:0,resets:[]}});
let a=account('one');
let history={accountId:'one',observedDays:[{date:'2026-11-11',plan:'prolite',consumedPercent:6,coveredSeconds:6*3600}]};
close(measurePace(a,history,now).rate,.24);
assert.equal(measurePace(a,history,now).method,'observed');
close(measurePace(a,null,now).rate,1/7);
assert.equal(measurePace(a,null,now).method,'window');
assert.equal(measurePace(account('unused',100),null,now).rate,0);
history.observedDays[0].date='2026-10-01';
assert.equal(measurePace(a,history,now).method,'window');
console.log('PASS learned allowance pace, dated history, and explicitly early current-window fallback');

const learned={accountId:'one',observedDays:[{date:'2026-11-10',plan:'prolite',consumedPercent:30,coveredSeconds:86400}]};
const afterReset=account('one',100);
afterReset.usage.quotas[0].resetsAt=now/1000+7*day;
close(measurePace(afterReset,learned,now).rate,.3);
assert.equal(measurePace(afterReset,learned,now).method,'observed','A reset retains learned consumption');
afterReset.usage.quotas[0].remaining=60;
afterReset.usage.quotas[0].resetsAt=now/1000+7*day-2.5*3600;
close(measurePace(afterReset,learned,now).rate,.3,'A post-reset burst does not replace sufficient observations');
learned.observedDays[0].consumedPercent=0;
assert.equal(measurePace(afterReset,learned,now).rate,0);
assert.equal(measurePace(afterReset,learned,now).method,'observed','Observed idle time is learned evidence, not a reason to relearn');
learned.observedDays[0]={date:'2026-11-01',plan:'prolite',consumedPercent:30,coveredSeconds:86400};
const retained=measurePace(afterReset,learned,now);
close(retained.rate,.3);assert.equal(retained.retained,true);
learned.observedDays.push({date:'2026-11-11',plan:'prolite',consumedPercent:40,coveredSeconds:9000});
assert.equal(measurePace(afterReset,learned,now).method,'observed','Retain older history when a recent burst is the only recent sample');
learned.observedDays.push({date:'2026-11-10',plan:'prolite',consumedPercent:0,coveredSeconds:86400});
assert.equal(measurePace(afterReset,learned,now).retained,false,'Prefer the recent week once coverage is sufficient');
console.log('PASS resets retain learned pace, idle evidence, and older saved history before window fallback');

const recent=account('recent',72);
recent.usage.quotas[0].resetsAt=now/1000+7*day-4*3600;
close(measurePace(recent,null,now).rate,1.68);
assert.equal(measurePace(recent,null,now).method,'window');
assert.ok(forecastUsage([a,recent],[],now).days>0, 'A four-hour-old window no longer blocks the pooled forecast');
recent.usage.quotas[0].resetsAt=now/1000+7*day-10*60;
assert.equal(measurePace(recent,null,now).rate,null);
const waiting=forecastUsage([a,recent],[],now);
assert.equal(waiting.status,'learning'); assert.equal(waiting.waitSeconds,20*60);
assert.ok(waiting.message.includes(recent.email));
recent.usage.quotas[0].resetsAt=now/1000+7*day-30*60;
assert.equal(forecastUsage([a,recent],[],now).early,true);
assert.ok(forecastUsage([a,recent],[],now).rate>0);
recent.usage.quotas[0].resetsAt=null;
assert.equal(measurePace(recent,null,now).rate,null);
assert.equal(forecastUsage([recent],[],now).waitSeconds,null);
console.log('PASS early estimates after 30 minutes, pooled recent-reset accounts, and explicit settling waits');

close(simulateRunway([model(.5,1)],.2).days,6);
assert.equal(simulateRunway([model(.5,1)],.1).days,30);
close(simulateRunway([model(.1,6,[1])],1).days,1.1);
assert.ok(simulateRunway([model(.1,6,[.05])],1).days>1, 'A beneficial eligible partial reset is preserved before expiry');
close(simulateRunway([model(.1,6,[1])],1,30,false).days,.1);
const result=simulateRunway([model(.1,.5,[.4])],1);
close(result.days,1.1); // Redemption shifts the natural refill to day 7.1, not day 0.5.
assert.equal(result.redemptions,1);
close(simulateRunway([model(.2,6),model(.3,6)],1).days,.5);
assert.equal(simulateRunway([model(.5,.5)],1).days,1.5); // Exact boundary refill happens before exhaustion.
assert.equal(simulateRunway([model(0,2)],.1).days,0);
console.log('PASS scheduled refills, existing resets, expiry, shifted refresh dates, account switching, and exact boundaries');

let forecast=forecastUsage([a],[],now);
assert.equal(forecast.early,true); assert.ok(forecast.rate>0);
const duplicate={...a,id:'duplicate'};
close(forecastUsage([a,duplicate],[],now).rate,forecast.rate);
assert.equal(forecastUsage([{...a,updatedAt:null}],[],now).status,'unavailable');
assert.equal(forecastUsage([account('business',50,'business')],[],now).status,'unavailable');
assert.equal(forecastUsage([account('unused',100)],[],now).status,'quiet');
a.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:0,resetsAt:now/1000+3600});
forecast=forecastUsage([a],[],now); assert.equal(forecast.shortWindows,true); assert.equal(forecast.days,0); close(forecast.recovery,1/24);
a.usage.quotas[1].resetsAt=now/1000-1;
assert.equal(forecastUsage([a],[],now).status,'unavailable');
assert.equal(forecastUsage([account('empty',0)],[],now).days,0);
console.log('PASS duplicate accounts, unavailable readings, unknown plans, zero demand, and binding short windows');

const histories=[{accountId:'one',tokens:{days:[{date:'2026-11-07',tokens:100},{date:'2026-11-08',tokens:0},{date:'2026-11-10',tokens:200}]},
  points:[{at:now/1000-900,remaining:50,resets:1},{at:now/1000,remaining:null,resets:0}]}];
const series=historySeries([a],histories,now,7,'tokens');
const plot=plotHistory(series,now,7,'tokens');
assert.equal(series[0].points.length,3); assert.equal(series[0].points[1].value,0);
assert.equal((plot.lines[0].d.match(/M/g)||[]).length,2); // Missing day is a gap, not zero or a continuous line.
assert.equal(plot.empty,false); assert.equal(plot.max,200);
const capacity=plotHistory(historySeries([a],histories,now,7,'remaining'),now,7,'remaining');
assert.equal(capacity.lines[0].dots.length,1); assert.equal(capacity.max,100);
assert.equal(plotHistory([],now,7,'tokens').empty,true);
console.log('PASS account-wide graph data preserves real zeroes, missing days, and unknown balances');
const other=account('other'), palette=[a,other,duplicate];
const allSeries=historySeries(palette,histories,now,7,'tokens',palette);
const selectedSeries=historySeries([other],histories,now,7,'tokens',palette);
assert.equal(selectedSeries[0].color,allSeries.find(line=>line.id===other.id).color);
assert.equal(historySeries([duplicate],histories,now,7,'tokens',palette)[0].id,duplicate.id);
console.log('PASS account colors stay stable across filtering and duplicate profiles remain individually selectable');
