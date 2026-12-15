import { capacityPolicy, uniqueAccounts, accountIdentity } from './usage-totals.js';
import { prepareUsage, planUsage } from './usage-strategy.js';

const DAY = 86400, EARLY_WINDOW = 30 * 60;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const weight = plan => Object.hasOwn(capacityPolicy.weights, plan) ? capacityPolicy.weights[plan] / capacityPolicy.referenceWeight : null;
const weekly = account => {
  const quotas = (account.usage?.quotas || []).filter(q => (q.bucketId || q.bucket || '').toLowerCase() === 'codex' && q.windowMinutes === 10080);
  return quotas.length === 1 ? quotas[0] : null;
};
const matchingHistory = (account,histories) => histories.find(h=>h.accountId===account.id && (!account.historyIdentity || h.identity===account.historyIdentity));
const dateKey = seconds => new Date(seconds * 1000).toISOString().slice(0, 10);

// Balance freshness and history coverage are separate choices. Old releases
// may have created multiple files for one confirmed resource. Use each instant
// only once and never bridge missing coverage or another workspace/member.
export function reconcileHistories(accounts,histories,now) {
  const groups=new Map(),result=[];
  for(const account of accounts){const key=accountIdentity(account,accounts);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(account);}
  for(const aliases of groups.values()) {
    const sources=[...new Map(aliases.map(a=>matchingHistory(a,histories)).filter(Boolean).map(h=>[h.identity||h.accountId,h])).values()];
    if(!sources.length)continue;
    const validRows=h=>{
      if(!Array.isArray(h.intervals))return null;
      let end=-Infinity;
      for(const r of h.intervals){if(!r||!finite(r.start)||!finite(r.end)||r.end<=r.start||r.start<end||!finite(r.consumedPercent)||r.consumedPercent<0)return null;end=r.end;}
      return h.intervals;
    };
    const coverage=h=>validRows(h)?.reduce((sum,r)=>sum+(r.end<=now/1000&&weight(r.plan)?Math.max(0,r.end-Math.max(r.start,now/1000-30*DAY)):0),0)??
      (h.observedDays||[]).reduce((sum,d)=>sum+(finite(d.coveredSeconds)&&d.coveredSeconds>0&&d.coveredSeconds<=DAY?d.coveredSeconds:0),0);
    sources.sort((a,b)=>coverage(b)-coverage(a)||(a.identity||a.accountId).localeCompare(b.identity||b.accountId));
    let combined=sources[0];
    if(sources.length>1 && Array.isArray(combined.intervals)) {
      const events=sources.flatMap((h,rank)=>(validRows(h)||[]).flatMap(row=>[{at:row.start,rank,row,start:true},{at:row.end,rank,row,start:false}])).sort((a,b)=>a.at-b.at);
      const active=new Map(),intervals=[];let last=events[0]?.at;
      for(let i=0;i<events.length;) {
        const at=events[i].at;
        if(at>last && active.size) {
          const ordered=[...active].sort((a,b)=>a[0]-b[0]);
          const row=(ordered.find(([,row])=>weight(row.plan))||ordered[0])[1],used=row.consumedPercent*(at-last)/(row.end-row.start),prior=intervals.at(-1);
          if(prior&&prior.end===last&&prior.plan===row.plan&&Math.abs(prior.consumedPercent/(prior.end-prior.start)-used/(at-last))<1e-12){prior.end=at;prior.consumedPercent+=used;}
          else intervals.push({start:last,end:at,plan:row.plan,consumedPercent:used});
        }
        let end=i;while(end<events.length&&events[end].at===at)end++;
        for(let j=i;j<end;j++)if(!events[j].start)active.delete(events[j].rank);
        for(let j=i;j<end;j++)if(events[j].start)active.set(events[j].rank,events[j].row);
        last=at;i=end;
      }
      combined={...combined,intervals};
    }
    // Chart values have their own chronology, independent of pace coverage.
    if(sources.length>1) {
      const ordered=sources.slice().sort((a,b)=>(b.identity||b.accountId).localeCompare(a.identity||a.accountId));
      const points=[...new Map(ordered.flatMap(h=>(h.points||[]).map(p=>[p.at,p]))).values()].sort((a,b)=>a.at-b.at);
      combined={...combined,points,tokens:mergeTokenHistories(sources,now)};
    }
    for(const account of aliases)result.push({...combined,accountId:account.id,identity:account.historyIdentity||combined.identity});
  }
  return result;
}

