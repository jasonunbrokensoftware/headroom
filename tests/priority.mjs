import assert from 'node:assert/strict';
import {prepareUsage,planUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
import { recommendUsage } from '../src/Headroom/wwwroot/usage-priority.js';
const now = Date.parse('2026-12-09T18:00:00Z'), sec = now / 1000, H = 3600;
const quota = (left, hours, minutes = 10080) => ({ bucketId:'codex', window:minutes === 10080 ? 'Weekly' : '5 hours',
  windowMinutes:minutes, windowState:'anchored', remaining:left, resetsAt:hours === null ? null : sec + hours * H });
const account = (id, left = 50, hours = 48, expires = [], plan = 'prolite') => ({id,email:id+'@example.com',workspace:'Personal',
  workspaceId:id,plan,signedIn:true,updatedAt:new Date(now).toISOString(),error:null,
  usage:{ordinaryUsageAllowed:left>0,quotas:[quota(left,hours)],resetCount:expires.length,
    resets:expires.map((hours,i)=>({id:id+i,resetType:'codexRateLimits',expiresAt:hours===null ? null : sec+hours*H}))}});
const choose = (accounts,rate=null,time=now) => recommendUsage(accounts,time,rate);
let a=account('a',10,1), b=account('b',90,2);
assert.equal(choose([b,a]).next.id,'a');
assert.equal(choose([b,a],.5).next.id,'a','A large later refill must not displace a small earlier refill');
assert.equal(choose([a,b]).next.action,'use');
console.log('PASS earliest scheduled refill, independent of input order or larger later balances');
a=account('a',50,100,[10]); b=account('b',80,6);
assert.equal(choose([a,b]).next.id,'b','Without a pace, follow confirmed deadlines');
assert.equal(choose([a,b],2).next.id,'b','Preserve the earlier automatic refill when it gives a better complete schedule');
assert.equal(choose([a,b],2).order.find(r=>r.id==='a').kind,'expiry');
assert.equal(choose([a,b],2).order.find(r=>r.id==='a').startBy,null);
assert.ok(choose([a,b],2).order.find(r=>r.id==='a').redeemAt>sec);
a=account('a',50,100,[24,24,24]);
const several=choose([a],1).next;
const severalPlan=planUsage(prepareUsage([a],now).entries.map(e=>e.model),1);
assert.equal(several.expiringCount,severalPlan.steps.filter(s=>s.action==='redeem').length); assert.equal(several.startBy,null); assert.equal(several.atRisk,false);
console.log('PASS reset explanations and timing come from the selected schedule');
a=account('a',40,2,[10]);
assert.equal(choose([a],1).next.kind,'refill','Upcoming weekly renewal precedes later credit planning');
assert.equal(choose([account('a',0,24,[12]),b]).next.id,'b','Preserve banked resets when ordinary usage is available');
a=account('a',0,24,[.5]);
assert.equal(choose([a,b]).next.id,'b','Without a pace, expiration alone cannot justify discarding a scheduled refill');
assert.equal(choose([a,b]).order.find(r=>r.id==='a').deadline,sec+.5*H);
assert.equal(choose([account('a',0,24,[30]),b]).next.id,'b','A natural refill before expiry is not urgent redemption');
assert.equal(choose([account('a',0,24,[30])]).next.deadline,sec+24*H,'Do not mislabel a credit expiry as a scheduled refill');
assert.equal(choose([account('a',0,24,[null])]).next.action,'redeem');
console.log('PASS manual redemption, final-hour urgency, and scheduled renewal preservation');
a=account('a',50,24,[1]); a.usage.quotas.push(quota(0,2,300)); a.usage.ordinaryUsageAllowed=false;
assert.equal(choose([a]).next,null,'Pro weekly reset cannot unblock a 5-hour limit');
a.plan='plus'; assert.equal(choose([a]).next.action,'redeem');
assert.match(choose([a]).next.caution,/discarded/);
a.usage.quotas[0].limitReached='workspace_owner_credits_depleted'; assert.equal(choose([a]).next,null);
a=account('a',50,24);a.usage.ordinaryUsageAllowed=false;assert.equal(choose([a]).next,null);
a=account('a',50,24);a.usage.quotas.push({...quota(0,1),bucketId:'separate-model'});assert.equal(choose([a]).next.id,'a');
console.log('PASS overlapping windows, plan-specific reset scope, workspace restrictions, separate model limits');
for(const mutation of [a=>a.error='offline',a=>a.updatedAt=new Date(now-91000).toISOString(),a=>a.signedIn=false,
  a=>a.usage.quotas[0].resetsAt=sec,a=>a.usage.quotas[0].remaining=null,a=>a.usage.quotas.push(quota(40,2))]) {
  a=account('a');mutation(a);assert.equal(choose([a,b]).next.id,'b');assert.equal(choose([a,b]).excluded.length,1);
}
a=account('a');a.updatedAt=null;a.usage=null;assert.equal(choose([a,b]).status,'loading');assert.equal(choose([a,b]).next,null);
assert.equal(choose([]).status,'unavailable');
a=account('a');a.usage.quotas[0].resetsAt=null;assert.equal(choose([a]).next.deadline,null);
a=account('a',50,24,[],'unknown');assert.equal(choose([a],2).next.startBy,null);
console.log('PASS loading, stale/error/due/unknown data, and unsupported capacity fallback');
a=account('a',0,48,[1,1]);a.usage.resets[1].id=a.usage.resets[0].id;
assert.equal(choose([a]).next.resetCount,1);assert.equal(choose([a]).warnings.length,1);
a.usage.resets[0].resetType='unknown';assert.equal(choose([a]).next,null);
a=account('a',0,48,[-1]);assert.equal(choose([a]).next,null);
a=account('a',0,48,[2]);a.usage.resetCount=null;assert.equal(choose([a]).next,null);
a=account('a',0,48,[2]);a.usage.resetCount=0;assert.equal(choose([a]).next,null);
a=account('a',0,48,[2]);delete a.usage.resets[0].expiresAt;assert.equal(choose([a]).next,null);
a=account('a');const duplicate={...a,id:'duplicate'};assert.equal(choose([a,duplicate]).order.length,1);
assert.equal(choose([account('z'),account('a')]).next.id,choose([account('a'),account('z')]).next.id);
a=account('a',0,48,[.01]);assert.equal(choose([a],null,now+40000).next,null,'Expired reset drops out on the clock tick');
console.log('PASS reset identities, counts, types, expiry, duplicate accounts, stable ties');
