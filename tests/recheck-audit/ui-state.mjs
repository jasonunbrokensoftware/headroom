import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {summarizeUsage,isAccountLoading,isFresh,accountIdentity,historyBinding,fullResets} from '../../src/Headroom/wwwroot/usage-totals.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
const now=Date.parse('2026-12-11T23:00:00Z');
const account=()=>({id:'a',email:'a@example.test',workspace:'Personal',workspaceId:'a',historyIdentity:'history-a',plan:'prolite',signedIn:true,error:null,busy:false,updatedAt:new Date(now).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',remaining:50,resetsAt:now/1000+86400}]}});
let source=(await readFile(new URL('../../src/Headroom/wwwroot/app.js',import.meta.url),'utf8')).replace(/^import .*;\r?\n/gm,'');
source+='\nglobalThis.audit={config,shownForecast,forecastKey,setClient:value=>forecastClient=value};';
function fixture(){
 const sandbox={config:null,createApp:c=>(sandbox.config=c,{mount(){}}),location:{hash:''},sessionStorage:{getItem:()=>''},document:{documentElement:{dataset:{theme:'ember'}}},themes:[],resolveTheme:()=>({id:'ember'}),summarizeUsage,isAccountLoading,isFresh,fullResets,accountIdentity,historyBinding,recommendUsage,Date,console};
 vm.createContext(sandbox);vm.runInContext(source,sandbox);const api=sandbox.audit,app=api.config.data();
 Object.assign(app,{accounts:[account()],histories:[],historyLoaded:true,loaded:true,historyAt:now,historyRevision:'1',now});
 for(const [key,fn]of Object.entries(api.config.methods))app[key]=fn.bind(app);
 for(const [key,fn]of Object.entries(api.config.computed))Object.defineProperty(app,key,{get:()=>fn.call(app)});
 let calls=0;const forecast={status:'shortage',message:'Estimate',rate:.5,days:5,fasterDays:3,points:[],steps:[{id:'a',spendingId:'a',action:'use',day:0,until:1}],first:{id:'a',action:'use'},early:false};
 const client={cancel(){},async run(payload){calls++;return {overview:structuredClone(forecast),detail:structuredClone(forecast),now:payload.now};}};api.setClient(client);
 return {api,app,client,calls:()=>calls};
}
let passed=0,failed=0;
async function check(name,fn){try{await fn();passed++;console.log('PASS '+name);}catch(error){failed++;console.log('FAIL '+name+': '+error.message);}}
await check('U1 unchanged readings recover immediately after a brief disconnection',async()=>{
 const f=fixture();await f.app.requestForecasts();assert.equal(f.app.overviewForecast.status,'shortage');
 f.app.connectionError='Disconnected';await f.app.requestForecasts();assert.equal(f.app.overviewForecast.status,'unavailable');
 f.app.connectionError='';await f.app.requestForecasts();assert.equal(f.app.overviewForecast.status,'shortage','reconnect left a cleared result behind a still-valid cache key');
});
await check('U2 cached forecasts respect the existing five-second future-reading bound',async()=>{
 const f=fixture();await f.app.requestForecasts();f.app.now-=6000;assert.equal(isFresh(f.app.accounts[0],f.app.now),false);
 assert.ok(!['shortage','covered'].includes(f.app.overviewForecast.status),'a cached forecast is still trusted after its source reading becomes future-dated');
});
await check('U3 unchanged polling does not continuously retry a failed calculation',async()=>{
 const f=fixture();let attempts=0;f.client.run=async()=>{attempts++;throw Error('Calculation timed out');};
 await f.app.requestForecasts();assert.equal(f.app.analysisError,'Calculation timed out');
 // Production load() replaces the accounts array on every poll, even with identical JSON.
 f.app.accounts=structuredClone(f.app.accounts);assert.equal(f.api.config.watch.accounts,'requestForecasts');await f.app.requestForecasts();
 assert.equal(attempts,1,'the same unchanged input automatically restarts the failed calculation');
});
await check('C1 ordinary one-second clock ticks reuse the computed result',async()=>{
 const f=fixture();await f.app.requestForecasts();f.app.now+=1000;await f.app.requestForecasts();assert.equal(f.calls(),1);assert.equal(f.app.overviewForecast.status,'shortage');
});
await check('C2 a passed reset deadline invalidates a cached result',async()=>{
 const f=fixture();f.app.accounts[0].usage.quotas[0].resetsAt=now/1000+5;await f.app.requestForecasts();f.app.now+=6000;assert.ok(!['shortage','covered'].includes(f.app.overviewForecast.status));
});
await check('C3 explicit refresh retries a calculation after an error',async()=>{
 const f=fixture();f.app.api=async()=>({accounts:f.app.accounts,login:null});await f.app.requestForecasts();f.app.analysisError='Failed';const before=f.calls();await f.app.refreshAll();assert.ok(f.calls()>before);
});
await check('N1 changed inputs retry a failed calculation exactly once',async()=>{
 const f=fixture(),run=f.client.run;let attempts=0;f.client.run=async payload=>{attempts++;if(attempts===1)throw Error('Synthetic error');return run(payload);};
 await f.app.requestForecasts();await f.app.requestForecasts();assert.equal(attempts,1);
 f.app.accounts[0].usage.quotas[0].remaining=40;await f.app.requestForecasts();await f.app.requestForecasts();assert.equal(attempts,2);assert.equal(f.app.analysisError,'');
});
await check('N2 a clock rollback supersedes an in-flight result',async()=>{
 const f=fixture(),run=f.client.run;let release;
 f.client.run=payload=>new Promise(resolve=>{release=()=>run(payload).then(resolve);});
 const pending=f.app.requestForecasts();f.app.now-=6000;f.client.run=run;
 await f.app.requestForecasts();const current=f.app.analysisResult;await release();await pending;
 assert.equal(f.app.analysisResult,current);assert.equal(f.app.analysisResult.now,now-6000);
});
await check('N3 account reset counts share expiry, uncertainty and freshness rules',()=>{
 const f=fixture(),a=f.app.accounts[0];a.usage.resetCount=2;a.usage.resets=[{id:'expired',resetType:'codexRateLimits',expiryKnown:true,expiresAt:now/1000-1}];
 let inventory=f.app.resetInventory(a);assert.equal(inventory.count,1);assert.equal(inventory.unknown,1);assert.equal(inventory.resets.length,0);
 a.usage.resets.push({id:'live',resetType:'codexRateLimits',expiryKnown:true,expiresAt:null});inventory=f.app.resetInventory(a);assert.equal(inventory.count,1);assert.equal(inventory.unknown,0);
 f.app.now+=91000;assert.equal(f.app.resetInventory(a).count,null);
});
console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