// Intersection of actual monitored intervals, never the sum of unrelated sample
// durations. Percent declines are spread only within their short observed pair.
export function commonPace(accounts,histories,now,lookback=7) {
  const end=now/1000, since=end-lookback*DAY, events=[];
  for(let id=0;id<accounts.length;id++) {
    const rows=matchingHistory(accounts[id],histories)?.intervals;
    if(!Array.isArray(rows)) return null;
    let previous=-Infinity;
    for(const row of rows) {
      if(!finite(row.start)||!finite(row.end)||row.end<=row.start||row.start<previous ||
        !finite(row.consumedPercent)||row.consumedPercent<0) return null;
      previous=row.end;
      if(row.end>end || row.end<=since || !weight(row.plan)) continue;
      const start=Math.max(row.start,since),rate=row.consumedPercent/100*weight(row.plan)/(row.end-row.start);
      events.push({at:start,id,rate,delta:1},{at:row.end,id,rate,delta:-1});
    }
  }
  events.sort((a,b)=>a.at-b.at);
  const active=Array(accounts.length).fill(0),rates=Array(accounts.length).fill(0);
  let last=events[0]?.at,seconds=0,consumed=0;
  for(let i=0;i<events.length;) {
    const at=events[i].at;
    if(active.length && active.every(n=>n===1)){seconds+=at-last;consumed+=(at-last)*rates.reduce((s,r)=>s+r,0);}
    while(i<events.length&&events[i].at===at){const event=events[i++];active[event.id]+=event.delta;rates[event.id]+=event.delta*event.rate;}
    last=at;
  }
  return {rate:seconds>=21600?Math.max(0,consumed)/seconds*DAY:null,hours:seconds/3600,method:'observed',retained:lookback===30,coverage:'common'};
}

export function measurePace(account, history, now) {
  const quota = weekly(account), capacity = weight(quota?.plan || account.plan);
  if (!quota || !capacity || !finite(quota.remaining)) return null;
  let seconds = 0;
  if(Array.isArray(history?.intervals)) {
    for(const lookback of [7,30]) {const observed=commonPace([account],[history],now,lookback);if(observed?.rate!==null && observed?.rate!==undefined)return observed;seconds=observed?.hours*3600||0;}
  }
  for (const lookback of [7,30]) {
    const since = dateKey(now / 1000 - lookback * DAY);
    const today=dateKey(now/1000);
    const days = (Array.isArray(history?.intervals)?[]:history?.observedDays || []).filter(d =>
      /^\d{4}-\d{2}-\d{2}$/.test(d.date) && finite(Date.parse(d.date+'T00:00:00Z')) &&
      new Date(d.date+'T00:00:00Z').toISOString().slice(0,10)===d.date && d.date>since && d.date<=today && weight(d.plan) &&
      finite(d.coveredSeconds) && d.coveredSeconds>0 && d.coveredSeconds<=DAY && finite(d.consumedPercent) && d.consumedPercent>=0);
    if(!Array.isArray(history?.intervals)) seconds = days.reduce((total, day) => total + day.coveredSeconds, 0);
    const consumed = days.reduce((total, day) => total + day.consumedPercent / 100 * weight(day.plan), 0);
    // Zero measured use is still learned history. A new/reset window must not
    // replace that evidence with a short burst extrapolation. Prefer the recent
    // week; retain older observations when recent monitoring is insufficient.
    if (!Array.isArray(history?.intervals) && seconds >= 6 * 3600)
      return { rate: consumed / seconds * DAY, method: 'observed', hours: seconds / 3600, retained:lookback===30 };
  }
  // A transparent fallback until local account-wide observations cover enough time.
  // This measures the current window's average, not raw-token conversion.
  const elapsed = finite(quota.resetsAt) ? now / 1000 - (quota.resetsAt - 7 * DAY) : null;
  // A recent reset must not hide an otherwise useful pooled estimate for six hours.
  // Keep a short settling period to avoid extrapolating rounded percentages over minutes.
  if (elapsed != null && elapsed >= EARLY_WINDOW && elapsed <= 7 * DAY)
    return { rate: capacity * (1 - Math.max(0, Math.min(100, quota.remaining)) / 100) / elapsed * DAY,
      method: 'window', hours: seconds / 3600 };
  if (quota.remaining === 100) return { rate: 0, method: 'window', hours: seconds / 3600 };
  return { rate: null, method: 'learning', hours: seconds / 3600,
    waitSeconds:elapsed != null && elapsed >= 0 && elapsed < EARLY_WINDOW ? EARLY_WINDOW-elapsed : null };
}

