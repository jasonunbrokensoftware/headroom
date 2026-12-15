import {now,sec,D,make,history} from './fixture.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {once} from 'node:events';

const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const root=path.resolve('src/Headroom/wwwroot');
const server=createServer(async(req,res)=>{
 try{const file=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error();
 const data=await readFile(file);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.html':'text/html'})[path.extname(file)]||'text/plain');res.end(data);
 }catch{res.writeHead(404);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
const site='http://127.0.0.1:'+server.address().port;
const snapshot=page=>page.evaluate(()=>({choice:(document.querySelector('#priority-heading')?.textContent||'')+' '+(document.querySelector('.priority-email')?.textContent||''),status:document.querySelector('.runway-panel .tag')?.innerText,runway:document.querySelector('.runway-value')?.textContent,capacity:document.querySelector('.capacity-total .metric-value')?.textContent,pace:window.last?.overview.rate,coverage:window.last?.overview.hours,loadedHistory:window.loadedHistory}));
const result={};
function check(name,ok){console.log((ok?'PASS ':'FAIL ')+name);if(!ok)process.exitCode=1;}
async function checkSpeedAlignment(page){
 const row=page.locator('.speed-advice');
 for(const zoom of [1,1.25,1.5,2]){
   const metrics=await row.evaluate((e,z)=>{
     e.style.zoom=z;
     // Measure the text itself. Flex boxes can align even when the
     // inline SVG supplies the label's baseline instead of its letters.
     const textBox=element=>{
       const range=document.createRange();
       range.selectNodeContents(element.lastChild);
       return range.getClientRects()[0];
     };
     const label=textBox(e.querySelector('strong')),reason=textBox(e.querySelector(':scope > span'));
     const bolt=e.querySelector('svg').getBoundingClientRect();
     const offset=reason.top-label.top;
     return {offset,center:(bolt.top+bolt.bottom-label.top-label.bottom)/2};
   },zoom);
   check('speed text and icon alignment at '+zoom+'× '+JSON.stringify(metrics),
     Math.abs(metrics.offset)<=1 && Math.abs(metrics.center)<=1.5*zoom);
 }
 await row.evaluate(e=>e.style.removeProperty('zoom'));
}
async function scenario(accounts,histories,time,handler){
 const page=await browser.newPage({locale:"en-US"});let state={accounts,histories},release,delayed=false;
 await page.addInitScript((time)=>{
  const Original=Date;window.auditTime=time;window.Date=class extends Original{constructor(...args){super(...(args.length?args:[window.auditTime]));}static now(){return window.auditTime;}};
  const fetcher=fetch;window.loadedHistory=0;window.fetch=async(...args)=>{const reply=await fetcher(...args);if(String(args[0])==='/api/history')window.loadedHistory++;return reply;};
  const old=Worker;window.Worker=class extends old{constructor(...args){super(...args);this.addEventListener('message',e=>{window.last=e.data})}};
 },time);
 await page.route('**/api/accounts',route=>route.fulfill({json:{accounts:state.accounts,login:null}}));
 await page.route('**/api/history',async route=>{if(delayed)await new Promise(r=>release=r);await route.fulfill({json:{accounts:state.histories}});});
 try{await page.goto(site);await page.locator('.runway-value').waitFor({timeout:10000});
 await handler(page,async (accounts,histories,time)=>{state={accounts,histories};delayed=true;await page.evaluate(t=>{window.auditTime=t;document.dispatchEvent(new Event('visibilitychange'));},time);},()=>{delayed=false;release?.()});}
 finally{delayed=false;release?.();await page.close();}
}
try{
 const a=make('a',17,3*D);
 const fresh=[history('a',72)];
 const low=[make('a',5,6*D),make('b',0,6*3600,[3600])], lowOlder=structuredClone(low);
 for(const p of lowOlder)p.updatedAt=new Date(now-60000).toISOString();
 lowOlder[1].usage.quotas[0].remaining=1;lowOlder[1].usage.ordinaryUsageAllowed=true;
 lowOlder[0].usage.quotas[0].remaining=6;
 const past=JSON.parse(await readFile('.test-data/audit-134/pending.json','utf8')).accounts;
 const present=JSON.parse(await readFile('.test-data/audit-134/current.json','utf8')).accounts;
 for(const [i,a] of low.entries()){
  a.historyIdentity=lowOlder[i].historyIdentity=past[i].identity;
  a.workspaceId=lowOlder[i].workspaceId='W'+(i+1);
  a.email=lowOlder[i].email=(i?'two':'one')+'@example.test';
 }
 await scenario(lowOlder,past,now-60000,async(page,change,release)=>{
  result.beforeDrop=await snapshot(page);await change(low,present,now);
  await page.waitForFunction(()=>document.querySelector('.capacity-total .metric-value')?.textContent==='1.05',null,{timeout:8000});
  await page.waitForTimeout(600);result.duringDrop=await snapshot(page);
  result.loading=await page.locator('.priority-loading').isVisible() && await page.locator('.runway-loading').isVisible();
  release();await page.waitForFunction(()=>window.last?.overview?.hours===6,null,{timeout:8000});
  await page.waitForTimeout(100);result.afterDrop=await snapshot(page);
 });
 const plus=make('p',4,5*D,[],'plus');
 await scenario([plus],[{...history('p',15),intervals:[{...history('p',15).intervals[0],plan:'plus'}]}],now,async page=>{result.plus=await snapshot(page);});
 await scenario([make('n',90,6*D,[8670])],[history('n',25)],now,async page=>{
   result.narrow={...await snapshot(page),caption:await page.locator('.runway-caption').innerText(),
     timing:await page.locator('.priority-details p').first().textContent()};
 });
 await scenario([a],[fresh[0]],now+90000,async page=>{result.at90=await snapshot(page);await page.evaluate(t=>window.auditTime=t,now+100000);await page.waitForTimeout(1250);result.at100=await snapshot(page);});
 console.log(JSON.stringify(result,null,2));
 check('control: the final pace and recommendation agree',Math.abs(result.afterDrop.pace-.2)<1e-8 && result.afterDrop.choice==='Use next: one@example.test');
 check('F1 no reset advice or mixed forecast while the current history is pending',result.loading && !result.duringDrop.choice.includes('@') && !result.duringDrop.runway);
 check('F4 expired balance cannot retain a visible forecast',result.at100.capacity==='Unavailable' && !result.at100.runway);
 check('F5 nonzero Plus capacity stays visibly positive',result.plus.capacity==='0.004');
 check('S2 disclose tight timing and avoid rounding past expiry',result.narrow.choice==='Use next: n@example.test' &&
   /less than a minute/.test(result.narrow.caption) && /2h 24m 15s/.test(result.narrow.timing));
 const two=make('p',90,6*D,[6*3600,63*3600],'plus'), pace=history('p',10);
 two.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:50,resetsAt:sec+4*3600,plan:'plus'});
 pace.intervals[0].plan='plus';
 await scenario([two],[pace],now,async page=>{
   check('B use existing balance before the two planned resets',
     (await snapshot(page)).choice==='Use next: p@example.test' &&
     await page.evaluate(()=>window.last.overview.days>=7379/1440-1e-8));
 });
 await scenario([make('empty',0,6*D),two],[history('empty',0),pace],now,async page=>{
   check('An exhausted account preserves the 122 h 59 min strategy',
     (await snapshot(page)).choice==='Use next: p@example.test' &&
     await page.evaluate(()=>window.last.overview.days>=7379/1440-1e-8));
 });
 const other=history('z',0);
 other.intervals[0].plan='plus';
 const later=structuredClone(two);
 later.usage.resets[1].expiresAt=sec+65*3600;
 await scenario([make('z',1,6*D,[],'plus'),later],[other,pace],now,async page=>{
   check('One percent on another account preserves both timed resets',
     (await snapshot(page)).choice==='Use next: p@example.test' &&
     await page.evaluate(()=>window.last.overview.days>=7475/1440-1e-8));
 });
 await scenario([make('a',50,6*D,[4*3600]),make('b',5,1749*60)],[history('a',25),history('b',0)],now,async page=>{
   await page.locator('.priority-details summary').click();
   check('Weekly reset timing reaches the other free refill',
     (await snapshot(page)).choice==='Use next: a@example.test' &&
     /3h 59m/.test(await page.locator('.priority-details').innerText()) &&
     await page.evaluate(()=>window.last.overview.days>=3189/1440-1e-8));
 });
 await scenario([make('a',85,6*D,[7200]),make('b',86,6*D,[10800]),make('c',0,3057*60)],
   [history('a',12.5),history('b',12.5),history('c',0)],now,async page=>{
   check('Two credits reach the third account refill',
     (await snapshot(page)).choice==='Use next: a@example.test' &&
     await page.evaluate(()=>window.last.overview.days>=4499/1440-1e-8));
 });
 const first=make('a',50,6*D,[3600],'plus'),second=make('b',90,6*D,[330*60],'plus');
 for(const [a,left,end] of [[first,95,299],[second,50,240]])
   a.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:left,resetsAt:sec+end*60,plan:'plus'});
 const mixed=[history('a',5),history('b',5)];
 for(const h of mixed)h.intervals[0].plan='plus';
 await scenario([first,second],mixed,now,async page=>{
   check('Use A before spending either mixed-window credit',
     (await snapshot(page)).choice==='Use next: a@example.test' &&
     await page.evaluate(()=>window.last.overview.days>=7439/1440-1e-8));
 });
 await scenario([make('fast',90,6*D)],[history('fast',2)],now,async page=>{
   await page.setViewportSize({width:1600,height:840});
   await checkSpeedAlignment(page);
   const advice=page.locator('.speed-advice');
   check('Fast is visible on the recommended account',await advice.isVisible() &&
     (await advice.innerText()).includes('Use Fast mode') && (await advice.innerText()).includes('2.5×'));
   await page.setViewportSize({width:520,height:740});
   check('speed guidance wraps inside the compact dashboard',await advice.evaluate(e=>
     e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().bottom<=document.querySelector('.priority-details').getBoundingClientRect().top));
   await page.locator('.priority-details summary').click();
   check('speed explanation covers both products', (await page.locator('.priority-details').innerText()).includes('ChatGPT and Codex'));
   await page.evaluate(t=>window.auditTime=t,now+100000);
   await page.waitForTimeout(1250);
   check('stale balances drop Fast guidance',!(await advice.isVisible()));
 });
 await scenario([make('save',90,6*D)],[history('save',5)],now,async page=>{
   await page.setViewportSize({width:1600,height:840});
   await checkSpeedAlignment(page);
   check('Standard when allowance is tight',await page.locator('.speed-advice strong').innerText()==='Use Standard');
 });
 // Keep the window open across the one-hour cutoff. No new balance or
 // worker reply should be needed for the advice to follow the countdown.
 const edge=make('edge',90,3600), record=history('edge',2,12);
 const cutoffLabel=async page=>page.locator('.speed-advice strong').innerText();
 let opened;
 await scenario([edge],[record],now,async page=>{
   check('Fast still fits at exactly one hour',await cutoffLabel(page)==='Use Fast mode');
   for(const seconds of [1,59]){
     await page.evaluate(t=>window.auditTime=t,now+seconds*1000);
     await page.waitForFunction(value=>document.querySelector('.priority-deadline strong')?.textContent===value,
       seconds===1?'59m 59s':'59m 1s',{timeout:5000});
     opened=await cutoffLabel(page);
     check('Standard on the first tick below one hour and through the cache interval ('+seconds+'s)',
       opened==='Use Standard' && await page.evaluate(t=>window.last.now===t,now));
   }
 });
 await scenario([edge],[record],now+59000,async page=>{
   check('fresh and open windows agree below one hour',opened===await cutoffLabel(page));
 });
 const blocked=make('p',90,6*D,[D],'plus');
 blocked.usage.ordinaryUsageAllowed=false;
 blocked.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:0,resetsAt:sec+75,plan:'plus'});
 await scenario([blocked],[pace],now,async page=>{
   const deadline=page.locator('.priority-deadline');
   check('Show the 75-second eligibility window and label the later credit expiry separately',
     (await snapshot(page)).choice==='Reset next: p@example.test' &&
     /Eligibility ends in\s*1m 15s/.test(await deadline.innerText()) &&
     /Credit expires in\s*1d/.test(await page.locator('.priority-panel').innerText()));
   await page.locator('.priority-details summary').click();
   check('Account order uses the same deadline',/Eligibility ends\s*1m 15s/.test(await page.locator('.priority-order').innerText()));
   for(const [advance,label] of [[15,'1m'],[16,'59s'],[46,'29s']]) {
     await page.evaluate(t=>window.auditTime=t,now+advance*1000);
     await page.waitForTimeout(1200);
     check('Live eligibility countdown at '+label,await deadline.locator('strong').innerText()===label &&
       /less than a minute/.test(await page.locator('.runway-caption').innerText())===(advance>15));
   }
   await page.evaluate(t=>window.auditTime=t,now+75000);
   await page.locator('.priority-empty').waitFor({timeout:5000});
   check('No redemption at the eligibility cutoff',await deadline.count()===0);
 });
 await scenario([make('a',90,6*D,[8670]),make('b',50,6*D)],[history('a',25),history('b',0)],now,async page=>{
   check('C multi-account forecast warns of narrow redemption',
     /less than a minute/.test(await page.locator('.runway-caption').innerText()));
 });
 await scenario([make('a',0,6*D,[6])],[history('a',25)],now,async page=>{
   const deadline=page.locator('.priority-deadline strong');
   check('D show six seconds until expiry',await deadline.innerText()==='6s');
   await page.evaluate(t=>window.auditTime=t,now+5000);
   await page.waitForTimeout(1200);
   check('D countdown reaches the last second',await deadline.innerText()==='1s');
   await page.evaluate(t=>window.auditTime=t,now+6000);
   await page.locator('.priority-empty').waitFor({timeout:5000});
   check('D no redemption shown at expiry',await deadline.count()===0);
 });
}finally{await browser.close();server.closeAllConnections();server.close();}
