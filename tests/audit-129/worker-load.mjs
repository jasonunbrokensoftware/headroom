import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {scenario} from '../recheck-audit/scenario.mjs';
const {chromium}=await import(pathToFileURL(path.join(process.env.HEADROOM_PLAYWRIGHT_PATH,'index.mjs')).href);
const fixture=scenario([{c:4,b:3,n:20,e:[8,12]},{c:8,b:.96,n:20,e:[8,16]},{c:4,b:1,n:10,e:[12,20]}]);
const root=path.resolve('src/Headroom/wwwroot');const server=createServer(async(req,res)=>{
 if(req.url==='/api/accounts'||req.url==='/api/history'){res.setHeader('content-type','application/json');res.end(JSON.stringify({accounts:req.url==='/api/accounts'?fixture.accounts:fixture.histories,login:null}));return;}
 try{const f=path.resolve(root,req.url==='/'?'index.html':req.url.slice(1));if(!f.startsWith(root+path.sep))throw Error();res.setHeader('content-type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[path.extname(f)]||'text/plain');res.end(await readFile(f));}catch{res.writeHead(404);res.end();}
});await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath:process.env.HEADROOM_BROWSER});
try{const page=await browser.newPage();await page.addInitScript(now=>{const D=Date;window.Date=class extends D{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};},fixture.now);
 const start=performance.now();await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>document.querySelector('.runway-value')||/forecast took too long|forecast could not be calculated/i.test(document.querySelector('.runway-waiting')?.innerText||''),{},{timeout:25000});
 const result={milliseconds:Math.round(performance.now()-start),ready:await page.locator('.runway-value').count(),text:await page.locator('.runway-panel').innerText()};console.log(JSON.stringify(result)); if (!result.ready) { console.log('FAIL a valid three-account six-reset forecast must finish before the application cancels it'); process.exitCode=1; } else console.log('PASS three-account six-reset forecast reaches the interface');
}finally{await browser.close();await new Promise(r=>server.close(r));}
