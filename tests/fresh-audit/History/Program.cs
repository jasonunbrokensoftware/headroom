using System.Text.Json;
namespace Headroom;
public record LocalSettings;
public record AppearancePreferences;
public record AboutView;
internal static class FreshAudit {
 static int failures;
 static void Check(string name,Action test){try{test();Console.WriteLine("PASS "+name);}catch(Exception e){failures++;Console.WriteLine("FAIL "+name+": "+e.GetType().Name+" "+e.Message);}}
 static void Must(bool ok,string message){if(!ok)throw new Exception(message);}
 static Usage U(long end,double left=50,int count=0)=>new([new("codex","Weekly",left,end,null,"codex",10080,"primary","prolite",false)],count,[],null,false,true);
 static int Main(){
  var root=Path.Combine(Path.GetTempPath(),"headroom-fresh-audit-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  var now=DateTimeOffset.Parse("2026-12-11T20:00:00Z");var t=now.ToUnixTimeSeconds();var account=new AccountConfig("0123456789abcdef0123456789abcdef","audit@example.test",null,"workspace","prolite");
  Check("history resumes immediately after a clock correction",()=>{
   var history=new UsageHistory(Path.Combine(root,"clock"));history.Record(account,U(t+15*86400),now.AddDays(10));history.Record(account,U(t+5*86400),now);history.Record(account,U(t+5*86400,49),now.AddMinutes(5));
   var read=history.Read(account,now.AddMinutes(5));Must(read.Points.Count>0,"new legitimate readings were suppressed by the future tail");Must(read.Intervals?.Count>0,"new coverage not collected");
   Must(new UsageHistory(Path.Combine(root,"clock")).Read(account,now.AddMinutes(5)).Intervals?.Count>0,"clock recovery survives restart");
   Must(File.Exists(Path.Combine(root,"clock","history",UsageHistory.Identity(account)+".quarantine.jsonl")),"future reading preserved in quarantine");
  });
  Check("a malformed observation does not disable intact history",()=>{
   var folder=Path.Combine(root,"malformed","history");Directory.CreateDirectory(folder);var key=UsageHistory.Identity(account);
   var good=JsonSerializer.Serialize(new UsageObservation(t-600,"prolite",U(t+86400)),AppJson.Default.UsageObservation);
   var missing="{\"at\":"+(t-300)+",\"plan\":\"prolite\"}";
   File.WriteAllText(Path.Combine(folder,key+".jsonl"),good+"\n"+missing+"\n");
   var manager=new UsageHistory(Path.Combine(root,"malformed"));var read=manager.Read(account,now);Must(read.Points.Count>0,"intact reading lost");
   manager.Record(account,U(t+86400,49),now);Must(new UsageHistory(Path.Combine(root,"malformed")).Read(account,now).Points.Count>0,"valid history survives compaction and restart");
   Must(File.ReadAllText(Path.Combine(folder,key+".quarantine.jsonl")).Contains(missing),"invalid original line preserved");
  });
  Check("full and non-full interval segmentation conserves covered time and consumption",()=>{
   var points=new[]{new UsageObservation(t-600,"prolite",U(t+86400,51)),new UsageObservation(t-300,"prolite",U(t+86400,50)),new UsageObservation(t,"prolite",U(t+86400,49))};
   var intervals=UsageHistory.Intervals(points,t-450,t);Must(Math.Abs(intervals.Sum(p=>p.ConsumedPercent)-1.5)<1e-9,"incorrect clipping");Must(intervals.Sum(p=>p.End-p.Start)==450,"incorrect coverage");
  });
  Check("a plan change never becomes consumption",()=>{
   var x=U(t+86400,60);var y=U(t+86400,20) with {Quotas=[x.Quotas[0] with {Remaining=20,Plan="pro"}]};
   var intervals=UsageHistory.Intervals([new(t-300,"prolite",x),new(t,"pro",y)],t-600,t);Must(intervals.Count==0,"plan change counted");
  });
  Check("schema-valid null permission stays unknown",()=>{
   using var document=JsonDocument.Parse("{\"ordinaryUsageAllowed\":null,\"rateLimits\":{\"primary\":{\"usedPercent\":30,\"windowDurationMins\":10080}}}");var u=UsageParser.Parse(document.RootElement);Must(u.OrdinaryUsageAllowed==null&&u.Quotas[0].Remaining==70,"permission inferred");
  });
  Check("unknown and never-expiring reset dates remain distinct",()=>{
   using var document=JsonDocument.Parse("{\"rateLimitResetCredits\":{\"availableCount\":2,\"credits\":[{\"id\":\"a\",\"status\":\"available\",\"resetType\":\"codexRateLimits\"},{\"id\":\"b\",\"status\":\"available\",\"resetType\":\"codexRateLimits\",\"expiresAt\":null}]}}");var u=UsageParser.Parse(document.RootElement);Must(u.Resets is {Count:2}&& !u.Resets[0].ExpiryKnown&&u.Resets[1].ExpiryKnown,"ambiguous expiration");
  });
  Check("starting sign-in cannot revive authentication-failed usage",()=>{
   async Task Test(){
    await using var manager=new AccountManager(Path.Combine(root,"login"));var added=manager.Add();
    CodexRpc.FailRates=false;await manager.RefreshAsync(added.Id);var original=manager.Snapshot().Accounts.Single();Must(original.SignedIn&&original.Usage is not null,"fixture did not sign in");
    CodexRpc.FailRates=true;await manager.RefreshAsync(added.Id);Must(manager.Snapshot().Accounts.Single().Error is not null,"fixture did not fail authentication");
    await manager.LoginAsync(added.Id,false);var pending=manager.Snapshot().Accounts.Single();
    Must(pending.Error is not null||pending.Usage is null||!pending.SignedIn,"unconfirmed sign-in cleared the only marker excluding cached unauthorized usage");
   }Test().GetAwaiter().GetResult();
  });
  Console.WriteLine($"Fresh C# audit: {failures} failure(s). Synthetic files: {root}");return failures==0?0:1;
 }
}
// Deterministic service double: exercises the real AccountManager state machine,
// never starts Codex, signs in, or touches a real account.
internal sealed class CodexRpc:IAsyncDisposable {
 public static bool FailRates;
 public TaskCompletionSource<JsonElement> LoginCompleted {get;}=new(TaskCreationOptions.RunContinuationsAsynchronously);
 public static Task<CodexRpc> StartAsync(string home,bool migrateCredentials=true)=>Task.FromResult(new CodexRpc());
 public Task<JsonElement> CallAsync(string method,string parameters="{}"){
  if(method=="account/rateLimits/read"&&FailRates)throw new InvalidOperationException("Access token expired");
  string json=method switch {
   "account/read"=>"{\"account\":{\"type\":\"chatgpt\",\"email\":\"synthetic@example.test\",\"planType\":\"prolite\"},\"workspaceRouting\":{\"chatgptAccountId\":\"synthetic-workspace\"}}",
   "account/rateLimits/read"=>"{\"accountId\":\"synthetic-workspace\",\"ordinaryUsageAllowed\":true,\"rateLimits\":{\"planType\":\"prolite\",\"primary\":{\"usedPercent\":20,\"resetsAt\":"+(DateTimeOffset.UtcNow.AddDays(1).ToUnixTimeSeconds())+",\"windowDurationMins\":10080}},\"rateLimitResetCredits\":{\"availableCount\":0,\"credits\":[]}}",
   "account/usage/read"=>"{\"dailyUsageBuckets\":[]}",
   "account/login/start"=>"{\"authUrl\":\"https://example.test/sign-in\",\"loginId\":\"synthetic\"}",
   _=>"{}"
  };
  using var document=JsonDocument.Parse(json);return Task.FromResult(document.RootElement.Clone());
 }
 public ValueTask DisposeAsync()=>ValueTask.CompletedTask;
}
