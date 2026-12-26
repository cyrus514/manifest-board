#!/bin/bash
# Checks this version on this Mac, builds it, and puts it in place of the Manifest you have. Nothing is replaced unless every check passes.
#
# By hand: scripts/install.sh. The Update button starts it with --app (the Manifest to replace) and --tools (where the app keeps its own
# things). A board that is tried out on another port gives that as well, with --port. Then nothing is printed or copied: how far it is goes into update.json there, which server/update.mjs reads. It goes on when
# the app closes. macOS brings bash 3.2, so nothing newer than that. All of it is read before any of it runs.

STEP=1; STEPS=4; ASKED=""; FINISHED=""; LOCKED=""; CLOSED=""; ASIDE=""; TRYOUT=""
ID="local.manifest.board"

# A text the way JSON wants it.
quoted() {
  printf '%s' "$1" | LC_ALL=C awk 'BEGIN { ORS = ""; print "\"" } NR > 1 { print "\\n" } {
    for (i = 1; i <= length($0); i++) { c = substr($0, i, 1); if (c == "\\" || c == "\"") print "\\" c; else if (c == "\t") print "\\t"; else if (c >= " " && c != "\177") print c }
  } END { print "\"" }'
}
# tell <working|failed|done> <one plain line> [details to copy]. Written whole and then renamed, so the board never reads half of it.
tell() {
  [ -n "$ASKED" ] || return 0
  { printf '{ "state": "%s", "step": %s, "steps": %s, "pid": %s, "at": %s000, "say": ' "$1" "$STEP" "$STEPS" $$ "$(date +%s)"; quoted "$2"; if [ -n "$3" ]; then printf ', "details": '; quoted "$3"; fi; echo ' }'; } > "$TOOLS/update.json.new" && mv -f "$TOOLS/update.json.new" "$TOOLS/update.json"
}
next() { STEP=$1; tell working "$2"; [ -n "$ASKED" ] || echo "$1 of $STEPS  $2"; }

# stop <why> [more, for whoever helps]
stop() {
  local details; FINISHED=1
  details="$({ echo "Manifest install stopped: $1$2"; sw_vers; [ -z "$TOOLED" ] || swiftc --version | head -1; grep -E "error:|warning: unre|^✖|AssertionError|not found|could not" "$LOG" | sort -u | head -60; echo ---; tail -40 "$LOG"; } 2>/dev/null | hide_home)"
  give_back
  if [ -n "$ASKED" ]; then tell failed "$1. Your Manifest is still the one you had." "$details"; exit 1; fi
  echo; echo "$1$2"; echo "Your Manifest is still the one you had."
  printf '%s\n' "$details" | pbcopy && echo "What went wrong is copied. Go back to the chat and press Command and V."
  exit 1
}
hide_home() { LC_ALL=C sed "s|$(printf '%s' "$HOME" | sed 's/[][\.*^$|]/\\&/g')|~|g"; }
ended() {
  if [ -z "$FINISHED" ]; then give_back; tell failed "Updating was interrupted. Your Manifest is still the one you had." "Manifest install was interrupted at step $STEP of $STEPS."; fi
  [ -z "$LOCKED" ] || rm -f "$LOCK"
  [ -z "$TRY" ] || rm -rf "$TRY"
}

# One at a time, from the app or by hand. What is left of one that was cut off does not count: its number belongs to nobody, or to something else.
take_lock() {
  local other
  for _ in 1 2 3; do
    if ( set -C; echo $$ > "$LOCK" ) 2>/dev/null; then LOCKED=1; return 0; fi
    other="$(cat "$LOCK" 2>/dev/null)"; if [ -z "$other" ]; then sleep 1; other="$(cat "$LOCK" 2>/dev/null)"; fi
    if [ -n "$other" ] && kill -0 "$other" 2>/dev/null && ps -ww -o command= -p "$other" 2>/dev/null | grep -q 'install\.sh'; then return 1; fi
    if mv "$LOCK" "$LOCK.$$" 2>/dev/null; then if [ "$(cat "$LOCK.$$")" = "$other" ]; then rm -f "$LOCK.$$"; else mv "$LOCK.$$" "$LOCK"; fi; fi # not one that came just now
  done
  return 1
}

