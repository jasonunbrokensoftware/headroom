import assert from 'node:assert/strict';
// Replay the independent integer-grid oracle directly, including several
// zero-time redemptions before the next consumption step.
export function replayGrid(input,result){
 const accounts=structuredClone(input);let time=0;
 for(const action of result.path){
  assert.equal(action.t,time);
  for(const account of accounts){account.e=account.e.filter(t=>t>time);if(account.n!==null&&account.n<=time){account.b=account.c;account.n=null;}}
  if('reset' in action){const account=accounts[action.reset];assert.ok(account.e.length,'expired grid reset');assert.ok(account.b<.8*account.c,'grid reset eligibility');account.e.shift();account.b=account.c;account.n=null;}
  else{const account=accounts[action.use];assert.ok(account.b>=1,'grid overspending');account.b--;account.n??=time+28;time++;}
 }
 assert.equal(time,result.end);return true;
}
