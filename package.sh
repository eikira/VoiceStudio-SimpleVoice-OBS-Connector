#!/bin/sh
# Builds two packages from one source:
#   dist/VoiceStudio-SimpleVoice-OBS-Connector-<version>-Chrome.zip   (manifest: background.service_worker only;
#       the folder inside is always called VoiceStudio-SimpleVoice-OBS-Connector, so an update keeps the same path)
#   dist/VoiceStudio-SimpleVoice-OBS-Connector-<version>-Firefox.zip  (manifest: background.scripts only; files at the
#       top of the zip: this is the file to upload to addons.mozilla.org)
# extension/ is the source and also the Chrome version (load it unpacked in Chrome for development).
# manifests/chrome.json and manifests/firefox.json differ only in "background", "content_security_policy" and "browser_specific_settings" (Firefox only).
set -e
cd "$(dirname "$0")"
NAME=VoiceStudio-SimpleVoice-OBS-Connector
v=$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' manifests/chrome.json | head -1)
vf=$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' manifests/firefox.json | head -1)
[ "$v" = "$vf" ] || { echo "version differs between the manifests"; exit 1; }
cmp -s manifests/chrome.json extension/manifest.json || { echo "extension/manifest.json must equal manifests/chrome.json"; exit 1; }
mkdir -p dist
for b in chrome firefox; do
  if [ "$b" = chrome ]; then B=Chrome; else B=Firefox; fi
  tmp=$(mktemp -d)
  if [ "$b" = chrome ]; then work="$tmp/$NAME"; else work="$tmp/files"; fi
  mkdir -p "$work"
  cp -a extension/. "$work/"
  cp manifests/$b.json "$work/manifest.json"
  out="$PWD/dist/$NAME-$v-$B.zip"
  rm -f "$out"
  if [ "$b" = chrome ]; then base="$tmp"; (cd "$base" && find "$NAME" -type f | LC_ALL=C sort > "$tmp/list.txt")
  else base="$work"; (cd "$base" && find . -type f | sed 's|^\./||' | LC_ALL=C sort > "$tmp/list.txt"); fi
  # zip where there is one; 7-Zip (a Windows machine without zip) reads the same list of names
  if command -v zip >/dev/null 2>&1; then (cd "$base" && TZ=UTC zip -X -q "$out" -@ < "$tmp/list.txt")
  else (cd "$base" && 7z a -tzip -bso0 -bsp0 "$out" "@$tmp/list.txt"); fi
  rm -rf "$tmp"
  echo "$out"
done
