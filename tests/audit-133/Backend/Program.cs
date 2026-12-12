using System.Text.Json;
namespace Headroom;
public record LocalSettings;public record AppearancePreferences;public record AboutView;
internal static class Audit133 {
 static int passed;
 static void Check(string name,bool ok){if(!ok)throw new Exception(name);passed++;Console.WriteLine("PASS "+name);}
 static JsonElement Json(string value){using var doc=JsonDocument.Parse(value);return doc.RootElement.Clone();}
 public static void Main(){
  string root=Path.Combine(Path.GetTempPath(),"headroom-audit133-"+Guid.NewGuid().ToString("N"));
  string folder=Path.Combine(root,"history");Directory.CreateDirectory(folder);
  var now=DateTimeOffset.Parse("2026-12-12T20:14:00Z");long sec=now.ToUnixTimeSeconds();
  var a=new AccountConfig("a","before@example.test","Personal","confirmed","prolite");var b=a with {Id="b",Email="after@example.test"};
  string FileFor(AccountConfig c)=>Path.Combine(folder,UsageHistory.Identity(c)+".tokens.json");
  string Legacy(long daily,long lifetime,DateTimeOffset at)=>"{\"days\":[{\"date\":\"2026-12-10\",\"tokens\":"+daily+"}],\"lifetimeTokens\":"+lifetime+",\"updatedAt\":\""+at.ToString("O")+"\"}";
  string oldA=Legacy(100,100,now.AddHours(-2)),oldB=Legacy(125,175,now.AddHours(-1));
  File.WriteAllText(FileFor(a),oldA);File.WriteAllText(FileFor(b),oldB);
  var store=new UsageHistory(root);
  Usage U(int left,int resets=0)=>new([new("codex","Weekly",left,sec+86400,null,"codex",10080,"secondary","prolite")],resets,[],OrdinaryUsageAllowed:true);
  foreach(int minute in new[]{-29,-24,-19,-14})store.Record(a,U(80),now.AddMinutes(minute));
  store.Record(b,U(70,1),now.AddMinutes(-12));store.Record(b,U(60,2),now.AddMinutes(-2));
  var bound=store.Bind(a,[a,b],now);
  Check("the legacy older source is canonical for partial-download checks",UsageHistory.Identity(bound)==UsageHistory.Identity(a));
  Check("legacy binding does not rewrite either source file",File.ReadAllText(FileFor(a))==oldA&&File.ReadAllText(FileFor(b))==oldB);
  var initial=store.Read(bound,now);
  Check("valid legacy migration has no corruption warning",initial.Error is null);
  Check("newest daily and lifetime legacy values are selected",initial.Tokens.Days!.Single().Tokens==125&&initial.Tokens.LifetimeTokens==175);
  Check("chart point uses the newest balance and reset count together",initial.Points.Last()==new HistoryPoint(sec-120,60,2));
  store.ImportTokens(bound,Json("""{"dailyUsageBuckets":[{"startDate":"2026-12-12","tokens":50}],"summary":{}}"""),now);
  var read=new UsageHistory(root).Read(bound,now);
  Check("partial update and restart preserve corrected older day",read.Tokens.Days!.Single(d=>d.Date=="2026-12-10").Tokens==125);
  Check("missing summary cannot promote an older lifetime count",read.Tokens.LifetimeTokens==175&&read.Tokens.LifetimeUpdatedAt==now.AddHours(-1));
  Check("new day retains its own report timestamp",read.Tokens.Days!.Single(d=>d.Date=="2026-12-12").UpdatedAt==now);
  Check("legacy timestamps are frozen per date before later downloads",read.Tokens.Days!.Single(d=>d.Date=="2026-12-10").UpdatedAt==now.AddHours(-1));
  store.ImportTokens(bound,Json("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":80}],"summary":{"lifetimeTokens":150}}"""),now.AddMinutes(1));
  read=new UsageHistory(root).Read(bound,now.AddMinutes(1));
  Check("authoritative downward corrections replace larger old totals",read.Tokens.Days!.Single(d=>d.Date=="2026-12-10").Tokens==80&&read.Tokens.LifetimeTokens==150);
  store.ImportTokens(bound,Json("""{"dailyUsageBuckets":[],"summary":{}}"""),now.AddMinutes(2));
  store.ImportTokens(bound,Json("""{"dailyUsageBuckets":null,"summary":{}}"""),now.AddMinutes(3));
  read=new UsageHistory(root).Read(bound,now.AddMinutes(3));
  Check("empty and omitted arrays preserve each value's report time",read.Tokens.Days!.Single(d=>d.Date=="2026-12-10").UpdatedAt==now.AddMinutes(1)&&read.Tokens.LifetimeUpdatedAt==now.AddMinutes(1));
  Check("an omitted daily array remains a visible live download warning",store.Read(bound,now.AddMinutes(3)).Error is not null);
  // Model a system clock correction: an old alias's future timestamp must
  // not suppress a current authoritative update, including a reported zero.
  store.ImportTokens(b,Json("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":900}],"summary":{"lifetimeTokens":900}}"""),now.AddDays(1));
  store.ImportTokens(bound,Json("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":0}],"summary":{"lifetimeTokens":0}}"""),now.AddMinutes(4));
  read=new UsageHistory(root).Read(bound,now.AddMinutes(4));
  Check("future alias timestamps cannot override a current zero after clock correction",read.Tokens.Days!.Single(d=>d.Date=="2026-12-10").Tokens==0&&read.Tokens.LifetimeTokens==0);
  Check("source alias file is retained",File.Exists(FileFor(b)));
  read=new UsageHistory(root).Read(bound,now.AddDays(2));
  Check("later wall time cannot revive a superseded future-dated alias",read.Tokens.Days!.Single(d=>d.Date=="2026-12-10").Tokens==0&&read.Tokens.LifetimeTokens==0);
  // Equal-time conflicting points have a stable tie-break, irrespective of
  // which alias has more pace coverage or the order supplied to binding.
  store.Record(a,U(40,3),now.AddMinutes(5));store.Record(b,U(30,4),now.AddMinutes(5));
  var expected=string.CompareOrdinal(UsageHistory.Identity(a),UsageHistory.Identity(b))<0?new HistoryPoint(sec+300,40,3):new HistoryPoint(sec+300,30,4);
  Check("equal-time chart conflicts use deterministic source ordering",store.Read(bound,now.AddMinutes(5)).Points.Last()==expected);
  Check("restart preserves chart tie-breaking",new UsageHistory(root).Read(bound,now.AddMinutes(5)).Points.Last()==expected);
  Console.WriteLine($"PASS fresh history boundary audit: {passed} checks; synthetic files: {root}");
 }
}
