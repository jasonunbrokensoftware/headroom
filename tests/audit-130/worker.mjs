import assert from 'node:assert/strict';
import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {scenario} from '../recheck-audit/scenario.mjs';
import {prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const fixture=scenario([{c:4,b:3,n:20,e:[8,12]},{c:8,b:.96,n:20,e:[8,16]},{c:4,b:1,n:10,e:[12,20]}]);
const root=path.resolve('src/Headroom/wwwroot');const server=createServer(async(req,res)=>{
 if(req.url==='/api/accounts'||req.url==='/api/history'){res.setHeader('content-type','application/json');res.end(JSON.stringify({accounts:req.url==='/api/accounts'?fixture.accounts:fixture.histories,login:null}));return;}
 try{const f=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!f.startsWith(root+path.sep))throw Error();res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(f)]||'text/plain');res.end(await readFile(f));}catch{res.writeHead(404);res.end();}
});await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
function verify(result,accounts){const models=prepareUsage(accounts,fixture.now).entries.map(e=>e.model);verifySchedule(models,result.rate,result);replay(models,result.steps,result.rate,result.days);const use=recommendUsage(accounts,fixture.now,result.rate,result);assert.equal(use.next.id,result.first.id);assert.equal(use.next.action,result.first.action);}
try{
 const page=await browser.newPage();await page.addInitScript(now=>{const D=Date;window.Date=class extends D{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};const W=Worker;window.lastForecast=null;window.Worker=class extends W{constructor(...a){super(...a);this.addEventListener('message',event=>window.lastForecast=event.data);}};window.maxGap=0;let last=performance.now();setInterval(()=>{const t=performance.now();window.maxGap=Math.max(window.maxGap,t-last);last=t;},20);},fixture.now);
 const start=performance.now();await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('.runway-value').waitFor({timeout:15000});
 const primary=await page.evaluate(()=>({result:window.lastForecast,gap:window.maxGap}));assert.ok(primary.result);verify(primary.result.overview,fixture.accounts);assert.ok(primary.gap<500);assert.equal(primary.result.overview.budgetLimited,true);
 console.log(JSON.stringify({case:'actual Vue',milliseconds:Math.round(performance.now()-start),days:primary.result.overview.days,maxTimerGap:primary.gap}));
 // Real client + real worker with two different forecasts shares one deadline.
 for(const activity of [{account:'all',multiplier:1.2,resets:true},{account:'1',multiplier:1,resets:false}]){
  const result=await page.evaluate(async({fixture,activity})=>{const {ForecastClient}=await import('/forecast-client.js');const start=performance.now();const output=await new ForecastClient().run({...fixture,activity});return {output,milliseconds:performance.now()-start};},{fixture,activity});
  assert.ok(result.milliseconds<14000);verify(result.output.overview,fixture.accounts);
  const accounts=activity.account==='all'?fixture.accounts:fixture.accounts.filter(a=>a.id===activity.account);const models=prepareUsage(accounts,fixture.now).entries.map(e=>({...e.model,resets:activity.resets?e.model.resets:[]}));
  verifySchedule(models,result.output.detail.rate,result.output.detail);replay(models,result.output.detail.steps,result.output.detail.rate,result.output.detail.days);
  console.log(JSON.stringify({case:activity,milliseconds:Math.round(result.milliseconds),overview:result.output.overview.days,detail:result.output.detail.days}));
 }
 console.log('PASS real UI/client/worker shared deadlines, independent trace ledgers and Use next agreement');
}finally{await browser.close();await new Promise(r=>server.close(r));}
