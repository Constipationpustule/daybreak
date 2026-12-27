#!/bin/sh
# Builds DayBreak.app from Electron: its own name and icon, a focus guard, and a launcher.
#   build.sh                 a self-contained app: the code is copied inside it and runs on the app's own Electron
#                            (as Node), so it needs neither Node.js nor this folder afterwards. Signed to run on this Mac.
#   build.sh --dev           the app runs the code in this folder, reloading it as you edit
#   build.sh --dmg <file>    also pack the app into a disk image to drag into Applications (a designed window if
#                            dmgbuild is installed: pip install dmgbuild)
#   build.sh --sign [id]     sign for other Macs: Developer ID, hardened runtime, secure timestamp. Without an id, the
#                            first "Developer ID Application" certificate in the keychain. "--sign -" signs ad hoc with
#                            the hardened runtime, to try the release build on this Mac without a certificate.
#   build.sh --notarize      with --sign and --dmg: send the disk image to Apple, wait, and staple the ticket to it and
#                            to the app. Uses the keychain profile DAYBREAK_NOTARY_PROFILE (default daybreak-notary),
#                            made once with: xcrun notarytool store-credentials daybreak-notary
#   build.sh --check         say what a signed, notarized build still needs, and stop
# DAYBREAK_APP says where to build (default /Applications/DayBreak.app); DAYBREAK_BUNDLE_ID the app's id.
# Needs Electron.app unpacked into browser/electron/ (`daybreak install` does that). Run again any time to rebuild.
set -e; FROM="$PWD"; cd "$(dirname "$0")"; ROOT="$(cd .. && pwd)"; DEV=""; DMG=""; SIGN=""; NOTARIZE=""; CHECK=""
while [ $# -gt 0 ]; do case "$1" in
  --dev) DEV=1 ;; --dmg) DMG="$2"; shift ;; --notarize) NOTARIZE=1 ;; --check) CHECK=1 ;;
  --sign) SIGN=auto; case "$2" in ""|--*) ;; *) SIGN="$2"; shift ;; esac ;;
  *) echo "unknown option: $1" >&2; exit 2 ;; esac; shift; done