is_ours() { grep -q "<key>CFBundleIdentifier</key><string>$ID</string>" "$1/Contents/Info.plist" 2>/dev/null; }
# those <app|server>: the numbers of the running Manifest, or of the board's server inside it. Not with pgrep, which leaves out whatever
# started this script: from the Update button that is exactly these two.
those() {
  ps -xww -o pid= -o command= | WHAT="$1" A="$APP" B="$OLD" awk '
    function is(app,  main) {
      main = app "/Contents/MacOS/Manifest"; if (ENVIRON["WHAT"] == "app") return $0 == main || index($0, main " ") == 1
      return index($0, "node") && index($0, " " app "/Contents/Resources/board/server/main.mjs")
    }
    { pid = $1; sub(/^ *[0-9]+ +/, ""); if (is(ENVIRON["A"]) || is(ENVIRON["B"])) print pid }'
}
# Asks it to end, which saves the board, and makes it end when it does not.
shut() {
  local pids n=0; pids="$(those "$1")"; [ -n "$pids" ] || return 0
  kill -TERM $pids 2>/dev/null; while [ $n -lt 20 ]; do pids="$(those "$1")"; [ -n "$pids" ] || return 0; sleep 0.5; n=$((n + 1)); done
  kill -KILL $pids 2>/dev/null; sleep 1; [ -z "$(those "$1")" ]
}
# Whether it opened and stays open. The app of a new version can be fine while its board stops at once, so from the app both have to be there.
is_up() {
  local want=app n=0; [ -z "$ASKED" ] || want=server
  while [ $n -lt 60 ]; do if [ -n "$(those $want)" ]; then sleep 5; [ -n "$(those $want)" ]; return; fi; sleep 0.5; n=$((n + 1)); done
  return 1
}
# macOS refuses now and then when the one before has only just ended.
open_app() {
  if [ -n "$TRYOUT" ]; then set -- -n --env "PORT=$TRYOUT" --env "DATA_DIR=$DATA"; else set --; fi # never the person's own board
  open "$@" "$APP" >> "$LOG" 2>&1 || { sleep 2; open "$@" "$APP" >> "$LOG" 2>&1; }
}
# The Manifest from before, when the new one did not get its place.
give_back() {
  if [ -n "$ASIDE" ] && [ -e "$OLD" ]; then shut app; shut server; rm -rf "$APP"; mv "$OLD" "$APP"; fi; ASIDE=""
  if [ -n "$CLOSED" ] && [ -d "$APP" ]; then open_app; fi; CLOSED=""
}

# /usr/bin/swiftc is there on every Mac. Without the tools it opens Apple's window instead of building, so it is not asked itself.
have_tools() {
  local at; at="$(xcode-select -p 2>/dev/null)"
  # The Mac may still point at an Xcode that is gone. Pointing it elsewhere needs a password; for this one run it does not.
  if [ ! -d "$at" ]; then at=/Library/Developer/CommandLineTools; [ -d "$at" ] || return 1; export DEVELOPER_DIR="$at"; fi
  xcrun --find swiftc >/dev/null 2>"$TRY/tools.txt"
}
get_tools() {
  have_tools && return 0
  if grep -qi license "$TRY/tools.txt" 2>/dev/null; then stop "Open Xcode once and agree to its terms, then try again"; fi
  local words="Press Install in Apple's window. Manifest goes on by itself" n=0
  tell working "$words"; [ -n "$ASKED" ] || echo "This Mac needs Apple's developer tools first. $words."
  xcode-select --install >> "$LOG" 2>&1
  while [ $n -lt 360 ]; do # half an hour
    sleep 5; n=$((n + 1)); have_tools && return 0; [ $((n % 12)) != 0 ] || tell working "$words"
  done
  stop "Apple's developer tools did not arrive"
}

has_node() { [ "$(node -p 'Number(process.versions.node.split(".")[0]) >= 22' 2>/dev/null)" = true ]; }
# Into a folder of Manifest's own, from its maker. What is on this Mac already stays as it is.
get_node() {
  has_node && return 0
  PATH="$TOOLS/node/bin:$PATH"; has_node && return 0
  tell working "Getting Node.js, the engine Manifest runs on"; [ -n "$ASKED" ] || echo "Getting Node.js, the engine Manifest runs on"
  /bin/bash scripts/get-node.sh "$TOOLS" 2>> "$LOG" </dev/null | while read -r line; do echo "$line" >> "$TRY/node.txt"; tell working "Getting Node.js. $line"; done
  cat "$TRY/node.txt" >> "$LOG" 2>/dev/null; hash -r
  if ! has_node; then line="$(tail -1 "$TRY/node.txt" 2>/dev/null)"; stop "Manifest needs Node.js. ${line%.}"; fi
}

