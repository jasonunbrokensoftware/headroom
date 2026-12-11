import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const root=path.resolve('src/Headroom/wwwroot');
await mkdir('.test-data',{recursive:true});
let offline=false,historyFailed=false;
const now=Date.now(),sec=now/1000;
const account={id:'a',email:'a@example.test',workspaceId:'a',workspace:'Personal',name:'Test account',plan:'prolite',signedIn:true,busy:false,error:null,updatedAt:new Date(now).toISOString(),usage:{ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,remaining:50,resetsAt:sec+86400,windowState:'anchored'}]}};
const server=createServer(async(req,res)=>{
 if(req.url==='/probe'){res.setHeader('content-type','text/html');res.end('<title>Isolated audit</title>');return;}
 if(req.url==='/api/accounts'){res.writeHead(offline?503:200,{'content-type':'application/json'});res.end(JSON.stringify(offline?{text:'Audit connection failure'}:{accounts:[account],login:null}));return;}
 if(req.url==='/api/history'){res.writeHead(historyFailed?503:200,{'content-type':'application/json'});res.end(JSON.stringify(historyFailed?{text:'Audit history failure'}:{accounts:[{accountId:'a',identity:'original-account',intervals:[{start:sec-86400,end:Math.floor(sec),plan:'prolite',consumedPercent:25}],tokens:{days:[],updatedAt:new Date(now).toISOString()},points:[],observedDays:[],error:null}]}));return;}
 try{const relative=req.url==='/'?'index.html':req.url.slice(1),file=path.resolve(root,relative);if(!file.startsWith(path.resolve(root)+path.sep))throw Error('invalid path');res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
try{
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.locator('.runway-value').waitFor();
 offline=true;
 await page.getByRole('alert').filter({hasText:'Unable to reach'}).waitFor({timeout:10000});
 const disconnected={runway:await page.locator('.runway-value').textContent(),tag:await page.locator('.runway-panel .tag').textContent(),recommendation:await page.locator('.priority-empty').textContent()};
 console.log('BROWSER disconnected',JSON.stringify(disconnected));
 offline=false;historyFailed=true;account.email='new-account@example.test';account.workspaceId='new-workspace';account.updatedAt=new Date().toISOString();
 await page.locator('.account-email').filter({hasText:'new-account@example.test'}).waitFor();
 await page.waitForTimeout(300);
 console.log('BROWSER switched identity with failed history',JSON.stringify({runway:await page.locator('.runway-value').textContent(),tag:await page.locator('.runway-panel .tag').textContent(),historyErrorVisible:await page.getByText('History could not be loaded.',{exact:false}).count()}));
 await page.goto('http://127.0.0.1:'+server.address().port+'/probe');
 const results=await page.evaluate(async()=>{
  const {planUsage}=await import('/usage-strategy.js');let results=[];
  for(const count of [4,6,8]){
   const a=Array.from({length:count},(_,i)=>({id:String(i),capacity:1,balance:.2+i*.04,next:1+i*.25,availableAt:0,resetAllowed:true,resets:[1+i*.5]}));
   for(let tick=0;tick<2;tick++){
    const models=a.map(m=>({...m,next:m.next-tick/86400,resets:m.resets.map(t=>t-tick/86400)}));
    const start=performance.now();planUsage(models,.72,30);planUsage(models,1.08,30);results.push({accounts:count,credits:count,tick,ms:Math.round(performance.now()-start)});
   }
  }
  return results;
 });
 console.log('BROWSER planner pair timings',JSON.stringify(results));
 await writeFile(path.resolve('.test-data/fresh-browser-results.json'),JSON.stringify({disconnected,results},null,2));
}finally{await browser.close();await new Promise(r=>server.close(r));}
