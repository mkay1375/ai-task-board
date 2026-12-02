#!/bin/sh
set -eu

cd "$(dirname "$0")"
project=$(pwd -P)
node=$(command -v node)
codex=$(command -v codex)
node=$("$node" -p 'require("node:fs").realpathSync(process.execPath)')
label=local.ai-task-board.connector
agent="$HOME/Library/LaunchAgents/$label.plist"
scope="gui/$(id -u)"
mkdir -p "$HOME/Library/LaunchAgents"
(umask 077; mkdir -p .board/connector)
"$node" --input-type=module - "$agent" "$node" "$codex" "$project" "$PATH" <<'JS'
import { writeFileSync } from 'node:fs';
const [agent, node, codex, project, path] = process.argv.slice(2);
const string = value => '<string>' + value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;') + '</string>';
const values = [node, project + '/host.mjs', project + '/.board/connector'];
writeFileSync(agent, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>local.ai-task-board.connector</string>
<key>ProgramArguments</key><array>${values.map(string).join('')}</array>
<key>WorkingDirectory</key>${string(project)}
<key>EnvironmentVariables</key><dict><key>AI_BOARD_CODEX_BIN</key>${string(codex)}<key>PATH</key>${string(path)}</dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>StandardErrorPath</key>${string(project + '/.board/connector.log')}
</dict></plist>
`, { mode: 0o600 });
JS
launchctl bootout "$scope/$label" 2>/dev/null || true
launchctl bootstrap "$scope" "$agent"
