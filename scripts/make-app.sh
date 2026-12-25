#!/bin/zsh
# Builds Manifest.app with the board inside it, and puts it in ~/Applications (or the folder given).
set -e
cd "$(dirname "$0")/.."
command -v swiftc >/dev/null 2>&1 || { echo "This needs Apple's developer tools. Run: xcode-select --install"; exit 1; }
WHERE="${1:-$HOME/Applications}"; APP="$WHERE/Manifest.app"; ID="local.manifest.board"
if [ -e "$APP" ] && [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist" 2>/dev/null)" != "$ID" ]; then echo "$APP is another app. Move it away first."; exit 1; fi

BUILD="$(mktemp -d)"; trap 'rm -rf "$BUILD"' EXIT
NEW="$BUILD/Manifest.app"; mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources/board"
# With more than one file, Swift runs loose lines only from a file called main.swift.
cp app/Manifest.swift "$BUILD/main.swift"
swiftc -O -swift-version 5 -o "$NEW/Contents/MacOS/Manifest" "$BUILD/main.swift" app/Voice.swift
cp app/Manifest.icns "$NEW/Contents/Resources/"
cp -R server web docs bin package.json "$NEW/Contents/Resources/board/"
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
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSMicrophoneUsageDescription</key><string>So that you can tell the board what to do by talking. The microphone is on only while the board shows that it listens.</string>
<key>NSSpeechRecognitionUsageDescription</key><string>So that what you say to the board becomes words. Manifest does this on this Mac: your voice is not sent away unless you choose that yourself.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
# The small app that reads other apps' windows. macOS ties the person's permission to this exact file, so the one they
# already have is kept as it is, and it is only built again when its own code changes.
READER="$NEW/Contents/Helpers/Manifest Reader.app"; mkdir -p "$NEW/Contents/Helpers"
MADE="$(cat app/Reader.swift app/Reader.plist | shasum -a 256 | cut -d' ' -f1)"; FRESH=1
for OLD in "$APP/Contents/Helpers/Manifest Reader.app" "$HOME/Applications/Manifest.app/Contents/Helpers/Manifest Reader.app"; do
  if [ "$(cat "$OLD/Contents/Resources/made-from" 2>/dev/null)" = "$MADE" ] && codesign --verify "$OLD" 2>/dev/null; then ditto "$OLD" "$READER"; FRESH=0; break; fi
done
if [ $FRESH = 1 ]; then
  mkdir -p "$READER/Contents/MacOS" "$READER/Contents/Resources"
  swiftc -O -swift-version 5 -o "$READER/Contents/MacOS/Manifest Reader" app/Reader.swift
  cp app/Reader.plist "$READER/Contents/Info.plist"; cp app/Manifest.icns "$READER/Contents/Resources/"; echo "$MADE" > "$READER/Contents/Resources/made-from"
  codesign --force --sign - "$READER" 2>/dev/null
  echo "Manifest Reader is new. If you let it read your apps before, macOS asks once more."
fi
codesign --force --sign - "$NEW" 2>/dev/null
# Boards used to be kept beside the code. The app keeps them in the usual place; the old copy stays where it is.
KEEP="$HOME/Library/Application Support/Manifest"
if [ ! -e "$KEEP/board.json" ] && [ -e data/board.json ]; then mkdir -p "$KEEP"; cp -R data/ "$KEEP/"; echo "Copied your board to $KEEP"; fi
mkdir -p "$WHERE"; rm -rf "$APP"; mv "$NEW" "$APP"
# The permission to listen belongs to one exact build. An answer left from the build before would only get in the way, so macOS asks again.
if [ "$WHERE" = "$HOME/Applications" ]; then for WHAT in Microphone SpeechRecognition; do tccutil reset $WHAT "$ID" >/dev/null 2>&1 || true; done; fi
echo "Built $APP"
pgrep -qf "$APP/Contents/MacOS/Manifest" && echo "Quit and reopen Manifest to use the new version." || true
