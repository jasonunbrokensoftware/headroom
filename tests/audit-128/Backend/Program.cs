using System.Text.Json;
namespace Headroom;
public record LocalSettings;
public record AppearancePreferences;
public record AboutView;
internal static class Audit128 {
 static int passed,failed;
 static void Must(bool value,string message){if(!value)throw new Exception(message);}
 static async Task Check(string name,Func<Task> test){try{await test();passed++;Console.WriteLine("PASS "+name);}catch(Exception e){failed++;Console.WriteLine("FAIL "+name+": "+e.Message);}}
 static async Task<int> Main(){
  var root=Path.Combine(Path.GetTempPath(),"headroom-audit128-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  var now=DateTimeOffset.UtcNow;var config=new AccountConfig("0123456789abcdef0123456789abcdef","audit@example.test",null,"stable-personal-id","prolite");
  string Seed(string name){
   string directory=Path.Combine(root,name);Directory.CreateDirectory(directory);File.WriteAllText(Path.Combine(directory,"accounts.json"),JsonSerializer.Serialize(new List<AccountConfig>{config},AppJson.Default.ListAccountConfig));
   var history=new UsageHistory(directory);long reset=now.AddDays(3).ToUnixTimeSeconds();
   for(int i=0;i<=84;i++)history.Record(config,new([new Quota("codex","Weekly",90-i*.25,reset,null,"codex",10080)],0,[],OrdinaryUsageAllowed:true,AccountId:"stable-personal-id"),now.AddHours(-7).AddMinutes(i*5));
   return directory;
  }
  await Check("I2 temporary missing routing metadata must retain confirmed workspace history",async()=>{
   CodexRpc.Workspace="stable-personal-id";CodexRpc.Email="audit@example.test";await using var m=new AccountManager(Seed("routing"));await m.RefreshAsync(config.Id);
   var before=m.History().Accounts.Single();Must(before.Intervals!.Sum(i=>i.End-i.Start)>=7*3600,"seed history missing");
   CodexRpc.Workspace=null;await m.RefreshAsync(config.Id);var after=m.History().Accounts.Single();
   Must(after.Identity==before.Identity&&after.Intervals!.Sum(i=>i.End-i.Start)>=7*3600,"same usage.accountId loses its 7 hours of saved pace when account/read omits routing");
  });
  await Check("I3 optional missing email must not hide confirmed workspace history",async()=>{
   CodexRpc.Workspace="stable-personal-id";CodexRpc.Email="audit@example.test";await using var m=new AccountManager(Seed("email"));await m.RefreshAsync(config.Id);
   var before=m.History().Accounts.Single();CodexRpc.Email=null;await m.RefreshAsync(config.Id);var after=m.History().Accounts;
   Must(after.Count==1&&after[0].Identity==before.Identity,"signed-in account with unchanged workspace ID has no returned history after email becomes null");
  });
  await Check("C1 unchanged metadata preserves saved pace across restart",async()=>{
   CodexRpc.Workspace="stable-personal-id";CodexRpc.Email="audit@example.test";var directory=Seed("restart");await using(var m=new AccountManager(directory)){await m.RefreshAsync(config.Id);}
   await using var restarted=new AccountManager(directory);await restarted.RefreshAsync(config.Id);Must(restarted.History().Accounts.Single().Intervals!.Sum(i=>i.End-i.Start)>=7*3600,"restart lost history");
  });
  await Check("C2 a different confirmed workspace cannot inherit the old workspace pace",async()=>{
   CodexRpc.Workspace="different-confirmed-id";CodexRpc.Email="audit@example.test";await using var m=new AccountManager(Seed("other-workspace"));await m.RefreshAsync(config.Id);
   var read=m.History().Accounts.Single();Must(read.Identity!=UsageHistory.Identity(config)&&read.Intervals!.Count==0,"different workspace inherited history");
  });
  await Check("C3 conflicting usage account ID rejects the live reading",async()=>{
   CodexRpc.Workspace="stable-personal-id";CodexRpc.Email="audit@example.test";CodexRpc.UsageAccount="wrong";await using var m=new AccountManager(Seed("mismatch"));await m.RefreshAsync(config.Id);Must(m.Snapshot().Accounts.Single().Error is not null,"different workspace usage was accepted");CodexRpc.UsageAccount=null;
  });
  await Check("W1 older moving dates must not certify a pending clock after its date stops moving",()=>{
   var history=new UsageHistory(Path.Combine(root,"rounded-clock"));var start=now.AddMinutes(-10);
   Usage Reading(long reset,double remaining=100)=>new([new Quota("codex","Weekly",remaining,reset,null,"codex",10080)],0,[],OrdinaryUsageAllowed:true);
   // Before first use the estimate moves at t=0 and t=60. A request at t=120
   // uses 0.4%, exposed by Codex's integer round() as usedPercent=0. Its
   // actual running deadline then stays fixed through the t=420 reading.
   foreach(int t in new[]{0,60,120,420})history.Record(config,Reading(start.AddSeconds(Math.Min(t,120)).AddDays(7).ToUnixTimeSeconds()),start.AddSeconds(t));
   var current=history.WithWindowState(config,Reading(start.AddSeconds(120).AddDays(7).ToUnixTimeSeconds()));
   Must(current.Quotas.Single().WindowState!="pending","old moving sample overrides the latest fixed date; a running rounded-full clock is still certified pending");return Task.CompletedTask;
  });
  await Check("C4 continuously moving full estimates and non-full running clocks remain distinct",()=>{
   var history=new UsageHistory(Path.Combine(root,"clock-controls"));Usage? last=null;
   foreach(int t in new[]{0,60,120}){last=new([new Quota("codex","Weekly",100,now.AddSeconds(t).AddDays(7).ToUnixTimeSeconds(),null,"codex",10080)],0,[],OrdinaryUsageAllowed:true);history.Record(config,last,now.AddSeconds(t));}
   Must(history.WithWindowState(config,last!).Quotas.Single().WindowState=="pending","continuously moving estimate not recognized");
   Must(history.WithWindowState(config,last! with {Quotas=[last!.Quotas[0] with {Remaining=99}]}).Quotas.Single().WindowState=="anchored","non-full running clock lost");return Task.CompletedTask;
  });
  await Check("I4 restored and changed email keep the confirmed history key across restart",async()=>{
   var directory=Seed("email-restore");string key=UsageHistory.Identity(config);
   CodexRpc.Workspace="stable-personal-id";CodexRpc.Email=null;
   await using(var m=new AccountManager(directory)){await m.RefreshAsync(config.Id);CodexRpc.Email="renamed@example.test";await m.RefreshAsync(config.Id);Must(m.History().Accounts.Single().Identity==key,"email change detached a confirmed personal workspace");}
   await using var restarted=new AccountManager(directory);await restarted.RefreshAsync(config.Id);
   Must(restarted.History().Accounts.Single().Identity==key&&restarted.History().Accounts.Single().Intervals!.Sum(i=>i.End-i.Start)>=7*3600,"persistent history binding was lost on restart");
  });
  await Check("I5 confirmed identities never borrow missing metadata across workspace changes",()=>{
   var previous=config with {HistoryKey=UsageHistory.Identity(config)};
   var changed=AccountIdentity.Resolve(previous,new(config.Id,null,null,"new-workspace","prolite"),"new-workspace");
   Must(changed.Email is null&&changed.HistoryKey is null&&UsageHistory.Identity(changed)!=UsageHistory.Identity(previous),"new workspace inherited old email/history");
   var shared=previous with {Plan="business"};var member=AccountIdentity.Resolve(shared,new(config.Id,null,null,shared.WorkspaceId,"business"),shared.WorkspaceId);
   Must(member.Email is null&&member.HistoryKey is null,"missing business member identity was guessed");
   var noPlan=AccountIdentity.Resolve(previous,new(config.Id,null,null,previous.WorkspaceId),previous.WorkspaceId);Must(noPlan.Plan is null,"old plan was invented as a current entitlement");return Task.CompletedTask;
  });
  await Check("I6 total routing uncertainty fails closed without overwriting saved identity",()=>{
   bool rejected=false;try{AccountIdentity.Resolve(config,new(config.Id,config.Email,null,null,"prolite"),null);}catch(InvalidDataException){rejected=true;}Must(rejected,"unconfirmed current routing reused an old balance binding");return Task.CompletedTask;
  });
  await Check("I7 first email arrival preserves an existing confirmed anonymous history",async()=>{
   var anonymous=config with {Email=null};var directory=Path.Combine(root,"first-email");Directory.CreateDirectory(directory);
   File.WriteAllText(Path.Combine(directory,"accounts.json"),JsonSerializer.Serialize(new List<AccountConfig>{anonymous},AppJson.Default.ListAccountConfig));
   var h=new UsageHistory(directory);h.Record(anonymous,new([new Quota("codex","Weekly",60,now.AddDays(3).ToUnixTimeSeconds(),null,"codex",10080)],0,[],AccountId:config.WorkspaceId),now.AddHours(-1));
   CodexRpc.Workspace=config.WorkspaceId;CodexRpc.Email=config.Email;await using var m=new AccountManager(directory);await m.RefreshAsync(config.Id);
   Must(m.History().Accounts.Single().Identity==UsageHistory.Identity(anonymous),"first known email discarded anonymous confirmed history");
  });
  await Check("W2 stale evidence, abrupt jumps, and changed inventory do not certify a pending clock",()=>{
   foreach(string scenario in new[]{"gap","jump","inventory","plan"}){
    var h=new UsageHistory(Path.Combine(root,"clock-"+scenario));var t=now.AddHours(-1);long reset=t.AddDays(7).ToUnixTimeSeconds();
    Usage Reading(long date,int count=0)=>new([new Quota("codex","Weekly",100,date,null,"codex",10080)],count,[],OrdinaryUsageAllowed:true);
    h.Record(config,Reading(reset),t);int elapsed=scenario=="gap"?1200:60;
    var current=Reading(reset+(scenario=="jump"?3600:elapsed),scenario=="inventory"?1:0);
    var currentConfig=scenario=="plan"?config with {Plan="pro"}:config;
    h.Record(currentConfig,current,t.AddSeconds(elapsed));Must(h.WithWindowState(currentConfig,current,t.AddSeconds(elapsed)).Quotas.Single().WindowState=="unknown",scenario+" incorrectly certified a pending window");
   }return Task.CompletedTask;
  });
  await Check("W3 sub-minute refresh uses its own observation time and cannot revive older movement",()=>{
   var h=new UsageHistory(Path.Combine(root,"fast-clock"));var t=now.AddHours(-1);
   Usage Reading(int offset)=>new([new Quota("codex","Weekly",100,t.AddDays(7).AddSeconds(offset).ToUnixTimeSeconds(),null,"codex",10080)],0,[],OrdinaryUsageAllowed:true);
   h.Record(config,Reading(0),t);h.Record(config,Reading(60),t.AddSeconds(60));
   Must(h.WithWindowState(config,Reading(60),t.AddSeconds(90)).Quotas.Single().WindowState=="unknown","a newer fixed reading reused older movement");return Task.CompletedTask;
  });
  await Check("I8 consecutive optional metadata omissions retain identity scope without inventing a plan",()=>{
   var first=AccountIdentity.Resolve(config,new(config.Id,null,null,config.WorkspaceId),config.WorkspaceId);
   Must(first.Plan is null&&first.PersonalWorkspace==true,"scope and entitlement were conflated");
   var second=AccountIdentity.Resolve(first,new(config.Id,null,null,config.WorkspaceId,"prolite"),config.WorkspaceId);
   Must(second.Email==config.Email&&UsageHistory.Identity(second)==UsageHistory.Identity(config),"a missing plan followed by a missing email detached history");
   var shared=config with {Plan="business",PersonalWorkspace=false};
   var uncertain=AccountIdentity.Resolve(shared,new(config.Id,shared.Email,null,shared.WorkspaceId),shared.WorkspaceId);
   var anonymous=AccountIdentity.Resolve(uncertain,new(config.Id,null,null,shared.WorkspaceId),shared.WorkspaceId);
   Must(anonymous.Email is null&&anonymous.HistoryKey is null&&anonymous.PersonalWorkspace==false,"shared member identity was inferred across missing metadata");return Task.CompletedTask;
  });
  await Check("I9 restored legacy routing reconnects the earlier confirmed history instead of binding a short orphan log",async()=>{
   var directory=Seed("legacy-gap");var gap=config with {WorkspaceId=null};
   File.WriteAllText(Path.Combine(directory,"accounts.json"),JsonSerializer.Serialize(new List<AccountConfig>{gap},AppJson.Default.ListAccountConfig));
   var h=new UsageHistory(directory);h.Record(gap,new([new Quota("codex","Weekly",50,now.AddDays(3).ToUnixTimeSeconds(),null,"codex",10080)],0,[],AccountId:config.WorkspaceId),now.AddMinutes(-20));
   CodexRpc.Workspace=config.WorkspaceId;CodexRpc.Email=config.Email;await using var m=new AccountManager(directory);await m.RefreshAsync(config.Id);
   var read=m.History().Accounts.Single();Must(read.Identity==UsageHistory.Identity(config)&&read.Intervals!.Sum(i=>i.End-i.Start)>=7*3600,"short legacy gap replaced the earlier confirmed history");
  });
  Console.WriteLine($"Fresh C# audit: {passed} passed; {failed} failed. Synthetic files only: {root}");return failed==0?0:1;
 }
}
internal sealed class CodexRpc:IAsyncDisposable {
 public static string? Workspace="stable-personal-id",Email="audit@example.test",UsageAccount;
 public TaskCompletionSource<JsonElement> LoginCompleted {get;}=new(TaskCreationOptions.RunContinuationsAsynchronously);
 public static Task<CodexRpc> StartAsync(string home,bool migrateCredentials=true)=>Task.FromResult(new CodexRpc());
 public Task<JsonElement> CallAsync(string method,string parameters="{}"){
  string json=method switch {
   "account/read"=>"{\"account\":{\"type\":\"chatgpt\",\"email\":"+JsonSerializer.Serialize(Email)+",\"planType\":\"prolite\"},\"workspaceRouting\":"+(Workspace is null?"null":"{\"chatgptAccountId\":"+JsonSerializer.Serialize(Workspace)+"}")+"}",
   "account/rateLimits/read"=>"{\"accountId\":"+JsonSerializer.Serialize(UsageAccount??Workspace??"stable-personal-id")+",\"ordinaryUsageAllowed\":true,\"rateLimits\":{\"primary\":{\"usedPercent\":31,\"resetsAt\":"+DateTimeOffset.UtcNow.AddDays(3).ToUnixTimeSeconds()+",\"windowDurationMins\":10080}},\"rateLimitResetCredits\":{\"availableCount\":0,\"credits\":[]}}",
   "account/usage/read"=>"{\"dailyUsageBuckets\":[]}",_=>"{}"
  };using var doc=JsonDocument.Parse(json);return Task.FromResult(doc.RootElement.Clone());
 }
 public ValueTask DisposeAsync()=>ValueTask.CompletedTask;
}
