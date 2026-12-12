using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using Headroom;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;

internal static class Program
{
    internal static bool ShouldActivateExisting(string[] args) => !args.Contains("--background") &&
        !args.Contains("--headless") && !args.Contains("--no-browser");

    [STAThread]
    public static int Main(string[] args)
    {
        if (args.Contains("--install-desktop") && OperatingSystem.IsLinux())
        {
            try { LinuxAutostart.InstallLauncher(); return 0; }
            catch (Exception ex) { Console.Error.WriteLine("Could not install launcher: " + ex.Message); return 1; }
        }
        if (args.Contains("--self-test")) return SelfTests.RunAsync(args.Contains("--integration-test")).GetAwaiter().GetResult();
        bool headless = args.Contains("--headless") || args.Contains("--no-browser");
        using var stop = new CancellationTokenSource();
        var ready = new TaskCompletionSource<DesktopStart?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var desktop = new DesktopWindow();
        var backend = Task.Run(() => RunAsync(args, ready, desktop, stop.Token));
        _ = backend.ContinueWith(result =>
        {
            if (result.IsFaulted) ready.TrySetException(result.Exception!.GetBaseException());
            else ready.TrySetResult(null);
            desktop.RequestClose();
        }, TaskScheduler.Default);
        try
        {
            var startup = ready.Task.GetAwaiter().GetResult();
            if (startup is not null && !headless) desktop.Run(startup, stop.Cancel);
            return backend.GetAwaiter().GetResult();
        }
        finally
        {
            stop.Cancel();
            try { backend.GetAwaiter().GetResult(); } catch { }
        }
    }

