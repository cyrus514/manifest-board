#!/bin/zsh
# Builds Manifest.app with the board inside it, and puts it in ~/Applications (or the folder given).
# HAVE is the Manifest that this one will replace, when that is somewhere else: its reader is kept.
set -e
cd "$(dirname "$0")/.."
command -v swiftc >/dev/null 2>&1 || { echo "This needs Apple's developer tools. Run: xcode-select --install"; exit 1; }
WHERE="${1:-$HOME/Applications}"; APP="$WHERE/Manifest.app"; ID="local.manifest.board"
is_ours() { grep -q "<key>CFBundleIdentifier</key><string>$ID</string>" "$1/Contents/Info.plist" 2>/dev/null; }
if [ -e "$APP" ] && ! is_ours "$APP"; then echo "$APP is another app. Move it away first."; exit 1; fi

BUILD="$(mktemp -d)"; trap 'rm -rf "$BUILD"' EXIT
NEW="$BUILD/Manifest.app"; mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources/board"

# For this Mac's own processor, also when this runs translated, and for every macOS from 14 on: without a target the app would open only on
# the macOS it was built with. If that does not work here, an app for this Mac alone is better than none.
ARCH="$(uname -m)"; if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then ARCH=arm64; fi
with_swiftc() {
  MADE_FOR=14.0; if swiftc -O -swift-version 5 -target "$ARCH-apple-macosx14.0" "$@"; then return 0; fi
  MADE_FOR="$(sw_vers -productVersion | cut -d. -f1).0"; echo "It could not be built for macOS 14, so this one needs macOS $MADE_FOR."
  swiftc -O -swift-version 5 "$@"
}
# With more than one file, Swift runs loose lines only from a file called main.swift.
cp app/Manifest.swift "$BUILD/main.swift"
with_swiftc -o "$NEW/Contents/MacOS/Manifest" "$BUILD/main.swift" app/Voice.swift app/Second.swift app/Apps.swift app/Neighbours.swift
cp app/Manifest.icns "$NEW/Contents/Resources/"
cp -R server web docs bin package.json "$NEW/Contents/Resources/board/"
mkdir "$NEW/Contents/Resources/board/scripts"; cp scripts/get-node.sh "$NEW/Contents/Resources/board/scripts/"

# Where this version came from, so that the app can notice a newer one. Only when this folder is a clone itself, not when it lies inside another.
quoted() { printf '%s' "$1" | LC_ALL=C tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }
if COMMIT="$(git rev-parse --verify -q HEAD 2>/dev/null)" && [ -z "$(git rev-parse --show-prefix)" ]; then
  # A name or a password in the address stays out of the app. "git@" is no person: such an address does not work without it.
  FROM="$(git config --get remote.origin.url | sed -E -e 's|^(https?://)[^/]*@|\1|' -e 's|^(https?://[^?#]*)[?#].*|\1|' -e '/^(ssh:\/\/)?git@/!s|^(ssh://)?[^/@:]+(:[^/@]*)?@|\1|')"
  BRANCH="$(git symbolic-ref -q --short HEAD || true)"
  CHANGED=false; if [ -n "$(git status --porcelain -- app bin docs scripts server web package.json)" ]; then CHANGED=true; fi
  printf '{ "commit": "%s", "branch": "%s", "from": "%s", "of": %s000, "at": %s000, "changed": %s }\n' "$COMMIT" "$(quoted "$BRANCH")" "$(quoted "$FROM")" "$(git log -1 --format=%ct)" "$(date +%s)" $CHANGED > "$NEW/Contents/Resources/board/made.json"
fi