main() {
  local line given="" file failed="" n=0 all keep part name kept again="" moves=""
  cd "$(dirname "$0")/.." || exit 1
  APP="$HOME/Applications/Manifest.app"; DATA="$HOME/Library/Application Support/Manifest"; TOOLS="$DATA tools"
  while [ $# -gt 1 ]; do case "$1" in --app) ASKED=1; APP="$2" ;; --tools) TOOLS="$2"; DATA="${TOOLS% tools}" ;; --port) TRYOUT="$2" ;; esac; shift 2; done
  [ "$DATA" != "$TOOLS" ] || exit 2
  export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$TOOLS/bin:$TOOLS/node/bin"
  mkdir -p "${APP%/*}" "$TOOLS" || exit 1
  APP="$(cd "${APP%/*}" && pwd -P)/${APP##*/}"; given="$APP"
  # The one from before waits beside the new one until that is open. When only that is left, it can be opened, and this can start from it.
  APP="${APP% old.app}"; APP="${APP%.app}.app"; OLD="${APP%.app} old.app"; LOCK="$TOOLS/installing"

  trap ended EXIT; trap 'exit 1' HUP INT TERM
  if ! take_lock; then FINISHED=1; [ -n "$ASKED" ] || echo "Manifest is already being installed."; exit 3; fi
  TRY="$(mktemp -d)" || exit 1; LOG="$TRY/log.txt"; : > "$LOG"
  if command -v caffeinate >/dev/null 2>&1; then caffeinate -i -w $$ >/dev/null 2>&1 & fi

  tell working "Getting ready"
  for file in "$APP" "$OLD"; do if [ -e "$file" ] && ! is_ours "$file"; then stop "${file##*/} is another app. Move it away first"; fi; done
  [ -w "${APP%/*}" ] || stop "This account may not change the folder that Manifest is in"
  get_tools; TOOLED=1
  get_node

  next 1 "Building a trial copy"
  HAVE="$given" nice -n 10 zsh scripts/make-app.sh "$TRY/app" >> "$LOG" 2>&1 </dev/null || stop "The trial copy could not be built"

  next 2 "Running the tests"
  set -- test/*.test.mjs; all=$#
  for file in "$@"; do n=$((n + 1)); tell working "Running the tests, $n of $all"; nice -n 10 node --test --test-timeout=30000 "$file" >> "$LOG" 2>&1 </dev/null || failed="$failed $file"; done
  # A test that lost a race on a busy Mac gets one more chance on its own.
  for file in $failed; do
    tell working "Running a test once more"; echo "Again: $file" >> "$LOG"
    node --test --test-timeout=120000 "$file" > "$TRY/again.txt" 2>&1 </dev/null || { cat "$TRY/again.txt" >> "$LOG"; stop "A test did not pass" ": $file"; }
  done

  next 3 "Saving a copy of your board"
  if [ -d "$DATA" ]; then
    part="$DATA backup.part"; copy_board() { rm -rf "$part"; cp -R "$DATA" "$part" >> "$LOG" 2>&1; }
    # The board may save itself in the middle of it. Then it is copied once more.
    copy_board || { sleep 1; copy_board; } || { rm -rf "$part"; stop "Your board could not be copied first"; }
    keep="$DATA backup $(date +%Y-%m-%d-%H%M)"; while [ -e "$keep" ]; do sleep 1; keep="$DATA backup $(date +%Y-%m-%d-%H%M%S)"; done
    mv "$part" "$keep" || { rm -rf "$part"; stop "Your board could not be copied first"; }
  fi

  next 4 "Putting it in place"
  if [ -n "$(those app)" ]; then CLOSED=1; fi
  { shut app && shut server; } || stop "Manifest could not be closed"
  ASIDE=1
  if [ -e "$APP" ] && [ "$given" != "$OLD" ]; then rm -rf "$OLD"; mv "$APP" "$OLD" >> "$LOG" 2>&1 || stop "It could not be put in place"; else rm -rf "$APP"; fi
  mv "$TRY/app/Manifest.app" "$APP" >> "$LOG" 2>&1 || { rm -rf "$APP"; stop "It could not be put in place"; }
  # The permission to listen belongs to one exact build. An answer left from the build before would only get in the way, so macOS asks again.
  [ -n "$TRYOUT" ] || for name in Microphone SpeechRecognition; do tccutil reset $name "$ID" >/dev/null 2>&1; done
  # The same for the app that moves windows, but only when it is another one than before: the old switch would look on and do nothing.
  if grep -q "^Manifest Windows is new" "$LOG"; then moves=1; [ -n "$TRYOUT" ] || for name in Accessibility ScreenCapture; do tccutil reset $name local.manifest.windows >/dev/null 2>&1; done; fi
  if ! { open_app && is_up; }; then
    if [ -e "$OLD" ]; then echo "It was put in place, but could not be kept open." >> "$LOG"; CLOSED=1; stop "The new Manifest did not start"; fi
    FINISHED=1; echo; echo "Done. Open Manifest from your Applications folder."; exit 0
  fi

  FINISHED=1; ASIDE=""; CLOSED=""
  if [ -e "$OLD" ] && grep -q "^Manifest Reader is new" "$LOG"; then again=1; fi; [ -e "$OLD" ] || moves=""; rm -rf "$OLD"
  # Copies of the board that this made: the newest five stay. Their names sort by date, and nothing with another name is touched.
  n=0; kept="$(for file in "$DATA backup "*; do [ ! -d "$file" ] || [ -L "$file" ] || printf '%s\n' "${file#"$DATA backup "}"; done | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}([0-9]{2})?$' | sort -r)"
  for name in $kept; do n=$((n + 1)); [ $n -le 5 ] || rm -rf "$DATA backup $name"; done
  if [ -n "$again" ]; then tell 'done' "Manifest is up to date. To read your apps again, press Apps and then Turn on"
  elif [ -n "$moves" ]; then tell 'done' "Manifest is up to date. For apps on the board, press Allow on a card and switch on Manifest Windows"; else tell 'done' "Manifest is up to date"; fi
  [ -n "$ASKED" ] || { echo; echo "Done. Manifest is open."; echo "In Manifest, press Apps and then Turn on, and switch on Manifest Reader. Press Talk and allow the microphone."; }
}
main "$@"; exit $?
