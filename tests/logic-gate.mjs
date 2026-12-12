// Release gate: independent audit, regressions, and the production C# parser/history.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('..',import.meta.url));
function run(command,args){const result=spawnSync(command,args,{cwd,stdio:'inherit',windowsHide:true});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);}
if(process.argv.includes('--full'))for(const test of ['fresh-audit/search','recheck-audit/search'])run(process.execPath,['tests/'+test+'.mjs']);
for(const test of ['clock-start','clock-audit','identity-regressions','verification-129','audit-128/checks','audit-128/schedules','audit-129/checks','audit-129/schedules','audit-130/checks','audit-130/plan-overlap','audit-130/schedules','audit-131/accounting','audit-131/ui-time','audit-131/recommendation','audit-131/schedules','audit-132/boundaries','audit-132/schedules','audit-132/display','audit-133/checks','totals','history','strategy','priority','logic-audit','audit-regressions','fresh-data-regressions','forecast-worker','ui','fresh-audit/checks','fresh-audit/ledger-samples','recheck-audit/ui-state','recheck-audit/quality','verification-127'])run(process.execPath,[`tests/${test}.mjs`]);
const rid=process.platform==='win32'?'win-x64':process.platform==='linux'?'linux-x64':null;
if(!rid)throw Error('The release gate supports Windows x64 and Linux x64.');
run('dotnet',['run','--project','tests/LogicAudit/LogicAudit.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
run('dotnet',['run','--project','tests/fresh-audit/History/FreshAudit.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
run('dotnet',['run','--project','tests/recheck-audit/Backend/RecheckAudit.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
run('dotnet',['run','--project','tests/audit-128/Backend/Audit128.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
run('dotnet',['run','--project','tests/audit-129/Backend/Audit129.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
run('dotnet',['run','--project','tests/audit-130/Backend/Audit130.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
run('dotnet',['run','--project','tests/audit-131/Backend/Audit131.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
run('dotnet',['run','--project','tests/audit-133/Backend/Audit133.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
if(process.argv.includes('--browser'))for(const test of ['audit-131/browser','audit-132/browser','audit-130/worker'])run(process.execPath,[`tests/${test}.mjs`]);
console.log('PASS Headroom logic release gate'+(process.argv.includes('--full')?' including broader independent search':''));
