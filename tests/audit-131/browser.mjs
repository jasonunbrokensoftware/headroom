import assert from 'node:assert/strict';import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const received=Date.parse('2026-12-12T18:00:01Z'),snapshot=received-500;
const account={id:'a',email:'audit@example.test',workspace:'Personal',workspaceId:'a',historyIdentity:'a',plan:'prolite',signedIn:true,error:null,busy:false,updatedAt:new Date(received-60000).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',plan:'prolite',remaining:17,resetsAt:snapshot/1000+3*86400}]}};
const history={accountId:'a',identity:'a',intervals:[{start:received/1000-7*3600,end:received/1000,plan:'prolite',consumedPercent:84}],tokens:{days:[]},points:[]};
const other={...account,id:'b',email:'b@example.test',workspaceId:'b',historyIdentity:'b',usage:{ordinaryUsageAllowed:false,resetCount:1,
 resets:[{id:'reset-b',resetType:'codexRateLimits',expiryKnown:true,expiresAt:received/1000+.05*86400}],
 quotas:[{...account.usage.quotas[0],remaining:0,resetsAt:received/1000+.25*86400}]}};
const otherHistory={accountId:'b',identity:'b',intervals:[{start:received/1000-7*3600,end:received/1000-1,plan:'prolite',consumedPercent:0}],tokens:{days:[]},points:[]};
let twoAccounts=false;
const root=path.resolve('src/Headroom/wwwroot');const server=createServer(async(req,res)=>{
 if(req.url==='/api/accounts'||req.url==='/api/history'){res.setHeader('content-type','application/json');res.end(JSON.stringify({accounts:req.url==='/api/accounts'?(twoAccounts?[account,other]:[account]):(twoAccounts?[history,otherHistory]:[history]),login:null}));return;}
 try{const file=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error();res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}
});await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});let failed=0;
try{for(const two of [false,true])for(const delayed of [false,true]){twoAccounts=two;const page=await browser.newPage();try{
 await page.addInitScript(({snapshot,received,delayed})=>{
  const OriginalDate=Date;window.auditClock=delayed?snapshot:received;window.Date=class extends OriginalDate{constructor(...args){super(...(args.length?args:[window.auditClock]));}static now(){return window.auditClock;}};
  const fetchOriginal=fetch;window.fetch=async(...args)=>{const response=await fetchOriginal(...args);if(String(args[0]).endsWith('/api/history'))window.auditClock=received;return response;};
  const WorkerOriginal=Worker;window.lastForecast=null;window.Worker=class extends WorkerOriginal{constructor(...args){super(...args);this.addEventListener('message',event=>window.lastForecast=event.data);}};
 },{snapshot,received,delayed});
 await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('.runway-value').waitFor({timeout:10000});await page.waitForTimeout(2200);
 const result=await page.evaluate(()=>({rate:window.lastForecast?.overview.rate,hours:window.lastForecast?.overview.hours,days:window.lastForecast?.overview.days,early:window.lastForecast?.overview.early,now:window.lastForecast?.now,text:document.querySelector('.runway-panel')?.innerText,choice:document.querySelector('.priority-email')?.textContent,heading:document.querySelector('#priority-heading')?.textContent}));
 console.log(JSON.stringify({two,delayed,...result}));try{assert.ok(Math.abs(result.rate-2.88)<1e-8);assert.equal(result.early,false);if(two){assert.equal(result.choice,'b@example.test');assert.equal(result.heading,'Reset next:');}console.log('PASS '+(delayed?'later history response':'aligned response control'));}catch(e){failed++;console.log('FAIL legitimate later history response discards already-collected pace');}
 }finally{await page.close();}}}finally{await browser.close();await new Promise(r=>server.close(r));}
process.exitCode=failed?1:0;
