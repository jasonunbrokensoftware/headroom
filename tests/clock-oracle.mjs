// Independent minute-unit reference search for the clock-start audit. No
// production planning, normalization, ranking or completion helpers are used.
// Balances are minutes of work at a fixed pace. A short action costs one minute.
// Normal actions stop at six-hour boundaries, depletion or an automatic refill.
export function clockOracle(input,horizon=14*1440,budget=1000000) {
 const memo=new Map();let visits=0;
 function solve(t,raw){
  if(t>=horizon)return {end:horizon,path:[]};
  const state=raw.map(v=>({...v,b:v.n!==null&&v.n<=t?v.c:v.b,n:v.n!==null&&v.n<=t?null:v.n,e:(v.e||[]).filter(e=>e>t)}));
  const key=JSON.stringify([t,state]);if(memo.has(key))return memo.get(key);
  if(++visits>budget)throw Error('fine-clock oracle budget exceeded');
  const stock=state.reduce((sum,v)=>sum+v.b+v.e.length*v.c,0);
  const earliest=Math.min(...state.map(v=>Math.min(v.n??Infinity,v.n===null||v.e.length?t+10080:Infinity)));
  const upper=t+stock<earliest?Math.min(horizon,t+stock):horizon;
  let best={end:t,path:[]};
  for(let i=0;i<state.length;i++){
   const a=state[i];
   if(a.e.length&&a.b<.8*a.c){
    const next=state.map(v=>({...v}));next[i]={...a,b:a.c,n:null,e:a.e.slice(1)};
    const suffix=solve(t,next);
    if(suffix.end>best.end)best={end:suffix.end,path:[{i,from:t,to:t,reset:true},...suffix.path]};
    if(best.end>=upper){memo.set(key,best);return best;}
   }
   if(!a.b)continue;
   const next=state.map(v=>({...v}));next[i].n??=t+10080;
   const ordinary=Math.min(horizon,next[i].b+t,(Math.floor(t/360)+1)*360,...next.map(v=>v.n??Infinity),...next.flatMap(v=>v.e));
   const ends=a.n===null&&ordinary>t+1?[t+1,ordinary]:[ordinary];
   for(const end of ends){
    const after=next.map(v=>({...v}));after[i].b-=end-t;
    const suffix=solve(end,after);
    if(suffix.end>best.end)best={end:suffix.end,path:[{i,from:t,to:end},...suffix.path]};
    if(best.end>=upper){memo.set(key,best);return best;}
   }
  }
  memo.set(key,best);return best;
 }
 return {...solve(0,input),visits};
}
