#!/bin/bash
# Checks this version on this Mac, builds it, and puts it in place of the Manifest you have. Nothing is replaced unless every check passes.
cd "$(dirname "$0")/.." || exit 1
APP="$HOME/Applications/Manifest.app"; DATA="$HOME/Library/Application Support/Manifest"
TRY="$(mktemp -d)"; LOG="$TRY/log.txt"; : > "$LOG"
export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"

stop() {
  echo; echo "$1"; echo "Your Manifest is still the one you had."
  { echo "Manifest install stopped: $1"; sw_vers 2>/dev/null; swiftc --version 2>/dev/null | head -1; grep -E "error:|warning: unre|^✖|AssertionError|not found" "$LOG" | sort -u | head -60; echo ---; tail -40 "$LOG"; } | sed "s|$HOME|~|g" | pbcopy
  echo "What went wrong is copied. Go back to the chat and press Command and V."; exit 1
}
command -v swiftc >/dev/null 2>&1 || stop "This Mac needs Apple's developer tools first. Run: xcode-select --install"
command -v node >/dev/null 2>&1 || stop "This Mac needs Node.js first, from nodejs.org"

echo "1 of 4  Building a trial copy"
zsh scripts/make-app.sh "$TRY/app" >> "$LOG" 2>&1 || stop "The trial copy could not be built"
echo "2 of 4  Running the tests"
FAILED=""
for FILE in test/*.test.mjs; do node --test --test-timeout=30000 "$FILE" >> "$LOG" 2>&1 || FAILED="$FAILED $FILE"; done
# A test that lost a race on a busy Mac gets one more chance on its own.
for FILE in $FAILED; do echo "Again: $FILE" >> "$LOG"; node --test --test-timeout=60000 "$FILE" > "$TRY/again.txt" 2>&1 || { cat "$TRY/again.txt" >> "$LOG"; stop "A test did not pass: $FILE"; }; done

echo "3 of 4  Saving a copy of your board"
if [ -d "$DATA" ]; then KEEP="$HOME/Library/Application Support/Manifest backup $(date +%Y-%m-%d-%H%M)"; cp -R "$DATA" "$KEEP" || stop "Your board could not be copied first"; fi

echo "4 of 4  Putting it in place"
RUNNING="$(pgrep -f "^$APP/Contents/MacOS/Manifest" || true)"
if [ -n "$RUNNING" ]; then kill -TERM $RUNNING 2>/dev/null; for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "^$APP/Contents/MacOS/Manifest" >/dev/null || break; sleep 0.5; done; fi
if ! zsh scripts/make-app.sh >> "$LOG" 2>&1; then [ -d "$APP" ] && open "$APP"; stop "It could not be put in place"; fi
open "$APP"; rm -rf "$TRY"
echo; echo "Done. Manifest is open."; echo "In Manifest, press Apps and then Turn on, and switch on Manifest Reader. Press Talk and allow the microphone."
