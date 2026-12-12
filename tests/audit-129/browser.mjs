import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {account,now as fixtureNow} from './fixtures.mjs';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const root=path.resolve('src/Headroom/wwwroot');
const backend=JSON.parse(await readFile('artifacts/audit-1.2.9-backend-fixture.json','utf8'));
let fixture,passed=0,failed=0;
const server=createServer(async(req,res)=>{
 if(req.url==='/api/accounts'||req.url==='/api/history'){res.setHeader('content-type','application/json');res.end(JSON.stringify({accounts:req.url==='/api/accounts'?fixture.accounts:fixture.histories,login:null}));return;}
 try{const file=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error('path');res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
async function visit(input){fixture=input;const page=await browser.newPage();await page.addInitScript(now=>{const D=Date;window.Date=class extends D{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};const W=Worker;window.auditResult=null;window.Worker=class extends W{constructor(...a){super(...a);this.addEventListener('message',e=>window.auditResult=e.data);}};},fixture.now);await page.goto(origin);await page.waitForFunction(()=>window.auditResult!==null);return page;}
async function check(name,test){try{await test();passed++;console.log('PASS '+name);}catch(e){failed++;console.log('FAIL '+name+': '+e.message);}}
try {
 let baseline;
 await check('C1 real backend fixture renders established measured pace',async()=>{
  const page=await visit({...backend,accounts:[backend.accounts[0]],histories:[backend.histories[0]]});try{await page.locator('.runway-value').waitFor();baseline=await page.evaluate(()=>window.auditResult.overview);assert.ok(baseline.hours>=6);assert.equal((await page.locator('.runway-panel .tag').innerText()).trim(),'Measured pace');console.log(JSON.stringify({establishedRate:baseline.rate,establishedDays:baseline.days,hours:baseline.hours}));}finally{await page.close();}
 });
 await check('H5 real Vue retains measured pace when the backend returns an anonymous duplicate',async()=>{
  const page=await visit(backend);try{await page.locator('.runway-value').waitFor();const actual=await page.evaluate(()=>window.auditResult.overview);console.log(JSON.stringify({aliasRate:actual.rate,aliasDays:actual.days,label:await page.locator('.runway-panel .tag').innerText()}));assert.ok(baseline&&Math.abs(actual.rate-baseline.rate)<1e-6,'newer alias replaced established pace');assert.equal((await page.locator('.runway-panel .tag').innerText()).trim(),'Measured pace');}finally{await page.close();}
 });
 await check('I2 unknown-plan alias cannot suppress an otherwise valid confirmed forecast',async()=>{
  const a=account(),b=account('alias');b.plan='unknown';b.usage.quotas[0].plan=null;b.updatedAt=new Date(fixtureNow-1000).toISOString();
  const histories=[a,b].map(a=>({accountId:a.id,intervals:[{start:fixtureNow/1000-86400,end:fixtureNow/1000,plan:'prolite',consumedPercent:25}],points:[],tokens:{days:[]}}));
  const page=await visit({accounts:[a,b],histories,now:fixtureNow});try{const actual=await page.evaluate(()=>window.auditResult.overview);console.log(JSON.stringify({status:actual.status,message:actual.message}));assert.ok(['covered','shortage'].includes(actual.status),'duplicate with unknown plan invalidated the confirmed account forecast');}finally{await page.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
