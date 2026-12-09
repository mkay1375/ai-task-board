#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
project=$(pwd -P)
node=$(command -v node)
desktop_codex=/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex
if [ -n "${AI_BOARD_CODEX_BIN:-}" ]; then
  codex=$AI_BOARD_CODEX_BIN
elif [ -x "$desktop_codex" ]; then
  codex=$desktop_codex
else
  codex=$(command -v codex)
fi
node=$("$node" -p 'require("node:fs").realpathSync(process.execPath)')
label=local.ai-task-board.connector
agent="$HOME/Library/LaunchAgents/$label.plist"
scope="gui/$(id -u)"
mkdir -p "$HOME/Library/LaunchAgents"
(umask 077; mkdir -p .board/connector)
"$node" --input-type=module - "$agent" "$node" "$codex" "$project" "$PATH" <<'JS'
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { databasePath } from './src/storage/database.mjs';
const [agent, node, codex, project, path] = process.argv.slice(2);
const string = value => '<string>' + value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;') + '</string>';
const state = databasePath(process.env.AI_BOARD_STATE ? resolve(process.env.AI_BOARD_STATE) : join(project, '.board/board.sqlite'));
const values = [node, project + '/src/connector/host.mjs', join(dirname(state), 'connector'), process.env.AI_BOARD_PORT || '4177'];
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
# launchd can briefly retain the old service after bootout returns.
for attempt in 1 2 3 4 5; do
  if launchctl bootstrap "$scope" "$agent"; then exit 0; fi
  sleep 1
done
exit 1
