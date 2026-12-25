#!/bin/zsh
# Double-click to open the board. Keep this window open while you use it; close it to stop.
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-4848}"
TOOLS="${DATA_DIR:-$HOME/Library/Application Support/Manifest} tools"
fits() { [ "$(node --version 2>/dev/null | sed 's/^v//; s/[.].*//')" -ge 22 ] 2>/dev/null; }
for dir in "" "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin "$TOOLS/node/bin"; do
  if [ -n "$dir" ] && [ -x "$dir/node" ]; then PATH="$dir:$PATH"; fi
  fits && break
done
if ! fits; then
  echo "Manifest needs one more thing: Node.js, which your board runs on. It is free, from its makers at nodejs.org, about 60 MB."
  read -r "?Press Return to get it, or close this window."
  /bin/bash scripts/get-node.sh "$TOOLS" || { read -r "?Press Return to close."; exit 1; }
  PATH="$TOOLS/node/bin:$PATH"
fi
if curl -s -o /dev/null "http://localhost:$PORT/api/state"; then
  echo "Manifest is already running. Opening it."
  open "http://localhost:$PORT"; exit 0
fi
( for _ in {1..60}; do curl -s -o /dev/null "http://localhost:$PORT/api/state" && { open "http://localhost:$PORT"; break; }; sleep 0.25; done ) &
exec env PORT="$PORT" node server/main.mjs
