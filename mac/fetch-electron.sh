#!/bin/sh
# For a Mac with no Node.js: fetch the Electron that `daybreak install` would (same version, same checksum check) using
# only what macOS ships, so the installer can then run on Electron's own Node. The release checksum is shared with the
# Node installer and also applies to the local archive cache.
set -e; cd "$(dirname "$0")/.."; DIR="browser/electron"; [ -d "$DIR/Electron.app" ] && [ -f "$DIR/LICENSES.chromium.html" ] && exit 0 # the app and its licences
V="$(sed -n 's/^export const ELECTRON = "\(.*\)";.*/\1/p' src/install.mjs)"; [ -n "$V" ] || { echo "cannot read the Electron version from src/install.mjs" >&2; exit 1; }
[ "$(uname -m)" = arm64 ] && A=arm64 || A=x64; N="electron-v$V-darwin-$A.zip"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
read -r WANT ASSET <<EOF
$(awk -v n="$N" '$2==n && $1 ~ /^[0-9a-f]+$/ && length($1)==64 && $3 ~ /^[0-9]+$/ {print $1, $3; exit}' src/electron-distribution.txt)
EOF
[ -n "$WANT" ] && [ -n "$ASSET" ] || { echo "missing official release metadata for $N" >&2; exit 1; }
sum() { shasum -a 256 "$1" | awk '{print $1}'; }
ZIP=""
for F in "$HOME"/Library/Caches/electron/*/"$N"; do [ -f "$F" ] && [ "$(sum "$F")" = "$WANT" ] && { ZIP="$F"; echo "Electron $V: already on this Mac, checksum verified"; break; }; done
for URL in ${ELECTRON_MIRROR:+"${ELECTRON_MIRROR%/}/v$V/$N"} "https://github.com/electron/electron/releases/download/v$V/$N" "https://api.github.com/repos/electron/electron/releases/assets/$ASSET"; do
  if [ -z "$ZIP" ]; then
    HOST="${URL#*://}"; HOST="${HOST%%/*}"
    echo "Electron $V: downloading from $HOST…"
    curl -fL --proto '=https' --proto-redir '=https' --connect-timeout 15 --progress-bar --speed-limit 200000 --speed-time 20 -H 'Accept: application/octet-stream' -o "$T/$N" "$URL" || continue
    [ "$(sum "$T/$N")" = "$WANT" ] || { echo "checksum mismatch from $HOST" >&2; continue; }
    ZIP="$T/$N"
  fi
  mkdir -p "$DIR/.unpack"; ditto -x -k "$ZIP" "$DIR/.unpack"; rm -rf "$DIR/Electron.app"; mv "$DIR/.unpack/Electron.app" "$DIR/Electron.app"
  mv "$DIR/.unpack/LICENSE" "$DIR/.unpack/LICENSES.chromium.html" "$DIR/"; rm -rf "$DIR/.unpack"; exit 0
done
echo "could not fetch Electron $V (check the network, or set ELECTRON_MIRROR)" >&2; exit 1
