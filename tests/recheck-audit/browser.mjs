import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const root=path.resolve('src/Headroom/wwwroot'),start=Date.now(),seconds=start/1000;
let offline=false,mode='normal',failed=0,passed=0;
const account=()=>({id:'a',email:'audit@example.test',name:'Audit account',workspace:'Personal',workspaceId:'a',historyIdentity:'history-a',plan:'prolite',signedIn:true,busy:false,error:null,updatedAt:new Date(start).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:mode==='expired'?1:0,resets:mode==='expired'?[{id:'expired',resetType:'codexRateLimits',expiryKnown:true,expiresAt:seconds-1}]:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',remaining:50,resetsAt:seconds+86400}]}});
const server=createServer(async(req,res)=>{
 if(req.url==='/api/accounts'){res.writeHead(offline?503:200,{'content-type':'application/json'});res.end(JSON.stringify(offline?{text:'Synthetic disconnect'}:{accounts:[account()],login:null}));return;}
 if(req.url==='/api/history'){res.setHeader('content-type','application/json');res.end(JSON.stringify({accounts:[{accountId:'a',identity:'history-a',intervals:[{start:seconds-86400,end:Math.floor(seconds),plan:'prolite',consumedPercent:25}],tokens:{days:mode==='malformed'?[null]:[],updatedAt:new Date(start).toISOString()},points:[],observedDays:[],error:null}]}));return;}
 try{const file=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error('Path');res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
async function check(name,test){const page=await browser.newPage();offline=false;mode='normal';try{await test(page);passed++;console.log('PASS '+name);}catch(error){failed++;console.log('FAIL '+name+': '+error.message);}finally{await page.close();}}
try{
 await check('B1 reconnect restores a forecast from unchanged current readings',async page=>{
  await page.goto(origin);await page.locator('.runway-value').waitFor();offline=true;await page.getByRole('alert').waitFor();offline=false;
  await page.getByRole('alert').waitFor({state:'hidden'});await page.waitForTimeout(500);
  assert.equal(await page.locator('.runway-value').count(),1,'Vue remains in a learning state after the connection recovers');
 });
 await check('B2 the displayed cached forecast stops when clock rollback invalidates its reading',async page=>{
  await page.addInitScript(()=>{const RealDate=Date;window.auditClockShift=0;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[RealDate.now()+window.auditClockShift]));}static now(){return RealDate.now()+window.auditClockShift;}};});
  await page.goto(origin);await page.locator('.runway-value').waitFor();await page.evaluate(()=>window.auditClockShift=-120000);await page.waitForTimeout(1200);
  assert.equal(await page.locator('.runway-value').count(),0,'Vue still displays the forecast while its source reading is more than five seconds in the future');
 });
 await check('B3 failed workers stay failed until input changes or explicit retry',async page=>{
  await page.addInitScript(()=>{window.workerStarts=0;window.Worker=class{constructor(){window.workerStarts++;}postMessage(data){setTimeout(()=>this.onmessage?.({data:{id:data.id,error:'Synthetic calculation failure'}}),20);}terminate(){}};});
  await page.goto(origin);await page.getByText('Synthetic calculation failure',{exact:true}).first().waitFor();const initial=await page.evaluate(()=>window.workerStarts);
  await page.waitForTimeout(6500);assert.equal(await page.evaluate(()=>window.workerStarts),initial,'unchanged three-second polling restarts the failed worker');
 });
 await check('B4 malformed token history does not break the dashboard render',async page=>{
  mode='malformed';const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.goto(origin);await page.waitForTimeout(1800);assert.deepEqual(errors.filter(text=>/date|TypeError/.test(text)),[],'token-history corruption breaks rendering');
 });
 await check('B5 an expired reset is not labeled available on its account card',async page=>{
  mode='expired';await page.goto(origin);await page.locator('.reset-count .count').waitFor();assert.equal((await page.locator('.reset-count .count').textContent()).trim(),'0','account card counts an expired reset while capacity totals exclude it');
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
