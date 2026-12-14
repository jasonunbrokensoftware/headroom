// Optional broader search; the default checks.mjs uses saved, independently replayed witnesses.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {planUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {oracle} from './oracle.mjs';
import {replay} from './ledger.mjs';
await mkdir('.test-data',{recursive:true});
let seed=0x357199;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
let completed=0,skipped=0,misses=[];
for(let i=0;i<220;i++){
 const input=Array.from({length:2},()=>{const c=[4,8,20][rnd(3)];return {c,b:rnd(c+1),n:1+rnd(28),e:rnd(3)?[1+rnd(32)]:[]};});
 const models=input.map((a,j)=>({id:String(j),capacity:a.c/4,balance:a.b/4,next:a.n/4,availableAt:0,resetAllowed:true,resets:a.e.map(t=>t/4)}));
 const p=planUsage(models,1,14);let o;try{o=oracle(input);}catch(e){if(e.message==='oracle budget'){skipped++;continue;}throw e;}completed++;
 const steps=[];let pending=null;
 for(const action of o.path){if('reset'in action){assert.equal(pending,null);pending=action;continue;}steps.push({day:action.t/4,until:(action.t+1)/4,id:String(pending?pending.reset:action.use),spendingId:String(action.use),action:pending?'redeem':'use'});pending=null;}
 replay(models,steps,1,o.end/4);replay(models,p.steps,1,p.days);
 if(p.days+1e-6<o.end/4)misses.push({i,input,production:p.days,oracle:o.end/4,path:o.path});
 if(i%25===0)console.log({attempted:i+1,completed,skipped,misses:misses.length});
}
await writeFile('.test-data/fresh-search-results.json',JSON.stringify({completed,skipped,misses},null,2));
console.log({completed,skipped,misses:misses.length});
assert.equal(skipped,0,'A skipped reference case leaves the release unverified');
assert.equal(completed,220);
assert.equal(misses.length,0);
