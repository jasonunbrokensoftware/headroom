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
