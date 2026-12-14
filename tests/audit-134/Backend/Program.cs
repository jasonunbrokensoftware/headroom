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
    if(live.Points.Last()!=disk.Points.Last() || disk.Intervals!.Sum(i=>i.ConsumedPercent)!=0) { Console.WriteLine($"FAIL F3 rollback then restart, delay {delay}s"); Environment.ExitCode=1; }
    var file=Path.Combine(path,"history",UsageHistory.Identity(account));
    Console.WriteLine(JsonSerializer.Serialize(new{delay,quarantined=File.ReadLines(file+".quarantine.jsonl").Count(),active=File.ReadLines(file+".jsonl").Count(),liveLeft=live.Points.Last().Remaining,restartLeft=disk.Points.Last().Remaining,restartConsumed=disk.Intervals?.Sum(i=>i.ConsumedPercent)}));
  }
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
