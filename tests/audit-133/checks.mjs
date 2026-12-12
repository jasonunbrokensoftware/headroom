import assert from 'node:assert/strict';
import {uiModel} from '../ui-model.mjs';
import {reconcileHistories} from '../../src/Headroom/wwwroot/usage-history.js';
const now=Date.parse('2026-12-12T20:00:00Z'),sec=now/1000;
const account=(id='a')=>({id,email:'same@example.test',workspace:'Personal',workspaceId:'same',historyIdentity:id,plan:'prolite',signedIn:true,
 error:null,busy:false,updatedAt:new Date(now-60000).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:0,resets:[],
 quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',plan:'prolite',remaining:17,resetsAt:sec+3*86400}]}});
const history={accountId:'a',identity:'a',intervals:[{start:sec-7*3600,end:sec,plan:'prolite',consumedPercent:84}]};
for(const delay of [0,1,499,500,999,1500,10000,60000]) {
 const f=await uiModel([account()],[history],now-delay,now);await f.app.loadHistory();await f.app.requestForecasts();
 assert.equal(f.requests.at(-1).now,now);assert.ok(Math.abs(f.app.overviewForecast.rate-2.88)<1e-9);assert.equal(f.app.overviewForecast.early,false);
 f.app.now=now+1000;await f.app.requestForecasts();assert.equal(f.requests.length,1);
 assert.ok(Math.abs(f.app.overviewForecast.days-(.17/2.88-1/86400))<1e-9);
}
const future={...history,intervals:[{...history.intervals[0],end:sec+10}]};
const f=await uiModel([account()],[future],now-500,now);await f.app.loadHistory();await f.app.requestForecasts();
assert.equal(f.app.overviewForecast.early,true);assert.equal(f.app.overviewForecast.hours,0);
const rollback=await uiModel([account()],[history],now+6000,now);await rollback.app.loadHistory();await rollback.app.requestForecasts();
assert.equal(rollback.app.now,now);assert.ok(Math.abs(rollback.app.overviewForecast.rate-2.88)<1e-9);
console.log('PASS receipt delays, cache reuse/aging, real future-data rejection, and clock rollback');

const at=delta=>new Date(now+delta).toISOString();
let permutations=0;
for(const legacy of [false,true])for(const intervals of [false,true])for(const reverse of [false,true]) {
 const accounts=[account('a'),account('b')];
 const hs=[{accountId:'a',identity:'a',tokens:{updatedAt:at(0),lifetimeTokens:100,lifetimeUpdatedAt:at(-7200000),
 days:[{date:'2026-12-10',tokens:100,updatedAt:at(-7200000)},{date:'2026-12-12',tokens:50,updatedAt:at(0)}]}},
 {accountId:'b',identity:'b',tokens:{updatedAt:at(-3600000),lifetimeTokens:175,lifetimeUpdatedAt:at(-3600000),days:[{date:'2026-12-10',tokens:125,updatedAt:at(-3600000)}]}}];
 if(legacy){hs[0].tokens.updatedAt=at(-7200000);for(const h of hs){delete h.tokens.lifetimeUpdatedAt;for(const d of h.tokens.days)delete d.updatedAt;}}
 if(intervals)for(const h of hs)h.intervals=[];
 if(reverse){accounts.reverse();hs.reverse();}
 const original=JSON.stringify(hs),merged=reconcileHistories(accounts,hs,now)[0].tokens;
 assert.equal(merged.days.find(d=>d.date==='2026-12-10').tokens,125);assert.equal(merged.lifetimeTokens,175);
 assert.equal(JSON.stringify(hs),original,'merging must not mutate source data');
 const a=hs.find(h=>h.identity==='a');a.tokens={updatedAt:at(0),lifetimeTokens:80,lifetimeUpdatedAt:at(0),days:[{date:'2026-12-10',tokens:80,updatedAt:at(0)}]};
 let result=reconcileHistories(accounts,hs,now)[0].tokens;assert.equal(result.days[0].tokens,80);assert.equal(result.lifetimeTokens,80);
 const b=hs.find(h=>h.identity==='b');b.tokens={updatedAt:at(86400000),lifetimeTokens:900,lifetimeUpdatedAt:at(86400000),days:[{date:'2026-12-10',tokens:900,updatedAt:at(86400000)}]};
 result=reconcileHistories(accounts,hs,now)[0].tokens;assert.equal(result.days[0].tokens,80);assert.equal(result.lifetimeTokens,80);
 // Backend receipt revisions preserve causal order after a clock correction,
 // including once wall time catches up with the old alias timestamp.
 b.tokens.lifetimeRevision=now+86400000;b.tokens.days[0].revision=now+86400000;
 a.tokens.lifetimeRevision=now+86400001;a.tokens.days[0].revision=now+86400001;
 result=reconcileHistories(accounts,hs,now+2*86400000)[0].tokens;
 assert.equal(result.days[0].tokens,80);assert.equal(result.lifetimeTokens,80);permutations++;
}
console.log(`PASS ${permutations} legacy/current token merge variants, absent intervals, source order, downward corrections, and future timestamps`);

const slow=account();slow.updatedAt=at(0);slow.usage.quotas[0].remaining=50;slow.usage.quotas[0].resetsAt=sec+86400;
const covered=await uiModel([slow],[{...history,intervals:[{start:sec-86400,end:sec,plan:'prolite',consumedPercent:10}]}],now);
await covered.app.loadHistory();await covered.app.requestForecasts();
const original=covered.app.overviewForecast;
for(const ms of [1,1000,30000,59000]){covered.app.now=now+ms;const shown=covered.app.overviewForecast;assert.equal(covered.app.runway(shown.days),'30+ days');assert.ok(Math.abs(shown.fasterDays-(original.fasterDays-ms/86400000))<1e-9);}
covered.app.now=now+60000;assert.equal(covered.app.overviewForecast.status,'learning');
console.log('PASS covered bounds stay explicit, finite busier estimates age consistently, and expired caches stop being displayed');
