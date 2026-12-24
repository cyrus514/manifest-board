#!/bin/zsh
# Builds Manifest.app with the board inside it, and puts it in ~/Applications (or the folder given).
set -e
cd "$(dirname "$0")/.."
command -v swiftc >/dev/null 2>&1 || { echo "This needs Apple's developer tools. Run: xcode-select --install"; exit 1; }
WHERE="${1:-$HOME/Applications}"; APP="$WHERE/Manifest.app"; ID="local.manifest.board"
if [ -e "$APP" ] && [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist" 2>/dev/null)" != "$ID" ]; then echo "$APP is another app. Move it away first."; exit 1; fi

BUILD="$(mktemp -d)"; trap 'rm -rf "$BUILD"' EXIT
NEW="$BUILD/Manifest.app"; mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources/board"
swiftc -O -swift-version 5 -o "$NEW/Contents/MacOS/Manifest" app/Manifest.swift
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
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --sign - "$NEW" 2>/dev/null
# Boards used to be kept beside the code. The app keeps them in the usual place; the old copy stays where it is.
KEEP="$HOME/Library/Application Support/Manifest"
if [ ! -e "$KEEP/board.json" ] && [ -e data/board.json ]; then mkdir -p "$KEEP"; cp -R data/ "$KEEP/"; echo "Copied your board to $KEEP"; fi
mkdir -p "$WHERE"; rm -rf "$APP"; mv "$NEW" "$APP"
echo "Built $APP"
pgrep -qf "$APP/Contents/MacOS/Manifest" && echo "Quit and reopen Manifest to use the new version." || true
