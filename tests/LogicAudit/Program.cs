using System.Text.Json;
namespace Headroom;
// Only unrelated JSON-context types are stubbed. Parser, history storage,
// history interpretation, and their JSON serialization are the production files.
public record LocalSettings;
public record AppearancePreferences;
public record AboutView;
internal static class Audit
{
    static int failed;
    static int passed;
    static void Check(bool condition, string name)
    {
        if (condition) { passed++; Console.WriteLine("PASS " + name); }
        else { failed++; Console.WriteLine("FAIL " + name); }
    }
    static Usage Parse(string json) { using var doc=JsonDocument.Parse(json); return UsageParser.Parse(doc.RootElement); }
    static int Main()
    {
        HistoryTests.Run(Check);
        var absent=Parse("""{"rateLimitResetCredits":{"availableCount":1,"credits":[{"id":"a","status":"available","resetType":"codexRateLimits"}]}}""");
        var explicitNull=Parse("""{"rateLimitResetCredits":{"availableCount":1,"credits":[{"id":"a","status":"available","resetType":"codexRateLimits","expiresAt":null}]}}""");

        Check(absent.Resets![0] != explicitNull.Resets![0], "B1: missing expiry must not silently become explicit no-expiration");
        var invalid=Parse("""{"rateLimitsByLimitId":{"codex":{"secondary":{"windowDurationMins":10080,"usedPercent":-50,"resetsAt":2000000000}}}}""");
        Check(invalid.Quotas[0].Remaining is null, "B2: malformed negative consumption is unknown, not 100 percent available");
        var restricted=Parse("""{"ordinaryUsageAllowed":null,"rateLimitsByLimitId":{"codex":{"spendControlReached":true,"secondary":{"windowDurationMins":10080,"usedPercent":50,"resetsAt":2000000000}}}}""");
        var unrestricted=Parse("""{"ordinaryUsageAllowed":null,"rateLimitsByLimitId":{"codex":{"spendControlReached":false,"secondary":{"windowDurationMins":10080,"usedPercent":50,"resetsAt":2000000000}}}}""");
        string Encode(Usage u) => JsonSerializer.Serialize(new UsageObservation(1,"prolite",u), AppJson.Default.UsageObservation);
        Check(Encode(restricted)!=Encode(unrestricted), "B3: retain explicit spend-control restrictions instead of dropping them");
        var valid=Parse("""{"rateLimitsByLimitId":{"codex":{"planType":"prolite","secondary":{"windowDurationMins":10080,"usedPercent":35,"resetsAt":2000000000}},"review":{"primary":{"windowDurationMins":300,"usedPercent":90,"resetsAt":2000000000}}},"rateLimitResetCredits":{"availableCount":2,"credits":[{"id":"available","status":"available","resetType":"codexRateLimits","expiresAt":null},{"id":"used","status":"used","resetType":"codexRateLimits","expiresAt":null}]}}""");
        Check(valid.Quotas.Count==2 && valid.Quotas[0].Remaining==65 && valid.Quotas[0].WindowMinutes==10080 && valid.Quotas[0].Plan=="prolite" && valid.Resets!.Count==1, "C5: raw response preserves buckets, window, plan, remaining and only available reset details");
        Console.WriteLine($"C# audit: {passed} passed; {failed} failed");
        return failed==0?0:1;
    }
}
