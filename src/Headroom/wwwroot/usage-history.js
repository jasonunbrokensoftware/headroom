import { capacityPolicy, uniqueAccounts } from './usage-totals.js';
import { prepareUsage, planUsage } from './usage-strategy.js';

const DAY = 86400, EARLY_WINDOW = 30 * 60;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const weight = plan => Object.hasOwn(capacityPolicy.weights, plan) ? capacityPolicy.weights[plan] / capacityPolicy.referenceWeight : null;
const weekly = account => {
  const quotas = (account.usage?.quotas || []).filter(q => (q.bucketId || q.bucket || '').toLowerCase() === 'codex' && q.windowMinutes === 10080);
  return quotas.length === 1 ? quotas[0] : null;
};
const dateKey = seconds => new Date(seconds * 1000).toISOString().slice(0, 10);

export function measurePace(account, history, now) {
  const quota = weekly(account), capacity = weight(quota?.plan || account.plan);
  if (!quota || !capacity || !finite(quota.remaining)) return null;
  let seconds = 0;
  for (const lookback of [7,30]) {
    const since = dateKey(now / 1000 - lookback * DAY);
    const days = (history?.observedDays || []).filter(d => d.date > since && weight(d.plan));
    seconds = days.reduce((total, day) => total + day.coveredSeconds, 0);
    const consumed = days.reduce((total, day) => total + day.consumedPercent / 100 * weight(day.plan), 0);
    // Zero measured use is still learned history. A new/reset window must not
    // replace that evidence with a short burst extrapolation. Prefer the recent
    // week; retain older observations when recent monitoring is insufficient.
    if (seconds >= 6 * 3600)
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

export function forecastUsage(accounts, histories, now, multiplier = 1, useResets = true) {
  const prepared = prepareUsage(accounts,now), selected = prepared.selected, models = [], paces = [];
  let unknownResets = 0, shortWindows = false, exhausted = false;
  const result = {status:'learning',message:'Collecting account-wide readings',days:null,rate:null,hours:0,early:false,
    points:[],shortWindows:false,unknownResets:0,exhausted:false,count:selected.length};
  if (!selected.length) return result;
  for (const account of selected) {
    const entry = prepared.entries.find(e=>e.account.id===account.id);
    if (!entry?.model)
      return {...result,status:'unavailable',message:'A current, supported weekly balance is needed for every selected account.'};
    const history = histories.find(h=>h.accountId===account.id);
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
  const rate = paces.reduce((sum,p)=>sum+p.rate,0)*multiplier;
  const base = {...result,rate,hours:Math.min(...paces.map(p=>p.hours)),early:paces.some(p=>p.method!=='observed'),retained:paces.some(p=>p.retained),shortWindows,unknownResets,exhausted};
  if (!(rate>0)) return {...base,status:'quiet',message:'No consumption pace measured yet'};
  const forecast = planUsage(models,rate,30,useResets);
  const faster = planUsage(models,rate*1.5,30,useResets);
  return {...base,...forecast,fasterDays:faster.days,status:forecast.days===null?'unavailable':forecast.days>=30?'covered':'shortage',
    message:forecast.days>=30?'No weekly shortage projected within 30 days':'Estimated first interruption at this pace'};
}

const colors = ['#aebeFF','#92ddbd','#f2c785','#d2a5f4','#87cced','#ed9db3','#b9d58b'];
export const historyColor = (index, palette = colors) => palette[Math.max(0,index) % palette.length];
export function historySeries(accounts, histories, now, days, metric, paletteAccounts = accounts, palette = colors) {
  const selected = uniqueAccounts(accounts,now), cutoff = now/1000-days*DAY;
  return selected.map(account=>{
    const history=histories.find(h=>h.accountId===account.id);
    const points=metric==='tokens' ? (history?.tokens?.days||[]).map(d=>({at:Date.parse(d.date+'T00:00:00Z')/1000,value:d.tokens})) :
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
