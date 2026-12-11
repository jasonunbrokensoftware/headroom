// Fresh six-hour grid oracle. Integer capacities are quarter-allowance units.
// Exhaustively explores choices at every grid boundary; independent of production.
export function oracle(input,horizon=56,maxStates=350000){
  const memo=new Map();let visits=0;
  function solve(t,raw){
    if(t>=horizon)return {end:t,path:[]};
    const a=raw.map(v=>({...v,e:v.e.filter(x=>x>t)}));
    for(const v of a)if(v.n!==null&&v.n<=t){v.b=v.c;v.n=null;}
    const key=JSON.stringify([t,a]);if(memo.has(key))return memo.get(key);
    if(++visits>maxStates)throw Error('oracle budget');
    let best={end:t,path:[]};
    const consider=(result,action)=>{if(result.end>best.end)best={end:result.end,path:[action,...result.path]};};
    // Reaching the horizon is a proved upper bound, so further alternatives
    // cannot improve this state. This removes work, not cases or assertions.
    for(let i=0;i<a.length;i++){
      const v=a[i];
      if(v.b>=1){const copy=structuredClone(a);copy[i].b--;copy[i].n??=t+28;consider(solve(t+1,copy),{t,use:i});if(best.end===horizon)return best;}
      if(v.e.length&&v.b<.8*v.c){const copy=structuredClone(a);copy[i].b=v.c;copy[i].n=null;copy[i].e.shift();consider(solve(t,copy),{t,reset:i});if(best.end===horizon)return best;}
    }
    memo.set(key,best);return best;
  }
  return {...solve(0,input),visits};
}