export { planUsage as simulateRunway } from './usage-strategy.js';

// Fund an hour on the recommended account, then a normal pace through day 7.
// Consume current balances in refill order. Each renewed balance is available
// from its refill until at least day 7, so it can safely be used last. Never
// borrow against a future refill to bridge a gap or assume a banked reset.
const HOUR = 1/24;
function coversWeek(ordered, first, rate, factor) {
  const cost = HOUR * rate * factor;
  if (first.balance < cost) return false;
  let covered = HOUR;
  for (const a of ordered) {
    const balance = a.balance - (a === first ? cost : 0);
    if (a.next > covered) covered = Math.min(a.next, covered + balance/rate);
  }
  for (const a of ordered) {
    if (a.next > covered || covered >= 7) break;
    covered += a.capacity/rate;
  }
  return covered >= 7;
}

function speedAdvice(entries, forecast, now) {
  const {first, rate, steps} = forecast;
  if (first?.action !== 'use' || forecast.days == null || forecast.early || forecast.retained ||
      !finite(rate) || rate <= 0 || forecast.hours < 6) return null;
  const current = entries.find(e => e.account.id === first.id);
  if (!current?.usable) return null;
  const standard = reason => ({factor:1, label:'Use Standard', reason});
  const timing = standard('Recheck after the next switch or reset.');
  const change = steps.find(s => s.action === 'redeem' || s.spendingId !== first.id);
  const stop = Math.min(current.model.next, change?.day ?? Infinity);
  if (first.startClock || stop < HOUR) return timing;
  const weeklyOnly = e => !e.shortWindows && (e.week.plan || e.account.plan) !== 'plus';
  if (!weeklyOnly(current))
    return standard('The weekly forecast can’t verify shorter limits at Fast speed.');
  if (current.model.unknownWeeklyClock) return standard('The weekly refill time is unknown.');
  const ordered = entries.filter(weeklyOnly).map(e => e.model)
    .filter(a => !a.unknownWeeklyClock).sort((a,b) => a.next - b.next);
  const buffered = rate * 1.2;
  // The worker may return after the cutoff. Anchor it to the input clock
  // and keep equality inclusive when converting fractional days to ms.
  const validThrough = now + Math.round((stop - HOUR) * DAY * 1000);
  const fast = (factor,label,reason) => ({factor,label,reason,validThrough,after:timing});
  if (forecast.days >= 7 && coversWeek(ordered, current.model, buffered, 2.5))
    return fast(2.5,'Use Fast mode','Even at 2.5× for the next hour, your week looks covered.');
  if (forecast.days >= 7 && coversWeek(ordered, current.model, buffered, 2))
    return fast(2,'Use Fast on 2× models','For the next hour, use Standard if Fast costs 2.5×.');
  return standard('There’s too little spare weekly allowance for an hour of Fast.');
}

