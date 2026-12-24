#!/bin/zsh
# Double-click to open the board. Keep this window open while you use it; close it to stop.
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-4848}"
if ! command -v node >/dev/null 2>&1; then
  for dir in /opt/homebrew/bin /usr/local/bin "$HOME/.local/bin"; do [ -x "$dir/node" ] && PATH="$dir:$PATH"; done
fi
command -v node >/dev/null 2>&1 || { echo "Manifest needs Node.js 22 or newer: https://nodejs.org"; read -r "?Press Return to close."; exit 1; }
if curl -s -o /dev/null "http://localhost:$PORT/api/state"; then
  echo "Manifest is already running. Opening it."
  open "http://localhost:$PORT"; exit 0
fi
( for _ in {1..60}; do curl -s -o /dev/null "http://localhost:$PORT/api/state" && { open "http://localhost:$PORT"; break; }; sleep 0.25; done ) &
exec env PORT="$PORT" node server/main.mjs
