import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {summarizeUsage,isAccountLoading,isFresh,accountIdentity,historyBinding,fullResets} from '../src/Headroom/wwwroot/usage-totals.js';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';

// Production Vue model without a DOM; each test controls receipt time explicitly.
export async function uiModel(accounts,histories,snapshot,received=snapshot) {
 const clock={now:received},requests=[];
 class TestDate extends Date {constructor(...args){super(...(args.length?args:[clock.now]));}static now(){return clock.now;}}
 let source=(await readFile(new URL('../src/Headroom/wwwroot/app.js',import.meta.url),'utf8')).replace(/^import .*;\r?\n/gm,'');
 source+='\nglobalThis.audit={config,setClient:value=>forecastClient=value};';
 const sandbox={config:null,createApp:c=>(sandbox.config=c,{mount(){}}),location:{hash:''},sessionStorage:{getItem:()=>''},
  document:{documentElement:{dataset:{theme:'ember'}}},themes:[],resolveTheme:()=>({id:'ember'}),
  summarizeUsage,isAccountLoading,isFresh,fullResets,accountIdentity,historyBinding,recommendUsage,Date:TestDate,console};
 vm.createContext(sandbox);vm.runInContext(source,sandbox);const app=sandbox.config.data();
 Object.assign(app,{accounts:structuredClone(accounts),loaded:true,now:snapshot,historyWanted:'revision-1'});
 for(const [key,fn]of Object.entries(sandbox.config.methods))app[key]=fn.bind(app);
 for(const [key,fn]of Object.entries(sandbox.config.computed))Object.defineProperty(app,key,{get:()=>fn.call(app)});
 app.api=async()=>({accounts:structuredClone(histories)});
 const client={cancel(){},async run(payload){requests.push(payload);const forecast=forecastUsage(payload.accounts,payload.histories,payload.now);return {overview:forecast,detail:forecast,now:payload.now};}};
 sandbox.audit.setClient(client);
 return {app,clock,requests,client,config:sandbox.config};
}
