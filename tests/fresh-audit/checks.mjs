import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {planUsage,prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {summarizeUsage,fullResets,isAccountLoading,accountIdentity,historyBinding} from '../../src/Headroom/wwwroot/usage-totals.js';
import {forecastUsage,commonPace} from '../../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
import {replay} from './ledger.mjs';
let passed=0,failed=0;
async function check(name,test){try{await test();passed++;console.log('PASS',name);}catch(e){failed++;console.log('FAIL',name+':',e.message);}}
const now=Date.parse('2026-12-11T20:00:00Z'),second=now/1000,day=86400;
const account=(id='a',left=50,refill=second+day)=>({id,email:id+'@example.test',workspaceId:id,workspace:'Personal',plan:'prolite',signedIn:true,error:null,updatedAt:new Date(now).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,remaining:left,resetsAt:refill,windowState:'anchored',plan:'prolite'}]}});
const history=a=>({accountId:a.id,identity:'old-identity',intervals:[{start:second-day,end:second,plan:'prolite',consumedPercent:25}]});
const fixtures=JSON.parse(await readFile(new URL('./witnesses.json',import.meta.url),'utf8'));
for(const f of fixtures){
 const models=f.input.map((a,i)=>({id:String(i),capacity:a.c/4,balance:a.b/4,next:a.n/4,availableAt:0,resets:a.e.map(e=>e/4),resetAllowed:true}));
 const steps=[];let pending=null;
 for(const p of f.path){if('reset'in p){assert.equal(pending,null);pending=p;continue;}steps.push({day:p.t/4,until:(p.t+1)/4,id:String(pending?pending.reset:p.use),action:pending?'redeem':'use',spendingId:String(p.use)});pending=null;}
 await check('S'+f.i+' independent witness is feasible',()=>replay(models,steps,1,f.oracle));
 const actual=planUsage(models,1,30);
 await check('S'+f.i+' production trace is feasible',()=>replay(models,actual.steps,1,actual.days));
 await check('S'+f.i+' counterexample reaches the real forecast and recommendation',()=>{
  const accounts=f.input.map((m,i)=>{const a=account(String(i),m.b/m.c*100,second+m.n/4*day);a.plan=m.c===20?'promax':m.c===8?'pro':'prolite';a.usage.quotas[0].plan=a.plan;a.usage.resetCount=m.e.length;a.usage.resets=m.e.map((t,j)=>({id:`${i}-${j}`,resetType:'codexRateLimits',expiryKnown:true,expiresAt:second+t/4*day}));return a;});
  const histories=accounts.map((a,i)=>({accountId:a.id,intervals:[{start:second-day,end:second,plan:a.plan,consumedPercent:50/(f.input[i].c/4)}]}));
  const forecast=forecastUsage(accounts,histories,now),recommendation=recommendUsage(accounts,now,forecast.rate,forecast);assert.equal(forecast.rate,1);assert.equal(forecast.days,actual.days);assert.equal(recommendation.next.id,actual.first.id);
 });
 await check('S'+f.i+' scheduler matches known feasible lower bound',()=>assert.ok(actual.days+1e-6>=f.oracle,`${actual.days} days versus a feasible ${f.oracle} days`));
}
await check('ledger control rejects impossible overspending',()=>assert.throws(()=>replay([{id:'a',capacity:1,balance:.1,next:7,availableAt:0,resets:[]}],[{id:'a',spendingId:'a',action:'use',day:0,until:1}],1,1),/overspending/));
await check('ledger control rejects expired redemption',()=>assert.throws(()=>replay([{id:'a',capacity:1,balance:0,next:7,availableAt:0,resets:[0]}],[{id:'a',spendingId:'a',action:'redeem',day:0,until:1}],1,1),/unexpired/));
await check('ledger control rejects redemption at exactly 80 percent',()=>assert.throws(()=>replay([{id:'a',capacity:1,balance:.8,next:1,availableAt:0,resets:[2]}],[{id:'a',spendingId:'a',action:'redeem',day:0,until:.1}],1,.1),/threshold/));
await check('ledger control rejects use of a displaced automatic refill',()=>assert.throws(()=>replay([{id:'a',capacity:1,balance:0,next:.5,availableAt:0,resets:[2]}],[{id:'a',spendingId:'a',action:'redeem',day:0,until:.6},{id:'a',spendingId:'a',action:'use',day:.6,until:1.6}],1,1.6),/overspending/));
let source=await readFile(new URL('../../src/Headroom/wwwroot/app.js',import.meta.url),'utf8');source=source.replace(/^import .*;\r?\n/gm,'');let config;
vm.runInNewContext(source,{createApp:c=>(config=c,{mount(){}}),location:{hash:''},sessionStorage:{getItem:()=>''},isAccountLoading,accountIdentity,historyBinding,recommendUsage,forecastUsage});
await check('D1 duplicate warning agrees with aggregate counting',()=>{
 const a=account(),b={...a,id:'copy',workspaceId:null},ctx={accounts:[a,b]};
 assert.ok(config.methods.duplicate.call(ctx,a));
 assert.equal(summarizeUsage(ctx.accounts,now).accounts,1,'UI says counted once, aggregate counts twice');
});
await check('D2 inconsistent reset count/details remain explicitly uncertain',()=>{
 const inventory=fullResets({resetCount:1,resets:[{id:'expired',resetType:'codexRateLimits',expiresAt:second-1,expiryKnown:true},{id:'live',resetType:'codexRateLimits',expiresAt:second+day,expiryKnown:true}]},second);
 assert.ok(inventory.resets.length>0||inventory.unknown>0,'known live detail silently becomes a certain zero');
});
await check('D3 missing running-window deadline cannot certify shortage timing',()=>{
 const a=account('missing',40,null),f=forecastUsage([a],[history(a)],now);
 assert.ok(f.status==='unavailable'||f.uncertainWindow,`${f.days} days reported without an uncertain-clock flag`);
});
await check('U1 changed account identity invalidates its old cached history',async()=>{
 const a=account(),ctx={stopped:false,accounts:[a],histories:[history(a)],historyLoaded:true,historyRevision:'old',historyAccount:'all',loadHistory(){},api:async()=>({accounts:[{...a,email:'different@example.test',workspaceId:'different'}],login:null})};
 await config.methods.load.call(ctx);
 const f=config.computed.overviewForecast.call({...ctx,now});
 assert.ok(f.early||f.rate!==.25,'old account history is labeled measured for the new account');
});
await check('U2 late older account response cannot overwrite a newer one',async()=>{
 const deferred=()=>{let resolve;return {promise:new Promise(r=>resolve=r),resolve:v=>resolve(v)};};const first=deferred(),second=deferred();let calls=0;
 const a=account(),ctx={stopped:false,api:()=>++calls===1?first.promise:second.promise,accounts:[a],historyRevision:'',historyLoaded:true,historyAccount:'all',loadHistory(){}};
 const old=config.methods.load.call(ctx),latest=config.methods.load.call(ctx);
 second.resolve({accounts:[{...a,email:'new@example.test'}],login:null});await latest;first.resolve({accounts:[a],login:null});await old;
 assert.equal(ctx.accounts[0].email,'new@example.test');
});
await check('U3 history revision arriving during an in-flight fetch is retried',async()=>{
 const a=account();let historyRequests=0;
 const ctx={stopped:false,loaded:true,historyBusy:true,historyLoaded:true,historyRevision:'old',accounts:[a],historyAccount:'all',api:async route=>{if(route==='/history'){historyRequests++;return {accounts:[]};}return {accounts:[a],login:null};},loadHistory:config.methods.loadHistory};
 await config.methods.load.call(ctx);ctx.historyBusy=false;await config.methods.load.call(ctx);assert.ok(historyRequests>0,'history revision acknowledged without fetching it');
});
await check('C1 common pace conserves measured weighted consumption',()=>{
 const a=account('a'),b=account('b');b.plan='pro';const rows=[{accountId:'a',intervals:[{start:second-day,end:second,plan:'prolite',consumedPercent:20}]},{accountId:'b',intervals:[{start:second-day/2,end:second,plan:'pro',consumedPercent:10}]}];
 const pace=commonPace([a,b],rows,now);assert.equal(pace.hours,12);assert.ok(Math.abs(pace.rate-.6)<1e-9);
});
await check('C2 service restrictions exclude recommendation candidates',()=>{
 for(const permission of [null,false]){const a=account();a.usage.ordinaryUsageAllowed=permission;assert.equal(prepareUsage([a],now).entries.length,0);}
 const a=account();a.usage.quotas[0].spendControlReached=true;assert.equal(prepareUsage([a],now).entries.length,0);
});
await check('C3 expired and unidentified reset details cannot create capacity',()=>{
 const inventory=fullResets({resetCount:2,resets:[{id:'expired',resetType:'codexRateLimits',expiresAt:second,expiryKnown:true},{id:null,resetType:'codexRateLimits',expiresAt:second+day,expiryKnown:true}]},second);assert.equal(inventory.resets.length,0);assert.equal(inventory.unknown,1);
});
await check('C4 lower and upper freshness boundaries remain bounded',()=>{
 for(const age of [91000,-6000]){const a=account();a.updatedAt=new Date(now-age).toISOString();assert.equal(summarizeUsage([a],now).reporting,0);}
});
await check('C5 Use next shares the forecast first action on the fully observed fixture',()=>{
 const a=account(),f=forecastUsage([a],[history(a)],now),p=recommendUsage([a],now,f.rate,f);assert.equal(p.next.id,f.first.id);assert.equal(p.next.action,f.first.action);
});
console.log(`Fresh JavaScript audit: ${passed} passed; ${failed} failed`);process.exitCode=failed?1:0;
