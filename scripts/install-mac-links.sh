#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
app="$HOME/Applications/AI Task Board Links.app"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
contents="$build/AI Task Board Links.app/Contents"
mkdir -p "$contents/MacOS"
swiftc src/connector/deep-link.swift -o "$contents/MacOS/board-links"
cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>local.ai-task-board.links</string>
  <key>CFBundleName</key><string>AI Task Board Links</string>
  <key>CFBundleExecutable</key><string>board-links</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSUIElement</key><true/>
  <key>NSAppleEventsUsageDescription</key><string>Open the selected chat in its ChatGPT profile.</string>
  <key>CFBundleURLTypes</key>
  <array><dict>
    <key>CFBundleURLName</key><string>AI Task Board Chat Link</string>
    <key>CFBundleURLSchemes</key><array><string>ai-task-board</string></array>
  </dict></array>
</dict>
</plist>
PLIST
database=$(node --input-type=module -e "import { resolve } from 'node:path'; import { databasePath } from './src/storage/database.mjs'; console.log(resolve(databasePath(resolve(process.env.AI_BOARD_STATE || '.board/board.sqlite')), '..', 'connector', 'host.sqlite'));")
plutil -insert BoardDatabasePath -string "$database" "$contents/Info.plist"
mkdir -p "$HOME/Applications"
ditto "$build/AI Task Board Links.app" "$app"
"/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister" -f "$app"