    private static async Task<int> RunAsync(string[] args, TaskCompletionSource<DesktopStart?> ready,
        DesktopWindow desktop, CancellationToken shutdown)
    {
string? Option(string name) { int i = Array.IndexOf(args, name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : null; }
string data = PortableStorage.DataDirectory(Option("--data-dir"));
_ = PortableStorage.Settings();
Directory.CreateDirectory(data);
if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(data, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
string instancePath = Path.Combine(data, "instance.json");
FileStream instanceLock;
try { instanceLock = new(Path.Combine(data, "instance.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
catch (IOException)
{
    if (ShouldActivateExisting(args))
    {
        try
        {
            var saved = JsonSerializer.Deserialize(File.ReadAllText(instancePath), AppJson.Default.InstanceInfo);
            if (saved is not null)
            {
                var url = new Uri(saved.Url);
                using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
                client.DefaultRequestHeaders.Add("X-Session", url.Fragment.TrimStart('#'));
                await client.PostAsync(new Uri(url, "/api/window/activate"), null);
            }
        }
        catch { }
    }
    return 0;
}
using var heldLock = instanceLock;
await using var accounts = new AccountManager(data);
var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { Args = [], ContentRootPath = AppContext.BaseDirectory });
builder.Logging.ClearProviders();
builder.WebHost.UseUrls("http://127.0.0.1:0");
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.TypeInfoResolverChain.Insert(0, AppJson.Default));
var app = builder.Build();
string token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
string origin = "";
app.Use(async (context, next) =>
{
    context.Response.Headers.CacheControl = "no-store";
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";
    context.Response.Headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'";
    if (context.Request.Host.Value != new Uri(origin).Authority ||
        (context.Request.Headers.Origin.Count > 0 && context.Request.Headers.Origin != origin))
    { context.Response.StatusCode = 403; return; }
    if (context.Request.Path.StartsWithSegments("/api") && context.Request.Headers["X-Session"] != token)
    { context.Response.StatusCode = 401; return; }
    try { await next(context); }
    catch (Exception ex)
    {
        context.Response.StatusCode = ex is KeyNotFoundException ? 404 : 400;
        await context.Response.WriteAsJsonAsync(new Message(ex.Message), AppJson.Default.Message);
    }
});
foreach (var (route, resource, type) in new[] {
    ("/", "index.html", "text/html; charset=utf-8"), ("/app.js", "app.js", "text/javascript; charset=utf-8"),
    ("/style.css", "style.css", "text/css; charset=utf-8"), ("/vue.js", "vue.js", "text/javascript; charset=utf-8"),
    ("/headroom.svg", "headroom.svg", "image/svg+xml"),
    ("/appearance.js", "appearance.js", "text/javascript; charset=utf-8"),
    ("/startup.js", "startup.js", "text/javascript; charset=utf-8"),
    ("/usage-totals.js", "usage-totals.js", "text/javascript; charset=utf-8"),
    ("/usage-history.js", "usage-history.js", "text/javascript; charset=utf-8"),
    ("/usage-priority.js", "usage-priority.js", "text/javascript; charset=utf-8"),
    ("/usage-strategy.js", "usage-strategy.js", "text/javascript; charset=utf-8"),
    ("/usage-search.js", "usage-search.js", "text/javascript; charset=utf-8"),
    ("/usage-beam.js", "usage-beam.js", "text/javascript; charset=utf-8"),
    ("/forecast-client.js", "forecast-client.js", "text/javascript; charset=utf-8"),
    ("/forecast-worker.js", "forecast-worker.js", "text/javascript; charset=utf-8") })
{
    using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("web/" + resource)
        ?? throw new InvalidOperationException("Missing embedded UI: " + resource);
    using var buffer = new MemoryStream(); stream.CopyTo(buffer);
    byte[] bytes = buffer.ToArray();
    if (route == "/")
    {
        string html = System.Text.Encoding.UTF8.GetString(bytes);
        // Render the portable preference before the first paint; loopback ports
        // change between launches, so browser-local storage is not authoritative.
        app.MapGet(route, () =>
        {
            string theme = Appearance.Normalize(PortableStorage.Settings().Theme);
            return Results.Content(html.Replace("<html lang=\"en\">", "<html lang=\"en\" data-theme=\"" + theme + "\">")
                .Replace("/headroom.svg", "/headroom-" + theme + ".svg"), type);
        });
    }
    else app.MapGet(route, () => Results.Bytes(bytes, type));
}
app.MapGet("/headroom-{theme}.svg", (string theme) =>
{
    if (!Appearance.IsTheme(theme)) return Results.NotFound();
    using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("web/headroom-" + theme + ".svg")
        ?? throw new InvalidOperationException("Missing themed Headroom icon.");
    using var buffer = new MemoryStream(); stream.CopyTo(buffer);
    return Results.Bytes(buffer.ToArray(), "image/svg+xml");
});
app.MapGet("/api/about", () => Results.Json(AppAbout.Info, AppJson.Default.AboutView));
app.MapPost("/api/about/open/{destination}", (string destination) =>
{
    Browser.Open(AppAbout.Link(destination));
    return Results.NoContent();
});
app.MapGet("/api/appearance", () => Results.Json(new AppearancePreferences(Appearance.Normalize(PortableStorage.Settings().Theme)), AppJson.Default.AppearancePreferences));
app.MapPost("/api/appearance", (AppearancePreferences input) =>
{
    if (!Appearance.IsTheme(input.Theme)) throw new ArgumentException("Choose a supported color theme.");
    // Theme changes affect the web interface only. Native icons stay Graphite.
    var settings = PortableStorage.UpdateSettings(current => current with { Theme = input.Theme });
    return Results.Json(new AppearancePreferences(settings.Theme), AppJson.Default.AppearancePreferences);
});
app.MapGet("/api/accounts", () =>
{
    return Results.Json(accounts.Snapshot(), AppJson.Default.DashboardView);
});
app.MapPost("/api/accounts/login", async (LoginInput input) => Results.Json(await accounts.AddAndLoginAsync(input.DeviceCode), AppJson.Default.LoginInfo));
app.MapGet("/api/history", () => Results.Json(accounts.History(), AppJson.Default.HistoryView));
app.MapDelete("/api/accounts/{id}", async (string id) => { await accounts.RemoveAsync(id); return Results.NoContent(); });
app.MapPost("/api/accounts/{id}/refresh", async (string id) => { await accounts.RefreshAsync(id); return Results.NoContent(); });
app.MapPost("/api/refresh", async () => { await accounts.RefreshAllAsync(); return Results.NoContent(); });
app.MapPost("/api/accounts/{id}/login", async (string id, LoginInput input) => Results.Json(await accounts.LoginAsync(id, input.DeviceCode), AppJson.Default.LoginInfo));
app.MapPost("/api/login/cancel", async () => { await accounts.CancelLoginAsync(); return Results.NoContent(); });
app.MapPost("/api/login/open", () =>
{
    var pending = accounts.Snapshot().Login ?? throw new InvalidOperationException("No sign-in is pending.");
    Browser.Open(pending.Url);
    return Results.NoContent();
});
app.MapPost("/api/window/activate", () => { desktop.Activate(); return Results.NoContent(); });
// Opt-in test hooks run only in an isolated virtual display, never by default.
if (args.Contains("--desktop-test") && OperatingSystem.IsLinux())
{
    app.MapGet("/api/window/test-state", () => desktop.TestState().ToString());
    app.MapPost("/api/window/test-action/{command:int}", (int command) => { desktop.TestAction(command); return Results.NoContent(); });
}
app.MapPost("/api/quit", () =>
{
    _ = Task.Run(async () => { await Task.Delay(250); app.Lifetime.StopApplication(); });
    return Results.NoContent();
});
await app.StartAsync();
origin = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
string launchUrl = origin + "/#" + token;
File.WriteAllText(instancePath, JsonSerializer.Serialize(new InstanceInfo(launchUrl), AppJson.Default.InstanceInfo));
ready.TrySetResult(new DesktopStart(launchUrl, data, accounts.RefreshAllAsync, args.Contains("--background")));
using var closeWindow = app.Lifetime.ApplicationStopping.Register(desktop.RequestClose);
using var stopping = new CancellationTokenSource();
var refreshLoop = Task.Run(async () =>
{
    try
    {
        while (!stopping.IsCancellationRequested)
        {
            await accounts.RefreshAllAsync(); // Continue account-wide monitoring while the window is hidden.
            await Task.Delay(TimeSpan.FromSeconds(60), stopping.Token);
        }
    }
    catch (OperationCanceledException) { }
});
try { await app.WaitForShutdownAsync(shutdown); }
finally
{
    stopping.Cancel();
    try { await refreshLoop.WaitAsync(TimeSpan.FromSeconds(35)); } catch { }
    File.Delete(instancePath);
}
return 0;
    }
}

internal static class Browser
{
    public static void Open(string url)
    {
        if (OperatingSystem.IsWindows()) Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        else
        {
            var start = new ProcessStartInfo(OperatingSystem.IsMacOS() ? "open" : "xdg-open") { UseShellExecute = false };
            start.ArgumentList.Add(url); Process.Start(start);
        }
    }
}