export function forecastUsage(accounts, histories, now, multiplier = 1, useResets = true, budget = null) {
  histories = reconcileHistories(accounts,histories,now);
  const prepared = prepareUsage(accounts,now), selected = prepared.selected, models = [], paces = [];
  let unknownResets = 0, shortWindows = false, exhausted = false;
  const result = {status:'learning',message:'Collecting account-wide readings',days:null,rate:null,hours:0,early:false,
    points:[],shortWindows:false,unknownResets:0,exhausted:false,count:selected.length};
  if (!selected.length) return result;
  for (const account of selected) {
    const entry = prepared.entries.find(e=>e.account.id===account.id);
    if (!entry?.model)
      return {...result,status:'unavailable',message:'A current, supported weekly balance is needed for every selected account.'};
    const history = matchingHistory(account,histories);
    const pace = measurePace(account,history,now);
    if (!pace || pace.rate === null) return {...result,hours:pace?.hours||0,waitSeconds:pace?.waitSeconds,
      message:pace?.waitSeconds != null
        ? `The weekly window for ${account.email || account.name || 'one account'} just started. An early estimate needs 30 minutes of elapsed time.`
        : `Waiting for enough measured usage or a valid weekly reset time for ${account.email || account.name || 'one account'}.`};
    paces.push(pace);
    exhausted ||= entry.model.balance === 0;
    shortWindows ||= entry.shortWindows;
    if (!finite(entry.model.availableAt)) return {...result,status:'unavailable',message:'A depleted short-window limit is awaiting a confirmed refresh time.'};
    unknownResets += entry.unknown;
    models.push(entry.model);
  }
  let pooled=null;
  for(const lookback of [7,30]) {const candidate=commonPace(selected,histories,now,lookback);if(candidate?.rate!==null && candidate?.rate!==undefined){pooled=candidate;break;}}
  const rate = (pooled?pooled.rate:paces.reduce((sum,p)=>sum+p.rate,0))*multiplier;
  const base = {...result,rate,hours:pooled?.hours??Math.min(...paces.map(p=>p.hours)),
    early:!pooled && (selected.length>1 || paces.some(p=>p.method!=='observed')),
    coverage:pooled?'common':selected.length>1?'mixed':'single',retained:pooled?.retained??paces.some(p=>p.retained),
    unknownWeeklyClock:models.some(m=>m.unknownWeeklyClock),uncertainWindow:models.some(m=>m.uncertainWindow),shortWindows,unknownResets,exhausted};
  if (!(rate>0)) return {...base,status:'quiet',message:'No consumption pace measured yet'};
  const forecast = planUsage(models,rate,30,useResets,budget?.slice(budget.remaining()*.75));
  const faster = planUsage(models,rate*1.5,30,useResets,budget);
  forecast.limitedSearch ||= faster.limitedSearch;
  forecast.budgetLimited ||= faster.budgetLimited;
  const timingWarning='This estimate relies on a reset with less than a minute to spare.';
  const projection = {...base,...forecast,fasterDays:faster.days,status:forecast.days===null?'unavailable':forecast.days>=30?'covered':'shortage',
    timingWarning,message:forecast.steps.some(step=>step.tightTiming)?timingWarning:
      forecast.limitedSearch?'Limited strategy search at this pace':forecast.days>=30?'No weekly shortage projected within 30 days':'Estimated first interruption at this pace'};
  if (multiplier === 1 && useResets) projection.speed = speedAdvice(prepared.entries, projection, now);
  return projection;
}

