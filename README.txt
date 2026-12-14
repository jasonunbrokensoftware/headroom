HEADROOM — NATIVE .NET + VUE

Currently supports Codex/ChatGPT accounts.

Run Headroom.exe on Windows or Headroom on Linux. It opens the Vue dashboard in
its own desktop window.
Click "Sign in to another account" to open sign-in directly. Add any number of
accounts. Labels come automatically from your email and selected workspace;
there are no custom names. For a different ChatGPT account, copy its sign-in
link into the appropriate browser profile or private window. Cancelled new
sign-ins remove their empty cards. Remove is available on each account card.

The header combines the app name, navigation, actions, and window controls on
one surface. Drag its blank areas to move the window; use its minimize,
maximize/restore, and close buttons. Drag an edge or corner to resize. The
Windows native title bar and border are hidden. Windows 11 handles outer corner
clipping; maximized and snapped windows follow the system's square corners.

The color-theme button offers Ember (copper and sand), Orchard (olive and citrus),
Lagoon (sea glass and coral), Rosewood (rose and brass), Classic (the original
slate, periwinkle, and mint), and Graphite (neutral black, gray, and silver).
All six are dark
themes with coordinated surfaces, controls, and chart colors. Your selection is
saved automatically in settings.json beside the EXE and applied before the first
page paint on the next launch. Ember is the default.
Only the interface icon follows the selected theme. The EXE, native window/taskbar,
and system tray always use the neutral Graphite icon. Existing launch shortcuts
targeting this EXE are updated to Graphite on startup, preserving their arguments
and position. Icon assets are embedded and cached under data/icons; no extra files
are needed for distribution. Theme changes do not update any OS icons or redraw
the native window. The app does not pin/unpin itself or restart Explorer.

About Headroom is available in the interface footer and the system tray's
right-click menu. It shows the running app's version and build identifier,
Copyright (c) 2026 Jason Carr, and the full MIT license (available offline).
Source-code, license, and third-party notice links open in your default browser.
Choosing About from the tray restores the window and opens the same dialog.

The executable is compiled with .NET 10 Native AOT for Windows or Linux x64. It embeds
the Vue production library and all UI assets. Photino.NET hosts the interface
using WebView2 on Windows and WebKitGTK on Linux. Windows builds statically link
Photino and the WebView2 loader: distribute Headroom.exe alone, with no DLLs
alongside it or extracted at startup. The Microsoft Edge WebView2 runtime
must be installed. Python, Node.js, a separate
.NET runtime, a launcher script, and an internet CDN are not required to run it.
The official Codex CLI must be installed; it manages sign-in and usage reads.

Usage refreshes every minute, with up to four account checks at once. Unknown
values remain unknown. Countdown expiry is not treated as confirmation that
an allowance has reset. Stale data is marked. Earned-reset counts and available
expiration details are displayed; the app does not redeem resets or start model
conversations.

The overview estimates capacity in Pro 100 weekly allowance equivalents.
Plus, Pro 100, Pro 200, and Pro 500 are weighted at 0.1, 1, 2, and 5 respectively,
using published November 8, 2026 plan ratios. An account with 50% left contributes
half its plan weight. Verified full resets add up to one plan allowance each.
For example, 47% and 6% left on two Pro 100 accounts plus three full resets
represent 0.53 current allowances + up to 3 banked = up to 3.53 allowances.
These are capacity equivalents, not calendar weeks, tokens, tasks, or hours.
Use existing allowance before redeeming a reset; redeem before its expiry.
Short windows and weekly limits apply to the same usage and are never added
together. Scheduled future renewals and separate model quotas are not added.
Purchased credits are displayed separately. Unknown plans, stale readings,
expired resets, and resets with unverified scope are excluded and explained.
Missing readings remain unavailable, not zero. Duplicate account/workspace
profiles count once using the freshest reading. Details, source dates, and a
per-account breakdown are under "How this estimate works". See
docs/usage-capacity.txt in the source repository for research and assumptions.

