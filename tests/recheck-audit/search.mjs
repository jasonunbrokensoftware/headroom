import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {planUsage} from '../../src/Headroom/wwwroot/usage-strategy.js';
import {oracle} from '../fresh-audit/oracle.mjs';
import {replay} from '../fresh-audit/ledger.mjs';
import {replayGrid} from './grid-ledger.mjs';
if(process.env.HEADROOM_AUDIT_PART===undefined){
 const codes=await Promise.all(Array.from({length:4},(_,part)=>new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[fileURLToPath(import.meta.url)],{env:{...process.env,HEADROOM_AUDIT_PART:String(part)},windowsHide:true,stdio:'inherit'});child.on('error',reject);child.on('close',resolve);
 })));
 if(codes.some(code=>code!==0))process.exit(2);
 const rows=await Promise.all(Array.from({length:4},async(_,part)=>JSON.parse(await readFile('.test-data/recheck-search-'+part+'.json','utf8'))));
 const summary={cases:160,completed:rows.reduce((sum,r)=>sum+r.completed,0),skipped:rows.reduce((sum,r)=>sum+r.skipped,0),limited:rows.reduce((sum,r)=>sum+r.limited,0),misses:rows.flatMap(r=>r.misses)};
 await writeFile('.test-data/recheck-search-summary.json',JSON.stringify(summary,null,2));
 console.log(JSON.stringify({...summary,misses:summary.misses.map(({i,days,reference,limitedSearch})=>({i,days,reference,limitedSearch}))}));
 process.exit(summary.misses.length||summary.skipped?1:0);
}
const selected=i=>i%4===Number(process.env.HEADROOM_AUDIT_PART);
let seed=0x8d21a761;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/4294967296*n);};
let completed=0,skipped=0,limited=0;const misses=[];
await mkdir('.test-data',{recursive:true});
for(let i=0;i<160;i++){
 const input=Array.from({length:2+rnd(2)},()=>{const c=[4,8,20][rnd(3)],b=rnd(c+1),n=1+rnd(28);return {c,b,n:b===c?null:n,e:rnd(2)?[1+rnd(48)]:[]};});
 if(!selected(i))continue;
 const models=input.map((a,j)=>({id:String(j),capacity:a.c/4,balance:a.b/4,next:a.n===null?Infinity:a.n/4,pendingWindow:a.n===null,availableAt:0,resetAllowed:true,resets:a.e.map(t=>t/4)}));
 const actual=planUsage(models,1,14);replay(models,actual.steps,1,actual.days);if(actual.limitedSearch)limited++;
 let reference;try{reference=oracle(input,56,2000000);}catch(error){if(error.message==='oracle budget'){skipped++;console.log(JSON.stringify({unresolvedCase:i,input}));continue;}throw error;}
 replayGrid(input,reference);completed++;
 if(actual.days+1e-6<reference.end/4)misses.push({i,input,days:actual.days,reference:reference.end/4,limitedSearch:actual.limitedSearch,referencePath:reference.path,productionSteps:actual.steps});
}
const result={completed,skipped,limited,misses};await writeFile('.test-data/recheck-search-'+process.env.HEADROOM_AUDIT_PART+'.json',JSON.stringify(result,null,2));
console.log(JSON.stringify({completed,skipped,limited,misses:misses.map(({i,days,reference,limitedSearch})=>({i,days,reference,limitedSearch}))}));
// Bounded-search gaps are reported separately from impossible schedules or an
// unflagged exhaustive-search failure. Neither is silently called an optimum.
// The parent aggregates every partition before reporting a failing quality result.
