import assert from 'node:assert/strict';
import {prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
import {summarizeUsage} from '../../src/Headroom/wwwroot/usage-totals.js';
const now=Date.parse('2026-12-12T20:00:00Z'),sec=now/1000;
let cases=0;
for(const [plan,unit] of [['plus',.1],['prolite',1],['pro',2],['promax',5]])
for(const weekly of [0,79,80,100])for(const short of [0,50,100])
for(const allowed of [null,false,true])for(const live of [false,true]) {
 const a={id:'a',email:'a@example.test',workspace:'Personal',workspaceId:'a',plan:'unknown',signedIn:true,error:null,
 updatedAt:new Date(now).toISOString(),usage:{ordinaryUsageAllowed:allowed,resetCount:1,
 resets:[{id:'credit',resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+(live?3600:0)}],
 quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,remaining:weekly,plan,resetsAt:sec+3*86400,windowState:'anchored'},
 {bucketId:'codex',window:'5-hour',windowMinutes:300,remaining:short,plan,resetsAt:sec+3600},
 {bucketId:'unrelated-model',windowMinutes:300,remaining:0,spendControlReached:true,resetsAt:sec+3600}]}};
 const entry=prepareUsage([a],now).entries[0];
 const blocked=allowed===null||allowed===false&&weekly>0&&short>0;
 assert.equal(!!entry,!blocked);
 const ready=allowed===true&&weekly>0&&short>0;
 const resetRestoresAllBlockingWindows=short>0||plan==='plus';
 const eligible=weekly<80||plan==='plus'&&short<80;
 const canReset=!blocked&&live&&resetRestoresAllBlockingWindows&&eligible;
 if(entry){assert.equal(entry.usable,ready);assert.equal(entry.redeemable,canReset);}
 const recommendation=recommendUsage([a],now);
 // With no measured demand, partial early redemptions are deliberately not advised.
 const expected=ready?'use':canReset&&(weekly===0||short===0)?'redeem':null;
 assert.equal(recommendation.next?.action??null,expected,JSON.stringify({plan,weekly,short,allowed,live}));
 const totals=summarizeUsage([a],now);
 assert.ok(Math.abs(totals.weekly-unit*weekly/100)<1e-9);
 assert.equal(totals.banked,live?unit:0);cases++;
}
console.log(`PASS ${cases} new cross-module permission, quota-plan, reset-scope, strict-expiry and 80% eligibility cases`);
