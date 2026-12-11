export class ForecastClient {
  constructor(){this.worker=null;this.pending=null;this.serial=0;}
  cancel(){
    const pending=this.pending;this.pending=null;
    if(pending){clearTimeout(pending.timeout);const error=new Error('Forecast superseded');error.name='AbortError';pending.reject(error);}
    this.worker?.terminate();this.worker=null;
  }
  run(payload){
    this.cancel();const id=++this.serial;
    return new Promise((resolve,reject)=>{
      const worker=this.worker=new Worker('/forecast-worker.js',{type:'module'});
      const finish=(error,value)=>{if(this.pending?.id!==id)return;clearTimeout(this.pending.timeout);this.pending=null;worker.terminate();if(this.worker===worker)this.worker=null;error?reject(error):resolve(value);};
      this.pending={id,reject,timeout:setTimeout(()=>finish(new Error('The forecast took too long. Refresh to try again.')),15000)};
      worker.onmessage=({data})=>{if(data.id===id)finish(data.error?new Error(data.error):null,data);};
      worker.onerror=()=>finish(new Error('The forecast could not be calculated. Refresh to try again.'));
      worker.postMessage({id,...payload});
    });
  }
}
