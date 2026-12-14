import assert from 'node:assert/strict';
import {make,history,now,sec,D} from './audit-134/fixture.mjs';
import {verifySchedule} from './audit-schedule-verifier.mjs';
import {replay} from './fresh-audit/ledger.mjs';
import {computationBudget,prepareUsage,planUsage} from '../src/Headroom/wwwroot/usage-strategy.js';
import {forecastUsage} from '../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../src/Headroom/wwwroot/usage-priority.js';

// All witness times are in minutes of work. Construct these paths directly
// from the allowances, without asking the planner for a reference schedule.
const step=(id,from,to,action='use')=>({id,spendingId:id,day:from/1440,until:to/1440,action});
const verify=(models,rate,p)=>{
  verifySchedule(models,rate,p);
  replay(models,p.steps,rate,p.days);
};
const misses=[];
let checked=0;
function compare(accounts,records,rate,steps,label,primary=false) {
  const witness={steps,days:steps.at(-1).until,redemptions:steps.filter(s=>s.action==='redeem').length};
  const models=prepareUsage(accounts,now).entries.map(e=>e.model);
  verify(models,rate,witness);
  const check=p=>{
    verify(models,rate,p);
    checked++;
    const row=recommendUsage(accounts,now,rate,p).next;
    assert.equal(row.id,p.first.id);
    assert.equal(row.action,p.first.action);
    if(p.days<witness.days-1e-8 || (primary && (row.id!==accounts[0].id || row.action!=='use' ||
        Math.abs(row.redeemAt-sec-239*60)>1e-5 || row.redeemAt==null))) {
      misses.push({label,minutes:p.days*1440,floor:witness.days*1440,first:row.action});
    }
  };
  check(planUsage(models,rate,30));
  if(!primary)return;
  for(const reverse of [false,true]) {
    const order=xs=>reverse?[...xs].reverse():xs;
    for(const budget of [null,computationBudget(10000)]) {
      const f=forecastUsage(order(accounts),order(records),now,1,true,budget);
      assert.ok(Math.abs(f.rate-rate)<1e-10);
      check(f);
    }
  }
  const off=planUsage(models,rate,30,false);
  assert.equal(off.redemptions,0);
  verify(models.map(m=>({...m,resets:[]})),rate,off);
}

// A's free refill is displaced. B can carry work to its own refill if A
// redeems at minute 239 instead of 235. A 5% B with a refill at minute
// 1749 reaches 3189 minutes. Vary both sides of the five-minute lead.
for(const pct of [1,5,10])for(const hours of [2,4,9])for(const margin of [1,2,3,4,5,6,10,15]) {
  const expiry=hours*60,at=expiry-1,stop=at+1440;
  const refill=expiry+1440+pct*14.4-margin;
  const a=make('a',50,6*D,[expiry*60]),b=make('b',pct,Math.round(refill*60));
  const path=[step('a',0,at),step('a',at,Math.min(stop,refill),'redeem')];
  if(refill>stop)path.push(step('b',stop,refill));
  if(refill<stop)path.push(step('a',refill,stop));
  const start=Math.max(stop,refill);
  path.push(step('b',start,start+1440));
  compare([a,b],[history('a',25),history('b',0)],1,path,'weekly '+[pct,hours,margin],refill===1749);
}
const weeklyMisses=misses.length;
console.log('Weekly refill misses',weeklyMisses,misses.slice(0,2));

// Each full Plus allowance lasts 3600 minutes. The first credit needs
// short-window eligibility. The second uses the new weekly balance. A
// second account with a positive balance must still contribute its work.
for(const hours of [1,2,3,4,5])for(const expiry of [60,61,62,63,64,65])for(const pct of [1,2,4,5,10]) {
  const a=make('p',90,6*D,[6*3600,expiry*3600],'plus'),b=make('b',pct,6*D,[],'plus');
  a.usage.quotas.push({bucketId:'codex',windowMinutes:300,remaining:50,resetsAt:sec+hours*3600,plan:'plus'});
  const records=[history('p',10),history('b',0)];
  for(const h of records)h.intervals[0].plan='plus';
  const first=hours*60-1,second=Math.min(first+3600,expiry*60-1),end=second+3600;
  const path=[step('p',0,first),step('p',first,second,'redeem'),step('p',second,end,'redeem'),step('b',end,end+pct*36)];
  compare([a,b],records,.04,path,'Plus '+[hours,expiry,pct],hours===4&&expiry===65&&pct===1);
}
console.log('Successive reset misses',misses.length-weeklyMisses,misses.slice(weeklyMisses,weeklyMisses+2));
assert.equal(misses.length,0,'A verified multi-account schedule was missed');
console.log('PASS',checked,'multi-account schedules and recommendations against two independent ledgers');
