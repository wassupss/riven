#!/usr/bin/env bash
# Build and launch the Tauri flavour of riven (dev).
#   tauri/run.sh                 everything
#   tauri/run.sh --no-renderer   skip the renderer build (preload and shell only)
#   RIVEN_TAURI_BUILD_ONLY=1 tauri/run.sh   build, print the executable, do not launch
#
# Node only builds (tauri/build.mjs: the renderer and the preload). The app
# itself is the Rust binary; it never starts Node.
#
# Test launches (agents, scripts) add RIVEN_TAURI_BACKGROUND=1: the app then
# never takes focus or comes in front of the user's work (Accessory app,
# windows ordered behind everything). Not set here: normal dev use is in front.
#
# The binary runs from a minimal dev .app (src-tauri/target/debug/riven-tauri.app):
# notifications (UNUserNotificationCenter) need a bundle with an identifier and
# an icon, or they wear Script Editor's and a click can't come back. The
# wrapper holds only Info.plist, the binary and the icon. A dev build reads the
# page from out-tauri/renderer on disk (tauri.conf.json devUrl, see
# src-tauri/src/page.rs), so a renderer rebuild needs no Rust rebuild.
# RIVEN_TAURI_NO_APP=1 runs the bare binary. Its bundle id is riven-tauri, not
# tauri.conf.json's (see dev_app below).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
node tauri/build.mjs "$@"
(cd src-tauri && cargo build)
# Cargo's target dir is not always src-tauri/target (a shared target can be set
# for the checkout or its worktrees), so ask cargo where the binary landed.
TD=$(cd src-tauri && cargo metadata --no-deps --format-version 1 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).target_directory))')

bin="$TD/debug/riven-tauri"
if [ "$(uname)" != Darwin ] || [ "${RIVEN_TAURI_NO_APP:-}" = 1 ]; then
  [ "${RIVEN_TAURI_BUILD_ONLY:-}" = 1 ] && { echo "$bin"; exit 0; }
  exec "$bin"
fi

dev_app() {
  local app="$TD/debug/riven-tauri.app"
  local stage="$TD/debug/.dev-app/riven-tauri.app"
  local conf=src-tauri/tauri.conf.json
  local id name version
  # The bundle id is also where WebKit keeps the page's data (localStorage:
  # chat logs, pipelines, agent groups, ...): ~/Library/WebKit/<bundle id>.
  # The bare binary had no id, so WebKit used its name, riven-tauri; keeping
  # that id keeps the dev data where it was, and keeps dev apart from the
  # packaged app (tauri.conf.json's identifier). RIVEN_TAURI_DEV_ID overrides.
  id=${RIVEN_TAURI_DEV_ID:-riven-tauri}
  # dev.riven.app is the released app's id: run as it, the app opens the real
  # Electron data folder and keychain item (src-tauri/src/services/paths.rs).
  if [ "$id" = dev.riven.app ]; then
    echo "run.sh: refusing the release bundle id for a dev build" >&2
    return 1
  fi
  name=$(node -p "require('./$conf').productName") || return 1
  version=$(node -p "require('./$conf').version") || return 1
  rm -rf "$stage"
  mkdir -p "$stage/Contents/MacOS" "$stage/Contents/Resources" || return 1
  # A clone (APFS), not a symlink: the bundle is found from the executable's path.
  cp -c "$bin" "$stage/Contents/MacOS/riven-tauri" 2>/dev/null || cp "$bin" "$stage/Contents/MacOS/riven-tauri" || return 1
  cp build/icon.icns "$stage/Contents/Resources/icon.icns" || return 1
  cat >"$stage/Contents/Info.plist" <<PLIST || return 1
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>riven-tauri</string>
  <key>CFBundleIdentifier</key><string>$id</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundleDisplayName</key><string>$name</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>10.15</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
</dict>
</plist>
PLIST
  # Ad-hoc signature over the whole bundle, so its identity is the bundle id
  # (the linker's own signature names the bare binary and binds no Info.plist).
  codesign --force --sign - "$stage" >/dev/null 2>&1 || echo "run.sh: ad-hoc signing the dev app failed (continuing)" >&2
  # Swap in by rename: a running copy keeps its (unlinked) files.
  rm -rf "$app" && mv "$stage" "$app" || return 1
  rmdir "$(dirname "$stage")" 2>/dev/null || true
  # Tell Launch Services about it now, so the notification icon is ours from the first one.
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app" >/dev/null 2>&1 || true
  echo "$app/Contents/MacOS/riven-tauri"
}

if exe=$(dev_app); then
  [ "${RIVEN_TAURI_BUILD_ONLY:-}" = 1 ] && { echo "$exe"; exit 0; }
  exec "$exe"
fi
echo "run.sh: could not build the dev .app; running the bare binary (notifications fall back to osascript)" >&2
exec "$bin"
