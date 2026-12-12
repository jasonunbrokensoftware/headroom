// Fresh assertions against the unmodified 1.2.8 release. Failures are audit findings.
import assert from 'node:assert/strict';
import {summarizeUsage,uniqueAccounts,fullResets} from '../../src/Headroom/wwwroot/usage-totals.js';
import {prepareUsage,planUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {forecastUsage,commonPace} from '../../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
const now=Date.parse('2026-12-11T23:00:00Z'),sec=now/1000,day=86400;
const account=(id='a')=>({id,email:'audit@example.test',workspace:'Personal',workspaceId:'stable-personal-id',historyIdentity:'history-a',plan:'prolite',signedIn:true,error:null,updatedAt:new Date(now).toISOString(),usage:{accountId:'stable-personal-id',ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',remaining:50,resetsAt:sec+3*day}]}});
let passed=0,failed=0;
function check(name,test){try{test();passed++;console.log('PASS '+name);}catch(error){failed++;console.log('FAIL '+name+': '+error.message);}}
for(const bothMissing of [false,true])check('I1 duplicate personal workspace cannot add capacity when '+(bothMissing?'both emails are absent':'one email is absent'),()=>{
 const a=account(),b={...account('copy'),email:null};if(bothMissing)a.email=null;
 const summary=summarizeUsage([a,b],now),models=prepareUsage([a,b],now).entries;
 assert.ok((summary.weekly===null||summary.weekly<=.5)&&models.length<=1,'one 50% balance counted as '+summary.weekly+' weekly allowances; '+models.length+' strategy entries for the same workspace');
});
for(const state of ['pending','unknown'])check('D1 '+state+' full-clock estimate is not an unconditional next reset',()=>{
 const a=account();Object.assign(a.usage.quotas[0],{remaining:100,windowState:state});
 assert.equal(summarizeUsage([a],now).nextReset,null,'overview exposes a moving/uncertain date as Next reset');
});
check('C1 complete duplicate identities still count once',()=>assert.equal(summarizeUsage([account(),account('copy')],now).weekly,.5));
check('C2 distinct confirmed workspace IDs stay separate',()=>{
 const b=account('b');b.workspaceId='other';b.usage.accountId='other';assert.equal(uniqueAccounts([account(),b],now).length,2);
});
check('C3 fully anchored full allowance still has a confirmed date',()=>{
 const a=account();a.usage.quotas[0].remaining=100;assert.equal(summarizeUsage([a],now).nextReset,sec+3*day);
});
check('C4 mixed clocks select the confirmed automatic refill',()=>{
 const a=account();Object.assign(a.usage.quotas[0],{remaining:100,windowState:'pending',resetsAt:sec+7*day});
 const b=account('b');b.email='second@example.test';b.workspaceId='second';b.usage.accountId='second';assert.equal(summarizeUsage([a,b],now).nextReset,sec+3*day);
});
check('C5 lower and upper reset-eligibility boundaries stay distinct',()=>{
 for(const remaining of [79.99,80,80.01]){const a=account();a.usage.resetCount=1;a.usage.resets=[{id:'r',resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+day}];a.usage.quotas[0].remaining=remaining;assert.equal(prepareUsage([a],now).entries[0].redeemable,remaining<80);}
});
check('C6 conflicting reset details cannot resurrect a credit',()=>{
 const r={id:'r',resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+day};const i=fullResets({resetCount:1,resets:[r,{...r,expiresAt:sec-day},r]},sec);assert.equal(i.resets.length,0);assert.equal(i.unknown,1);
});
check('C7 precision boundary readings fail closed',()=>{
 for(const age of [-5001,90001]){const a=account();a.updatedAt=new Date(now-age).toISOString();assert.equal(prepareUsage([a],now).entries.length,0);}
});
check('C8 common-time consumption uses only actual overlap',()=>{
 const a=account(),b=account('b');b.historyIdentity='history-b';b.email='b@example.test';b.workspaceId='b';b.usage.accountId='b';
 const h=[{accountId:'a',identity:'history-a',intervals:[{start:sec-day,end:sec,consumedPercent:25,plan:'prolite'}]},{accountId:'b',identity:'history-b',intervals:[{start:sec-day/2,end:sec,consumedPercent:25,plan:'prolite'}]}];
 const p=commonPace([a,b],h,now);assert.equal(p.hours,12);assert.equal(p.rate,.75);
});
check('C9 normal reset retains old measured pace and matches Use next',()=>{
 const a=account();Object.assign(a.usage.quotas[0],{remaining:99,resetsAt:sec+7*day-60});
 const h=[{accountId:'a',identity:'history-a',intervals:[{start:sec-3*day,end:sec-2*day,consumedPercent:25,plan:'prolite'}]}];
 const f=forecastUsage([a],h,now);assert.equal(f.rate,.25);assert.equal(f.early,false);const r=recommendUsage([a],now,f.rate,f);assert.equal(r.next.id,f.first.id);assert.equal(r.next.action,f.first.action);
});
check('C10 resetting cannot retain the displaced free refill',()=>{
 const a={id:'a',capacity:1,balance:0,next:.25,availableAt:0,resets:[.01]};const p=planUsage([a],1,8);assert.equal(p.days,1);
});
check('C11 no automatic renewal is generated for an unused pending window',()=>{
 const a={id:'a',capacity:1,balance:1,next:Infinity,pendingWindow:true,availableAt:0,resets:[]};const p=planUsage([a],1,8);assert.equal(p.days,1);
});
console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
