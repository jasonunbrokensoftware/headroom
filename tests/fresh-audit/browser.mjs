import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const root=path.resolve('src/Headroom/wwwroot');await mkdir('.test-data',{recursive:true});
let offline=false,historyFailed=false;
const now=Date.now(),sec=now/1000;
const account={id:'a',email:'a@example.test',workspaceId:'a',workspace:'Personal',name:'Test account',plan:'prolite',signedIn:true,busy:false,error:null,updatedAt:new Date(now).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,remaining:50,resetsAt:sec+86400,windowState:'anchored'}]}};
let accounts=[account];
const server=createServer(async(req,res)=>{
 if(req.url==='/api/accounts'){res.writeHead(offline?503:200,{'content-type':'application/json'});res.end(JSON.stringify(offline?{text:'Audit connection failure'}:{accounts,login:null}));return;}
 if(req.url==='/api/history'){res.writeHead(historyFailed?503:200,{'content-type':'application/json'});res.end(JSON.stringify(historyFailed?{text:'Audit history failure'}:{accounts:accounts.map(a=>({accountId:a.id,identity:a.workspaceId,intervals:[{start:sec-86400,end:Math.floor(sec),plan:a.plan,consumedPercent:accounts.length===1?25:9}],tokens:{days:[],updatedAt:new Date(now).toISOString()},points:[],observedDays:[],error:null}))}));return;}
 try{const file=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error('invalid path');res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{const Original=window.Worker;window.forecastStarts=0;window.Worker=class extends Original{constructor(...args){super(...args);window.forecastStarts++;}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.locator('.runway-value').waitFor();
 offline=true;await page.getByRole('alert').filter({hasText:'Unable to reach'}).waitFor({timeout:10000});
 assert.equal(await page.locator('.runway-value').count(),0);assert.equal(await page.locator('.runway-panel .tag').count(),0);
 assert.match(await page.locator('.priority-empty').textContent(),/Reconnect/);
 console.log('PASS disconnected forecasts and recommendations are withheld');
 offline=false;historyFailed=true;account.email='new-account@example.test';account.workspaceId='new-workspace';account.updatedAt=new Date().toISOString();
 await page.locator('.account-email').filter({hasText:'new-account@example.test'}).waitFor();await page.waitForTimeout(300);
 assert.equal(await page.locator('.runway-value').count(),0);assert.equal(await page.locator('.runway-panel .tag').count(),0);
 console.log('PASS changed identity with failed history cannot display old measured pace');
 historyFailed=false;accounts=Array.from({length:8},(_,i)=>({...account,id:String(i),email:`account-${i}@example.test`,workspaceId:String(i),updatedAt:new Date().toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:1,resets:[{id:`r${i}`,resetType:'codexRateLimits',expiryKnown:true,expiresAt:sec+(1+i*.5)*86400}],quotas:[{...account.usage.quotas[0],remaining:20+i*4,resetsAt:sec+(1+i*.25)*86400}]}}));
 await page.evaluate(()=>{window.pulseMax=0;let previous=performance.now();window.pulse=setInterval(()=>{const now=performance.now();window.pulseMax=Math.max(window.pulseMax,now-previous);previous=now;},20);});
 await page.waitForFunction(()=>document.querySelectorAll('.account-email').length===8);
 await page.locator('.runway-value').waitFor({timeout:25000});
 const starts=await page.evaluate(()=>window.forecastStarts);await page.waitForTimeout(2200);
 const responsiveness=await page.evaluate(()=>{clearInterval(window.pulse);return {maximumTimerGapMs:window.pulseMax,workerStarts:window.forecastStarts};});
 assert.ok(responsiveness.maximumTimerGapMs<500,JSON.stringify(responsiveness));
 assert.equal(responsiveness.workerStarts,starts,'one-second countdown must not restart the search');assert.deepEqual(errors,[]);
 console.log('PASS eight-account worker search remains responsive and is reused between material changes',JSON.stringify(responsiveness));
 await writeFile('.test-data/fresh-browser-results.json',JSON.stringify(responsiveness,null,2));
}finally{await browser.close();await new Promise(r=>server.close(r));}
