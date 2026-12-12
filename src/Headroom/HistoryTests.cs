using System.Text.Json;

namespace Headroom;

internal static class HistoryTests
{
    internal static void Run(Action<bool, string> check)
    {
        string directory = Path.Combine(Path.GetTempPath(), "HeadroomTests", "history-" + Guid.NewGuid().ToString("N"));
        var store = new UsageHistory(directory);
        var identity = new AccountConfig("test-profile", "history@example.com", null, "workspace-one", "prolite");
        var now = DateTimeOffset.Parse("2026-11-11T00:02:00Z");
        var reset = now.AddDays(3).ToUnixTimeSeconds();
        Usage Usage(double? remaining, long? end = null, int count = 1) => new([new("codex", "Weekly", remaining, end ?? reset, null, "codex", 10080, "secondary", "prolite")], count, []);
        var points = new List<UsageObservation> {
            new(now.AddMinutes(-4).ToUnixTimeSeconds(), "prolite", Usage(50)),
            new(now.ToUnixTimeSeconds(), "prolite", Usage(46)),
            new(now.AddMinutes(1).ToUnixTimeSeconds(), "prolite", Usage(100, reset + 100)),
            new(now.AddMinutes(2).ToUnixTimeSeconds(), "prolite", Usage(90, reset + 100)),
            new(now.AddHours(1).ToUnixTimeSeconds(), "prolite", Usage(50, reset + 100)),
            new(now.AddHours(1).AddMinutes(1).ToUnixTimeSeconds(), "prolite", Usage(null, reset + 100)) };
        var days = UsageHistory.Observe(points, 0);
        check(days.Count == 2 && days[0].ConsumedPercent == 2 && days[1].ConsumedPercent == 12 && days.Sum(d => d.CoveredSeconds) == 300,
            "History splits midnight, skips refills, missing values, and long monitoring gaps");
        var exhausted = UsageHistory.Observe([new(now.ToUnixTimeSeconds(), "prolite", Usage(0)), new(now.AddMinutes(5).ToUnixTimeSeconds(), "prolite", Usage(0))], 0);
        check(exhausted.Single().CoveredSeconds == 300 && exhausted.Single().ConsumedPercent == 0,
            "Exhausted accounts retain observed time so switching accounts does not inflate pooled usage pace");
        var idle = new List<UsageObservation>();
        for (int i = 0; i <= 7 * 60; i++)
        {
            var at = now.AddMinutes(i).ToUnixTimeSeconds();
            idle.Add(new(at, "prolite", Usage(100, at + 7 * 86400)));
        }
        long anchored = idle[^1].Usage.Quotas[0].ResetsAt!.Value;
        idle.Add(new(now.AddMinutes(7 * 60 + 1).ToUnixTimeSeconds(), "prolite", Usage(99, anchored)));
        var recovered = UsageHistory.Observe(idle, 0);
        check(recovered.Sum(d => d.CoveredSeconds) == 421 * 60 && recovered.Sum(d => d.ConsumedPercent) == 1,
            "Moving estimated reset dates at 100 percent preserve idle history before first use");
        var intervals = UsageHistory.Intervals(idle, now.ToUnixTimeSeconds(), now.AddHours(8).ToUnixTimeSeconds());
        check(intervals.Count == 2 && intervals.Sum(p => p.End-p.Start) == 421*60 && intervals.Sum(p=>p.ConsumedPercent)==1,
            "Coverage intervals compact monitored idle time without losing consumed usage");
        var bounded = UsageHistory.Intervals(idle, now.AddMinutes(10).ToUnixTimeSeconds(), now.AddMinutes(20).ToUnixTimeSeconds());
        check(bounded.Sum(p=>p.End-p.Start)==600 && bounded.All(p=>p.End<=now.AddMinutes(20).ToUnixTimeSeconds()),
            "Future readings and time outside the requested coverage are excluded");
        var changedActive = UsageHistory.Observe([
            new(now.ToUnixTimeSeconds(), "prolite", Usage(60)),
            new(now.AddMinutes(1).ToUnixTimeSeconds(), "prolite", Usage(50, reset + 3600))], 0);
        check(changedActive.Count == 0, "Changed reset dates on partially used balances remain ambiguous");
        var countChanged = UsageHistory.Observe([
            new(now.ToUnixTimeSeconds(), "prolite", Usage(100)),
            new(now.AddMinutes(1).ToUnixTimeSeconds(), "prolite", Usage(100, reset + 60, 0))], 0);
        check(countChanged.Count == 0, "A changed banked-reset count still excludes the ambiguous boundary");
        string saved = UsageHistory.Identity(identity) + ".jsonl";
        Directory.CreateDirectory(Path.Combine(directory, "history"));
        File.WriteAllLines(Path.Combine(directory, "history", saved), idle.Select(p => JsonSerializer.Serialize(p, AppJson.Default.UsageObservation)));
        byte[] originalLog = File.ReadAllBytes(Path.Combine(directory, "history", saved));
        var rebuilt = new UsageHistory(directory).Read(identity, now.AddHours(8));
        check(rebuilt.ObservedDays.Sum(d => d.CoveredSeconds) == 421 * 60 &&
            originalLog.SequenceEqual(File.ReadAllBytes(Path.Combine(directory, "history", saved))),
            "Existing saved history is reconstructed across moving full-window estimates without rewriting the log");
        var clocks = new UsageHistory(directory);
        long lastEstimate = now.AddHours(7).AddDays(7).ToUnixTimeSeconds();
        var moving = clocks.WithWindowState(identity, Usage(100, lastEstimate), now.AddHours(7));
        check(moving.Quotas[0].WindowState=="pending", "Moving full-window estimates retain first-use state at their observation time");
        var fixedFull = clocks.WithWindowState(identity, Usage(100, lastEstimate), now.AddHours(7).AddMinutes(1));
        check(fixedFull.Quotas[0].WindowState=="unknown", "Newer fixed rounded-full dates override older moving estimates");
        var started = clocks.WithWindowState(identity, Usage(99, lastEstimate), now.AddHours(7).AddMinutes(1));
        check(started.Quotas[0].WindowState=="anchored", "Visible consumption confirms a running allowance window");
        File.Delete(Path.Combine(directory, "history", saved));
        store.Record(identity, Usage(50), now);
        store.Record(identity, Usage(50), now.AddMinutes(1));
        store.Record(identity, Usage(45), now.AddMinutes(5));
        using var first = JsonDocument.Parse("""{"summary":{"lifetimeTokens":500},"dailyUsageBuckets":[{"startDate":"2026-11-09","tokens":100},{"startDate":"2026-11-10","tokens":0}]}""");
        store.ImportTokens(identity, first.RootElement, now);
        using var correction = JsonDocument.Parse("""{"summary":{},"dailyUsageBuckets":[{"startDate":"2026-11-09","tokens":120}]}""");
        store.ImportTokens(identity, correction.RootElement, now.AddMinutes(1));
        var restored = new UsageHistory(directory).Read(identity, now.AddMinutes(5));
        check(restored.Tokens.Days?.Count == 2 && restored.Tokens.Days[0].Tokens == 120 && restored.Tokens.Days[1].Tokens == 0 && restored.Tokens.LifetimeTokens == 500,
            "Portable token history survives restart; downloads update dates without double-counting or losing zeroes");
        check(restored.ObservedDays.Sum(d => d.ConsumedPercent) == 5 && restored.ObservedDays.Sum(d => d.CoveredSeconds) == 300,
            "Allowance history survives restart and measures account-wide declines");
        check(UsageHistory.Identity(identity) == UsageHistory.Identity(identity with { Id = "another-profile", Email = "HISTORY@example.com" }) &&
            UsageHistory.Identity(identity) != UsageHistory.Identity(identity with { WorkspaceId = "other-workspace" }),
            "History follows the account and workspace, not a local profile or machine identifier");
        using var missing = JsonDocument.Parse("""{"summary":{},"dailyUsageBuckets":null}""");
        store.ImportTokens(identity, missing.RootElement, now);
        check(store.Read(identity, now).Tokens.Days?.Count == 2 && store.Read(identity, now).Error is not null,
            "Unavailable server history retains cached data and reports the gap");
    }
}
