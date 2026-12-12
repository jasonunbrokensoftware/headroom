// Fresh normalization/property audit after the 1.2.8 defect fixes.
import assert from 'node:assert/strict';
import {summarizeUsage} from '../src/Headroom/wwwroot/usage-totals.js';
import {prepareUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';
const now=Date.parse('2026-12-11T23:00:00Z'),sec=now/1000,DAY=86400;
const account=(id='a')=>({id,email:'audit@example.test',workspace:'Personal',workspaceId:'stable',plan:'prolite',signedIn:true,error:null,updatedAt:new Date(now).toISOString(),usage:{accountId:'stable',ordinaryUsageAllowed:true,resetCount:1,resets:[{id:'r',resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+DAY}],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,plan:'prolite',remaining:50,resetsAt:sec+3*DAY,windowState:'anchored'}]}});
let comparisons=0;
for(const email of [null,'audit@example.test','renamed@example.test'])for(const plan of [null,'prolite'])for(const workspace of ['Personal','Workspace stable'])for(const routing of [null,'stable'])for(const reversed of [false,true]){
 const a=account(),b={...account('b'),email,plan,workspace,workspaceId:routing};const inputs=reversed?[b,a]:[a,b];
 const totals=summarizeUsage(inputs,now),models=prepareUsage(inputs,now);
 assert.equal(totals.weekly,.5,JSON.stringify({email,plan,workspace,routing,reversed,weekly:totals.weekly}));
 assert.equal(totals.banked,1);assert.equal(totals.resetCount,1);assert.equal(models.entries.length,1);comparisons++;
}
console.log('PASS '+comparisons+' fresh identity/metadata/order variants preserve one allowance and reset inventory');
for(const state of ['pending','unknown',undefined])for(const days of [.1,3,7]){
 const a=account();Object.assign(a.usage.quotas[0],{remaining:100,windowState:state,resetsAt:sec+days*DAY});a.usage.resetCount=0;a.usage.resets=[];
 const histories=[{accountId:a.id,intervals:[{start:sec-DAY,end:sec,plan:'prolite',consumedPercent:25}]}];
 const f=forecastUsage([a],histories,now);assert.equal(f.uncertainWindow,true);assert.equal(summarizeUsage([a],now).nextReset,null);
 const r=recommendUsage([a],now,f.rate,f);assert.equal(r.next.id,f.first.id);assert.equal(r.next.action,f.first.action);assert.match(r.next.caution,/no confirmed running weekly clock/);
}
console.log('PASS nine fresh rounded-full timing scenarios stay conditional and align forecast with recommendation');
for(let i=0;i<20;i++){
 const a=account('a'),b=account('b');b.workspaceId=b.usage.accountId='other';b.email='other@example.test';
 Object.assign(a.usage.quotas[0],{remaining:100,windowState:'pending',resetsAt:sec+(1+i)*100});
 b.usage.quotas[0].resetsAt=sec+(1+i)*DAY;
 assert.equal(summarizeUsage([a,b],now).nextReset,b.usage.quotas[0].resetsAt);
}
console.log('PASS twenty mixed-account overview dates exclude earlier moving estimates');
