// Independent integer-grid reference solver. Binary search the attainable
// uninterrupted duration, with a per-account delivery relaxation to reject
// impossible targets. No production scheduling or normalization code is used.
export function oracle(input,horizon=56,maxStates=350000) {
  let visits=0;
  const normalize=(t,raw)=>raw.map(v=>({...v,b:v.n!==null&&v.n<=t?v.c:v.b,n:v.n!==null&&v.n<=t?null:v.n,e:v.e.filter(x=>x>t)}));
  function decisions(t,a) {
    const result=[];
    for(let i=0;i<a.length;i++) {
      const v=a[i];
      if(v.b>=1){const state=structuredClone(a);state[i].b--;state[i].n??=t+28;result.push({time:t+1,state,action:{t,use:i}});}
      if(v.e.length&&v.b<.8*v.c){const state=structuredClone(a);state[i].b=v.c;state[i].n=null;state[i].e.shift();result.push({time:t,state,action:{t,reset:i}});}
    }
    return result;
  }
  function attempt(target) {
    const memo=new Map(),delivery=new Map();
    // Allow each account its own independent work slot and arbitrary idle time.
    // Its maximum delivery is an upper bound; it is never accepted as a path.
    function capacity(t,raw) {
      if(t>=target)return 0;
      const v=normalize(t,[raw])[0],key=JSON.stringify([t,v.c,v.b,v.n,v.e]);
      if(delivery.has(key))return delivery.get(key);
      let best=capacity(t+1,v);
      if(v.b>=1)best=Math.max(best,1+capacity(t+1,{...v,b:v.b-1,n:v.n??t+28}));
      if(v.e.length&&v.b<.8*v.c)best=Math.max(best,capacity(t,{...v,b:v.c,n:null,e:v.e.slice(1)}));
      delivery.set(key,best);return best;
    }
    function reaches(t,raw) {
      if(t>=target)return true;
      const a=normalize(t,raw),key=JSON.stringify([t,a.map(v=>JSON.stringify([v.c,v.b,v.n,v.e])).sort()]);
      if(memo.has(key))return memo.get(key);
      if(++visits>maxStates)throw Error('oracle budget');
      if(a.reduce((sum,v)=>sum+capacity(t,v),0)<target-t){memo.set(key,false);return false;}
      for(const choice of decisions(t,a))if(reaches(choice.time,choice.state)){memo.set(key,true);return true;}
      memo.set(key,false);return false;
    }
    if(!reaches(0,input))return null;
    const path=[];let time=0,state=input;
    while(time<target) {
      const choice=decisions(time,normalize(time,state)).find(c=>reaches(c.time,c.state));
      if(!choice)throw Error('oracle witness reconstruction');
      path.push(choice.action);time=choice.time;state=choice.state;
    }
    return path;
  }
  let low=0,high=horizon,path=[];
  while(low<high) {
    const target=Math.ceil((low+high)/2),candidate=attempt(target);
    if(candidate){low=target;path=candidate;}else high=target-1;
  }
  return {end:low,path,visits};
}