case "$DMG" in ""|/*) ;; *) DMG="$FROM/$DMG" ;; esac # a relative path is relative to where the command was run
APP="${DAYBREAK_APP:-/Applications/DayBreak.app}"; SRC="$ROOT/browser/electron/Electron.app"
BUNDLE_ID="${DAYBREAK_BUNDLE_ID:-local.daybreak.browser}"; PROFILE="${DAYBREAK_NOTARY_PROFILE:-daybreak-notary}"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/shell/package.json")"

# ---- what signing and notarizing need ---------------------------------------------------------------------------
developer_id() { security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1; }
has_profile() { xcrun notarytool history --keychain-profile "$PROFILE" >/dev/null 2>&1; }
if [ -n "$CHECK" ]; then
  ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }; no() { printf '  \033[31m✗\033[0m %s\n      %s\n' "$1" "$2"; }
  echo "A signed, notarized build of DayBreak needs:"
  if xcode-select -p >/dev/null 2>&1; then ok "Xcode command line tools"; else no "Xcode command line tools" "xcode-select --install"; fi
  ID="$(developer_id)"; if [ -n "$ID" ]; then ok "$ID"; else no "a Developer ID Application certificate" "Xcode → Settings → Accounts → Manage Certificates → + → Developer ID Application (needs the Apple Developer Program)"; fi
  if has_profile; then ok "notary credentials (keychain profile $PROFILE)"; else no "notary credentials (keychain profile $PROFILE)" "xcrun notarytool store-credentials $PROFILE   (Apple ID, team id and an app-specific password from account.apple.com)"; fi
  DB="${DMGBUILD:-$(command -v dmgbuild || true)}"; if [ -n "$DB" ]; then ok "dmgbuild, for the designed disk image"; else no "dmgbuild (optional: the designed disk image window)" "pip install dmgbuild"; fi
  [ -d "$SRC" ] && ok "Electron in browser/electron/" || no "Electron in browser/electron/" "./daybreak install, or sh mac/fetch-electron.sh"
  exit 0
fi
if [ "$SIGN" = auto ]; then SIGN="$(developer_id)"; [ -n "$SIGN" ] || { echo "no Developer ID Application certificate in the keychain (sh mac/build.sh --check says how to get one)" >&2; exit 1; }; fi
if [ -n "$NOTARIZE" ]; then
  [ -n "$SIGN" ] && [ "$SIGN" != "-" ] || { echo "--notarize needs --sign with a Developer ID certificate" >&2; exit 1; }
  [ -n "$DMG" ] || { echo "--notarize needs --dmg <file>" >&2; exit 1; }
  has_profile || { echo "no notary credentials in the keychain profile $PROFILE (run: xcrun notarytool store-credentials $PROFILE)" >&2; exit 1; }
fi

[ -d "$SRC" ] || { echo "put Electron.app in browser/electron/ first"; exit 1; }
# Electron's licence and Chromium's (with its third-party components) must travel with the app.
for f in LICENSE LICENSES.chromium.html; do [ -f "$(dirname "$SRC")/$f" ] || { echo "browser/electron/$f is missing: run sh mac/fetch-electron.sh again" >&2; exit 1; }; done
# The focus guard, the launcher and the starter that makes the browser answer for itself to macOS's privacy questions
# need the Xcode command line tools; without them the browser works without the guard, with a shell script as its
# launcher (which cannot be notarized), and asks for camera access on behalf of whatever started it.
TOOLS=""; if xcode-select -p >/dev/null 2>&1; then TOOLS=1
  xcrun clang -arch "$(uname -m)" -mmacosx-version-min=12.0 -fobjc-arc -O2 -Wall -dynamiclib -framework AppKit nofocus.m -o nofocus.dylib
  xcrun clang -arch "$(uname -m)" -mmacosx-version-min=12.0 -O2 -Wall launcher.c -o launcher
  xcrun clang -arch "$(uname -m)" -mmacosx-version-min=12.0 -O2 -Wall disclaim.c -o disclaim
else echo "no Xcode command line tools (xcode-select --install): building without the focus guard" >&2; fi
[ -z "$SIGN" ] || [ -n "$TOOLS" ] || { echo "signing for other Macs needs the Xcode command line tools" >&2; exit 1; }
if [ ! -f AppIcon.icns ] || [ icon.png -nt AppIcon.icns ]; then
  T="$(mktemp -d)"; S="$T/AppIcon.iconset"; mkdir "$S"
  for n in 16 32 128 256 512; do sips -z $n $n icon.png --out "$S/icon_${n}x${n}.png" >/dev/null; d=$((n * 2)); sips -z $d $d icon.png --out "$S/icon_${n}x${n}@2x.png" >/dev/null; done
  iconutil -c icns "$S" -o AppIcon.icns; rm -rf "$T"
fi

rm -rf "$APP"; mkdir -p "$(dirname "$APP")"; cp -R "$SRC" "$APP"
PLIST="$APP/Contents/Info.plist"; set_plist() { plutil -replace "$1" -string "$2" "$PLIST"; }
for k in CFBundleName CFBundleDisplayName; do set_plist $k "DayBreak"; done
set_plist CFBundleIdentifier "$BUNDLE_ID"; set_plist CFBundleShortVersionString "$VERSION"; set_plist CFBundleVersion "$VERSION"
set_plist NSHumanReadableCopyright "DayBreak $VERSION. Includes open-source software: see THIRD_PARTY_NOTICES.md in Resources."
cp AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"; set_plist CFBundleIconFile AppIcon.icns
cp "$(dirname "$SRC")/LICENSE" "$APP/Contents/Resources/LICENSE.electron.txt"; cp "$(dirname "$SRC")/LICENSES.chromium.html" "$APP/Contents/Resources/LICENSES.chromium.html"
plutil -remove CFBundleIconName "$PLIST" 2>/dev/null || true
# What macOS shows when a website the user allows asks for the camera, microphone or location (and in Chinese).
set_plist NSCameraUsageDescription "A website you allow in DayBreak wants to use the camera."
set_plist NSMicrophoneUsageDescription "A website you allow in DayBreak wants to use the microphone."
set_plist NSLocationUsageDescription "A website you allow in DayBreak wants to know your location."
set_plist NSLocationWhenInUseUsageDescription "A website you allow in DayBreak wants to know your location."
for l in zh_CN zh-Hans; do mkdir -p "$APP/Contents/Resources/$l.lproj"; printf '%s\n' '"NSCameraUsageDescription" = "你在 DayBreak 里允许的网站想使用摄像头。";' \
  '"NSMicrophoneUsageDescription" = "你在 DayBreak 里允许的网站想使用麦克风。";' '"NSLocationUsageDescription" = "你在 DayBreak 里允许的网站想获取你的位置。";' \
  '"NSLocationWhenInUseUsageDescription" = "你在 DayBreak 里允许的网站想获取你的位置。";' > "$APP/Contents/Resources/$l.lproj/InfoPlist.strings"; done

# Launcher: what Finder, the Dock and Spotlight run. It starts the background process on the app's own Electron (as
# Node); that process starts the real browser (Contents/MacOS/Electron) with shell/ as its code.
L="$APP/Contents/MacOS/DayBreak"
if [ -z "$DEV" ]; then
  RES="$APP/Contents/Resources/daybreak"; mkdir -p "$RES/mac"
  for d in src shell vendor ext guide; do cp -R "$ROOT/$d" "$RES/$d"; done; cp "$ROOT/daybreak" "$ROOT/guide.md" "$RES/"
  for f in nofocus.dylib disclaim; do [ -f "$f" ] && cp "$f" "$RES/mac/"; done
  cp icon.png "$RES/mac/" # the welcome page shows it (../../mac/icon.png from shell/ui)
  cp "$ROOT/LICENSE" "$ROOT/THIRD_PARTY_NOTICES.md" "$RES/"
else
  printf '%s\n' "$ROOT" > "$APP/Contents/Resources/daybreak-dev-source"
fi
if [ -n "$TOOLS" ]; then cp launcher "$L"
elif [ -z "$DEV" ]; then printf '%s\n' '#!/bin/sh' 'HERE="$(cd "$(dirname "$0")" && pwd)"' 'ELECTRON_RUN_AS_NODE=1 exec "$HERE/Electron" "$HERE/../Resources/daybreak/src/cli.mjs" start' > "$L"
else printf '%s\n' '#!/bin/sh' 'HERE="$(cd "$(dirname "$0")" && pwd)"' "ELECTRON_RUN_AS_NODE=1 exec \"\$HERE/Electron\" '$ROOT/src/cli.mjs' start --dev" > "$L"; fi
chmod +x "$L"; set_plist CFBundleExecutable "DayBreak"
# Finder information, quarantine and other extended attributes picked up on the way are not allowed in a signed app.
find "$APP" -name ".DS_Store" -delete; xattr -cr "$APP"

# ---- signing ------------------------------------------------------------------------------------------------------
# The browser runs as MacOS/Electron, and macOS lets a program notify the user only as the app whose id it is signed
# with, so that program carries the app's id instead of its own.
if [ -z "$SIGN" ]; then
  # For this Mac only: the app's contents changed, so its seal is renewed.
  { codesign --force --deep --sign - "$APP" && codesign --force --sign - --identifier "$BUNDLE_ID" "$APP/Contents/MacOS/Electron" \
    && codesign --force --sign - "$APP"; } >/dev/null 2>&1 || echo "could not re-sign the app; it still runs on this Mac" >&2
else
  # Inside out, each piece with the hardened runtime: every program and library, then the helper apps and frameworks,
  # then the browser process and the app itself (whose main program is the launcher).
  T="$(mktemp -d)"; MAIN="$PWD/entitlements.plist"; HELPER="$PWD/entitlements-helper.plist"; TS="--timestamp"
  if [ "$SIGN" = "-" ]; then TS="--timestamp=none" # ad hoc: no team, so libraries cannot be checked against one
    for e in entitlements entitlements-helper; do sed 's#</dict>#  <key>com.apple.security.cs.disable-library-validation</key><true/>\n</dict>#' "$e.plist" > "$T/$e.plist"; plutil -lint -s "$T/$e.plist"; done
    MAIN="$T/entitlements.plist"; HELPER="$T/entitlements-helper.plist"; fi
  cs() { ent="$1"; shift
    if [ -n "$ent" ]; then codesign --force $TS --options runtime --entitlements "$ent" --sign "$SIGN" "$@" 2>"$T/err"; else codesign --force $TS --options runtime --sign "$SIGN" "$@" 2>"$T/err"; fi \
      || { echo "codesign failed on $*:" >&2; cat "$T/err" >&2; exit 1; }; }
  find "$APP/Contents" -type f -not -path "*/_CodeSignature/*" -not -path "$APP/Contents/MacOS/*" | while IFS= read -r f; do
    case "$(file -b "$f")" in *Mach-O*) printf '%s\t%s\n' "$(printf %s "$f" | tr -cd / | wc -c | tr -d ' ')" "$f" ;; esac
  done | sort -rn | cut -f2- > "$T/machos"
  while IFS= read -r f; do cs "$HELPER" "$f"; done < "$T/machos"
  find "$APP/Contents/Frameworks" -depth -type d \( -name "*.app" -o -name "*.framework" \) > "$T/bundles"
  while IFS= read -r b; do case "$b" in *.app) cs "$HELPER" "$b" ;; *) cs "" "$b" ;; esac; done < "$T/bundles"
  cs "$MAIN" --identifier "$BUNDLE_ID" "$APP/Contents/MacOS/Electron"; cs "$MAIN" "$APP"
  codesign --verify --deep --strict "$APP" 2>"$T/err" || { echo "the signed app does not verify:" >&2; cat "$T/err" >&2; exit 1; }
  echo "signed $APP ($( [ "$SIGN" = "-" ] && echo "ad hoc, hardened runtime" || echo "$SIGN" ); $(wc -l < "$T/machos" | tr -d ' ') programs and libraries, $(wc -l < "$T/bundles" | tr -d ' ') bundles)"
  rm -rf "$T"
fi
touch "$APP"; case "$APP" in /Applications/*) /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP" 2>/dev/null || true ;; esac
echo "built $APP"

# ---- the disk image ---------------------------------------------------------------------------------------------
if [ -n "$DMG" ]; then
  # With dmgbuild (pip install dmgbuild, or DMGBUILD=<path to it>) the image opens as a designed window: a picture drawn
  # from dmg-background.html behind the app and the Applications folder. Without it, a plain image with the same contents.
  DB="${DMGBUILD:-$(command -v dmgbuild || true)}"; rm -f "$DMG"
  if [ -n "$DB" ] && env -u ELECTRON_RUN_AS_NODE "$SRC/Contents/MacOS/Electron" dmg-render.cjs >/dev/null 2>&1 && tiffutil -cathidpicheck dmg-background.png dmg-background@2x.png -out dmg-background.tiff >/dev/null 2>&1; then
    "$DB" -s dmg-settings.py -D app="$APP" -D background="$PWD/dmg-background.tiff" "DayBreak" "$DMG" >/dev/null; echo "packed $DMG (with its designed window)"
  else
    T="$(mktemp -d)"; cp -R "$APP" "$T/"; ln -s /Applications "$T/Applications"
    hdiutil create -volname "DayBreak" -srcfolder "$T" -ov -format UDZO "$DMG" >/dev/null 2>&1; rm -rf "$T"; echo "packed $DMG (plain; pip install dmgbuild for the designed window)"
  fi
  if [ -n "$SIGN" ] && [ "$SIGN" != "-" ]; then codesign --force --timestamp --sign "$SIGN" "$DMG"; echo "signed $DMG"; fi
  if [ -n "$NOTARIZE" ]; then
    # Apple checks the image and everything in it; the ticket is then stapled on, so Gatekeeper needs no network.
    T="$(mktemp -d)"; echo "notarizing $DMG (this usually takes a few minutes)…"
    xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait --output-format plist > "$T/result.plist" || true
    STATUS="$(plutil -extract status raw "$T/result.plist" 2>/dev/null || echo unknown)"; ID="$(plutil -extract id raw "$T/result.plist" 2>/dev/null || true)"
    if [ "$STATUS" != Accepted ]; then echo "notarization: $STATUS" >&2; [ -n "$ID" ] && xcrun notarytool log "$ID" --keychain-profile "$PROFILE" >&2; rm -rf "$T"; exit 1; fi
    xcrun stapler staple "$DMG" >/dev/null && echo "notarized and stapled $DMG"
    xcrun stapler staple "$APP" >/dev/null 2>&1 && echo "stapled $APP" || true
    spctl --assess --type open --context context:primary-signature -v "$DMG" 2>&1 | sed 's/^/  /'; rm -rf "$T"
  fi
fi
