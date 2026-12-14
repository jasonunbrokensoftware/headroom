using System.Text.Json;
namespace Headroom;
public record LocalSettings; public record AppearancePreferences; public record AboutView;
internal static class Program {
 static void Main(){
  var now=DateTimeOffset.Parse("2026-12-13T18:00:00Z");long s=now.ToUnixTimeSeconds();
  var account=new AccountConfig("a","one@example.test","Personal","W1","prolite");
  Usage U(double left,long? refill=null,int resets=0)=>new([new("codex","Weekly",left,refill??s+86400,null,"codex",10080,"primary","prolite")],resets,[],OrdinaryUsageAllowed:left>0);
  var root=Path.GetFullPath(Path.Combine(".test-data","audit-134","synthetic-"+Guid.NewGuid().ToString("N")));
  Console.WriteLine("All file tests use the private fixture "+Path.GetFileName(root));
  foreach (var delay in new[]{0,30,59,60,120,299,300}){
    var path=Path.Combine(root,"rollback-"+delay);
    var store=new UsageHistory(path);
    store.Record(account,U(75),now);
    store.Record(account,U(25),now.AddSeconds(540));
    store.Record(account,U(75),now.AddSeconds(delay));
    var checkAt=now.AddSeconds(600);
    var live=store.Read(account,checkAt);
    var disk=new UsageHistory(path).Read(account,checkAt);
    var file=Path.Combine(path,"history",UsageHistory.Identity(account));
    bool ok=live.Points.Last()==disk.Points.Last() && disk.Points.Last().Remaining==75 &&
        disk.Intervals!.Sum(i=>i.ConsumedPercent)==0 && File.ReadLines(file+".quarantine.jsonl").Count()==1 &&
        File.ReadLines(file+".jsonl").Count()==(delay<300?1:2);
    Console.WriteLine($"{(ok?"PASS":"FAIL")} F3 rollback then restart, delay {delay}s");
    if(!ok)Environment.ExitCode=1;
    Console.WriteLine(JsonSerializer.Serialize(new{delay,quarantined=File.ReadLines(file+".quarantine.jsonl").Count(),active=File.ReadLines(file+".jsonl").Count(),liveLeft=live.Points.Last().Remaining,restartLeft=disk.Points.Last().Remaining,restartConsumed=disk.Intervals?.Sum(i=>i.ConsumedPercent)}));
  }
  const long week=604800;
  UsageObservation SampleAt(int offset,double left,int start,int count=0) =>
      new(s+offset,"prolite",U(left,s+week+start,count));
  var prior=SampleAt(-60,100,-60);
  var full=SampleAt(0,100,0);
  var used=SampleAt(60,90,45);
  void Evidence(string name,double expected,long from,long until,params UsageObservation[] rows){
    var measured=UsageHistory.Intervals(rows,s+from,s+until).Sum(i=>i.ConsumedPercent);
    bool ok=Math.Abs(measured-expected)<1e-8;
    Console.WriteLine($"{(ok?"PASS":"FAIL")} F2 {name} expected {expected} observed {measured}");
    if(!ok)Environment.ExitCode=1;
  }
  Evidence("first visible use",10,-60,60,prior,full,used);
  Evidence("clipped first use",5,30,60,prior,full,used);
  Evidence("gap boundary",10,0,600,prior,full,SampleAt(600,90,500));
  Evidence("long gap",0,0,601,prior,full,SampleAt(601,90,500));
  Evidence("no sliding evidence",0,0,60,full,used);
  Evidence("fixed rounded balance",0,0,60,SampleAt(-60,100,0),full,used);
  Evidence("future activation",0,0,60,prior,full,SampleAt(60,90,120));
  Evidence("backward schedule",0,0,60,prior,full,SampleAt(60,90,-30));
  Evidence("bank changed",0,0,60,prior,full,SampleAt(60,90,45,1));
  Evidence("plan changed",0,0,60,prior,full,used with { Usage=used.Usage with { Quotas=[used.Usage.Quotas[0] with {Plan="pro"}] } });
  Evidence("partial to partial",0,0,60,prior,SampleAt(0,95,0),used);
  Evidence("old sliding evidence",0,0,60,SampleAt(-601,100,-601),full,used);
  Evidence("future reading",0,0,59,prior,full,used);
  Evidence("two successive declines",15,0,120,prior,full,used,SampleAt(120,85,45));
  foreach(var shifted in new[]{0,1,45,60}){
    var path=Path.Combine(root,"first-"+shifted);
    var store=new UsageHistory(path);
    for(var minute=-420;minute<=0;minute+=5)store.Record(account,U(100,s+604800+minute*60),now.AddMinutes(minute));
    var upcoming=s+604800+shifted;
    store.Record(account,U(90,upcoming),now.AddMinutes(1));
    store.Record(account,U(90,upcoming),now.AddMinutes(6));
    var read=new UsageHistory(path).Read(account,now.AddMinutes(6));
    File.WriteAllText(Path.Combine(".test-data","audit-134","first-"+shifted+".json"), JsonSerializer.Serialize(new HistoryView([read]),AppJson.Default.HistoryView));
    Console.WriteLine(JsonSerializer.Serialize(new{shifted,firstUseReadings=read.Points.TakeLast(2),pct=read.Intervals?.Sum(i=>i.ConsumedPercent),hours=read.Intervals?.Sum(i=>i.End-i.Start)/3600.0}));
  }
  var paired=new UsageHistory(Path.Combine(root,"pair"));
  var b=new AccountConfig("b","two@example.test","Personal","W2","prolite");
  void Sample(int minute){
   paired.Record(account,U(9-(minute+360)/90,s+6*86400),now.AddMinutes(minute));
   paired.Record(b,U(minute<0?1:0,s+21600,1) with {Resets=[new("Full",s+3600,"b0","codexRateLimits",true)]},now.AddMinutes(minute));
  }
  for(int minute=-360;minute<=-10;minute+=5)Sample(minute);
  Sample(-1);
  void SavePair(string filename,DateTimeOffset at) => File.WriteAllText(Path.Combine(".test-data","audit-134",filename),JsonSerializer.Serialize(new HistoryView([paired.Read(account,at),paired.Read(b,at)]),AppJson.Default.HistoryView));
  SavePair("pending.json",now.AddMinutes(-1));
  Sample(0);
  SavePair("current.json",now);
 }
}
