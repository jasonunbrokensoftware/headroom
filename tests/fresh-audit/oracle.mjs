// Independent six-hour integer-grid oracle. Account identities have no scheduling
// meaning here: canonicalize interchangeable states and cache values, then recover
// a witness using the original account indices. No production helper is imported.
export function oracle(input,horizon=56,maxStates=350000) {
  const memo=new Map();let visits=0;
  const normalized=(t,raw)=>raw.map(v=>({...v,b:v.n!==null&&v.n<=t?v.c:v.b,n:v.n!==null&&v.n<=t?null:v.n,e:v.e.filter(x=>x>t)}));
  const stateKey=(t,a)=>JSON.stringify([t,a.map(v=>JSON.stringify([v.c,v.b,v.n,v.e])).sort()]);
  function actions(t,a) {
    const choices=[];
    for(let i=0;i<a.length;i++) {
      const v=a[i];
      if(v.b>=1){const copy=structuredClone(a);copy[i].b--;copy[i].n??=t+28;choices.push({time:t+1,state:copy,action:{t,use:i}});}
      if(v.e.length&&v.b<.8*v.c){const copy=structuredClone(a);copy[i].b=v.c;copy[i].n=null;copy[i].e.shift();choices.push({time:t,state:copy,action:{t,reset:i}});}
    }
    return choices;
  }
  function solve(t,raw) {
    if(t>=horizon)return horizon;
    const a=normalized(t,raw),key=stateKey(t,a);
    if(memo.has(key))return memo.get(key);
    if(++visits>maxStates)throw Error('oracle budget');
    let best=t;
    for(const choice of actions(t,a)){best=Math.max(best,solve(choice.time,choice.state));if(best===horizon)break;}
    memo.set(key,best);return best;
  }
  const end=solve(0,input),path=[];let time=0,state=input;
  while(time<end) {
    const choice=actions(time,normalized(time,state)).find(c=>solve(c.time,c.state)===end);
    if(!choice)throw Error('oracle witness reconstruction');
    path.push(choice.action);time=choice.time;state=choice.state;
  }
  return {end,path,visits};
}
