# Headroom

Headroom is a portable desktop dashboard for monitoring usage, reset times, and earned resets across any number of ChatGPT/Codex accounts. It uses a Vue interface in a native desktop window, backed by C# and .NET Native AOT.

Windows x64 and Linux x64 builds share the same backend and Vue interface. Linux builds are validated on Fedora 45 and Ubuntu 24.04 in WSL 2, with isolated X11 and Wayland desktop tests. Other Linux distributions have not yet been validated.

Download the Windows EXE or Linux Flatpak from [GitHub Releases](https://github.com/jasonunbrokensoftware/headroom/releases/latest). Version 1.2.11 includes both platforms. See the [Flatpak guide](docs/flatpak.md) for installation, Codex requirements, and importing portable data.

## Features

- Multiple accounts identified by email and workspace, with usage refreshed every minute.
- Remaining allowances, reset countdowns, and earned-reset expiration dates.
- Plan-weighted capacity totals, including verified banked resets, with an account-by-account explanation.
- Service-reported daily token activity and locally recorded account-wide allowance history, including usage from other machines.
- Estimated usage runway using recent consumption, scheduled refills, and existing resets. Early estimates are labeled, and learned history survives account resets and app restarts.
- Six dark color themes, an integrated custom header, loading indicators, and responsive charts.
- The interface icon follows the theme; the EXE, taskbar, and tray keep the neutral Graphite icon.
- Tray monitoring and optional startup at login on Windows and Linux desktops with tray support.
- **Use next:** shares the forecast's scheduling strategy, comparing usable balances, expiring banked resets, and automatic refills displaced by redemption. Preserves free refills when that produces a better projected runway. See the [recommendation method](docs/usage-priority.txt).
- **Fast mode guidance** checks whether an hour of Fast on the recommended account still leaves seven days covered with a 20% demand buffer, without banked resets. It uses [OpenAI’s Fast multipliers](https://learn.chatgpt.com/docs/pricing?codex-pricing-speed=fast) for supported ChatGPT and Codex models. Headroom cannot detect or change your model or speed.
- About Headroom in the interface footer and tray menu, with version/build details, the MIT license, and GitHub source links.
- One native executable per platform, with settings and account data stored beside it.

Headroom reads account status through the installed Codex CLI. It does not send model prompts or redeem resets. It is an independent project, not an official OpenAI application.

## Build and run on Windows

Install the .NET 10 SDK, Visual Studio C++ build tools with the Desktop development with C++ workload, the Microsoft Edge WebView2 Runtime, and the official Codex CLI.

From the repository root:

```powershell
dotnet publish src/Headroom/Headroom.csproj -c Release -r win-x64 -o artifacts/single-exe
```

Run `artifacts/single-exe/Headroom.exe`, then choose **Sign in to another account**. Sign-in opens in your browser; the dashboard runs in its own desktop window. Use a different browser profile or private window when needed.

The Windows EXE embeds the frontend and statically links the desktop shell and WebView2 loader. No accompanying DLLs, Python, Node.js, or separate .NET runtime are needed to run it. The installed WebView2 Runtime and Codex CLI remain required. Node.js is only used for development checks.

Closing the window hides Headroom in the tray and keeps monitoring active. Use **Quit Headroom** in the tray menu to exit.

Normal launches reveal the window after the interface has painted. **Start with Windows** launches with `--background`: only the tray icon appears, with no window or taskbar button. Opening Headroom from the tray reveals the prepared interface. A background launch also leaves an already-running window alone.

## Build and run on Linux

Build on Linux x64 with the .NET 10 SDK, Clang, a C++ compiler, and the development packages for GTK 3, WebKitGTK 4.1, libnotify, X11, and zlib. See the [Linux guide](docs/linux.md) for dependencies and desktop tests.

```sh
dotnet publish src/Headroom/Headroom.csproj -c Release -r linux-x64 -o artifacts/linux-native
```

Copy `artifacts/linux-native/Headroom` to a writable folder, then run it. Only this executable is needed from the publish output. GTK 3, WebKitGTK 4.1, libnotify, X11 libraries, `xdg-open`, and the Codex CLI must be available on the machine. No separate .NET runtime or Photino sidecar is required.

Run `./Headroom --install-desktop` from its permanent location to add **Headroom** to your application menu. The launcher directly executes the native binary. The tray menu offers **Start at login**, **About Headroom**, and **Quit Headroom**. Without a supported tray, the window stays accessible and closing it quits the app.

## Portable data and history

Standalone builds create `settings.json` and `data/` beside the executable. Move them together to preserve accounts, settings, and history. The Flatpak uses `~/.var/app/io.github.jasonunbrokensoftware.Headroom/data/headroom/` instead, because its installed executable is read-only. Windows portable accounts can be copied to Linux with the Linux executable; clear a Windows-specific `codexPath` to use Linux discovery. **The data folder contains sign-in credentials and must remain private.** Runtime data and configuration are excluded from Git. Copies keep independent monitoring histories; they do not synchronize Headroom's local files.

Service-reported daily token history is downloaded when available. Allowance and reset histories are recorded while Headroom runs, using account-wide balances rather than activity from just this machine. Gaps remain unknown. Forecasts use allowance consumption, not a conversion from tokens to subscription capacity.

Capacity totals and forecasts are estimates. Plan ratios, separate limits, reset expiry, and periods when exhausted accounts could not work affect their usefulness. See [usage calculations](docs/usage-capacity.txt) and the [detailed guide](README.txt) for assumptions, storage behavior, Linux build notes, and diagnostics.

## Development checks

Run `node tests/reference/comparison.mjs` to compare scheduling, Use next and Fast mode with independent calculations. Both the development and release checks include it. The [correctness criteria](docs/scheduler-correctness.md) explain how the tests distinguish invalid actions, shorter forecasts and last-minute timing tradeoffs.

Before building a release, run the independent logic gate with modern Node.js, the .NET 10 SDK and Playwright. Set `HEADROOM_PLAYWRIGHT_PATH` to the Playwright package directory. Set `HEADROOM_BROWSER` to a Chromium or Edge executable if Playwright's Chromium is unavailable.

```sh
node tests/logic-gate.mjs --full
```

The full gate runs the reference searches, production history fixtures, forecast and recommendation checks, and headless UI tests. Omitting `--full` runs a development subset. See the [regression baseline](docs/logic-regression-baseline.md) for the saved schedules and their acceptance criteria, and the [1.2.11 audit resolution](docs/logic-audit-resolution-1.2.11.md) for the previous four findings. Forecast calculations run in a cancellable worker so the interface remains responsive. After publishing locally, run:

```powershell
node tests/ui.mjs
node tests/totals.mjs
node tests/history.mjs
node tests/strategy.mjs
node tests/priority.mjs
node tests/backend.mjs
node tests/single-exe.mjs
```

Optional layout checks require Playwright and a Chromium-based browser:

```powershell
node tests/layout.mjs
```

`HEADROOM_PLAYWRIGHT_PATH` can point to an existing Playwright package directory; `HEADROOM_BROWSER` can select an installed Chromium or Edge executable. These checks use isolated fixtures and a headless browser.

## License

Headroom's original code and artwork are available under the [MIT License](LICENSE). Third-party components retain their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md).
