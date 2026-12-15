// Bounded lookahead over future spending and redemption decisions. This is a
// feasible schedule search, not a promise of continuous-time global optimality.
// Six-hour checkpoints allow intentional intermediate switches; exact depletion,
// refill, restriction and expiry events split those intervals when necessary.
const EPS=1e-8,finite=Number.isFinite,QUANTUM=.25;
export function searchSchedule(input,rate,horizon,{maxStates=200000,maxMilliseconds=1200,order='account',startClocks=false,stop=null}={}) {
 const started=performance.now(), memo=new Map();let visited=0,limited=false;
 const capacities=input.map(a=>a.capacity),credits=input.map(a=>a.resets),n=input.length;
 const copy=s=>({b:[...s.b],next:[...s.next],index:[...s.index],available:[...s.available],eligible:[...s.eligible],pending:[...s.pending]});
 const initial={b:input.map(a=>a.balance),next:input.map(a=>a.next),index:input.map(()=>0),available:input.map(a=>a.availableAt),eligible:input.map(a=>a.shortEligibleUntil||0),pending:input.map(a=>!!a.pendingWindow)};
 const amount=s=>s.b.reduce((sum,b,i)=>sum+b+(credits[i].length-s.index[i])*capacities[i],0);
 const keyNumber=x=>finite(x)?Math.round(x*1e9):'I';
 const key=(t,s)=>[keyNumber(t),...s.b.map(keyNumber),...s.next.map(keyNumber),...s.index,...s.available.map(keyNumber),...s.eligible.map(keyNumber),...s.pending.map(Number)].join(',');
 const better=(a,b)=>a && (!b || a.days>b.days+EPS || Math.abs(a.days-b.days)<EPS&&(a.redemptions<b.redemptions||a.redemptions===b.redemptions&&a.waste<b.waste-EPS));
 function solve(t,raw){
  if(t>=horizon-EPS)return {days:horizon,recovery:null,redemptions:0,waste:0,tail:null};
  if(visited>=maxStates || (visited%64===0 && (stop?.() || performance.now()-started>=maxMilliseconds))){limited=true;return null;}
  const s=copy(raw);let refillWaste=0;
  for(let i=0;i<n;i++){
   while(s.index[i]<credits[i].length && credits[i][s.index[i]]<=t+EPS)s.index[i]++;
   if(s.next[i]<=t+EPS){refillWaste+=s.b[i];s.b[i]=capacities[i];s.next[i]=Infinity;s.pending[i]=true;}
   if(s.available[i]<=t+EPS)s.available[i]=0;
   if(s.eligible[i]<=t)s.eligible[i]=0;
  }
  const stateKey=key(t,s),cached=memo.get(stateKey);if(cached)return {...cached,waste:cached.waste+refillWaste};
  visited++;
  // A resource upper bound: before the earliest possible automatic refill,
  // even perfect redemption cannot supply more than balances plus full credits.
  // Pending clocks and any newly redeemed period cannot refill before t+7.
  const earliestRefill=Math.min(...s.next,...s.pending.map((pending,i)=>pending||s.index[i]<credits[i].length?t+7:Infinity));
  const inventoryEnd=t+amount(s)/rate;
  const upperBound=inventoryEnd<earliestRefill-EPS?Math.min(horizon,inventoryEnd):horizon;
  const usable=i=>s.b[i]>EPS && s.available[i]<=t+EPS;
  const uses=Array.from({length:n},(_,i)=>i).filter(usable).sort((a,b)=>Number(s.pending[b])-Number(s.pending[a])||(s.next[a]-s.next[b]||a-b));
  const redemptions=Array.from({length:n},(_,i)=>i).filter(i=>input[i].resetAllowed!==false && s.index[i]<credits[i].length &&
    (s.b[i]<.8*capacities[i]-EPS || s.available[i]>t+EPS || s.eligible[i]>t) && (s.available[i]<=t+EPS || input[i].resetClearsBlock===true));
  // Keep every initial choice available. Later choices are explored as well.
  const choices=[];
  // Spending and redemption must compete at every decision, not in separate
  // blocks which can starve early renewal behind an entire spending subtree.
  const targets=Array.from({length:n},(_,i)=>i);
  if(order==='renewal')targets.sort((a,b)=>Number(s.pending[b])-Number(s.pending[a])||(s.next[a]-s.next[b]||a-b));
  for(const target of targets){
   if(usable(target)) {
    if(startClocks&&s.pending[target])choices.push({target,spend:target,redeem:false,startClock:true});
    choices.push({target,spend:target,redeem:false});
   }
   if(redemptions.includes(target))choices.push({target,spend:target,redeem:true});
  }
  let best=null;
  for(const choice of choices){
   const a=choice.target,w=choice.spend,c=copy(s),step={id:input[a].id,action:choice.redeem?'redeem':'use',day:t,spendingId:input[w].id};let waste=0;
   if(choice.redeem){
    step.displaced=c.b[a]<capacities[a]-EPS?c.next[a]:null;step.previousBalance=c.b[a];step.resetExpiresAt=credits[a][c.index[a]++];
    if(c.b[a]<capacities[a]-EPS){waste=c.b[a];c.b[a]=capacities[a];c.pending[a]=true;c.next[a]=Infinity;}
    c.available[a]=t;c.eligible[a]=0;
   }
   if(!choice.redeem && c.pending[w]){c.next[w]=t+7;c.pending[w]=false;}
   let end=choice.redeem?t:Math.min(horizon,(Math.floor((t+EPS)/QUANTUM)+1)*QUANTUM,t+c.b[w]/rate);
   for(let j=0;j<n;j++){
    for(const e of [c.next[j],c.available[j],c.eligible[j],input[j].useDeadline??Infinity,credits[j][c.index[j]]??Infinity])if(e>t+EPS)end=Math.min(end,e);
   }
   if(!choice.redeem && end-t<=EPS)continue;
   step.until=end;step.nextRefill=c.next[a];
   if(choice.startClock){end=Math.min(end,t+1/1440);step.until=end;step.startClock=true;}
   const before=amount(c);c.b[w]=Math.max(0,c.b[w]-(end-t)*rate);
   const suffix=solve(end,c);if(!suffix){if(limited)break;continue;}
   const candidate={days:suffix.days,recovery:suffix.recovery,redemptions:suffix.redemptions+Number(choice.redeem),waste:suffix.waste+waste,tail:{step,before,after:amount(c),next:suffix.tail}};
   if(better(candidate,best))best=candidate;
   if(best.days>=upperBound-EPS)break;
  }
  if(!choices.length){
    const recovery=Math.min(Infinity,...s.next.map((next,i)=>
      s.b[i]>EPS?s.available[i]:Math.max(next,s.available[i]??0)));
    best={days:t,recovery:finite(recovery)?recovery:null,redemptions:0,waste:0,tail:null};
  }
  if(!best)return null;
  if(!limited)memo.set(stateKey,best);
  return {...best,waste:best.waste+refillWaste};
 }
 const result=solve(0,initial);if(!result)return {limited:true,visited,result:null};
 const steps=[],points=[{day:0,value:amount(initial)}];for(let p=result.tail;p;p=p.next){steps.push(p.step);points.push({day:p.step.day,value:p.before},{day:p.step.until,value:p.after});}
 const first=steps.length?{id:steps[0].id,action:steps[0].action,day:0}:null;
 return {limited,visited,result:{days:result.days,recovery:result.recovery,redemptions:result.redemptions,waste:result.waste,steps,points,first,strategy:'lookahead',ignoredResets:0}};
}
