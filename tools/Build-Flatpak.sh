#!/usr/bin/env bash
# Packages the published ELF; the app and desktop launcher execute native binaries.
set -euo pipefail
project=$(cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project"
id=io.github.jasonunbrokensoftware.Headroom
version=$(sed -n 's/.*<Version>\([^<]*\)<\/Version>.*/\1/p' src/Headroom/Headroom.csproj)
binary=${1:-"$project/artifacts/linux-native/Headroom"}
sources=${HEADROOM_FLATPAK_SOURCES:?Set HEADROOM_FLATPAK_SOURCES to the matching tray-library source package directory}
sources=$(realpath "$sources")
test -x "$binary"
mkdir -p artifacts/flatpak
build=$(mktemp -d "$project/artifacts/flatpak/build.XXXXXX")
repo="$project/artifacts/flatpak/repo"
flatpak build-init --arch=x86_64 "$build" "$id" org.gnome.Sdk org.gnome.Platform 51
install -Dm755 "$binary" "$build/files/bin/Headroom"
install -Dm644 "packaging/flatpak/$id.desktop" "$build/files/share/applications/$id.desktop"
install -Dm644 "packaging/flatpak/$id.metainfo.xml" "$build/files/share/metainfo/$id.metainfo.xml"
install -Dm644 src/Headroom/Assets/headroom-graphite.png "$build/files/share/icons/hicolor/512x512/apps/$id.png"
install -Dm644 LICENSE "$build/files/share/licenses/headroom/LICENSE"
install -Dm644 THIRD_PARTY_NOTICES.md "$build/files/share/licenses/headroom/THIRD_PARTY_NOTICES.md"
install -Dm644 native/photino/LICENSE "$build/files/share/licenses/headroom/Photino-LICENSE"
install -Dm644 src/Headroom/VUE-LICENSE.txt "$build/files/share/licenses/headroom/Vue-LICENSE"
install -Dm644 src/Headroom/BouncyCastle-LICENSE.txt "$build/files/share/licenses/headroom/BouncyCastle-LICENSE"
# GNOME supplies GTK/WebKit. Bundle only the optional tray libraries, along with
# matching distribution sources and notices. Both library families are supported
# by the native loader; Ubuntu's Ayatana version has two additional dependencies.
if [[ -f /usr/lib64/libappindicator3.so.1 ]] && command -v rpm >/dev/null; then
  for library in libappindicator3.so.1 libdbusmenu-gtk3.so.4 libdbusmenu-glib.so.4; do
    location="/usr/lib64/$library"
    test -f "$location"
    source_rpm=$(rpm -qf "$location" --qf '%{SOURCERPM}')
    test -f "$sources/$source_rpm"
    install -Dm755 "$(readlink -f "$location")" "$build/files/lib/$library"
    install -Dm644 "$sources/$source_rpm" "$build/files/share/headroom/sources/$source_rpm"
  done
  for license in /usr/share/doc/libappindicator-gtk3/COPYING* /usr/share/licenses/libdbusmenu/COPYING*; do
    component=$(basename "$(dirname "$license")")
    install -Dm644 "$license" "$build/files/share/licenses/$component/$(basename "$license")"
  done
elif command -v dpkg-query >/dev/null; then
  library_root="/usr/lib/$(dpkg-architecture -qDEB_HOST_MULTIARCH)"
  for library in libayatana-appindicator3.so.1 libayatana-indicator3.so.7 libayatana-ido3-0.4.so.0 libdbusmenu-gtk3.so.4 libdbusmenu-glib.so.4; do
    location=$(readlink -f "$library_root/$library")
    owner=$(dpkg-query -S "$location")
    package=${owner%%: /*}
    read -r source_name source_version <<< "$(dpkg-query -W -f='${source:Package} ${source:Version}' "$package")"
    matching_dsc=""
    for dsc in "$sources/"*.dsc; do
      [[ -f "$dsc" ]] || continue
      if grep -Fxq "Source: $source_name" "$dsc" && grep -Fxq "Version: $source_version" "$dsc"; then matching_dsc=$dsc; break; fi
    done
    if [[ -z "$matching_dsc" ]]; then echo "Missing source package: $source_name=$source_version" >&2; exit 1; fi
    # Require every referenced archive and its SHA256 before distributing binaries.
    checksums=$(awk '/^Checksums-Sha256:$/ {reading=1; next} reading && /^ / {print $1 "  " $3; next} reading {exit}' "$matching_dsc")
    [[ -n "$checksums" ]]
    while read -r hash archive; do
      [[ "$archive" != */* && "$archive" != .* ]]
      (cd "$sources" && printf '%s  %s\n' "$hash" "$archive" | sha256sum --check --status)
      install -Dm644 "$sources/$archive" "$build/files/share/headroom/sources/$archive"
    done <<< "$checksums"
    install -Dm644 "$matching_dsc" "$build/files/share/headroom/sources/$(basename "$matching_dsc")"
    install -Dm755 "$location" "$build/files/lib/$library"
    install -Dm644 "/usr/share/doc/${package%%:*}/copyright" "$build/files/share/licenses/${package%%:*}/copyright"
  done
  # Debian copyright files can refer to these standard full license texts.
  for license in /usr/share/common-licenses/GPL-* /usr/share/common-licenses/LGPL-*; do
    install -Dm644 "$license" "$build/files/share/licenses/common/$(basename "$license")"
  done
else
  echo 'Tray library packaging currently supports Fedora and Debian/Ubuntu hosts.' >&2
  exit 1
fi
flatpak build-finish --command=Headroom --share=network --share=ipc \
    --socket=wayland --socket=fallback-x11 --device=dri \
    --env=WEBKIT_DISABLE_DMABUF_RENDERER=1 \
    --talk-name=org.freedesktop.Flatpak --talk-name=org.kde.StatusNotifierWatcher "$build"
# Use a fixed reserve for this disposable build repo, rather than reserving
# three percent of a potentially very large filesystem for a small package.
if [[ ! -f "$repo/config" ]]; then ostree --repo="$repo" init --mode=archive-z2; fi
ostree --repo="$repo" config set core.min-free-space-percent 0
ostree --repo="$repo" config set core.min-free-space-size 1GB
flatpak build-export --arch=x86_64 "$repo" "$build" stable
bundle="$project/artifacts/Headroom-$version-x86_64.flatpak"
flatpak build-bundle --arch=x86_64 --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
    "$repo" "$bundle" "$id" stable
sha256sum "$bundle"
