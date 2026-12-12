import assert from 'node:assert/strict';
import {commonPace,forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {planUsage,prepareUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';
import {summarizeUsage,isFresh} from '../src/Headroom/wwwroot/usage-totals.js';
import {verifySchedule} from './audit-schedule-verifier.mjs';
const now=Date.parse('2026-12-11T20:00:00Z'),sec=now/1000,H=3600;
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const account=(id,remaining=50)=>({id,email:id+'@example.com',workspaceId:id,workspace:'Personal',plan:'prolite',signedIn:true,updatedAt:new Date(now).toISOString(),
 usage:{ordinaryUsageAllowed:remaining>0,quotas:[{bucketId:'codex',windowMinutes:10080,remaining,resetsAt:sec+6*86400,windowState:'anchored'}],resetCount:0,resets:[]}});
const a=account('a'),b=account('b'),base=sec-18*H;
const interval=(start,end,consumedPercent)=>({start:base+start*H,end:base+end*H,consumedPercent,plan:'prolite'});
const histories=[{accountId:'a',intervals:[interval(0,6,100),interval(6,12,25)]},{accountId:'b',intervals:[interval(6,12,25),interval(12,18,100)]}];
const common=commonPace([a,b],histories,now);close(common.hours,6);close(common.rate,2);
const forecast=forecastUsage([a,b],histories,now);close(forecast.rate,2);assert.equal(forecast.early,false);assert.equal(forecast.coverage,'common');
const disjoint=structuredClone(histories);disjoint[1].intervals=[interval(12,18,100)];assert.equal(commonPace([a,b],disjoint,now).rate,null);assert.equal(forecastUsage([a,b],disjoint,now).early,true);
const older=structuredClone(histories);for(const h of older)for(const p of h.intervals){p.start-=10*86400;p.end-=10*86400;}
assert.equal(forecastUsage([a,b],older,now).retained,true);close(forecastUsage([a,b],older,now).rate,2);
const invalid=structuredClone(histories);invalid[0].intervals.push(interval(8,10,0));assert.equal(commonPace([a,b],invalid,now),null);
const future=structuredClone(histories);future[0].intervals=[interval(18,30,100)];assert.equal(commonPace([a,b],future,now).rate,null);
console.log('PASS pooled pace uses actual overlapping intervals, preserves older coverage, and rejects overlapping/future input');

const pending=account('pending',100);pending.usage.quotas[0].windowState='pending';
let model=prepareUsage([pending],now).entries[0].model;assert.equal(model.pendingWindow,true);assert.equal(model.next,Infinity);assert.equal(model.uncertainWindow,true); // Rounded telemetry makes inferred pending clocks conditional.
pending.usage.quotas[0].windowState='unknown';assert.equal(prepareUsage([pending],now).entries[0].model.uncertainWindow,true);
pending.usage.quotas[0].windowState='anchored';assert.equal(prepareUsage([pending],now).entries[0].model.pendingWindow,false);
const restricted=account('restricted');restricted.usage.quotas[0].spendControlReached=true;assert.equal(recommendUsage([restricted],now).next,null);
const unknown=account('unknown');unknown.usage.ordinaryUsageAllowed=null;assert.equal(recommendUsage([unknown],now).next,null);
assert.equal(isFresh({...a,updatedAt:new Date(now+6000).toISOString()},now),false);assert.equal(isFresh({...a,updatedAt:new Date(now+1000).toISOString()},now),true);
console.log('PASS initial-window evidence, service restrictions, unknown permissions, and bounded clock skew');

const expires=account('expires',81);expires.usage.resetCount=1;expires.usage.resets=[{id:'r',resetType:'codexRateLimits',expiresAt:sec+60,expiryKnown:true}];
let recommendation=recommendUsage([expires],now,1),plan=planUsage(prepareUsage([expires],now).entries.map(e=>e.model),1);
assert.equal(plan.redemptions,0);assert.equal(recommendation.next.atRisk,false);assert.equal(recommendation.next.startBy,null);assert.equal(recommendation.next.redeemAt,null);assert.notEqual(recommendation.next.kind,'expiry');
assert.doesNotMatch(recommendation.next.summary,/preserves more/i);
expires.usage.resets[0].expiryKnown=false;assert.equal(summarizeUsage([expires],now).valuedResets,0);assert.equal(prepareUsage([expires],now).entries[0].resets.length,0);
expires.usage.resets[0].expiryKnown=true;expires.usage.resets.push({...expires.usage.resets[0],expiresAt:null});assert.equal(summarizeUsage([expires],now).valuedResets,0);
console.log('PASS unused resets do not create false urgency; all views reject unverified/conflicting reset details');

let seed=9227;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
for(let i=0;i<100;i++){
 const input=Array.from({length:2+Math.floor(rand()*2)},(_,j)=>({id:String(j),capacity:[1,2,5][Math.floor(rand()*3)],balance:rand(),next:.05+rand()*6,resets:Array.from({length:Math.floor(rand()*2)},()=>.1+rand()*8),availableAt:0}));
 const rate=.2+rand()*3,old=planUsage(input,rate),more=structuredClone(input);more[Math.floor(rand()*more.length)].resets.push(.1+rand()*8);
 const next=planUsage(more,rate);verifySchedule(more,rate,old);verifySchedule(more,rate,next);assert.ok(next.days>=old.days-1e-7,'an extra option lost a previously feasible candidate');
}
console.log('PASS 100 added-inventory comparisons with independent feasibility replay');

const plus=account('plus',90);plus.plan='plus';plus.usage.resetCount=1;
plus.usage.resets=[{id:'short-credit',resetType:'codexRateLimits',expiresAt:sec+60,expiryKnown:true}];
plus.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:10,resetsAt:sec+H});
const plusModels=prepareUsage([plus],now).entries.map(e=>e.model),plusPlan=planUsage(plusModels,1);
assert.equal(plusPlan.first.action,'redeem','A covered short allowance below 80% establishes manual eligibility');
verifySchedule(plusModels,1,plusPlan);
const limitedModels=Array.from({length:20},(_,i)=>({id:String(i),capacity:1,balance:.5,next:4+i/20,resets:[1+i/20],availableAt:0}));
const limited=planUsage(limitedModels,6);assert.equal(limited.limitedSearch,true);verifySchedule(limitedModels,6,limited);
const copy=planUsage(limitedModels,6);copy.steps[0].until=-1;
assert.notEqual(planUsage(limitedModels,6).steps[0].until,-1,'cached results cannot be corrupted by a caller');
console.log('PASS covered short-window eligibility, explicit large-search limits, and immutable cached results');
