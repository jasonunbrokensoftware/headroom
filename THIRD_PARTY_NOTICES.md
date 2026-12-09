# Third-party notices

The root MIT license applies to Headroom's original code and artwork. It does not replace the licenses of third-party components.

| Component | License and notice |
| --- | --- |
| Vue 3.5.24 | MIT; [included license](src/Headroom/VUE-LICENSE.txt). The production library is vendored in `src/Headroom/wwwroot/vue.js`. |
| Photino.Native 4.0.22 | Apache-2.0; [included license](native/photino/LICENSE) and [pinned source and modification details](native/README.txt). |
| WinToast, bundled with Photino | MIT; copyright and license notices are retained in [wintoastlib.h](native/photino/Dependencies/wintoastlib.h) and [wintoastlib.cpp](native/photino/Dependencies/wintoastlib.cpp). |
| JSON for Modern C++, bundled with Photino | MIT; copyright and license notices are retained in [json.hpp](native/photino/json.hpp). |
| Bouncy Castle 2.6.2 | MIT; [included license](src/Headroom/BouncyCastle-LICENSE.txt). |

Additional build dependencies, including Photino.NET, Microsoft WebView2, Windows Implementation Library, and .NET, are restored from their packages and remain subject to their respective license terms. Package versions are pinned in [Headroom.csproj](src/Headroom/Headroom.csproj).

The Linux Flatpak additionally includes unmodified distribution tray libraries: libappindicator3 and libdbusmenu on Fedora, or Ayatana AppIndicator/Indicator/IDO and libdbusmenu on Ubuntu. Their original package notices and full GPL/LGPL license texts are installed under `/app/share/licenses/`. Exact corresponding source packages (including distribution build instructions and patches) are under `/app/share/headroom/sources/`: source RPMs for Fedora, or `.dsc` files and their archives for Ubuntu. The [packaging helper](tools/Build-Flatpak.sh) verifies source versions match the installed binary packages and checks the Debian source-archive SHA256 hashes. GTK, WebKit, and other GNOME libraries are supplied separately by the Flatpak runtime.
