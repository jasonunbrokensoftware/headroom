import assert from 'node:assert/strict';
import {account,now,sec,aliasHistoryFixture} from '../audit-129/fixtures.mjs';
import {accountIdentity,uniqueAccounts,summarizeUsage} from '../../src/Headroom/wwwroot/usage-totals.js';
import {reconcileHistories,forecastUsage} from '../../src/Headroom/wwwroot/usage-history.js';
import {planUsage,computationBudget,prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';

let seed=0x130a6c29;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n);};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
// Freshness, metadata completeness and input order must not choose the pace.
for(let i=0;i<32;i++){
 const f=aliasHistoryFixture();if(i&1)f.accounts.reverse();if(i&2)f.histories.reverse();
 const alias=f.accounts.find(a=>a.id==='alias');if(i&4){alias.plan='unknown';alias.usage.quotas[0].plan=null;}
 if(i&8)alias.email='AUDIT@example.test';if(i&16)alias.updatedAt=new Date(now-1000).toISOString();
 assert.equal(uniqueAccounts(f.accounts,now).length,1);
 // An authoritative unknown entitlement stays unknown; identity is still one resource.
 const fresh=uniqueAccounts(f.accounts,now)[0];const forecast=forecastUsage(f.accounts,f.histories,now);
 if(fresh.usage.quotas[0].plan){close(forecast.rate,1.2);close(forecast.days,5/12);assert.equal(forecast.early,false);}
 else assert.equal(forecast.status,'unavailable');
 const m=reconcileHistories(f.accounts,f.histories,now);assert.equal(m.length,2);for(const h of m)close(h.intervals.reduce((s,r)=>s+r.end-r.start,0),25200);
}
const a=account(),shared={...account('member'),plan:'business',email:'other@example.test'};shared.usage=structuredClone(a.usage);shared.usage.quotas[0].plan='business';
assert.notEqual(accountIdentity(a,[a,shared]),accountIdentity(shared,[a,shared]));
const conflict=structuredClone(a);conflict.id='conflict';conflict.usage.accountId='another-workspace';assert.equal(uniqueAccounts([a,conflict],now).length,2);
const elsewhere=structuredClone(a);elsewhere.id='elsewhere';elsewhere.workspaceId='different';elsewhere.usage.accountId='different';assert.equal(uniqueAccounts([a,elsewhere],now).length,2);

// Independent integer-second oracle: pick the longest source at each instant.
// It does not use either production sweep or a scheduler's output as its truth.
for(let test=0;test<240;test++){
 const profiles=Array.from({length:3},(_,i)=>({...account('alias-'+i),historyIdentity:'source-'+i}));
 const histories=profiles.map((p,i)=>{const intervals=[];let t=sec-500;for(let j=0;j<12;j++){t+=rand(12);const length=1+rand(20);intervals.push({start:t,end:t+length,plan:test>=120&&rand(3)===0?'unknown':i===1?'pro':'prolite',consumedPercent:(1+rand(5))*length/100});t+=length;}return {accountId:p.id,identity:p.historyIdentity,intervals};});
 const ranked=histories.slice().sort((a,b)=>b.intervals.reduce((n,r)=>n+(r.plan==='unknown'?0:r.end-r.start),0)-a.intervals.reduce((n,r)=>n+(r.plan==='unknown'?0:r.end-r.start),0)||a.identity.localeCompare(b.identity));
 let seconds=0,consumed=0;
 for(let t=sec-500;t<sec;t++){const present=ranked.map(h=>h.intervals.find(r=>r.start<=t&&r.end>t)).filter(Boolean);const row=present.find(r=>r.plan!=='unknown')||present[0];if(row){seconds++;consumed+=row.consumedPercent/(row.end-row.start)*(row.plan==='unknown'?0:row.plan==='pro'?2:1);}}
 const merged=reconcileHistories(test%2?profiles.slice().reverse():profiles,histories,now)[0].intervals;
 close(merged.reduce((n,r)=>n+r.end-r.start,0),seconds);close(merged.reduce((n,r)=>n+r.consumedPercent*(r.plan==='unknown'?0:r.plan==='pro'?2:1),0),consumed);
 for(let i=1;i<merged.length;i++)assert.ok(merged[i].start>=merged[i-1].end,'overlap counted twice');
}

// Interrupt the search at many deterministic points, then replay every returned
// complete schedule with two independently written accounting ledgers.
let interrupted=0;for(let test=0;test<64;test++){
 const models=Array.from({length:1+rand(4)},(_,i)=>{const c=[.1,1,2,5][rand(4)],pending=rand(3)===0;return {id:String(i),capacity:c,balance:pending?c:c*rand(101)/100,next:pending?Infinity:[1/24,.5,2,6][rand(4)],pendingWindow:pending,availableAt:rand(5)===0?.125:0,resetClearsBlock:rand(2)===0,resetAllowed:rand(6)!==0,shortEligibleUntil:rand(3)===0?.1:0,resets:Array.from({length:rand(3)},()=>[1/1440,.25,2,5][rand(4)]).sort((a,b)=>a-b)};});
 let ticks=0;const budget=computationBudget([0,10,100,1000][test%4],()=>ticks++),rate=(10+rand(250))/100;
 const result=planUsage(models,rate,12,true,budget);assert.ok(Number.isFinite(result.days));verifySchedule(models,rate,result);replay(models,result.steps,rate,result.days);
 if(result.budgetLimited){interrupted++;assert.equal(result.limitedSearch,true);}if(test%4===0)assert.equal(result.budgetLimited,true);
}
assert.ok(interrupted>=16);
// A budgeted call must never poison the deterministic, unbudgeted cache.
const simple=[{id:'a',capacity:1,balance:.5,next:2,availableAt:0,resets:[.2]}];
const expected=planUsage(simple,1,10);planUsage(simple,1,10,true,computationBudget(0));assert.deepEqual(planUsage(simple,1,10),expected);
let clock=100;const parent=computationBudget(50,()=>clock),child=parent.slice(1000);clock=149;assert.equal(child.expired(),false);clock=150;assert.equal(child.expired(),true);assert.equal(parent.remaining(),0);
const f=aliasHistoryFixture(), forecast=forecastUsage(f.accounts,f.histories,now,1,true,computationBudget(0));
const choice=recommendUsage(f.accounts,now,forecast.rate,forecast);assert.equal(choice.next.id,forecast.first.id);assert.equal(choice.next.action,forecast.first.action);
verifySchedule(prepareUsage(f.accounts,now).entries.map(e=>e.model),forecast.rate,forecast);
assert.equal(summarizeUsage(f.accounts,now).accounts,1);
console.log('PASS fresh 1.2.10 audit: 32 alias permutations, 240 independent overlap calculations, 64 deadline-tested schedules, isolation, cache and recommendation checks');
