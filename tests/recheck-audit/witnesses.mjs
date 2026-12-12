import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {replayGrid} from './grid-ledger.mjs';
import {scenario} from './scenario.mjs';
import {forecastUsage} from '../../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';
const reset={t:0,reset:0};
assert.throws(()=>replayGrid([{c:5,b:4,n:28,e:[1]}],{path:[reset],end:0}),/eligibility/);
assert.throws(()=>replayGrid([{c:4,b:0,n:28,e:[0]}],{path:[reset],end:0}),/expired/);
assert.throws(()=>replayGrid([{c:4,b:0,n:28,e:[]}],{path:[{t:0,use:0}],end:1}),/overspending/);
assert.throws(()=>replayGrid([{c:4,b:4,n:28,e:[]}],{path:[{t:1,use:0}],end:2}));
assert.throws(()=>replayGrid([{c:4,b:0,n:4,e:[1]}],{path:[reset,...Array.from({length:5},(_,t)=>({t,use:0}))],end:5}),/overspending/);
replayGrid([{c:4,b:0,n:28,e:[1]},{c:4,b:0,n:28,e:[1]}],{path:[reset,{t:0,reset:1},...Array.from({length:8},(_,t)=>({t,use:t<4?0:1}))],end:8});
console.log('PASS independent grid ledger: consecutive redemptions and five negative controls');
const witnesses=(await Promise.all(Array.from({length:4},(_,i)=>readFile('.test-data/recheck-search-'+i+'.json','utf8')))).flatMap(text=>JSON.parse(text).misses);
const saved=JSON.parse(await readFile('tests/recheck-audit/witnesses.json','utf8'));
for(const witness of witnesses){
 replayGrid(witness.input,{path:witness.referencePath,end:witness.reference*4});
 const {accounts,histories,now}=scenario(witness.input);
 const forecast=forecastUsage(accounts,histories,now),recommendation=recommendUsage(accounts,now,forecast.rate,forecast);
 assert.ok(Math.abs(forecast.rate-1)<1e-9);assert.equal(recommendation.next?.id,forecast.first?.id);assert.equal(recommendation.next?.action,forecast.first?.action);
 const result={case:witness.i,input:witness.input,referenceDays:witness.reference,referencePath:witness.referencePath,forecastDays:forecast.days,limitedSearch:forecast.limitedSearch,first:forecast.first};const existing=saved.find(w=>w.case===result.case);if(existing)assert.deepEqual(existing.input,result.input,'case identity changed');else saved.push(result);
 console.log(JSON.stringify({case:result.case,forecastDays:result.forecastDays,feasibleLowerBound:result.referenceDays,limitedSearch:result.limitedSearch,first:result.first}));
}
await writeFile('tests/recheck-audit/witnesses.json',JSON.stringify(saved,null,2)+'\n');
