using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Headroom;

public record TokenDay(string Date, long Tokens);
public record TokenHistory(List<TokenDay>? Days, long? LifetimeTokens, DateTimeOffset? UpdatedAt);
public record UsageObservation(long At, string? Plan, Usage Usage);
public record HistoryPoint(long At, double? Remaining, int? Resets);
public record ObservedInterval(long Start, long End, string? Plan, double ConsumedPercent);
public record ObservedDay(string Date, string? Plan, double ConsumedPercent, long CoveredSeconds);
public record AccountHistory(string AccountId, string Identity, TokenHistory Tokens, List<HistoryPoint> Points,
    List<ObservedDay> ObservedDays, long? StartedAt, string? Error, List<ObservedInterval>? Intervals = null);
public record HistoryView(List<AccountHistory> Accounts);

// Account-wide service readings, stored next to the EXE. No chat content or credentials.
internal sealed class UsageHistory(string directory)
{
    private sealed class Entry
    {
        public List<UsageObservation> Observations = [];
        public TokenHistory Tokens = new(null, null, null);
        public string? Error;
        public string? IntegrityWarning;
        public List<string> RejectedLines = [];
        public long LastCompacted;
        public DateTimeOffset LastTokenAttempt;
    }
    private readonly object sync = new();
    private readonly Dictionary<string, Entry> entries = [];
    private string Folder => Path.Combine(directory, "history");
    internal static string Identity(AccountConfig account) => account.HistoryKey is { Length: 64 } key && key.All(char.IsAsciiHexDigit)
        ? key.ToLowerInvariant() : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
        JsonSerializer.Serialize(new[] { account.Email?.ToLowerInvariant() ?? account.Id,
            account.WorkspaceId ?? AccountIdentity.Workspace(account) }, AppJson.Default.StringArray)))).ToLowerInvariant();
    internal string? ConfirmedAccountId(AccountConfig account)
    {
        lock (sync)
        {
            var ids = Get(Identity(account)).Observations.Select(p => p.Usage.AccountId)
                .Where(id => !string.IsNullOrWhiteSpace(id)).Distinct(StringComparer.Ordinal).Take(2).ToArray();
            return ids.Length == 1 ? ids[0] : null;
        }
    }
    private string FileFor(string key, string extension) => Path.Combine(Folder, key + extension);
    private Entry Get(string key)
    {
        if (entries.TryGetValue(key, out var found)) return found;
        var entry = new Entry();
        Directory.CreateDirectory(Folder);
        var observationsFile = FileFor(key, ".jsonl");
        if (File.Exists(observationsFile))
            foreach (string line in File.ReadLines(observationsFile))
            {
                try
                {
                    var point = JsonSerializer.Deserialize(line, AppJson.Default.UsageObservation);
                    if (Valid(point)) entry.Observations.Add(point!);
                    else throw new JsonException("Invalid observation structure.");
                }
                catch (JsonException)
                {
                    entry.RejectedLines.Add(line);
                    entry.IntegrityWarning = "Invalid saved readings were excluded; intact history is still available.";
                }
            }
        entry.Observations = entry.Observations.OrderBy(p => p.At).DistinctBy(p => p.At).ToList();
        try
        {
            if (File.Exists(FileFor(key, ".tokens.json")))
                {
                var saved = JsonSerializer.Deserialize(File.ReadAllText(FileFor(key, ".tokens.json")), AppJson.Default.TokenHistory);
                entry.Tokens = NormalizeTokens(saved);
                if (saved is not null && (saved.LifetimeTokens != entry.Tokens.LifetimeTokens ||
                    saved.Days is not null && !saved.Days.SequenceEqual(entry.Tokens.Days ?? [])))
                    entry.IntegrityWarning = "Invalid saved token history was excluded; intact history is still available.";
            }
        }
        catch (JsonException) { entry.Error = "Saved token history could not be read; it will be downloaded again."; }
        entries[key] = entry;
        return entry;
    }
    // Persisted input needs the same validation as a new service response.
    // Last valid value wins for duplicate dates; subsequent downloads upsert it.
    private static TokenHistory NormalizeTokens(TokenHistory? value)
    {
        var days = value?.Days?.Where(d => d is not null && d.Tokens >= 0 &&
            DateOnly.TryParseExact(d.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            .GroupBy(d => d.Date).Select(g => g.Last()).OrderBy(d => d.Date).TakeLast(730).ToList();
        return new(days, value?.LifetimeTokens is >= 0 ? value.LifetimeTokens : null, value?.UpdatedAt);
    }
    private static bool Valid(UsageObservation? point) => point is { At: >= -62135596800 and < 253402300799, Usage.Quotas: not null } &&
        point.Usage.Quotas.All(q => q is not null && (q.BucketId ?? q.Bucket) is not null &&
            (q.Remaining is null || double.IsFinite(q.Remaining.Value) && q.Remaining >= 0 && q.Remaining <= 100)) &&
        (point.Usage.Resets is null || point.Usage.Resets.All(r => r is not null));

    internal static Quota? Weekly(Usage? usage)
    {
        if (usage?.Quotas is null) return null;
        var quotas = usage.Quotas.Where(q => q is not null && string.Equals(q.BucketId ?? q.Bucket,"codex", StringComparison.OrdinalIgnoreCase) && q.WindowMinutes == 10080).Take(2).ToArray();
        return quotas.Length == 1 ? quotas[0] : null;
    }
    public void Record(AccountConfig account, Usage usage, DateTimeOffset time)
    {
        lock (sync)
        {
            string key = Identity(account);
            var entry = Get(key);
            long now = time.ToUnixTimeSeconds();
            if (!Valid(new(now, account.Plan, usage))) throw new InvalidDataException("Invalid usage observation.");
            // A clock correction must not let a future log tail suppress new
            // monitoring. Preserve rejected/future records separately, then
            // compact only valid chronological observations.
            var future = entry.Observations.Where(p => p.At > now).ToList();
            if (future.Count > 0)
            {
                entry.RejectedLines.AddRange(future.Select(p => JsonSerializer.Serialize(p, AppJson.Default.UsageObservation)));
                entry.Observations.RemoveAll(p => p.At > now);
                entry.IntegrityWarning = "Future-dated readings were quarantined after a clock correction; monitoring has resumed.";
            }
            if (entry.RejectedLines.Count > 0)
            {
                File.AppendAllLines(FileFor(key, ".quarantine.jsonl"), entry.RejectedLines);
                entry.RejectedLines.Clear();
                entry.LastCompacted = 0;
            }
            if (entry.LastCompacted > now) entry.LastCompacted = 0;
            var previous = entry.Observations.LastOrDefault();
            if (previous is not null && now - previous.At < 60) return;
            if (previous is not null && now - previous.At < 300 && previous.Plan == account.Plan &&
                previous.Usage.ResetCount == usage.ResetCount && previous.Usage.CreditBalance == usage.CreditBalance &&
                previous.Usage.OrdinaryUsageAllowed == usage.OrdinaryUsageAllowed && previous.Usage.Quotas.SequenceEqual(usage.Quotas) &&
                (previous.Usage.Resets ?? []).SequenceEqual(usage.Resets ?? [])) return;
            var observation = new UsageObservation(now, account.Plan, usage);
            File.AppendAllText(FileFor(key, ".jsonl"), JsonSerializer.Serialize(observation, AppJson.Default.UsageObservation) + "\n");
            entry.Observations.Add(observation);
            if (now - entry.LastCompacted >= 86400)
            {
                // Keep 90 days; the append log makes each normal refresh a small write.
                entry.Observations.RemoveAll(p => p.At < now - 90 * 86400);
                string temporary = FileFor(key, ".jsonl.tmp");
                File.WriteAllLines(temporary, entry.Observations.Select(p => JsonSerializer.Serialize(p, AppJson.Default.UsageObservation)));
                File.Move(temporary, FileFor(key, ".jsonl"), true);
                entry.LastCompacted = now;
            }
        }
    }
    public bool NeedsTokens(AccountConfig account, DateTimeOffset now)
    {
        lock (sync)
        {
            var entry = Get(Identity(account));
            if (entry.LastTokenAttempt <= now && now - entry.LastTokenAttempt < TimeSpan.FromMinutes(15) ||
                entry.Tokens.UpdatedAt is DateTimeOffset updated && updated <= now && now - updated < TimeSpan.FromMinutes(15)) return false;
            entry.LastTokenAttempt = now;
            return true;
        }
    }
    public void ImportTokens(AccountConfig account, JsonElement result, DateTimeOffset now)
    {
        lock (sync)
        {
            string key = Identity(account);
            var entry = Get(key);
            var days = result.Field("dailyUsageBuckets");
            List<TokenDay>? merged = NormalizeTokens(entry.Tokens).Days;
            if (days.ValueKind == JsonValueKind.Array)
            {
                var map = (merged ?? []).ToDictionary(d => d.Date, d => d.Tokens);
                foreach (var day in days.EnumerateArray())
                    if (day.Field("startDate").Text() is string date && DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) &&
                        day.Field("tokens").Number() is long tokens && tokens >= 0) map[date] = tokens;
                // Upsert, never add repeated downloads. Missing dates are not invented zeroes.
                merged = map.OrderBy(p => p.Key).TakeLast(730).Select(p => new TokenDay(p.Key, p.Value)).ToList();
            }
            entry.Tokens = new(merged, result.Field("summary").Field("lifetimeTokens").Number() is long lifetime && lifetime >= 0 ? lifetime : entry.Tokens.LifetimeTokens, now);
            string temporary = FileFor(key, ".tokens.json.tmp");
            File.WriteAllText(temporary, JsonSerializer.Serialize(entry.Tokens, AppJson.Default.TokenHistory));
            File.Move(temporary, FileFor(key, ".tokens.json"), true);
            entry.Error = days.ValueKind == JsonValueKind.Array ? null : "The service did not return daily history in its latest response.";
        }
    }
    public void SetError(AccountConfig account, string message) { lock (sync) Get(Identity(account)).Error = message; }
    public AccountHistory Read(AccountConfig account, DateTimeOffset now)
    {
        lock (sync)
        {
            string key = Identity(account);
            var entry = Get(key);
            long until = now.ToUnixTimeSeconds();
            var points = entry.Observations.Where(p => p.At >= until - 90 * 86400 && p.At <= until)
                .GroupBy(p => p.At / 900).Select(g => g.Last())
                .Select(p => new HistoryPoint(p.At, Weekly(p.Usage)?.Remaining, p.Usage.ResetCount)).ToList();
            return new(account.Id, key, entry.Tokens, points, Observe(entry.Observations, until - 30 * 86400, until), entry.Observations.FirstOrDefault(p => p.At <= until)?.At, entry.Error ?? entry.IntegrityWarning,
                Intervals(entry.Observations, until - 30 * 86400, until));
        }
    }
    public Usage WithWindowState(AccountConfig account, Usage usage, DateTimeOffset? observedAt = null)
    {
        lock (sync)
        {
            var week = Weekly(usage);
            if (week is null) return usage;
            string state = "anchored";
            if (week.Remaining == 100)
            {
                var observations = Get(Identity(account)).Observations;
                long now = observedAt?.ToUnixTimeSeconds() ?? observations.LastOrDefault()?.At ?? 0;
                // Newest evidence wins. A fixed newer date can follow a small
                // first request whose consumption still rounds to zero percent.
                // A date jump alone is not evidence of a sliding unused period.
                var previous = observations.LastOrDefault(p => p.At < now && now - p.At <= 600);
                var priorWeek = Weekly(previous?.Usage);
                bool moving = previous is not null && priorWeek is { Remaining: 100, ResetsAt: long priorReset } &&
                    week.ResetsAt is long current && priorReset > previous.At && current > now && current > priorReset &&
                    Math.Abs((current - priorReset) - (now - previous.At)) <= 5 &&
                    (priorWeek.Plan ?? previous.Plan) == (week.Plan ?? account.Plan) &&
                    previous.Usage.ResetCount == usage.ResetCount;
                state = moving ? "pending" : "unknown";
            }
            return usage with { Quotas = usage.Quotas.Select(q => q == week ? q with { WindowState = state } : q).ToList() };
        }
    }

    // Expose the actual coverage needed to measure pooled demand on common time.
    // Equal-rate adjacent intervals are compacted without filling any gaps.
    internal static List<ObservedInterval> Intervals(IReadOnlyList<UsageObservation> points, long since, long until)
    {
        var result = new List<ObservedInterval>();
        for (int i = 1; i < points.Count; i++)
        {
            var before = points[i - 1]; var after = points[i];
            if (after.At <= since || after.At > until || after.At <= before.At || after.At - before.At > 600 ||
                before.Usage is null || after.Usage is null) continue;
            var a = Weekly(before.Usage); var b = Weekly(after.Usage);
            string? plan = b?.Plan ?? after.Plan;
            if (a?.Remaining is not double start || b?.Remaining is not double end || !double.IsFinite(start) || !double.IsFinite(end) ||
                start < end || end < 0 || start > 100 ||
                (a.Plan ?? before.Plan) != plan || before.Usage.ResetCount != after.Usage.ResetCount) continue;
            bool sameWindow = a.ResetsAt is long reset && reset == b.ResetsAt && reset > after.At;
            // A moving full-window estimate still represents monitored idle time.
            bool idleFullWindow = start == 100 && end == 100 &&
                a.ResetsAt is long beforeReset && beforeReset > before.At &&
                b.ResetsAt is long afterReset && afterReset > after.At;
            if (!sameWindow && !idleFullWindow) continue;
            long begin = Math.Max(since, before.At);
            double used = (start - end) * (after.At - begin) / (after.At - before.At);
            var interval = new ObservedInterval(begin, after.At, plan, used);
            if (result.LastOrDefault() is { } previous && previous.End == begin && previous.Plan == plan &&
                Math.Abs(previous.ConsumedPercent / (previous.End - previous.Start) - used / (after.At - begin)) < 1e-12)
                result[^1] = previous with { End = after.At, ConsumedPercent = previous.ConsumedPercent + used };
            else result.Add(interval);
        }
        return result;
    }

    internal static List<ObservedDay> Observe(IReadOnlyList<UsageObservation> points, long since, long until = long.MaxValue)
    {
        var result = new Dictionary<(string Date, string? Plan), (double Used, long Seconds)>();
        foreach (var interval in Intervals(points, since, until))
        {
            long cursor = interval.Start;
            while (cursor < interval.End)
            {
                var date = DateTimeOffset.FromUnixTimeSeconds(cursor);
                long finish = Math.Min(interval.End, new DateTimeOffset(date.UtcDateTime.Date.AddDays(1), TimeSpan.Zero).ToUnixTimeSeconds());
                var key = (date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), interval.Plan);
                var current = result.GetValueOrDefault(key);
                result[key] = (current.Used + interval.ConsumedPercent * (finish - cursor) / (interval.End - interval.Start), current.Seconds + finish - cursor);
                cursor = finish;
            }
        }
        return result.OrderBy(p => p.Key.Date).Select(p => new ObservedDay(p.Key.Date, p.Key.Plan, p.Value.Used, p.Value.Seconds)).ToList();
    }
}
