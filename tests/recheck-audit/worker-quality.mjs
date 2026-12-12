import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {scenario} from './scenario.mjs';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const witnesses=JSON.parse(await readFile(new URL('./witnesses.json',import.meta.url),'utf8'));
witnesses.push({case:'clock-start',input:[{c:4,b:4,n:null,e:[]},{c:8,b:1.22,n:4,e:[]}],rate:.499,referenceDays:13.012024048});
const root=path.resolve('src/Headroom/wwwroot');let fixture;
const server=createServer(async(req,res)=>{
  if(req.url==='/api/accounts'||req.url==='/api/history') {
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({accounts:req.url==='/api/accounts'?fixture.accounts:fixture.histories,login:null}));return;
  }
  try {
    const file=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error('Path');
    res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain');res.end(await readFile(file));
  } catch {res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
try {
  for(const witness of witnesses) {
    fixture=scenario(witness.input);
    if(witness.rate)for(const history of fixture.histories)for(const interval of history.intervals)interval.consumedPercent*=witness.rate;
    const page=await browser.newPage();
    try {
      await page.addInitScript(now=>{
        const OriginalDate=Date;window.Date=class extends OriginalDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
        const OriginalWorker=Worker;window.lastForecast=null;
        window.Worker=class extends OriginalWorker{constructor(...args){super(...args);this.addEventListener('message',event=>window.lastForecast=event.data);}};
        window.maxTimerGap=0;let previous=performance.now();setInterval(()=>{const current=performance.now();window.maxTimerGap=Math.max(window.maxTimerGap,current-previous);previous=current;},20);
      },fixture.now);
      const start=performance.now();await page.goto('http://127.0.0.1:'+server.address().port);
      await page.waitForFunction(()=>window.lastForecast!==null,{},{timeout:20000});
      const result=await page.evaluate(()=>({forecast:window.lastForecast,gap:window.maxTimerGap}));
      assert.equal(result.forecast.error,undefined,'worker calculation failed');
      assert.ok(result.forecast.overview.days+1e-6>=witness.referenceDays,'worker lost a verified schedule');
      await page.locator('.runway-value').waitFor({timeout:2000});
      assert.ok(result.gap<500,'search blocked the UI');
      if(witness.case==='clock-start'){
        assert.equal(result.forecast.overview.first.startClock,true);
        assert.match(await page.locator('.priority-reason').innerText(),/small task.*clock.*refresh/i);
        assert.equal(result.forecast.overview.clockStartMinutes,1);
      }
      console.log(JSON.stringify({case:witness.case,days:result.forecast.overview.days,milliseconds:Math.round(performance.now()-start),maximumTimerGapMs:result.gap}));
    } finally {await page.close();}
  }
  console.log('PASS saved schedule witnesses complete through the real worker and rendered interface');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
