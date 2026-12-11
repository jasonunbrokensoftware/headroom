import {caseWorkers} from '../case-workers.mjs';
const checkCase=await caseWorkers(import.meta.url);
import {planUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {replay} from './ledger.mjs';
let seed=0x1f0ce321;const rnd=n=>{seed=(Math.imul(seed,1103515245)+12345)>>>0;return Math.floor(seed/4294967296*n);};
for(let i=0;i<500;i++){
 const models=Array.from({length:1+rnd(4)},(_,j)=>{const capacity=[.1,1,2,5][rnd(4)];return {id:String(j),capacity,balance:capacity*rnd(100)/100,next:(1+rnd(600))/100,availableAt:0,resetAllowed:true,resets:Array.from({length:rnd(3)},()=> (1+rnd(800))/100).sort((a,b)=>a-b)};});
 const rate=(10+rnd(250))/100;if(!checkCase(i))continue;const p=planUsage(models,rate,30);if(p.days===null)throw Error('Planner returned null');replay(models,p.steps,rate,p.days);
}
console.log('PASS assigned fresh independently replayed continuous schedules (125 of 500)');
