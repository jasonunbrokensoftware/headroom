using System.Text.Json;
namespace Headroom;
public record LocalSettings;public record AppearancePreferences;public record AboutView;
internal static class Audit131 {
 static int pass,fail;
 static void Check(string name,bool ok,string detail=""){if(ok){pass++;Console.WriteLine("PASS "+name);}else{fail++;Console.WriteLine("FAIL "+name+": "+detail);}}
 static JsonElement Json(string value){using var doc=JsonDocument.Parse(value);return doc.RootElement.Clone();}
 public static int Main(){
  string root=Path.Combine(Path.GetTempPath(),"headroom-audit131-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  var time=DateTimeOffset.Parse("2026-12-12T18:14:00Z");long now=time.ToUnixTimeSeconds(),deadline=now+86400;
  var a=new AccountConfig("a","before@example.test","Personal","confirmed","prolite");var b=a with {Id="b",Email="after@example.test"};
  var store=new UsageHistory(root);
  Usage U(double left)=>new([new("codex","Weekly",left,deadline,null,"codex",10080,"secondary","prolite")],0,[],OrdinaryUsageAllowed:true);
  // The older alias has more total coverage. Its latest point in this quarter
  // predates the new alias's point; confidence in other hours cannot change that.
  for(int i=0;i<=420;i++)store.Record(a,U(80),time.AddMinutes(-434+i));
  store.Record(b,U(70),time.AddMinutes(-12));store.Record(b,U(60),time.AddMinutes(-2));
  store.ImportTokens(a,Json("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":100}],"summary":{"lifetimeTokens":100}}"""),time.AddHours(-2));
  store.ImportTokens(b,Json("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":125}],"summary":{"lifetimeTokens":125}}"""),time.AddHours(-1));
  var bound=store.Bind(a,[a,b],time);var before=store.Read(bound,time);
  Check("C1 initial token merge selects the latest reported historical total",before.Tokens.Days!.Single().Tokens==125);
  var last=before.Points.Last();
  Check("H1 the newest observation wins within its fifteen-minute chart bucket",last.At==now-120&&last.Remaining==60,$"expected t={now-120}/60%; actual t={last.At}/{last.Remaining}%");
  // A valid partial response only changes the date it contains.
  store.ImportTokens(bound,Json("""{"dailyUsageBuckets":[{"startDate":"2026-12-12","tokens":50}],"summary":{"lifetimeTokens":175}}"""),time);
  var after=store.Read(bound,time);long older=after.Tokens.Days!.Single(d=>d.Date=="2026-12-10").Tokens;
  Check("H2 refreshing another date cannot roll a merged historical total backwards",older==125,$"historical day changed from 125 to {older} without a new report for that date");
  Check("C2 current-date data remains correct",after.Tokens.Days!.Single(d=>d.Date=="2026-12-12").Tokens==50);
  var restarted=new UsageHistory(root).Read(bound,time);
  Check("H3 historical token correction remains intact after restart",restarted.Tokens.Days!.Single(d=>d.Date=="2026-12-10").Tokens==125);
  Check("C3 merged coverage is neither doubled nor bridged across missing time",after.ObservedDays.Sum(d=>d.CoveredSeconds)==430*60);
  // A real polling sequence creates the compacted interval used by D1.
  // The 17% poll one minute before the final decline is fresh but suppressed
  // as unchanged. A history request may see the next record after /accounts.
  var paceAccount=new AccountConfig("pace","pace@example.test","Personal","pace","prolite");
  var end=DateTimeOffset.Parse("2026-12-12T18:00:01Z");
  for(int i=0;i<=83;i++)store.Record(paceAccount,U(100-i),end.AddMinutes(-420+5*i));
  store.Record(paceAccount,U(17),end.AddSeconds(-60));
  store.Record(paceAccount,U(16),end);
  var pace=store.Read(paceAccount,end).Intervals!;
  Check("C4 normal five-minute integer declines compact into the seven-hour timing fixture",
    pace.Count==1&&pace[0].Start==end.AddHours(-7).ToUnixTimeSeconds()&&pace[0].End==end.ToUnixTimeSeconds()&&Math.Abs(pace[0].ConsumedPercent-84)<1e-9,
    JsonSerializer.Serialize(pace));
  Console.WriteLine($"Fresh backend audit: {pass} pass, {fail} fail; synthetic files: {root}");return fail>0?1:0;
 }
}