// Treat local chart data as untrusted even after backend normalization.
function tokenDays(value) {
  const valid = (Array.isArray(value) ? value : []).filter(d => d && typeof d.date==='string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(d.date) && finite(Date.parse(d.date+'T00:00:00Z')) &&
    new Date(d.date+'T00:00:00Z').toISOString().slice(0,10)===d.date &&
    Number.isSafeInteger(d.tokens) && d.tokens>=0);
  return [...new Map(valid.map(d=>[d.date,d])).values()].sort((a,b)=>a.date.localeCompare(b.date));
}
// Resolve each value by its own last report. The download timestamp is only a
// compatibility fallback for old payloads, never a promotion of retained values.
function mergeTokenHistories(sources,now) {
  const ordered=sources.slice().sort((a,b)=>(a.identity||a.accountId).localeCompare(b.identity||b.accountId));
  const reports=ordered.map(h=>h.tokens).filter(Boolean), days=new Map();
  const stamp=at=>{const value=Date.parse(at);return finite(value)&&value<=now?value:-Infinity;};
  const order=(revision,at)=>Number.isSafeInteger(revision)&&revision>=0?revision:stamp(at);
  let lifetime=null,newest=null;
  for(const report of reports) {
    if(!newest||stamp(report.updatedAt)>stamp(newest.updatedAt))newest=report;
    if(Number.isSafeInteger(report.lifetimeTokens)&&report.lifetimeTokens>=0 &&
      (!lifetime||order(report.lifetimeRevision,report.lifetimeUpdatedAt??report.updatedAt)>order(lifetime.lifetimeRevision,lifetime.lifetimeUpdatedAt??lifetime.updatedAt)))lifetime=report;
    for(const day of tokenDays(report.days)) {
      const value={...day,updatedAt:day.updatedAt??report.updatedAt??null},previous=days.get(day.date);
      if(!previous||order(value.revision,value.updatedAt)>order(previous.revision,previous.updatedAt))days.set(day.date,value);
    }
  }
  return {...newest,days:reports.some(t=>Array.isArray(t.days))?[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)):null,
    lifetimeTokens:lifetime?.lifetimeTokens??null,lifetimeUpdatedAt:lifetime?.lifetimeUpdatedAt??lifetime?.updatedAt??null,lifetimeRevision:lifetime?.lifetimeRevision??null};
}
const colors = ['#aebeFF','#92ddbd','#f2c785','#d2a5f4','#87cced','#ed9db3','#b9d58b'];
export const historyColor = (index, palette = colors) => palette[Math.max(0,index) % palette.length];
export function historySeries(accounts, histories, now, days, metric, paletteAccounts = accounts, palette = colors) {
  histories = reconcileHistories(accounts,histories,now);
  const selected = uniqueAccounts(accounts,now), cutoff = now/1000-days*DAY;
  return selected.map(account=>{
    const history=matchingHistory(account,histories);
    const points=metric==='tokens' ? tokenDays(history?.tokens?.days).map(d=>({at:Date.parse(d.date+'T00:00:00Z')/1000,value:d.tokens})) :
      (history?.points||[]).map(p=>({at:p.at,value:metric==='resets'?p.resets:p.remaining}));
    return {id:account.id,label:account.email||account.name,color:historyColor(paletteAccounts.findIndex(a=>a.id===account.id),palette),
      points:points.filter(p=>p.at>=cutoff && p.at<=now/1000)};
  });
}

export function plotHistory(series, now, days, metric) {
  const width=600,height=220,left=68,right=20,top=20,bottom=40;
  const end=now/1000,start=end-days*DAY;
  const values=series.flatMap(s=>s.points.map(p=>p.value)).filter(finite);
  const max=metric==='remaining'?100:values.reduce((max,value)=>Math.max(max,value),1);
  const x=at=>left+(at-start)/(end-start)*(width-left-right);
  const y=value=>top+(1-value/max)*(height-top-bottom);
  const lines=series.map(s=>{
    let previous=null, d='';
    const dots=[];
    for(const point of s.points) {
      if(!finite(point.value)){previous=null;continue;}
      const gap=previous===null || point.at-previous>(metric==='tokens'?DAY*1.1:1800);
      d+=`${gap?'M':'L'}${x(point.at).toFixed(2)},${y(point.value).toFixed(2)} `;
      if(metric==='tokens' || gap) dots.push({...point,x:x(point.at),y:y(point.value)});
      previous=point.at;
    }
    return {...s,d,dots};
  });
  return {width,height,left,right,top,bottom,max,lines,empty:values.length===0,
    ticks:[0,.5,1].map(f=>({value:max*f,y:y(max*f)})),
    dates:[start,(start+end)/2,end].map((at,index)=>({at,x:x(at),anchor:['start','middle','end'][index]}))};
}
