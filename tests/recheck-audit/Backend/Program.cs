using System.Text.Json;
namespace Headroom;
public record LocalSettings;
public record AppearancePreferences;
public record AboutView;
internal static class RecheckAudit {
 static int passed,failed;
 static void Must(bool value,string message){if(!value)throw new Exception(message);}
 static async Task Check(string name,Func<Task> check){try{await check();passed++;Console.WriteLine("PASS "+name);}catch(Exception error){failed++;Console.WriteLine("FAIL "+name+": "+error.GetType().Name+" "+error.Message);}}
 static async Task<int> Main(){
  var root=Path.Combine(Path.GetTempPath(),"headroom-recheck-126-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  var now=DateTimeOffset.Parse("2026-12-11T23:00:00Z");var account=new AccountConfig("0123456789abcdef0123456789abcdef","audit@example.test",null,"a","prolite");
  void Tokens(string directory,string json){Directory.CreateDirectory(Path.Combine(directory,"history"));File.WriteAllText(Path.Combine(directory,"history",UsageHistory.Identity(account)+".tokens.json"),json);}
  await Check("H1 duplicate stored token dates do not permanently block a fresh service download",()=>{
   var directory=Path.Combine(root,"duplicates");Tokens(directory,"""{"days":[{"date":"2026-12-10","tokens":1},{"date":"2026-12-10","tokens":2}],"updatedAt":null}""");
   var history=new UsageHistory(directory);using var fresh=JsonDocument.Parse("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":5}]}""");
   history.ImportTokens(account,fresh.RootElement,now);Must(history.Read(account,now).Tokens.Days!.Single().Tokens==5,"fresh token totals were not recovered");return Task.CompletedTask;
  });
  await Check("H2 null token-day records are isolated before returning chart data",()=>{
   var directory=Path.Combine(root,"null-days");Tokens(directory,"""{"days":[null,{"date":"2026-12-10","tokens":2}],"updatedAt":null}""");
   var read=new UsageHistory(directory).Read(account,now);Must((read.Tokens.Days??[]).All(d=>d is not null),"null token-day escapes into historySeries, which dereferences day.date");return Task.CompletedTask;
  });
  await Check("H3 invalid stored token dates and negative values are excluded",()=>{
   var directory=Path.Combine(root,"invalid-days");Tokens(directory,"""{"days":[{"date":"2026-02-31","tokens":100},{"date":"2026-12-10","tokens":-1}],"updatedAt":null}""");
   var read=new UsageHistory(directory).Read(account,now);Must((read.Tokens.Days??[]).Count==0,"malformed token rows are returned as valid chart inputs");return Task.CompletedTask;
  });
  await Check("A1 a plan change cannot revalue an old plan-less quota while the new reading is pending",async()=>{
   CodexRpc.Plan="prolite";CodexRpc.PauseRates=false;await using var manager=new AccountManager(Path.Combine(root,"plan-change"));var added=manager.Add();await manager.RefreshAsync(added.Id);
   var before=manager.Snapshot().Accounts.Single();Must(before.SignedIn&&before.Usage!.Quotas.Single().Plan is null,"invalid initial fixture");
   CodexRpc.Plan="promax";CodexRpc.PauseRates=true;CodexRpc.RatesStarted=new(TaskCreationOptions.RunContinuationsAsynchronously);CodexRpc.ReleaseRates=new(TaskCreationOptions.RunContinuationsAsynchronously);
   var refresh=manager.RefreshAsync(added.Id);await CodexRpc.RatesStarted.Task;
   var pending=manager.Snapshot().Accounts.Single();CodexRpc.ReleaseRates.TrySetResult(true);await refresh;
   Must(pending.Plan==before.Plan||pending.Usage is null||pending.UpdatedAt is null||pending.Error is not null,"new Pro 500 plan is combined with the old Pro 100 percentage and fresh timestamp");
  });
  await Check("C1 valid token history survives restart and a repeat download upserts it",()=>{
   var directory=Path.Combine(root,"valid");var history=new UsageHistory(directory);using var fresh=JsonDocument.Parse("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":5}]}""");
   history.ImportTokens(account,fresh.RootElement,now);history=new UsageHistory(directory);history.ImportTokens(account,fresh.RootElement,now.AddMinutes(15));Must(history.Read(account,now.AddMinutes(15)).Tokens.Days!.Single().Tokens==5,"duplicate download was added");return Task.CompletedTask;
  });
  await Check("C2 a definitive new quota is published only after its service response",async()=>{
   CodexRpc.Plan="prolite";CodexRpc.PauseRates=false;await using var manager=new AccountManager(Path.Combine(root,"ordinary"));var added=manager.Add();await manager.RefreshAsync(added.Id);var current=manager.Snapshot().Accounts.Single();Must(current.Usage!.Quotas.Single().Remaining==50&&current.Error is null,"fresh reading failed");
  });
  await Check("N1 mixed malformed token history preserves valid zeroes and repairs on restart",()=>{
   var directory=Path.Combine(root,"mixed");Tokens(directory,"""{"days":[null,{"date":"bad","tokens":9},{"date":"2026-12-10","tokens":7},{"date":"2026-12-10","tokens":0},{"date":"2026-12-09","tokens":-2}],"lifetimeTokens":-1}""");
   var history=new UsageHistory(directory);var read=history.Read(account,now);
   Must(read.Tokens.Days!.Single().Tokens==0&&read.Tokens.LifetimeTokens is null&&read.Error is not null,"valid zero or integrity warning was lost");
   using var fresh=JsonDocument.Parse("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":11}]}""");history.ImportTokens(account,fresh.RootElement,now);
   Must(new UsageHistory(directory).Read(account,now).Tokens.Days!.Single().Tokens==11,"fresh service value did not repair the saved file");return Task.CompletedTask;
  });
  await Check("N2 upgrades and downgrades with optional quota plans and failed responses stay coherent",async()=>{
   foreach(var beforePlan in new[]{"prolite","promax"})foreach(bool explicitPlan in new[]{false,true})foreach(bool fail in new[]{false,true}) {
    CodexRpc.Plan=beforePlan;CodexRpc.QuotaPlan=explicitPlan?beforePlan:null;CodexRpc.PauseRates=false;CodexRpc.FailRates=false;
    await using var manager=new AccountManager(Path.Combine(root,Guid.NewGuid().ToString("N")));var added=manager.Add();await manager.RefreshAsync(added.Id);var before=manager.Snapshot().Accounts.Single();
    Must(before.Usage!.Quotas.Single().Plan==CodexRpc.QuotaPlan,"quota-plan fixture was not parsed");
    CodexRpc.Plan=beforePlan=="prolite"?"promax":"prolite";CodexRpc.PauseRates=true;CodexRpc.RatesStarted=new(TaskCreationOptions.RunContinuationsAsynchronously);CodexRpc.ReleaseRates=new(TaskCreationOptions.RunContinuationsAsynchronously);
    var refresh=manager.RefreshAsync(added.Id);await CodexRpc.RatesStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));var pending=manager.Snapshot().Accounts.Single();
    CodexRpc.QuotaPlan=explicitPlan?CodexRpc.Plan:null;CodexRpc.FailRates=fail;CodexRpc.ReleaseRates.TrySetResult(true);await refresh;
    Must(pending.Plan==before.Plan||pending.Usage is null||pending.UpdatedAt is null||pending.Error is not null,"mixed plan and balance while pending");
    var after=manager.Snapshot().Accounts.Single();Must(fail?after.Error is not null&&after.Usage is null:after.Error is null&&after.Plan==CodexRpc.Plan&&after.Usage!.Quotas.Single().Plan==CodexRpc.QuotaPlan,"incoherent final response");
   }
   CodexRpc.FailRates=false;CodexRpc.PauseRates=false;CodexRpc.QuotaPlan=null;
  });
  Console.WriteLine($"Recheck C# audit: {passed} passed; {failed} failed; synthetic root: {root}");return failed==0?0:1;
 }
}
internal sealed class CodexRpc:IAsyncDisposable {
 public static string Plan="prolite";public static string? QuotaPlan;public static bool PauseRates,FailRates;
 public static TaskCompletionSource<bool> RatesStarted=new(TaskCreationOptions.RunContinuationsAsynchronously),ReleaseRates=new(TaskCreationOptions.RunContinuationsAsynchronously);
 public TaskCompletionSource<JsonElement> LoginCompleted {get;}=new(TaskCreationOptions.RunContinuationsAsynchronously);
 public static Task<CodexRpc> StartAsync(string home,bool migrateCredentials=true)=>Task.FromResult(new CodexRpc());
 public async Task<JsonElement> CallAsync(string method,string parameters="{}"){
  if(method=="account/rateLimits/read"&&PauseRates){RatesStarted.TrySetResult(true);await ReleaseRates.Task;}
  if(method=="account/rateLimits/read"&&FailRates)throw new IOException("Synthetic rate failure");
  string json=method switch {
   "account/read"=>"{\"account\":{\"type\":\"chatgpt\",\"email\":\"audit@example.test\",\"planType\":\""+Plan+"\"},\"workspaceRouting\":{\"chatgptAccountId\":\"a\"}}",
   "account/rateLimits/read"=>"{\"accountId\":\"a\",\"ordinaryUsageAllowed\":true,\"rateLimits\":{\"primary\":{\"usedPercent\":50,\"resetsAt\":"+DateTimeOffset.UtcNow.AddDays(1).ToUnixTimeSeconds()+",\"windowDurationMins\":10080}},\"rateLimitResetCredits\":{\"availableCount\":0,\"credits\":[]}}",
   "account/usage/read"=>"{\"dailyUsageBuckets\":[]}",_=>"{}"
  };if(method=="account/rateLimits/read"&&QuotaPlan is not null)json=json.Replace("\"rateLimits\":{", "\"rateLimits\":{\"planType\":\""+QuotaPlan+"\",");using var document=JsonDocument.Parse(json);return document.RootElement.Clone();
 }
 public ValueTask DisposeAsync()=>ValueTask.CompletedTask;
}
