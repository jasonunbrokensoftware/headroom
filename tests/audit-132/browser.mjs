import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const now=Date.parse('2026-12-12T20:00:00Z');
const a={id:'a',email:'audit@example.test',workspace:'Personal',workspaceId:'a',historyIdentity:'a',plan:'prolite',signedIn:true,
 updatedAt:new Date(now).toISOString(),error:null,busy:false,usage:{ordinaryUsageAllowed:true,resetCount:0,resets:[],
 quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,windowState:'anchored',plan:'prolite',remaining:50,resetsAt:now/1000+86400}]}};
const h={accountId:'a',identity:'a',intervals:[{start:now/1000-86400,end:now/1000,plan:'prolite',consumedPercent:10}],tokens:{days:[]},points:[]};
const root=path.resolve('src/Headroom/wwwroot');
const server=createServer(async(req,res)=>{
 if(req.url==='/api/accounts'||req.url==='/api/history'){res.setHeader('content-type','application/json');res.end(JSON.stringify({accounts:req.url==='/api/accounts'?[a]:[h],login:null}));return;}
 try{const file=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(root+path.sep))throw Error();
 res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
try {
 const page=await browser.newPage();
 await page.addInitScript(now=>{const Original=Date;window.auditClock=now;window.Date=class extends Original{constructor(...args){super(...(args.length?args:[window.auditClock]));}static now(){return window.auditClock;}};},now);
 await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('.runway-value').waitFor({timeout:10000});
 const before=(await page.locator('.runway-value').innerText()).trim();assert.equal(before,'30+ days');
 await page.evaluate(()=>window.auditClock+=1000);await page.waitForTimeout(1200);
 const after=(await page.locator('.runway-value').innerText()).trim();
 console.log(JSON.stringify({before,after,panel:await page.locator('.runway-panel').innerText()}));
 assert.ok(after.includes('+'),'The actual rendered covered forecast loses its horizon marker after a clock tick');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
