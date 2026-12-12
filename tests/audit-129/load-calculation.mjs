import {scenario} from '../recheck-audit/scenario.mjs';
import {forecastUsage} from '../../src/Headroom/wwwroot/usage-history.js';
import {prepareUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {verifySchedule} from '../audit-schedule-verifier.mjs';
import {replay} from '../fresh-audit/ledger.mjs';
const f=scenario([{c:4,b:3,n:20,e:[8,12]},{c:8,b:.96,n:20,e:[8,16]},{c:4,b:1,n:10,e:[12,20]}]);
const start=performance.now(),result=forecastUsage(f.accounts,f.histories,f.now),models=prepareUsage(f.accounts,f.now).entries.map(e=>e.model);
verifySchedule(models,result.rate,result);replay(models,result.steps,result.rate,result.days);
console.log(JSON.stringify({milliseconds:Math.round(performance.now()-start),days:result.days,rate:result.rate,states:result.searchStates,limited:result.limitedSearch,first:result.first,independentLedgers:'both pass'}));
