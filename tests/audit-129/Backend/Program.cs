using System.Text.Json;
namespace Headroom;
public record LocalSettings;
public record AppearancePreferences;
public record AboutView;
internal static class Audit129 {
 static int passed,failed;
 static void Check(string name,bool condition,string detail="") {if(condition){passed++;Console.WriteLine("PASS "+name);}else{failed++;Console.WriteLine("FAIL "+name+": "+detail);}}
 public static async Task<int> Main(){
  string root=Path.Combine(Path.GetTempPath(),"headroom-audit129-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  var now=DateTimeOffset.UtcNow;CodexRpc.Deadline=now.AddDays(3).ToUnixTimeSeconds();
  var saved=new AccountConfig(Guid.NewGuid().ToString("N"),"audit@example.test","Personal","stable","prolite");
  File.WriteAllText(Path.Combine(root,"accounts.json"),JsonSerializer.Serialize(new List<AccountConfig>{saved},AppJson.Default.ListAccountConfig));
  var history=new UsageHistory(root);
  for(int i=0;i<=420;i++)history.Record(saved,new Usage([new("codex","Weekly",85-Math.Floor(35d*i/420),CodexRpc.Deadline,null,"codex",10080,"secondary","prolite")],0,[],OrdinaryUsageAllowed:true,AccountId:"stable"),now.AddHours(-7).AddMinutes(i));
  await using var manager=new AccountManager(root);CodexRpc.Email="audit@example.test";await manager.RefreshAsync(saved.Id);
  var established=manager.Snapshot().Accounts.Single();
  Check("C1 established account has seven hours of valid learned history",manager.History().Accounts.Single().ObservedDays.Sum(d=>d.CoveredSeconds)>=7*3600);
  var added=manager.Add();CodexRpc.Email=null;await Task.Delay(30);await manager.RefreshAsync(added.Id);
  var views=manager.Snapshot().Accounts;var histories=manager.History().Accounts;var duplicate=views.Single(v=>v.Id==added.Id);var duplicateHistory=histories.Single(h=>h.AccountId==added.Id);
  Check("C2 duplicate profile has the same confirmed workspace, plan and live balance",duplicate.WorkspaceId==established.WorkspaceId&&duplicate.Plan==established.Plan&&duplicate.Usage!.Quotas.Single().Remaining==established.Usage!.Quotas.Single().Remaining);
  Check("H3 first sign-in without email reconnects existing confirmed account history",duplicateHistory.ObservedDays.Sum(d=>d.CoveredSeconds)>=6*3600,"established history has "+histories.Single(h=>h.AccountId==saved.Id).ObservedDays.Sum(d=>d.CoveredSeconds)+" seconds; alias has "+duplicateHistory.ObservedDays.Sum(d=>d.CoveredSeconds)+"; keys equal="+(duplicate.HistoryIdentity==established.HistoryIdentity));
  string fixture=Path.GetFullPath("artifacts/audit-1.2.9-backend-fixture.json");Directory.CreateDirectory(Path.GetDirectoryName(fixture)!);
  File.WriteAllText(fixture,JsonSerializer.Serialize(new {accounts=views,histories,now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()},new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase}));
  CodexRpc.Email="audit@example.test";await manager.RefreshAsync(added.Id);
  Check("H4 later email arrival reconnects the established confirmed history",manager.History().Accounts.Single(h=>h.AccountId==added.Id).ObservedDays.Sum(d=>d.CoveredSeconds)>=6*3600,"new alias remains bound to its empty anonymous history");
  var restored=new UsageHistory(root).Read(saved,DateTimeOffset.UtcNow);
  Check("C3 original history remains intact on disk across duplicate sign-in",restored.ObservedDays.Sum(d=>d.CoveredSeconds)>=7*3600);
  foreach(var gap in new[]{599,600,601}) {
   var points=new[]{new UsageObservation(now.AddSeconds(-gap).ToUnixTimeSeconds(),"prolite",new Usage([new("codex","Weekly",60,CodexRpc.Deadline,null,"codex",10080,"secondary","prolite")],0,[])),new UsageObservation(now.ToUnixTimeSeconds(),"prolite",new Usage([new("codex","Weekly",50,CodexRpc.Deadline,null,"codex",10080,"secondary","prolite")],0,[]))};
   var intervals=UsageHistory.Intervals(points,now.AddDays(-1).ToUnixTimeSeconds(),now.ToUnixTimeSeconds());
   Check("C4 monitoring gap boundary "+gap,intervals.Count==(gap<=600?1:0));
  }
  Console.WriteLine($"Fresh C# audit: {passed} passed; {failed} failed. Synthetic root: {root}");return failed>0?1:0;
 }
}
internal sealed class CodexRpc:IAsyncDisposable {
 public static string? Email="audit@example.test";public static long Deadline;
 public TaskCompletionSource<JsonElement> LoginCompleted {get;}=new(TaskCreationOptions.RunContinuationsAsynchronously);
 public static Task<CodexRpc> StartAsync(string home,bool migrateCredentials=true)=>Task.FromResult(new CodexRpc());
 public Task<JsonElement> CallAsync(string method,string parameters="{}") {
  object response=method switch {
   "account/read"=>new {account=new {type="chatgpt",email=Email,planType="prolite"},workspaceRouting=new {chatgptAccountId="stable"}},
   "account/rateLimits/read"=>new {accountId="stable",ordinaryUsageAllowed=true,rateLimitsByLimitId=new {codex=new {planType="prolite",secondary=new {usedPercent=50,resetsAt=Deadline,windowDurationMins=10080}}},rateLimitResetCredits=new {availableCount=0,credits=Array.Empty<object>()}},
   "account/usage/read"=>new {dailyUsageBuckets=Array.Empty<object>()},_=>new {}}
  ;using var json=JsonDocument.Parse(JsonSerializer.Serialize(response));return Task.FromResult(json.RootElement.Clone());
 }
 public ValueTask DisposeAsync()=>ValueTask.CompletedTask;
}
