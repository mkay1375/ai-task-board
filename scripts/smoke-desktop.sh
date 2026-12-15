#!/bin/bash
# Run only on a test Mac or a disposable runner with no other board process.
set -euo pipefail
cd "$(dirname "$0")/.."
app=${1:?provide a path to the packaged .app}
exe="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist")"
if pgrep -x "$(basename "$exe")" >/dev/null; then
  echo 'A board process already exists. Use a clean test account.' >&2
  exit 1
fi
python3 - "$exe" <<'PY'
import os, pathlib, subprocess, sys, tempfile, time
with tempfile.TemporaryDirectory(prefix='board-smoke-') as home:
    root = pathlib.Path(home)
    for folder in ['data', 'gh', 'profile', 'bin', 'tmp']:
        (root / folder).mkdir(mode=0o700)
    (root / 'data/.start-empty').touch()
    env = dict(HOME=home, CFFIXED_USER_HOME=home, TMPDIR=home+'/tmp/',
               AI_BOARD_DATA_DIR=home+'/data', AI_BOARD_CODEX_HOME=home+'/profile',
               GH_CONFIG_DIR=home+'/gh', PATH=home+'/bin')
    app = subprocess.Popen([os.path.abspath(sys.argv[1])], env=env, cwd=home)
    try:
        # AppKit/WebKit may have system helper processes. No separate board
        # executable or network listener should appear under the app PID.
        for _ in range(20):
            time.sleep(0.5)
            if app.poll() is not None:
                sys.exit(f'Board exited early with status {app.returncode}')
            for cmd in (['/usr/sbin/lsof','-nP','-a','-p',str(app.pid),'-iTCP','-sTCP:LISTEN'],
                        ['/usr/bin/pgrep','-P',str(app.pid),'-fl','node|server|connector|ai-task-board']):
                if subprocess.run(cmd).returncode != 1:
                    sys.exit('Unexpected listener, backend child or process inspection failure')
        if not (root / 'data/board.sqlite').is_file():
            sys.exit('Board did not initialize its isolated database')
    finally:
        if app.poll() is None:
            app.terminate()
            try:
                app.wait(timeout=5)
            except subprocess.TimeoutExpired:
                app.kill()
                app.wait()
PY
