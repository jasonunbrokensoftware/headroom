import {forecastUsage} from './usage-history.js';
self.onmessage=({data})=>{
  const {id,accounts,histories,now,activity}=data;
  try{
    const overview=forecastUsage(accounts,histories,now);
    const selected=activity.account==='all'?accounts:accounts.filter(a=>a.id===activity.account);
    const detail=activity.account==='all'&&activity.multiplier===1&&activity.resets?overview:forecastUsage(selected,histories,now,activity.multiplier,activity.resets);
    self.postMessage({id,overview,detail,now});
  }catch{self.postMessage({id,error:'The forecast could not be calculated. Refresh to try again.'});}
};