The Overview pairs available capacity with estimated runway and lists accounts
in aligned rows. Search appears for larger account lists; per-account menus
hold activity and removal actions. Activity contains the detailed forecast,
scenario controls, and usage graphs. Account colors stay consistent across
filters. Reset expiration dates and calculation explanations are expandable.
The custom frame suppresses the Windows title bar and native border while
retaining native move, resize, snap, and drag-to-restore behavior.
Startup shows animated placeholders until
each account's first reading arrives. Connection failures, signed-out accounts,
and a genuinely empty account list have different states. Reduced-motion system
preferences disable loading animations.

PORTABLE STORAGE

Headroom.exe creates settings.json and a data folder beside itself, independent
of the working directory or shortcut's Start in location. Accounts, their Codex
configuration and sign-ins, webview profile, icon cache, and monitoring state
stay under data. Move or copy the EXE together with settings.json and data.
Each account uses an isolated Codex home with file-based auth.json credentials.
Treat the data folder as private: these files contain your sign-in tokens.
Existing Windows keyring/encrypted-age sign-ins migrate to local files on the
first refresh at their original location; the old Windows entries are left
untouched. Reopen this updated build before moving an existing installation.
Once migrated, account sign-ins no longer depend on their absolute folder path
or Windows Credential Manager. Linux builds use the same file storage.
Removing an account
signs out only its dashboard connection. It does not change your main Codex
login. The dashboard listens only on 127.0.0.1 and protects API calls with a
random session token. Login credentials never go through the Vue frontend.

On Windows, closing the desktop window hides Headroom in the system tray;
account-wide monitoring continues every minute without an open dashboard.
Click the tray icon to reopen it. Right-click for Open, Refresh all accounts,
Start with Windows, and Quit Headroom. Quit fully stops monitoring. The tray
icon is restored if Explorer restarts. If the tray cannot be created, closing
the window exits normally so the app cannot become inaccessible.
Start with Windows is optional and initially off. Its preference is kept in
settings.json beside the EXE; enabling it registers this EXE in Windows' per-user
startup list with --background. Launch Headroom from its new location after
moving it to update that registration. Linux offers Start at login through an
XDG autostart entry and an optional AppIndicator tray; see docs/linux.md.
Neither platform introduces WinForms or WPF dependencies.
Running the EXE again brings the existing desktop window forward. Account
sign-in deliberately opens in your usual browser; the dashboard stays in its
own window. The Copy link option works with separate browser profiles.

BUILD

From the repository root, with .NET 10 SDK and the Windows C++ build tools:
  dotnet publish src/Headroom/Headroom.csproj -c Release -r win-x64 -o artifacts/single-exe

No JavaScript build step is required. Vue 3.5.24 is vendored in wwwroot/vue.js;
its MIT license is included in src/Headroom/VUE-LICENSE.txt. All frontend files are
embedded into the executable at publish time. Server JSON uses source-generated
serialization for AOT compatibility. Photino.NET 4.0.16 / Photino.Native 4.0.22
provide the desktop shell. No WinForms or WPF dependency.
The Windows publish automatically builds the pinned C++ sources in native/
with the installed Visual Studio C++ toolset. Build-Native.ps1 is a development
build helper, not an app launcher. PDB and staticwebassets diagnostic files in
publish output are not needed for distribution. Run node tests/single-exe.mjs
to verify system-only native DLL imports and run the EXE alone in a clean folder.

LINUX

The same Vue UI and backend are validated on Fedora 45 x64, with isolated X11
and Wayland desktop tests. Publish on Linux with the .NET 10 SDK, Native AOT
prerequisites, and GTK/WebKit development packages installed:
  dotnet publish src/Headroom/Headroom.csproj -c Release -r linux-x64 -o artifacts/linux-native

