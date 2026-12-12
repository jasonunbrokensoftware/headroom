import assert from 'node:assert/strict';
import {summarizeUsage} from '../../src/Headroom/wwwroot/usage-totals.js';
import {commonPace} from '../../src/Headroom/wwwroot/usage-history.js';

const now=Date.parse('2026-12-12T18:00:01Z'),sec=now/1000;
// Expected units are stated independently of the production policy object.
const plans=[['plus',.1],['prolite',1],['pro',2],['promax',5]];
let seed=0x131fd8c2;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n);};
let capacityCases=0;
for(const [plan,capacity] of plans)for(const remaining of [0,1,20,79,80,99,100])for(const count of [0,1,3]) {
 const reset=(id,expiresAt)=>({id,resetType:'codexRateLimits',expiryKnown:true,expiresAt});
 const resets=Array.from({length:count},(_,i)=>reset('available-'+i,sec+3600+i));
 resets.push(reset('expired',sec)); // Expiry itself is already unusable.
 if(count)resets.push({...resets[0]}); // Duplicate detail is not another reset.
 const account={id:'one',email:'one@example.test',workspace:'Personal',workspaceId:'one',plan,signedIn:true,
  updatedAt:new Date(now).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:count+1,resets,
   quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',plan,remaining,resetsAt:sec+86400}]}};
 const expected=capacity*(remaining/100+count), totals=summarizeUsage([account],now);
 assert.ok(Math.abs(totals.potential-expected)<1e-9,JSON.stringify({plan,remaining,count,totals}));
 assert.equal(totals.resetCount,count);assert.equal(totals.partial,false);capacityCases++;
}

// A minute ledger derives only concurrent monitored time, without production
// merging or sweep code. Disjoint gaps and weighted changes in rate vary by seed.
for(let test=0;test<96;test++) {
 const histories=[],accounts=[],minuteRates=[];
 for(let id=0;id<2+test%3;id++) {
  accounts.push({id:String(id),historyIdentity:String(id)});
  const rates=Array(720).fill(null),intervals=[];
  for(let block=0;block<12;block++) {
   if(rand(7)===0)continue;
   const [plan,capacity]=plans[rand(plans.length)],percent=rand(5);
   intervals.push({start:sec-43200+block*3600,end:sec-43200+(block+1)*3600,plan,consumedPercent:percent});
   for(let m=block*60;m<(block+1)*60;m++)rates[m]=capacity*percent/100/60;
  }
  histories.push({accountId:String(id),identity:String(id),intervals});minuteRates.push(rates);
 }
 let minutes=0,consumed=0;
 for(let m=0;m<720;m++)if(minuteRates.every(r=>r[m]!==null)){minutes++;consumed+=minuteRates.reduce((n,r)=>n+r[m],0);}
 const actual=commonPace(accounts,histories,now);
 assert.ok(Math.abs(actual.hours-minutes/60)<1e-9);
 if(minutes<360)assert.equal(actual.rate,null);
 else assert.ok(Math.abs(actual.rate-consumed/minutes*1440)<1e-9);
}
console.log(`PASS ${capacityCases} capacity/reset comparisons and 96 independent concurrent-minute pace calculations`);
