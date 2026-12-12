import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const root=path.resolve('src/Headroom/wwwroot'),now=Date.now(),sec=now/1000;
let mode='pending',passed=0,failed=0;
function accounts(){const a={id:'a',email:'audit@example.test',name:'Audit account',workspace:'Personal',workspaceId:'stable',historyIdentity:'stable',plan:'prolite',signedIn:true,busy:false,error:null,updatedAt:new Date(now).toISOString(),usage:{accountId:'stable',ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,remaining:100,resetsAt:sec+604800,windowState:'pending'}]}};
 if(mode==='duplicate'){a.usage.quotas[0].remaining=50;a.usage.quotas[0].windowState='anchored';return [a,{...structuredClone(a),id:'copy',email:null}];}return [a];}
const server=createServer(async(req,res)=>{
 if(req.url==='/api/accounts'){res.setHeader('content-type','application/json');res.end(JSON.stringify({accounts:accounts(),login:null}));return;}
 if(req.url==='/api/history'){res.setHeader('content-type','application/json');res.end(JSON.stringify({accounts:accounts().map(a=>({accountId:a.id,identity:'stable',intervals:mode==='measured'?[{start:sec-86400,end:sec,plan:'prolite',consumedPercent:25}]:[],observedDays:[],points:[],tokens:{days:[]}}))}));return;}
 try{const file=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error('Path');res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
async function check(name,fn){const page=await browser.newPage();try{await fn(page);passed++;console.log('PASS '+name);}catch(e){failed++;console.log('FAIL '+name+': '+e.message);}finally{await page.close();}}
try{
 await check('D1 actual Vue overview must not label an unstarted estimate Next reset',async page=>{mode='pending';await page.goto(origin);await page.locator('.card').waitFor();assert.match(await page.locator('.reset-time').innerText(),/Estimated refill/);assert.doesNotMatch(await page.locator('.overview-meta').innerText(),/Next reset/);});
 await check('I1 actual Vue total cannot double one identified workspace when email is missing',async page=>{mode='duplicate';await page.goto(origin);await page.locator('.capacity-total .metric-value').waitFor();assert.equal((await page.locator('.capacity-total .metric-value').innerText()).trim(),'0.5');assert.equal((await page.locator('.account-email').nth(1).innerText()).trim(),'Email unavailable');});
 await check('C1 full pending account stays usable without claiming an anchored card countdown',async page=>{mode='pending';await page.goto(origin);await page.locator('.priority-email').waitFor();assert.match(await page.locator('.priority-email').innerText(),/audit@example.test/);assert.match(await page.locator('.reset-time').innerText(),/Estimated refill/);});
 await check('C2 actual Vue labels inferred full-clock runway as conditional',async page=>{mode='measured';await page.goto(origin);await page.locator('.runway-value').waitFor();assert.equal((await page.locator('.runway-panel .tag').innerText()).trim(),'Conditional estimate');});
}finally{await browser.close();await new Promise(r=>server.close(r));}
console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