Distribute the native Headroom executable alone; Photino is statically linked.
GTK 3, WebKitGTK 4.1, libnotify, and X11 are system runtime dependencies, along
with xdg-open for sign-in and the installed Codex CLI. No desktop credential
store is required for portable profiles. Run Headroom --install-desktop from
its permanent location to add an application-menu launcher and apply the saved
startup preference. AppIndicator-capable desktops support the tray; without a
tray, closing quits normally and a background launch opens a visible window.
See docs/linux.md for build dependencies, portable Windows account transfer,
and isolated native desktop tests. Other distributions and ARM64 are untested;
Native AOT builds must target the OS and glibc version where they will run.

DIAGNOSTICS

The GitHub release also offers a Linux x86-64 Flatpak. Its installed files are
read-only, so settings and data live in
~/.var/app/io.github.jasonunbrokensoftware.Headroom/data/headroom/ instead.
The Flatpak uses the host's installed Codex CLI and includes its tray libraries.
See docs/flatpak.md for installation, permissions, account import, and builds.
Standalone builds continue storing everything beside their executable.

  Headroom.exe --self-test
  Headroom.exe --self-test --integration-test
  Headroom.exe --headless --data-dir <separate-test-directory>

Self-tests cover quota parsing, unknown/zero values, multiple quota buckets,
authoritative reset counts, calculated account/workspace names, migration of
existing profiles, and persistence of more than three accounts.
The optional integration test checks the installed Codex sign-in handshake and
cancellation, including cleanup of new profiles, without signing into an
account or sending model prompts.

Existing account IDs and isolated sign-ins are preserved. Old custom names
are ignored; email and workspace metadata populate on the next refresh.
If a workspace name is not reported, personal plans show Personal; other
accounts show their workspace ID when available or Workspace unavailable.

Validation uses Windows and Linux Native AOT publishing, Vue template checks,
isolated backend tests, and headless desktop checks. No desktop automation
or screen capture is used. Compositor-specific title-bar gestures still benefit
from manual testing on the target Linux desktop.

The Codex CLI and Windows WebView2 runtime must still be available on the target
machine. Codex is discovered beside Headroom.exe, in tools/codex.exe, on PATH,
or in its normal installation folder. To override discovery, set codexPath in
settings.json to an absolute path or a path relative to Headroom.exe, for example:
  {"codexPath":"tools/codex.exe"}
The default {"codexPath":null} enables automatic discovery. No registry setting,
user-profile configuration file, or environment variable is needed by Headroom.
Diagnostic --data-dir paths are also relative to the executable unless absolute.

HISTORY AND RUNWAY

Daily token activity is downloaded from the official Codex account/usage/read
endpoint for each signed-in account, on startup and at most every 15 minutes.
It covers the account's service-reported usage across machines, not local chat
logs. Available dates are merged into data/history; repeated downloads replace
that date's value rather than adding it. Missing dates are not invented zeroes.
Up to 730 reported dates are retained per account/workspace. Service data can lag.

Headroom also records account-wide allowance and reset balances locally. Changes
are sampled at most once per minute; unchanged readings are saved every five
minutes. The portable append log retains 90 days. This captures activity on
other computers while this Headroom instance is running and connected. It cannot
reconstruct every past allowance change while it was stopped. Graphs preserve
gaps and can show 7, 30, or 90 days, all accounts or a selected account, and either
remaining weekly percentage or banked resets. Graphs never count duplicate
account/workspace profiles twice. Histories contain usage statistics, not chats.

The runway estimate uses weighted allowance declines over jointly monitored
intervals across selected accounts, including idle time. It requires six hours
of shared coverage, preferring the recent seven days and retaining up to 30 days
when recent coverage is insufficient. Resets do not erase this history. Gaps
longer than ten minutes and ambiguous refill/plan transitions remain unknown.
Without shared coverage, separately sampled account/current-window averages are
explicitly labeled extrapolations. Token counts are not converted to allowances.
Demand suppressed by exhausted accounts cannot be measured.

