#!/bin/sh
# Copies the chat page into a relay: sh tools/sync-chat.sh <folder that holds chat.go>
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
[ -f "$1/chat.go" ] || { echo "usage: sh tools/sync-chat.sh <folder with chat.go>"; exit 1; }
mkdir -p "$1/chatpage"
cp "$here/extension/chat/chat.html" "$here/extension/chat/chat.css" "$here/extension/chat/chat.js" "$here/extension/chat/control.html" "$here/extension/chat/control.js" "$here/extension/lib/chatmaker.js" "$here/extension/lib/link.js" "$1/chatpage/"
mkdir -p "$1/creditspage"
cp "$here/extension/credits/credits.html" "$here/extension/credits/credits.js" "$1/creditspage/"
mkdir -p "$1/emojipage"
cp "$here/extension/emoji/emoji.html" "$here/extension/emoji/emoji.js" "$1/emojipage/"
cp "$here/extension/lib/emoji.js" "$1/emojipage/rules.js"
