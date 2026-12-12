export const now=Date.parse('2026-12-11T23:00:00Z'),sec=now/1000,DAY=86400;
export function account(id='a') {
 return {id,email:'audit@example.test',name:'Audit account',workspace:'Personal',workspaceId:'stable',plan:'prolite',signedIn:true,busy:false,error:null,updatedAt:new Date(now).toISOString(),usage:{accountId:'stable',ordinaryUsageAllowed:true,resetCount:0,resets:[],quotas:[{bucketId:'codex',window:'Weekly',windowMinutes:10080,plan:'prolite',remaining:50,resetsAt:sec+3*DAY,windowState:'anchored'}]}};
}
export function aliasHistoryFixture() {
 const a=account(),b=account('alias');a.historyIdentity='confirmed-long-history';b.email=null;b.historyIdentity='anonymous-short-history';b.updatedAt=new Date(now+1000).toISOString();
 const histories=[{accountId:a.id,identity:a.historyIdentity,intervals:[{start:sec-7*3600,end:sec,plan:'prolite',consumedPercent:35}],points:[],tokens:{days:[]}},
  {accountId:b.id,identity:b.historyIdentity,intervals:[],points:[],tokens:{days:[]}}];
 return {accounts:[a,b],histories};
}
