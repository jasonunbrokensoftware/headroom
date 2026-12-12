using System.Security.Cryptography;
using System.Text.Json;
namespace Headroom;
public record LocalSettings;
public record AppearancePreferences;
public record AboutView;
internal static class Audit130 {
 static int passed;
 static void Check(string label,bool value){if(!value)throw new Exception(label);passed++;Console.WriteLine("PASS "+label);}
 static bool Near(double a,double b)=>Math.Abs(a-b)<1e-8;
 public static int Main(){
  string root=Path.Combine(Path.GetTempPath(),"headroom-audit130-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  var now=DateTimeOffset.Parse("2026-12-11T23:00:00Z");long end=now.ToUnixTimeSeconds();
  var a=new AccountConfig("a","old@example.test","Personal","personal-id","prolite");
  var b=a with {Id="b",Email=null};var c=a with {Id="c",Email="new@example.test"};
  var store=new UsageHistory(root);
  void Seed(AccountConfig p,int from,int minutes){for(int i=0;i<=minutes;i++){var time=now.AddMinutes(from+i);store.Record(p,new([new("codex","Weekly",90-i*.1,end+86400,null,"codex",10080,"secondary","prolite")],0,[],OrdinaryUsageAllowed:true),time);}}
  Seed(a,-540,360);Seed(b,-360,360);Seed(c,-660,60);
  using(var json=JsonDocument.Parse("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":100}],"summary":{"lifetimeTokens":100}}"""))store.ImportTokens(a,json.RootElement,now.AddHours(-1));
  using(var json=JsonDocument.Parse("""{"dailyUsageBuckets":[{"startDate":"2026-12-10","tokens":125},{"startDate":"2026-12-11","tokens":50}],"summary":{"lifetimeTokens":175}}"""))store.ImportTokens(b,json.RootElement,now);
  var files=Directory.GetFiles(Path.Combine(root,"history")).ToDictionary(f=>f,f=>Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(f))));
  var bound=store.Bind(b,[a,b,c],now);var history=store.Read(bound,now);
  Check("compatible overlapping and disjoint logs cover exactly ten hours",history.ObservedDays.Sum(d=>d.CoveredSeconds)==36000);
  Check("consumption is counted once across aliases",Near(history.ObservedDays.Sum(d=>d.ConsumedPercent),60));
  Check("binding never rewrites original observation/token files",files.All(p=>Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(p.Key)))==p.Value));
  Check("token downloads are upserted, not added across aliases",history.Tokens.Days!.Sum(d=>d.Tokens)==175 && history.Tokens.LifetimeTokens==175);
  store=new UsageHistory(root);var readded=store.Bind(a with {Id="brand-new",Email=null,HistoryKey=null},[],now);
  Check("restart and remove/readd preserve the confirmed personal binding",UsageHistory.Identity(readded)==UsageHistory.Identity(bound)&&store.Read(readded,now).ObservedDays.Sum(d=>d.CoveredSeconds)==36000);
  var renamed=store.Bind(a with {Id="renamed",Email="changed@example.test",HistoryKey=null},[],now);
  Check("changed personal email retains confirmed resource history",UsageHistory.Identity(renamed)==UsageHistory.Identity(bound));
  var unknown=store.Bind(a with {Id="unknown",Plan="unknown",HistoryKey=null},[bound],now);
  Check("unknown plan can retain identity without inventing entitlement",unknown.Plan=="unknown"&&unknown.PersonalWorkspace==true&&UsageHistory.Identity(unknown)==UsageHistory.Identity(bound));
  var other=store.Bind(a with {Id="other",WorkspaceId="another",HistoryKey=null},[bound],now);
  Check("another workspace cannot inherit personal history",store.Read(other,now).ObservedDays.Count==0);
  var shared=a with {Id="member1",WorkspaceId="shared",Plan="business"};Seed(shared,-120,60);var member=store.Bind(shared,[bound],now);
  var stranger=store.Bind(shared with {Id="member2",Email="other@example.test",HistoryKey=null},[member],now);
  var anonymous=store.Bind(shared with {Id="member3",Email=null,HistoryKey=null},[member],now);
  Check("shared workspace members remain isolated",store.Read(stranger,now).ObservedDays.Count==0&&store.Read(anonymous,now).ObservedDays.Count==0);
  // A literal independent interval ledger; adjacent boundaries and gaps count once.
  var combined=UsageHistory.CombineIntervals([[new(10,20,"prolite",10),new(30,40,"prolite",10)],[new(15,35,"pro",40)]]);
  Check("interval sweep preserves priority, exact boundaries and gap coverage",combined.SequenceEqual(new List<ObservedInterval>{new(10,20,"prolite",10),new(20,30,"pro",20),new(30,40,"prolite",10)}));
  var masked=UsageHistory.CombineIntervals([[new(10,40,"unknown",30)],[new(15,25,"prolite",10)]]);
  Check("known plan intervals outrank overlapping unknown entitlement",masked.Where(i=>i.Plan=="prolite").Sum(i=>i.End-i.Start)==10);
  var incomplete=a with {Id="long-unknown",Email="unknown@example.test",Plan="unknown",PersonalWorkspace=true};
  for(int i=0;i<=660;i++)store.Record(incomplete,new([new("codex","Weekly",90-i*.05,end+86400,null,"codex",10080,"secondary","unknown")],0,[],OrdinaryUsageAllowed:true),now.AddMinutes(-660+i));
  var mixed=store.Read(store.Bind(incomplete,[bound],now),now);
  Check("long unknown-plan source cannot erase known-plan pace",mixed.ObservedDays.Where(d=>d.Plan=="prolite").Sum(d=>d.CoveredSeconds)==36000&&Near(mixed.ObservedDays.Where(d=>d.Plan=="prolite").Sum(d=>d.ConsumedPercent),60));
  string bad=Path.Combine(root,"bad");Directory.CreateDirectory(Path.Combine(bad,"history"));string binding=Path.Combine(bad,"history","bindings.json");File.WriteAllText(binding,"{\"invalid\":{\"key\":\"../wrong\",\"sources\":[]}}");
  bool rejected=false;try{new UsageHistory(bad).Bind(a,[],now);}catch(InvalidDataException){rejected=true;}
  Check("invalid binding paths fail closed and are retained",rejected&&File.ReadAllText(binding).Contains("../wrong"));
  string blocked=Path.Combine(root,"blocked");Directory.CreateDirectory(Path.Combine(blocked,"history","bindings.json.tmp"));
  rejected=false;try{new UsageHistory(blocked).Bind(a,[],now);}catch(IOException){rejected=true;}catch(UnauthorizedAccessException){rejected=true;}
  Check("failed binding write cannot publish a partial registry",rejected&&!File.Exists(Path.Combine(blocked,"history","bindings.json")));
  Console.WriteLine($"PASS fresh persistence audit: {passed} checks; synthetic files only");return 0;
 }
}
