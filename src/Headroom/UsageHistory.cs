using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Headroom;

public record HistoryBinding(string Key, List<string> Sources);
public record TokenDay(string Date, long Tokens, DateTimeOffset? UpdatedAt = null, long? Revision = null);
public record TokenHistory(List<TokenDay>? Days, long? LifetimeTokens, DateTimeOffset? UpdatedAt, DateTimeOffset? LifetimeUpdatedAt = null, long? LifetimeRevision = null);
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
        public bool RewriteRequired;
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
    private string FileFor(string key, string extension) => Path.Combine(Folder, key + extension);
    private Dictionary<string, HistoryBinding>? bindings;
    private static bool ValidKey(string? key) => key is { Length: 64 } && key.All(char.IsAsciiHexDigit);
    private Dictionary<string, HistoryBinding> Bindings()
    {
        if (bindings is not null) return bindings;
        string file = Path.Combine(Folder, "bindings.json");
        var saved = File.Exists(file) ? JsonSerializer.Deserialize(File.ReadAllText(file), AppJson.Default.DictionaryStringHistoryBinding) ?? [] : [];
        if (saved.Any(p => !ValidKey(p.Key) || p.Value is null || !ValidKey(p.Value.Key) || p.Value.Sources is null || p.Value.Sources.Any(k => !ValidKey(k))))
            throw new InvalidDataException("Saved history bindings are invalid; existing history files were retained.");
        return bindings = saved;
    }
    // Bind only explicitly compatible configurations; never scan other users'
    // log files by workspace ID. Source logs are retained without rewriting.
    public AccountConfig Bind(AccountConfig account, IReadOnlyList<AccountConfig> known, DateTimeOffset now)
    {
        lock (sync)
        {
            var peers = known.Where(p => AccountIdentity.SameResource(account, p)).Append(account).ToList();
            if (AccountIdentity.Personal(account) is null && peers.Any(p => AccountIdentity.Personal(p) == true))
                account = account with { PersonalWorkspace = true };
            string? resource = AccountIdentity.Resource(account);
            if (resource is null) return account;
            string resourceKey = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(resource))).ToLowerInvariant();
            var map = Bindings();
            map.TryGetValue(resourceKey, out var binding);
            var sources = peers.Select(Identity).Concat(binding?.Sources ?? []).ToHashSet(StringComparer.Ordinal);
            foreach (var previous in map.Values.Where(b => sources.Contains(b.Key)).ToList()) sources.UnionWith(previous.Sources);
            long until = now.ToUnixTimeSeconds();
            string key = binding?.Key ?? sources.OrderByDescending(k => Intervals(Get(k).Observations, until - 30 * 86400, until).Where(i => HasPacePlan(i.Plan)).Sum(i => i.End - i.Start))
                .ThenByDescending(k => Get(k).Observations.Count).ThenBy(k => k, StringComparer.Ordinal).First();
            sources.Add(key);
            var updated = new HistoryBinding(key, sources.Order(StringComparer.Ordinal).ToList());
            if (binding is null || binding.Key != key || !binding.Sources.SequenceEqual(updated.Sources))
            {
                var next = new Dictionary<string, HistoryBinding>(map, StringComparer.Ordinal) { [resourceKey] = updated };
                Directory.CreateDirectory(Folder);
                string file = Path.Combine(Folder, "bindings.json"), temporary = file + ".tmp";
                File.WriteAllText(temporary, JsonSerializer.Serialize(next, AppJson.Default.DictionaryStringHistoryBinding));
                File.Move(temporary, file, true);
                bindings = next;
            }
            return account with { HistoryKey = key };
        }
    }
    // A sweep selects one compatible source for each instant, preserving gaps
    // and proportional consumption without double-counting overlapping aliases.
    private static bool HasPacePlan(string? plan) => plan is "plus" or "prolite" or "pro" or "promax";
    internal static List<ObservedInterval> CombineIntervals(IReadOnlyList<List<ObservedInterval>> sources)
    {
        var events = sources.SelectMany((rows, rank) => rows.SelectMany(row => new[] {
            (At: row.Start, Rank: rank, Row: row, Start: true), (At: row.End, Rank: rank, Row: row, Start: false) })).OrderBy(e => e.At).ToArray();
        var active = new SortedDictionary<int, ObservedInterval>();
        var result = new List<ObservedInterval>();
        long previous = events.FirstOrDefault().At;
        for (int i = 0; i < events.Length;)
        {
            long at = events[i].At;
            if (at > previous && active.Count > 0)
            {
                var row = active.Values.FirstOrDefault(r => HasPacePlan(r.Plan)) ?? active.First().Value;
                double used = row.ConsumedPercent * (at - previous) / (row.End - row.Start);
                var item = new ObservedInterval(previous, at, row.Plan, used);
                if (result.LastOrDefault() is { } last && last.End == previous && last.Plan == row.Plan &&
                    Math.Abs(last.ConsumedPercent / (last.End - last.Start) - used / (at - previous)) < 1e-12)
                    result[^1] = last with { End = at, ConsumedPercent = last.ConsumedPercent + used };
                else result.Add(item);
            }
            int end = i; while (end < events.Length && events[end].At == at) end++;
            for (int j = i; j < end; j++) if (!events[j].Start) active.Remove(events[j].Rank);
            for (int j = i; j < end; j++) if (events[j].Start) active[events[j].Rank] = events[j].Row;
            previous = at; i = end;
        }
        return result;
    }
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
                    saved.Days is not null && !saved.Days.Select(d => (d?.Date, d?.Tokens)).SequenceEqual((entry.Tokens.Days ?? []).Select(d => (d?.Date, d?.Tokens)))))
                    entry.IntegrityWarning = "Invalid saved token history was excluded; intact history is still available.";
            }
        }
        catch (JsonException) { entry.Error = "Saved token history could not be read; it will be downloaded again."; }
        entries[key] = entry;
        return entry;
    }
    // Persisted input needs the same validation as a new service response.
    // Last valid value wins for duplicate dates; subsequent downloads upsert it.
    private const long MaxRevision = 9007199254740991; // exact in both JSON/JS and C#
    private static long ReportOrder(long? revision, DateTimeOffset? at, DateTimeOffset? now = null) =>
        revision is >= 0 and <= MaxRevision ? revision.Value :
        at is not null && (now is null || at <= now) ? at.Value.ToUnixTimeMilliseconds() : long.MinValue;
    private static TokenHistory NormalizeTokens(TokenHistory? value)
    {
        var days = value?.Days?.Where(d => d is not null && d.Tokens >= 0 &&
            DateOnly.TryParseExact(d.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            .GroupBy(d => d.Date).Select(g => g.Last()).OrderBy(d => d.Date).TakeLast(730)
            // Legacy files have only a snapshot timestamp. Freeze it per value
            // before any later partial download advances the snapshot timestamp.
            .Select(d => d with { UpdatedAt = d.UpdatedAt ?? value?.UpdatedAt, Revision = d.Revision is >= 0 and <= MaxRevision ? d.Revision : null }).ToList();
        return new(days, value?.LifetimeTokens is >= 0 ? value.LifetimeTokens : null, value?.UpdatedAt,
            value?.LifetimeTokens is >= 0 ? value.LifetimeUpdatedAt ?? value.UpdatedAt : null, value?.LifetimeRevision is >= 0 and <= MaxRevision ? value.LifetimeRevision : null);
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
                entry.RewriteRequired = true;
            }
            if (entry.LastCompacted > now) entry.LastCompacted = 0;
            var previous = entry.Observations.LastOrDefault();
            bool unchanged = previous is not null && now - previous.At < 300 && previous.Plan == account.Plan &&
                previous.Usage.ResetCount == usage.ResetCount && previous.Usage.CreditBalance == usage.CreditBalance &&
                previous.Usage.OrdinaryUsageAllowed == usage.OrdinaryUsageAllowed && previous.Usage.Quotas.SequenceEqual(usage.Quotas) &&
                (previous.Usage.Resets ?? []).SequenceEqual(usage.Resets ?? []);
            bool sample = previous is null || now - previous.At >= 60 && !unchanged;
            // Throttle new samples only. A quarantine must reach the active
            // file even on an unchanged poll. Retry a failed rewrite next time.
            if (sample)
            {
                var observation = new UsageObservation(now, account.Plan, usage);
                if (!entry.RewriteRequired)
                    File.AppendAllText(FileFor(key, ".jsonl"), JsonSerializer.Serialize(observation, AppJson.Default.UsageObservation) + "\n");
                entry.Observations.Add(observation);
            }
            if (entry.RewriteRequired || sample && now - entry.LastCompacted >= 86400)
            {
                // Keep 90 days; the append log makes each normal refresh a small write.
                entry.Observations.RemoveAll(p => p.At < now - 90 * 86400);
                string temporary = FileFor(key, ".jsonl.tmp");
                File.WriteAllLines(temporary, entry.Observations.Select(p => JsonSerializer.Serialize(p, AppJson.Default.UsageObservation)));
                File.Move(temporary, FileFor(key, ".jsonl"), true);
                entry.LastCompacted = now;
                entry.RewriteRequired = false;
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
            var prior = NormalizeTokens(entry.Tokens);
            // A receipt sequence keeps explicit newer reports authoritative even
            // if the wall clock moves backward. It is local to known aliases;
            // no unrelated users' files are scanned or changed.
            var keys = Bindings().Values.Where(b => b.Key == key || b.Sources.Contains(key))
                .SelectMany(b => b.Sources).Append(key).Distinct();
            long lastRevision = keys.Select(Get).SelectMany(e => (e.Tokens.Days ?? [])
                .Select(d => ReportOrder(d.Revision, d.UpdatedAt))
                .Append(ReportOrder(e.Tokens.LifetimeRevision, e.Tokens.LifetimeUpdatedAt))).Max();
            if (lastRevision >= MaxRevision) throw new InvalidDataException("Saved token report sequence is invalid.");
            long revision = Math.Max(now.ToUnixTimeMilliseconds(), lastRevision + 1);
            List<TokenDay>? merged = prior.Days;
            if (days.ValueKind == JsonValueKind.Array)
            {
                var map = (merged ?? []).ToDictionary(d => d.Date);
                foreach (var day in days.EnumerateArray())
                    if (day.Field("startDate").Text() is string date && DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) &&
                        day.Field("tokens").Number() is long tokens && tokens >= 0) map[date] = new(date, tokens, now, revision);
                // Upsert, never add repeated downloads. Missing dates are not invented zeroes.
                merged = map.OrderBy(p => p.Key).TakeLast(730).Select(p => p.Value).ToList();
            }
            long? lifetime = result.Field("summary").Field("lifetimeTokens").Number();
            bool hasLifetime = lifetime is >= 0;
            entry.Tokens = new(merged, hasLifetime ? lifetime : prior.LifetimeTokens, now,
                hasLifetime ? now : prior.LifetimeUpdatedAt, hasLifetime ? revision : prior.LifetimeRevision);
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
            long until = now.ToUnixTimeSeconds();
            var keys = Bindings().Values.Where(b => b.Key == key).SelectMany(b => b.Sources).Append(key).Distinct();
            var sources = keys.Select(k => (Key: k, Entry: Get(k), Intervals: Intervals(Get(k).Observations, until - 30 * 86400, until)))
                .OrderByDescending(s => s.Intervals.Where(i => HasPacePlan(i.Plan)).Sum(i => i.End - i.Start)).ThenBy(s => s.Key, StringComparer.Ordinal).ToList();
            var intervals = CombineIntervals(sources.Select(s => s.Intervals).ToList());
            // Coverage ranks interval evidence, not the age of chart readings.
            // Sort source keys first so equal-time conflicts have a stable winner.
            var ordered = sources.OrderBy(s => s.Key, StringComparer.Ordinal).ToList();
            var points = ordered.SelectMany(s => s.Entry.Observations.Where(p => p.At >= until - 90 * 86400 && p.At <= until))
                .OrderByDescending(p => p.At).DistinctBy(p => p.At / 900).OrderBy(p => p.At)
                .Select(p => new HistoryPoint(p.At, Weekly(p.Usage)?.Remaining, p.Usage.ResetCount)).ToList();
            var tokens = ordered.Select(s => s.Entry.Tokens).ToList();

            // An unrelated download must not promote old daily/lifetime values.
            // Future timestamps after a clock correction cannot outrank a new report.
            var days = tokens.Any(t => t.Days is not null) ? tokens.SelectMany(t => t.Days ?? [])
                .OrderByDescending(d => ReportOrder(d.Revision, d.UpdatedAt, now)).DistinctBy(d => d.Date).OrderBy(d => d.Date).TakeLast(730).ToList() : null;
            var lifetime = tokens.Where(t => t.LifetimeTokens is not null).OrderByDescending(t => ReportOrder(t.LifetimeRevision, t.LifetimeUpdatedAt, now)).FirstOrDefault();
            var combinedTokens = new TokenHistory(days, lifetime?.LifetimeTokens, tokens.Max(t => t.UpdatedAt), lifetime?.LifetimeUpdatedAt, lifetime?.LifetimeRevision);
            var errors = sources.Select(s => s.Entry.Error ?? s.Entry.IntegrityWarning).Where(e => e is not null).Distinct().ToList();
            return new(account.Id, key, combinedTokens, points, ObserveIntervals(intervals),
                sources.SelectMany(s => s.Entry.Observations).Where(p => p.At <= until).Select(p => (long?)p.At).Min(),
                errors.Count > 0 ? string.Join(" ", errors) : null, intervals);
        }
    }
    private static bool MovingFullWindow(UsageObservation? previous, long now, Quota week, string? plan, int? resets)
    {
        var priorWeek = Weekly(previous?.Usage);
        return previous is not null && now > previous.At && now - previous.At <= 600 &&
            priorWeek is { Remaining: 100, ResetsAt: long priorReset } &&
            week is { Remaining: 100, ResetsAt: long current } &&
            priorReset > previous.At && current > now && current > priorReset &&
            Math.Abs((current - priorReset) - (now - previous.At)) <= 5 &&
            (priorWeek.Plan ?? previous.Plan) == (week.Plan ?? plan) && previous.Usage.ResetCount == resets;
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
                bool moving = MovingFullWindow(previous, now, week, account.Plan, usage.ResetCount);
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
            // Before first use the seven-day estimate can slide at each poll.
            // Require that movement immediately before the drop and a new
            // weekly start inside this observed pair. No future sample needed.
            const long week = 7 * 86400;
            bool firstUse = i >= 2 && start == 100 && end < 100 &&
                a.ResetsAt is long estimate && b.ResetsAt is long anchored && anchored > estimate &&
                estimate >= before.At + week - 5 && estimate <= before.At + week + 5 &&
                anchored >= before.At + week && anchored <= after.At + week &&
                MovingFullWindow(points[i - 2], before.At, a, before.Plan, before.Usage.ResetCount);
            if (!sameWindow && !idleFullWindow && !firstUse) continue;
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
        return ObserveIntervals(Intervals(points, since, until));
    }
    private static List<ObservedDay> ObserveIntervals(IEnumerable<ObservedInterval> intervals)
    {
        var result = new Dictionary<(string Date, string? Plan), (double Used, long Seconds)>();
        foreach (var interval in intervals)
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
