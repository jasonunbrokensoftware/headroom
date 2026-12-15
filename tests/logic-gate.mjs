// Release gate: independent audit, regressions, and the production C# parser/history.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('..',import.meta.url));
function run(command,args){const result=spawnSync(command,args,{cwd,stdio:'inherit',windowsHide:true});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);}
const full=process.argv.includes('--full'), browser=full||process.argv.includes('--browser');
if(browser&&!process.env.HEADROOM_PLAYWRIGHT_PATH)throw Error('Set HEADROOM_PLAYWRIGHT_PATH to the Playwright package directory for the headless release checks.');
if(process.env.HEADROOM_AUDIT_PART!==undefined)throw Error('Run the gate without HEADROOM_AUDIT_PART so all seeded cases are checked.');
run(process.execPath,['tests/reference/comparison.mjs']);
if(full)for(const test of ['fresh-audit/search','recheck-audit/search'])run(process.execPath,['tests/'+test+'.mjs']);
run(process.execPath,['tests/reset-scheduling.mjs']);
run(process.execPath,['tests/reset-opportunities.mjs']);
run(process.execPath,['tests/multi-account-deadlines.mjs']);
run(process.execPath,['tests/competing-deadlines.mjs']);
run(process.execPath,['tests/fast-mode.mjs']);
run(process.execPath,['tests/renewal-boundaries.mjs']);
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
run('dotnet',['run','--project','tests/audit-134/Backend/Audit134.csproj','-c','Release','-r',rid,'--self-contained','true','-p:UseSharedCompilation=false']);
for(const test of ['crosscheck','ui','windows'])run(process.execPath,[`tests/audit-134/${test}.mjs`]);
if(browser)for(const test of ['fresh-audit/browser','recheck-audit/browser','audit-128/browser','audit-129/browser',
  'audit-129/worker-load','recheck-audit/worker-quality','audit-131/browser','audit-132/browser','audit-130/worker','audit-134/browser'])
  run(process.execPath,[`tests/${test}.mjs`]);
console.log(full?'PASS Headroom logic release gate including independent search and rendered checks':'PASS Headroom development checks (use --full for release validation)');