Use next and the 30-day forecast share one strategy. It compares scheduled
refills, verified resets, displaced refill dates, and the balance discarded by
partial redemption. Eligible partial resets can be useful before expiration.
Reset eligibility follows the covered allowance below-80-percent rule; a new
period is modeled from first use. Unconfirmed initial full-window clocks are
labeled conditional. Every reset-inventory subset is compared for up to eight
known resets across at most twelve accounts; larger inventories use an explicitly
limited search. Lookahead explores later switches and redemptions as well as the first action.
This is a best-found strategy, not a guaranteed global optimum. Search limits
are disclosed. Calculations run off the UI thread and obsolete results are
discarded; failed history or disconnection cannot leave a trusted old forecast.
Short-window future consumption, credits, and future earned resets are excluded.
The faster-use comparison is a scenario, not a statistical confidence interval.
See docs/usage-priority.txt and docs/logic-audit-resolution-1.2.6.md. The release
gate is node tests/logic-gate.mjs --full and must pass before deployment.
It includes headless browser checks. Set HEADROOM_PLAYWRIGHT_PATH to the
Playwright package directory and HEADROOM_BROWSER to the Chromium or Edge
executable if needed. A run without --full checks a development subset.

Credential migration uses .NET cryptography and Bouncy Castle 2.6.2 for scrypt;
its license is preserved in src/Headroom/BouncyCastle-LICENSE.txt and embedded
in the EXE. The migration never prints tokens or changes the main Codex login.
For the isolated Windows migration/relocation test, set HEADROOM_TEST_CODEX to
the installed Codex executable and run node tests/portable.mjs. It creates and
cleans up a disposable fake credential and never sends a model request.

REPOSITORY AND CHECKS

The public repository is https://github.com/jasonunbrokensoftware/headroom.
Application source is under src/Headroom. Account data, credentials, local
configuration, tests' data, and compiled artifacts are excluded from Git.
Headroom's original code and artwork use the MIT license in LICENSE.
Third-party components retain the licenses listed in THIRD_PARTY_NOTICES.md.

After publishing, run from the repository root:
  artifacts/single-exe/Headroom.exe --self-test --integration-test
  node tests/ui.mjs
  node tests/totals.mjs
  node tests/history.mjs
  node tests/backend.mjs
  node tests/single-exe.mjs
  node tests/appearance.mjs

Optional headless layout/loading checks (requires Playwright for development):
  node tests/layout.mjs
HEADROOM_PLAYWRIGHT_PATH can point to an existing Playwright package directory;
HEADROOM_BROWSER can select an installed Chromium/Edge executable. These tests
use isolated fake accounts and no desktop window or screen capture.

The JavaScript checks need a current Node.js version for development only.
For development updates, fully Quit Headroom from its tray menu, then use:
  tools/Update-Portable.ps1 -SourceExe <published-EXE> -InstallDirectory <app-folder> -BackupDirectory <backup-folder>
This helper is not an app launcher. It preserves the installed EXE's file identity,
backs up its bytes as .exe.bak, verifies the replacement, and never touches settings
or account data. It refuses a locked EXE. Do not rename a running installed EXE into
an archive: Windows may follow that file through its shortcuts and open a separate,
empty portable data folder. Run tests/update.ps1 to check this update procedure.
HEADROOM_TEST_EXE can point the backend test at another Headroom executable.
The delivered Windows app and saved account data are in the Headroom output
folder. Move that app/data folder together with the EXE after the first refresh
has migrated any older sign-ins. New accounts are portable from their first login.

ICON

Headroom's original vector mark is wwwroot/headroom.svg. The Windows ICO
contains 16, 20, 24, 32, 40, 48, 64, 96, 128, and 256-pixel images, including a
pixel-aligned 16px mark. A 512px PNG is included for the Linux window icon.
The EXE, native window/taskbar, title bar, and webview favicon share this mark.
The EXE, native window/taskbar, and tray use Graphite permanently. Only the
interface icons use the selected theme. Classic uses the original icon artwork.
The icon files are embedded; native window icons are cached under data/icons.
Regenerate the artwork on Windows with tools/Build-Icon.ps1 (development only).
