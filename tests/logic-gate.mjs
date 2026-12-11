// Release gate: independent audit, regressions, and the production C# parser/history.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('..',import.meta.url));
function run(command,args){const result=spawnSync(command,args,{cwd,stdio:'inherit',windowsHide:true});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);}
for(const test of ['totals','history','strategy','priority','logic-audit','audit-regressions','ui'])run(process.execPath,[`tests/${test}.mjs`]);
const rid=process.platform==='win32'?'win-x64':process.platform==='linux'?'linux-x64':null;
if(!rid)throw Error('The release gate supports Windows x64 and Linux x64.');
run('dotnet',['run','--project','tests/LogicAudit/LogicAudit.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
console.log('PASS Headroom logic release gate');
