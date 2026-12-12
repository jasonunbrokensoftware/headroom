import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {summarizeUsage,isAccountLoading,isFresh,accountIdentity,historyBinding,fullResets} from '../../src/Headroom/wwwroot/usage-totals.js';
import {forecastUsage} from '../../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';

const now=Date.parse('2026-12-12T20:00:00Z');
let source=(await readFile(new URL('../../src/Headroom/wwwroot/app.js',import.meta.url),'utf8')).replace(/^import .*;\r?\n/gm,'');
source+='\nglobalThis.audit={config,setClient:value=>forecastClient=value};';
const sandbox={config:null,createApp:c=>(sandbox.config=c,{mount(){}}),location:{hash:''},sessionStorage:{getItem:()=>''},
 document:{documentElement:{dataset:{theme:'ember'}}},themes:[],resolveTheme:()=>({id:'ember'}),
 summarizeUsage,isAccountLoading,isFresh,fullResets,accountIdentity,historyBinding,recommendUsage,Date,console};
vm.createContext(sandbox);vm.runInContext(source,sandbox);
const app=sandbox.config.data();
const account={id:'a',email:'audit@example.test',workspace:'Personal',workspaceId:'a',historyIdentity:'a',plan:'prolite',signedIn:true,
 error:null,busy:false,updatedAt:new Date(now).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:0,resets:[],
 quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',plan:'prolite',remaining:50,resetsAt:now/1000+86400}]}};
const history={accountId:'a',identity:'a',intervals:[{start:now/1000-86400,end:now/1000,plan:'prolite',consumedPercent:10}]};
Object.assign(app,{accounts:[account],histories:[history],loaded:true,historyLoaded:true,now,historyAt:now,historyRevision:'fixed'});
for(const [key,fn]of Object.entries(sandbox.config.methods))app[key]=fn.bind(app);
for(const [key,fn]of Object.entries(sandbox.config.computed))Object.defineProperty(app,key,{get:()=>fn.call(app)});
sandbox.audit.setClient({cancel(){},async run(payload){const forecast=forecastUsage(payload.accounts,payload.histories,payload.now);return {overview:forecast,detail:forecast,now:payload.now};}});
await app.requestForecasts();
assert.equal(app.overviewForecast.status,'covered');assert.equal(app.overviewForecast.days,30);
assert.equal(app.runway(app.overviewForecast.days),'30+ days');
console.log('PASS a measured sustainable pace initially displays the forecast horizon as 30+ days');
app.now+=1000;
const shown=app.overviewForecast;
console.log(JSON.stringify({status:shown.status,days:shown.days,label:app.runway(shown.days),message:shown.message,
 beforeFasterDays:app.analysisResult.overview.fasterDays,afterFasterDays:shown.fasterDays}));
assert.ok(app.runway(shown.days).includes('+'),'A covered-horizon result must not become an apparently finite runway after one ordinary clock tick');
