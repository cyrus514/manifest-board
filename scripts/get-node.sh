#!/bin/bash
# Fetches Node.js, which runs the board, from its maker into a folder of Manifest's own, so that <folder>/node/bin/node runs.
# Says how far it is, a line at a time. When it stops early, the last line says why, in a whole sentence: the app shows it.
# What was there stays until the new one has run once.
# It needs only what every Mac has. Usage: get-node.sh <folder>
FROM="https://nodejs.org/dist"
[ -n "$1" ] || { echo "Usage: get-node.sh <folder>"; exit 2; }
MADE=""; [ -d "$1" ] || MADE=1
{ mkdir -p "$1" && cd "$1"; } 2>/dev/null || { echo "Its folder could not be made: $1."; exit 1; }
WORK=".node-$$"; CHILD=""

stop() { echo "$1"; exit 1; }
room() { stop "It could not be saved. Is there 400 MB of free space on this Mac?"; }
# Takes away what an unfinished run left, and puts the Node that was here back if it had just been moved aside.
tidy() { if [ -e "$1/old" ] && [ ! -e node ]; then mv "$1/old" node; fi; rm -rf "$1"; }
leave() {
  trap '' TERM INT HUP PIPE
  if [ -n "$CHILD" ]; then { kill "$CHILD"; wait "$CHILD"; } 2>/dev/null; fi
  tidy "$WORK"
  if [ -n "$MADE" ]; then HERE="$PWD"; cd / && rmdir "$HERE" 2>/dev/null; fi
}
# What takes long runs beside this script: bash hears that it should stop only between two commands, or while it waits for one like that.
run() { "$@" 2>/dev/null & CHILD=$!; wait "$CHILD"; local how=$?; CHILD=""; return $how; }

# fetch <what, below FROM> <file> [words]: with words, it says them and how far it is. An answer that sends it to another place is not followed.
fetch() {
  local all have now last="" how
  : > "$2.head"
  curl -q -f -s --proto =https --connect-timeout 20 --speed-limit 1000 --speed-time 30 --retry 2 -D "$2.head" -o "$2" "$FROM/$1" 2>/dev/null & CHILD=$!
  while kill -0 "$CHILD" 2>/dev/null; do
    if [ -n "$3" ]; then
      all="$(awk 'tolower($1) == "content-length:" { n = $2 } END { print n + 0 }' "$2.head")"; have="$(cat "$2" 2>/dev/null | wc -c)"
      if [ "${all:-0}" -gt 0 ]; then now=$((have * 100 / all)); if [ "$now" != "$last" ] && [ "$now" -le 100 ]; then echo "$3, $now%"; last=$now; fi; fi
    fi
    sleep 0.2
  done
  wait "$CHILD"; how=$?; CHILD=""
  case $how in
    0) ;;
    5|6|7) stop "This Mac could not reach nodejs.org. Check that it is online.";;
    23) room;;
    35|51|58|60|77|83|91) stop "The connection to nodejs.org was not safe, so nothing was fetched. Check the Wi-Fi network, and the date and time of this Mac.";;
    18|28|52|55|56|92) stop "The internet connection broke off.";;
    *) stop "nodejs.org did not send it. Try again in a while.";;
  esac
}

trap leave EXIT
trap 'exit 1' TERM INT HUP PIPE
for LEFT in .node-*; do if [ -d "$LEFT" ] && { [ "$LEFT" = "$WORK" ] || ! kill -0 "${LEFT#.node-}" 2>/dev/null; }; then tidy "$LEFT"; fi; done
mkdir "$WORK" 2>/dev/null || room

echo "Looking for the newest version"
CPU="$(uname -m)"
# A program made for Intel, on a Mac with an Apple chip, is told that the chip is an Intel one.
if [ "$CPU" = x86_64 ] && [ "$(sysctl -in sysctl.proc_translated 2>/dev/null)" = 1 ]; then CPU=arm64; fi
case "$CPU" in arm64) ;; x86_64) CPU=x64;; *) stop "There is no Node.js for this kind of Mac ($CPU).";; esac
fetch index.json "$WORK/index"
# The long-term versions have a name under "lts"; for the others it is false. Not every version is made for every kind of Mac.
awk -v RS='{' -v made="\"osx-$CPU-tar\"" '
  /"lts": *"/ && index($0, made) && match($0, /"version": *"v[0-9]+[.][0-9]+[.][0-9]+"/) {
    v = substr($0, RSTART, RLENGTH); gsub(/[^0-9.]/, "", v); split(v, p, "."); n = (p[1] * 100000 + p[2]) * 100000 + p[3]
    if (p[1] + 0 >= 22 && n > best) { best = n; name = "v" v }
  }
  END { print name }' "$WORK/index" > "$WORK/version"
VERSION="$(cat "$WORK/version")"
[ -n "$VERSION" ] || stop "nodejs.org did not say which version is the newest. Try again in a while."
if [ "$(node/bin/node --version 2>/dev/null)" = "$VERSION" ]; then echo "Node.js is already here"; exit 0; fi

FILE="node-$VERSION-darwin-$CPU.tar.gz"
fetch "$VERSION/SHASUMS256.txt" "$WORK/sums"
SUM="$(awk -v file="$FILE" '$2 == file && length($1) == 64 { print $1; exit }' "$WORK/sums")"
[ -n "$SUM" ] || stop "nodejs.org did not say how to check the download, so nothing was fetched."
echo "Downloading"
fetch "$VERSION/$FILE" "$WORK/node.tar.gz" "Downloading"
echo "Checking it"
run shasum -a 256 "$WORK/node.tar.gz" > "$WORK/sum"
[ "$(awk '{ print $1; exit }' "$WORK/sum")" = "$SUM" ] || stop "What arrived is not what nodejs.org published, so it was thrown away. Try again."
echo "Unpacking it"
mkdir "$WORK/new" && run tar -xzf "$WORK/node.tar.gz" -C "$WORK/new" --strip-components 1 || room
echo "Trying it"
run "$WORK/new/bin/node" --version > "$WORK/said"
[ "$(cat "$WORK/said")" = "$VERSION" ] || stop "Node.js ${VERSION#v} does not run on this Mac."
if [ -e node ] || [ -L node ]; then mv node "$WORK/old" || stop "The Node.js that is here could not be replaced."; fi
mv "$WORK/new" node || stop "Node.js could not be put in its place."
echo "Node.js is ready"
