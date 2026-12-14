import assert from 'node:assert/strict';
import {make,history,now,sec,D} from './fixture.mjs';
import {forecastUsage,commonPace} from '../../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
import {summarizeUsage} from '../../src/Headroom/wwwroot/usage-totals.js';
import {planUsage,prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';
import {clockOracle} from '../clock-oracle.mjs';
import {readFileSync} from 'node:fs';
function check(name,ok){console.log((ok?'PASS ':'FAIL ')+name);if(!ok)process.exitCode=1;}
let state=0x1211ab7f;const random=n=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return Math.floor(n*state/4294967296);};
const plans=[['prolite',1000],['plus',100],['pro',2000],['promax',5000]];
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-8,JSON.stringify([x,y]));
for(let i=0;i<320;i++){
 const rows=[]; let weekly=0,bank=0;
 for(let j=0;j<1+i%8;j++){
  const [plan,milli]=plans[random(4)],left=random(101),count=random(4),expired=random(2);
  const acc=make('p'+j,left,5*D,[...Array(count).fill(3600),...(expired?[0]:[])],plan);
  const dup=structuredClone(acc);dup.updatedAt=new Date(now-6000).toISOString();dup.id+='-other';dup.usage.quotas[0].remaining=random(101);
  acc.usage.quotas.push({bucketId:'other',remaining:0,windowMinutes:10080,resetsAt:sec+234});
  rows.push(...(random(2)?[dup,acc]:[acc,dup]));
  weekly+=left*milli/100;bank+=milli*count;
 }
 const total=summarizeUsage(rows,now);
 close(total.weekly,weekly/1000);close(total.banked,bank/1000);close(total.potential,(weekly+bank)/1000);assert.equal(total.duplicates,rows.length/2);assert.equal(total.partial,false);
}
console.log('PASS 320 multi-account integer weighted totals with older duplicate snapshots and expiry boundaries');
for(let i=0;i<144;i++){
 const histories=[],acct=[],slices=[];
 for(let j=0;j<2+i%3;j++){
  const id='a'+j;const intervals=[],grid=Array(720).fill(null);
  for(let block=0;block<24;block++){
   if(random(10)===0)continue;
   const [plan,milli]=plans[random(4)],start=30*block+random(4),end=30*(block+1)-random(4),percent=random(4);
   intervals.push({plan,start:sec-43200+start*60,end:sec-43200+end*60,consumedPercent:percent});
   for(let t=start;t<end;t++)grid[t]=percent*milli/100000/(end-start);
  }
  histories.push({accountId:id,identity:id,intervals});acct.push({id,historyIdentity:id});slices.push(grid);
 }
 let minutes=0,usage=0;for(let t=0;t<720;t++){if(slices.some(a=>a[t]==null))continue;minutes++;for(const g of slices)usage+=g[t];}
 const pace=commonPace(acct,histories,now);close(pace.hours,minutes/60);
 if(minutes<360) assert.equal(pace.rate,null);else close(usage*1440/minutes,pace.rate);
}
console.log('PASS 144 independent common-minute pace ledgers with gaps and plan changes');
for(const n of [0,1,45,60]){
 const contents=JSON.parse(readFileSync('.test-data/audit-134/first-'+n+'.json'));const a=make('a',90,7*D+n);a.historyIdentity=contents.accounts[0].identity;a.updatedAt=new Date(now+360000).toISOString();
 const f=forecastUsage([a],contents.accounts,now+360000);
 check('F2 retain the first 10% use at offset '+n,Math.abs(f.rate-.1*1440/426)<1e-8 && Math.abs(f.days-2.6625)<1e-8 &&
   Math.abs(contents.accounts[0].intervals.reduce((s,i)=>s+i.consumedPercent,0)-10)<1e-8);
 console.log('First use, clock shift seconds',n, JSON.stringify({hours:f.hours,rate:f.rate,status:f.status,days:f.days}));
}
const verified=(m,r,t)=>{verifySchedule(m,r,t);replay(m,t.steps,r,t.days);};
for(const plus of [true,false]){
 const a=make('a',90,6*D,plus?[6*3600]:[8670],plus?'plus':'prolite');
 const h=history('a',plus?10:25);h.intervals[0].plan=a.plan;
 if(plus)a.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:50,resetsAt:sec+4*3600,plan:'plus'});
 const f=forecastUsage([a],[h],now);const p=recommendUsage([a],now,f.rate,f);
 const models=prepareUsage([a],now).entries.map(e=>e.model);verified(models,f.rate,f);
 const t=plus?3/24:8655/D;const days=t+(plus?2.5:1);
 const alt={days,redemptions:1,steps:[{id:'a',spendingId:'a',action:'use',day:0,until:t},{id:'a',spendingId:'a',action:'redeem',day:t,until:days}]};
 verified(models,f.rate,alt);
 assert.equal(p.next.action,f.first.action);assert.equal(p.next.id,f.first.id);
 check('S'+(plus?'1':'2')+' meets feasible lower bound',f.days+1e-8>=days);
 console.log('Deadline comparison',JSON.stringify({plan:a.plan,rate:f.rate,decision:p.next.action,actualHours:f.days*24,alternativeHours:days*24,redeemSeconds:t*D,actualResets:f.redemptions,limited:f.limitedSearch}));
}
const misses=[];
for(let i=0;i<48;i++){
 const input=Array.from({length:2},(_,j)=>{
  const c=[1440,2880][random(2)],n=random(5)===0?null:[359,361,719,1441,4319,4321,8640][random(7)];
  return {c,n,b:n===null?c:random(5)*c/5,e:(j===i%2||random(3)===0)?[[241,541,1079,2161,3961,5761][random(6)]]:[]};
 });
 const reference=clockOracle(input,7*1440,1500000);
 const models=input.map((x,j)=>({id:String(j),capacity:x.c/1440,balance:x.b/1440,next:x.n===null?Infinity:x.n/1440,pendingWindow:x.n===null,availableAt:0,resets:x.e.map(e=>e/1440)}));
 const expected={days:reference.end/1440,steps:reference.path.map(s=>({id:String(s.i),spendingId:String(s.i),action:s.reset?'redeem':'use',day:s.from/1440,until:s.to/1440})),redemptions:reference.path.filter(s=>s.reset).length};
 verified(models,1,expected);const p=planUsage(models,1,7);verified(models,1,p);
 if(p.days+1e-7<expected.days)misses.push({i,input,ref:expected.days,act:p.days});
}
console.log('48 additional schedule comparisons, both traces replayed by two separate ledgers. Misses:',JSON.stringify(misses));

assert.equal(misses.length,0);
