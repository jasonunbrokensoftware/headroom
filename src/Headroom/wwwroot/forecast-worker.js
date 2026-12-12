import {forecastUsage} from './usage-history.js';
import {computationBudget} from './usage-strategy.js';
self.onmessage=({data})=>{
  const {id,accounts,histories,now,activity}=data;
  try{
    const same=activity.account==='all'&&activity.multiplier===1&&activity.resets;
    const budget=computationBudget(10000);
    const overview=forecastUsage(accounts,histories,now,1,true,same?budget:budget.slice(budget.remaining()*.55));
    const selected=activity.account==='all'?accounts:accounts.filter(a=>a.id===activity.account);
    const detail=same?overview:forecastUsage(selected,histories,now,activity.multiplier,activity.resets,budget);
    self.postMessage({id,overview,detail,now});
  }catch{self.postMessage({id,error:'The forecast could not be calculated. Refresh to try again.'});}
};
