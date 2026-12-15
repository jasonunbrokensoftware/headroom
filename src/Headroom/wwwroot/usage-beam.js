// An anytime, breadth-limited companion to depth-first lookahead. Keep distinct
// refill/credit timelines alive at each six-hour checkpoint so one deep subtree
// cannot consume the entire budget before useful early redemptions are explored.
const EPS=1e-8, QUANTUM=.25;
export function beamSchedule(input,rate,horizon,{width=128,maxStates=100000,evaluate=null,startClocks=false,stop=null}={}) {
  const n=input.length, capacities=input.map(a=>a.capacity), credits=input.map(a=>a.resets);
  const copy=s=>({b:[...s.b],next:[...s.next],index:[...s.index],available:[...s.available],eligible:[...s.eligible],pending:[...s.pending]});
  const initial={b:input.map(a=>a.balance),next:input.map(a=>a.next),index:input.map(()=>0),available:input.map(a=>a.availableAt),eligible:input.map(a=>a.shortEligibleUntil||0),pending:input.map(a=>!!a.pendingWindow)};
  const amount=s=>s.b.reduce((sum,b,i)=>sum+b+(credits[i].length-s.index[i])*capacities[i],0);
  const number=x=>Number.isFinite(x)?Math.round(x*1e9):'I';
  const clocks=s=>[...s.next.map(number),...s.index,...s.available.map(number),...s.eligible.map(number),...s.pending.map(Number)].join(',');
  const key=p=>[number(p.t),...p.s.b.map(number),clocks(p.s)].join(',');
  const better=(a,b)=>!b||a.t>b.t+EPS||Math.abs(a.t-b.t)<EPS&&(a.redemptions<b.redemptions||a.redemptions===b.redemptions&&a.waste<b.waste-EPS);
  let frontier=[{t:0,s:initial,head:null,redemptions:0,waste:0}],best=null,visited=0,limited=false;
  const finish=p=>{if(better(p,best))best=p;};
  for(let checkpoint=Math.min(QUANTUM,horizon);frontier.length;checkpoint=Math.min(horizon,checkpoint+QUANTUM)) {
    const stack=[...frontier],seen=new Map(),next=new Map();
    while(stack.length) {
      if(visited++>=maxStates || stop?.()){limited=true;break;}
      const old=stack.pop(),s=copy(old.s),p={...old,s};
      for(let i=0;i<n;i++) {
        while(s.index[i]<credits[i].length&&credits[i][s.index[i]]<=p.t+EPS)s.index[i]++;
        if(s.next[i]<=p.t+EPS){p.waste+=s.b[i];s.b[i]=capacities[i];s.next[i]=Infinity;s.pending[i]=true;}
        if(s.available[i]<=p.t+EPS)s.available[i]=0;
        if(s.eligible[i]<=p.t)s.eligible[i]=0;
      }
      const stateKey=key(p),previous=seen.get(stateKey);
      if(previous&&(previous.redemptions<p.redemptions||previous.redemptions===p.redemptions&&previous.waste<=p.waste+EPS))continue;
      seen.set(stateKey,p);
      if(p.t>=horizon-EPS){finish({...p,t:horizon,recovery:null});continue;}
      if(p.t>=checkpoint-EPS){next.set(stateKey,p);continue;}
      let choices=0;
      for(let i=0;i<n;i++) {
        if(s.b[i]>EPS&&s.available[i]<=p.t+EPS) {
          const c=copy(s),startingClock=startClocks&&c.pending[i];
          if(c.pending[i]){c.next[i]=p.t+7;c.pending[i]=false;}
          let end=Math.min(checkpoint,p.t+c.b[i]/rate,startingClock?p.t+1/1440:Infinity);
          for(let j=0;j<n;j++)for(const event of [c.next[j],c.available[j],c.eligible[j],input[j].useDeadline??Infinity,credits[j][c.index[j]]??Infinity])if(event>p.t+EPS)end=Math.min(end,event);
          // Give strict below-80% eligibility an actual decision point before
          // an expiry; the one-second offset avoids pretending exactly 80% qualifies.
          // Already eligible via a short window. Don't manufacture a
          // one-second wait in the last polling interval of that credit.
          const urgent=c.eligible[i]>p.t && credits[i][c.index[i]]<=p.t+1/1440+EPS;
          if(!urgent&&c.index[i]<credits[i].length&&c.b[i]>=.8*capacities[i]-EPS)
            end=Math.min(end,p.t+(c.b[i]-.8*capacities[i])/rate+1/86400);
          if(end>p.t+EPS) {
            const before=amount(c);c.b[i]=Math.max(0,c.b[i]-(end-p.t)*rate);
            const step={id:input[i].id,spendingId:input[i].id,action:'use',day:p.t,until:end,nextRefill:c.next[i],...(startingClock?{startClock:true}:{})};
            stack.push({...p,t:end,s:c,head:{step,before,after:amount(c),previous:p.head}});choices++;
          }
        }
        if(input[i].resetAllowed!==false&&s.index[i]<credits[i].length&&
          (s.b[i]<.8*capacities[i]-EPS||s.available[i]>p.t+EPS||s.eligible[i]>p.t)&&
          (s.available[i]<=p.t+EPS||input[i].resetClearsBlock===true)) {
          const c=copy(s),step={id:input[i].id,spendingId:input[i].id,action:'redeem',day:p.t,until:p.t,
            displaced:c.b[i]<capacities[i]-EPS?c.next[i]:null,previousBalance:c.b[i],resetExpiresAt:credits[i][c.index[i]++]};
          let waste=0;
          if(c.b[i]<capacities[i]-EPS){waste=c.b[i];c.b[i]=capacities[i];c.next[i]=Infinity;c.pending[i]=true;}
          c.available[i]=0;c.eligible[i]=0;step.nextRefill=c.next[i];
          // Redemption itself uses no allowance. Several accounts can be reset
          // before work starts; only a subsequent positive-duration use anchors a clock.
          stack.push({...p,s:c,redemptions:p.redemptions+1,waste:p.waste+waste,head:{step,before:amount(c),after:amount(c),previous:p.head}});choices++;
        }
      }
      if(!choices) {
        const recovery=Math.min(Infinity,...s.next.map((next,i)=>
          s.b[i]>EPS?s.available[i]:Math.max(next,s.available[i]??0)));
        finish({...p,recovery:Number.isFinite(recovery)?recovery:null});
      }
    }
    if(visited>=maxStates||checkpoint>=horizon-EPS)break;
    const candidates=[...next.values()];
    // Remaining inventory and nearer renewals are promising, not a proof of
    // optimality. Reserve space for distinct renewal timelines before filling
    // the remaining beam with alternate balances on those timelines.
    const score=p=>amount(p.s)+p.s.next.reduce((sum,t,i)=>sum+capacities[i]*Math.max(0,7-(t-p.t))/7,0);
    for(const candidate of candidates) {
      if(stop?.()){limited=true;break;}
      candidate.stock=score(candidate);
      const completion=evaluate?.(candidate.t,candidate.s,false);
      candidate.runway=completion?.days==null?candidate.t:candidate.t+completion.days;
      if(completion?.days!=null) {
        const ending={...candidate,t:candidate.runway,redemptions:candidate.redemptions+completion.redemptions,waste:candidate.waste+completion.waste};
        if(better(ending,best)) {
          const trace=evaluate(candidate.t,candidate.s,true);if(trace?.days==null){limited=true;continue;}let head=candidate.head;
          for(let j=0;j<trace.steps.length;j++) {
            const step={...trace.steps[j]};
            for(const key of ['day','until','nextRefill','displaced','resetExpiresAt'])if(Number.isFinite(step[key]))step[key]+=candidate.t;
            head={step,before:trace.points[1+j*2].value,after:trace.points[2+j*2].value,previous:head};
          }
          finish({...ending,recovery:Number.isFinite(trace.recovery)?candidate.t+trace.recovery:null,head});
        }
      }
    }
    if(stop?.()){limited=true;break;}
    candidates.sort((a,b)=>b.runway-a.runway||b.stock-a.stock||a.redemptions-b.redemptions||a.waste-b.waste||key(a).localeCompare(key(b)));
    if(best?.t>=horizon-EPS)break;
    if(candidates.length>width) {
      limited=true;const groups=new Set(),selected=[],rest=[];
      for(const candidate of candidates){const group=clocks(candidate.s);if(!groups.has(group)&&selected.length<width){groups.add(group);selected.push(candidate);}else rest.push(candidate);}
      frontier=selected.concat(rest.slice(0,width-selected.length));
    }else frontier=candidates;
  }
  if(!best)return {limited,visited,result:null};
  const trail=[];for(let p=best.head;p;p=p.previous)trail.push(p);trail.reverse();
  const steps=trail.map(p=>p.step),points=[{day:0,value:amount(initial)}];
  for(const p of trail)points.push({day:p.step.day,value:p.before},{day:p.step.until,value:p.after});
  return {limited,visited,result:{days:best.t,recovery:best.recovery,redemptions:best.redemptions,waste:best.waste,steps,points,
    first:steps.length?{id:steps[0].id,action:steps[0].action,day:0}:null,strategy:'breadth-lookahead',ignoredResets:0}};
}