cat > "$NEW/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$ID</string>
<key>CFBundleName</key><string>Manifest</string>
<key>CFBundleExecutable</key><string>Manifest</string>
<key>CFBundleIconFile</key><string>Manifest</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$(sed -n 's/.*"version": "\(.*\)".*/\1/p' package.json)</string>
<key>CFBundleVersion</key><string>$(date +%Y%m%d%H%M)</string>
<key>LSMinimumSystemVersion</key><string>$MADE_FOR</string>
<key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSMicrophoneUsageDescription</key><string>So that you can tell the board what to do by talking. The microphone is on only while the board shows that it listens.</string>
<key>NSSpeechRecognitionUsageDescription</key><string>So that what you say to the board becomes words. Manifest does this on this Mac: your voice is not sent away unless you choose that yourself.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
# The small apps that need a permission: one reads other apps' windows, one moves them. macOS ties the person's permission to this exact file, so the
# one they already have is kept as it is, and it is only built again when its own code changes.
mkdir -p "$NEW/Contents/Helpers"
small_app() { # <name> <its code, without .swift or .plist>
  local SMALL="$NEW/Contents/Helpers/$1.app" MADE OLD; MADE="$(cat "$2.swift" "$2.plist" | shasum -a 256 | cut -d' ' -f1)"; FRESH=1
  for OLD in "${HAVE:-$APP}/Contents/Helpers/$1.app" "$APP/Contents/Helpers/$1.app" "$HOME/Applications/Manifest.app/Contents/Helpers/$1.app"; do
    if [ "$(cat "$OLD/Contents/Resources/made-from" 2>/dev/null)" = "$MADE" ] && codesign --verify "$OLD" 2>/dev/null; then ditto "$OLD" "$SMALL"; FRESH=0; return 0; fi
  done
  mkdir -p "$SMALL/Contents/MacOS" "$SMALL/Contents/Resources"
  with_swiftc -o "$SMALL/Contents/MacOS/$1" "$2.swift"
  cp "$2.plist" "$SMALL/Contents/Info.plist"; cp app/Manifest.icns "$SMALL/Contents/Resources/"; echo "$MADE" > "$SMALL/Contents/Resources/made-from"
  codesign --force --sign - "$SMALL"
}
small_app "Manifest Reader" app/Reader
if [ $FRESH = 1 ]; then echo "Manifest Reader is new. If you let it read your apps before, macOS asks once more."; fi
small_app "Manifest Windows" app/Windows; MOVER=$FRESH
if [ $MOVER = 1 ]; then echo "Manifest Windows is new. To have apps on the board, macOS asks once more."; fi # scripts/install.sh looks for this line
# The program for the second look at what was said. It is small: what it needs comes only when the person asks for it (server/ear.mjs).
cc -O2 -Wall -target "$ARCH-apple-macosx$MADE_FOR" -o "$NEW/Contents/Helpers/Manifest Ear" app/Ear.c
codesign --force --sign - "$NEW/Contents/Helpers/Manifest Ear"
codesign --force --sign - "$NEW"
# Boards used to be kept beside the code. The app keeps them in the usual place; the old copy stays where it is.
KEEP="$HOME/Library/Application Support/Manifest"
if [ ! -e "$KEEP/board.json" ] && [ -e data/board.json ]; then mkdir -p "$KEEP"; cp -R data/ "$KEEP/"; echo "Copied your board to $KEEP"; fi
mkdir -p "$WHERE"; if [ -e "$APP" ]; then mv "$APP" "$BUILD/before.app"; fi
if ! mv "$NEW" "$APP"; then
  rm -rf "$APP"; if [ -e "$BUILD/before.app" ]; then mv "$BUILD/before.app" "$APP"; fi
  echo "The new one could not be put in $WHERE. What was there is there again."; exit 1
fi
# The permission to listen belongs to one exact build. An answer left from the build before would only get in the way, so macOS asks again.
if [ "$WHERE" = "$HOME/Applications" ]; then for WHAT in Microphone SpeechRecognition; do tccutil reset $WHAT "$ID" >/dev/null 2>&1 || true; done; fi
# The same for the app that moves windows, when it is a new one: an old answer looks switched on in System Settings and does nothing.
if [ "$WHERE" = "$HOME/Applications" ] && [ $MOVER = 1 ]; then for WHAT in Accessibility ScreenCapture; do tccutil reset $WHAT local.manifest.windows >/dev/null 2>&1 || true; done; fi
echo "Built $APP"
pgrep -qf "$APP/Contents/MacOS/Manifest" && echo "Quit and reopen Manifest to use the new version." || true
