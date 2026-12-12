import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {scenario} from '../recheck-audit/scenario.mjs';
import {prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const cases=JSON.parse(await readFile('tests/recheck-audit/witnesses.json','utf8')).map(({case:id,input})=>({id,input}));
const root=path.resolve('src/Headroom/wwwroot');
const server=createServer(async(req,res)=>{if(req.url==='/probe'){res.setHeader('content-type','text/html');res.end('<!doctype html><title>Isolated audit</title>');return;}try{const file=path.resolve(root,req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error();res.setHeader('content-type','text/javascript');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
try{const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/probe');for(const item of cases){const fixture=scenario(item.input);for(const activity of [{account:'all',multiplier:1,resets:true},{account:'0',multiplier:1,resets:true},{account:'all',multiplier:1.5,resets:true}]){
 const result=await page.evaluate(async payload=>{const {ForecastClient}=await import('/forecast-client.js');const begin=performance.now();return {value:await new ForecastClient().run(payload),ms:performance.now()-begin};},{...fixture,activity});
 const forecast=result.value.overview;verifySchedule(prepareUsage(fixture.accounts,fixture.now).entries.map(e=>e.model),forecast.rate,forecast);
 console.log(JSON.stringify({case:item.id,activity,ms:Math.round(result.ms),days:forecast.days,first:forecast.first,fasterDays:forecast.fasterDays,limited:forecast.limitedSearch,detail:result.value.detail.days}));
}}}finally{await browser.close();await new Promise(r=>server.close(r));}
