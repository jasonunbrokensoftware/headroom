import assert from 'node:assert/strict';
import {forecastUsage} from '../../src/Headroom/wwwroot/usage-history.js';
import {uiModel} from '../ui-model.mjs';
import {prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';

const now=Date.parse('2026-12-12T18:00:01Z'), snapshot=now-500, sec=now/1000;
function account(id,remaining,next,expiry=null) {
 return {id,email:id+'@example.test',workspace:'Personal',workspaceId:id,historyIdentity:id,
  plan:'prolite',signedIn:true,error:null,busy:false,updatedAt:new Date(now-60000).toISOString(),
  usage:{ordinaryUsageAllowed:remaining>0,resetCount:expiry===null?0:1,
   resets:expiry===null?[]:[{id:'reset-'+id,resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+expiry*86400}],
   quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',plan:'prolite',remaining,resetsAt:sec+next*86400}]}};
}
const accounts=[account('a',17,3),account('b',0,.25,.05)];
const histories=[
 {accountId:'a',identity:'a',intervals:[{start:sec-7*3600,end:sec,plan:'prolite',consumedPercent:84}]},
 {accountId:'b',identity:'b',intervals:[{start:sec-7*3600,end:sec-1,plan:'prolite',consumedPercent:0}]}
];
const correct=forecastUsage(accounts,histories,now), stale=forecastUsage(accounts,histories,snapshot);
// The defect is the UI choosing an old clock, not rejection of actual future
// input by the pure calculator. Exercise the production response path here.
const {app}=await uiModel(accounts,histories,snapshot,now);
await app.loadHistory();await app.requestForecasts();
const choice=app.recommendation;
assert.ok(stale.rate<correct.rate,'genuinely future intervals must still be excluded at the old clock');
const models=prepareUsage(accounts,now).entries.map(e=>e.model);
verifySchedule(models,correct.rate,correct);replay(models,correct.steps,correct.rate,correct.days);
// At 84% per seven hours, the last reported 17% lasts 85 minutes. B's reset expires
// after 72 minutes and its automatic refill is six hours away. Consuming
// the reset yields (1 + .17) / 2.88 days; waiting for the refill cannot.
assert.ok(Math.abs(correct.rate-2.88)<1e-8);
assert.ok(Math.abs(correct.days-1.17/2.88)<1e-8);
assert.deepEqual([correct.first.id,correct.first.action],['b','redeem']);
console.log('PASS independent resource arithmetic and both ledgers validate the aligned-clock strategy');
console.log(JSON.stringify({snapshot,now,correct:{rate:correct.rate,hours:correct.days*24,first:correct.first},
 stale:{rate:stale.rate,days:stale.days,first:stale.first}}));
assert.deepEqual([choice.next.id,choice.next.action],['b','redeem'],
 'A legitimate half-second response ordering difference must not turn an expiring-reset recommendation into use A / 30+ days');
console.log('PASS later history response preserves the reset recommendation');
