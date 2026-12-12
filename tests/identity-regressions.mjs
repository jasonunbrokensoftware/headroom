import assert from 'node:assert/strict';
import {accountIdentity,summarizeUsage} from '../src/Headroom/wwwroot/usage-totals.js';
import {prepareUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
const now=Date.parse('2026-12-11T23:00:00Z');
const make=(id,email='a@example.test',workspaceId='same')=>({id,email,workspace:'Personal',workspaceId,plan:'prolite',signedIn:true,error:null,updatedAt:new Date(now).toISOString(),usage:{accountId:workspaceId,ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',windowMinutes:10080,remaining:50,resetsAt:now/1000+86400}]}});
for(const emails of [[null,null],[null,'a@example.test'],['a@example.test',null],['old@example.test','new@example.test']]){
 const accounts=emails.map((email,i)=>make(String(i),email));
 for(const values of [accounts,[...accounts].reverse()]){assert.equal(summarizeUsage(values,now).weekly,.5);assert.equal(prepareUsage(values,now).entries.length,1);}
}
const a=make('a'),routed=make('b',null,null);routed.usage.accountId='same';assert.equal(summarizeUsage([a,routed],now).weekly,.5);
const other=make('other',null,'other');assert.equal(summarizeUsage([a,other],now).weekly,1);
const conflict=make('conflict');conflict.usage.accountId='wrong';assert.equal(summarizeUsage([conflict],now).reporting,0);assert.equal(prepareUsage([conflict],now).entries.length,0);
const unknown=make('unknown',null,null);assert.equal(summarizeUsage([unknown],now).reporting,0);
const shared=[make('member1'),make('member2','b@example.test')].map(a=>({...a,workspace:'Company',plan:'business'}));
assert.notEqual(accountIdentity(shared[0],shared),accountIdentity(shared[1],shared));
assert.equal(summarizeUsage(shared,now).reporting,0);
console.log('PASS confirmed personal identities, null/changed emails, order independence, conflicting IDs, and shared member separation');
