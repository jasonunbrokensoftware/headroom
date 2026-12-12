import assert from 'node:assert/strict';
import {account,now,sec} from '../audit-129/fixtures.mjs';
import {reconcileHistories} from '../../src/Headroom/wwwroot/usage-history.js';
const a={...account('a'),historyIdentity:'a'},b={...account('b'),historyIdentity:'b'};
const histories=[{accountId:'a',identity:'a',intervals:[
 {start:sec-400,end:sec-200,plan:'prolite',consumedPercent:20},
 {start:sec-200,end:sec,plan:'unknown',consumedPercent:20}]},
 {accountId:'b',identity:'b',intervals:[{start:sec-200,end:sec-100,plan:'prolite',consumedPercent:10}]}];
const merged=reconcileHistories([a,b],histories,now)[0].intervals;
assert.equal(merged.filter(r=>r.plan==='prolite').reduce((n,r)=>n+r.end-r.start,0),300,
 'known plan coverage must survive overlapping unknown-plan intervals from the longer alias');
assert.equal(merged.filter(r=>r.plan==='prolite').reduce((n,r)=>n+r.consumedPercent,0),30);
console.log('PASS unknown-plan overlap cannot mask measured supported-plan coverage');
