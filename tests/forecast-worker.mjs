import assert from 'node:assert/strict';
import {ForecastClient} from '../src/Headroom/wwwroot/forecast-client.js';
const original={Worker:globalThis.Worker,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout};
const workers=[],timers=new Map();let serial=0;
class FakeWorker {
 constructor(url,options){assert.equal(url,'/forecast-worker.js');assert.equal(options.type,'module');workers.push(this);}
 postMessage(message){this.message=message;}
 terminate(){this.terminated=true;}
 reply(value){this.onmessage({data:{id:this.message.id,...value}});}
}
globalThis.Worker=FakeWorker;
globalThis.setTimeout=callback=>{const id=++serial;timers.set(id,callback);return id;};
globalThis.clearTimeout=id=>timers.delete(id);
try{
 const client=new ForecastClient();
 const old=client.run({accounts:['old']});const aborted=assert.rejects(old,{name:'AbortError'});
 const current=client.run({accounts:['current']});await aborted;
 assert.ok(workers[0].terminated);workers[0].reply({overview:'obsolete'});
 assert.equal(client.pending.id,workers[1].message.id);
 workers[1].reply({overview:'current'});assert.equal((await current).overview,'current');
 assert.ok(workers[1].terminated);assert.equal(timers.size,0);assert.equal(client.worker,null);
 const canceled=client.run({});const cancellation=assert.rejects(canceled,{name:'AbortError'});client.cancel();await cancellation;
 assert.ok(workers.at(-1).terminated);assert.equal(timers.size,0);
 const timeout=client.run({});const timedOut=assert.rejects(timeout,/took too long/);[...timers.values()][0]();await timedOut;
 assert.ok(workers.at(-1).terminated);assert.equal(timers.size,0);
 const failed=client.run({});const error=assert.rejects(failed,/could not be calculated/);workers.at(-1).onerror();await error;
 assert.ok(workers.at(-1).terminated);assert.equal(client.pending,null);
 console.log('PASS forecast worker cancellation, obsolete replies, timeout, failure, and resource cleanup');
}finally{Object.assign(globalThis,original);}
