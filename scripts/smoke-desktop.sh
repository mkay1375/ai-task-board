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
import os, pathlib, sqlite3, subprocess, sys, tempfile, time
with tempfile.TemporaryDirectory(prefix='board-smoke-') as home:
    root = pathlib.Path(home)
    for folder in ['data', 'gh', 'profile', 'bin', 'tmp']:
        (root / folder).mkdir(mode=0o700)
    (root / 'data/.start-empty').touch()
    env = dict(HOME=home, CFFIXED_USER_HOME=home, TMPDIR=home+'/tmp/',
               AI_BOARD_DATA_DIR=home+'/data', AI_BOARD_CODEX_HOME=home+'/profile',
               GH_CONFIG_DIR=home+'/gh', PATH=home+'/bin')
    with sqlite3.connect(root / 'profile/state_1.sqlite') as source:
        source.executescript('''CREATE TABLE threads(id,created_at,updated_at,source,archived,thread_source,name);
            INSERT INTO threads VALUES ('demo',unixepoch(),unixepoch(),'cli',0,'user','Verify layout');''')
    app = subprocess.Popen([os.path.abspath(sys.argv[1])], env=env, cwd=home)
    try:
        # AppKit/WebKit may have system helper processes. No separate board
        # executable or network listener should appear under the app PID.
        for tick in range(20):
            if tick == 6:
                subprocess.run([os.path.abspath(sys.argv[1])],env=env,cwd=home,check=True,timeout=5)
                with sqlite3.connect(root / 'profile/state_1.sqlite') as source:
                    source.execute("UPDATE threads SET name='Updated example'")
            time.sleep(0.5)
            if app.poll() is not None:
                sys.exit(f'Board exited early with status {app.returncode}')
            for cmd in (['/usr/sbin/lsof','-nP','-a','-p',str(app.pid),'-iTCP','-sTCP:LISTEN'],
                        ['/usr/bin/pgrep','-P',str(app.pid),'-fl','node|server|connector|ai-task-board']):
                if subprocess.run(cmd).returncode != 1:
                    sys.exit('Unexpected listener, backend child or process inspection failure')
        if not (root / 'data/board.sqlite').is_file():
            sys.exit('Board did not initialize its isolated database')
        with sqlite3.connect(root / 'data/board.sqlite') as db:
            if db.execute("SELECT value FROM browser_preferences_meta WHERE key='legacy-imported'").fetchone() != ('1',):
                sys.exit('WebView preference IPC failed')
            if db.execute("SELECT json_extract(payload,'$.title') FROM tasks").fetchall() != [('Updated example',)]:
                sys.exit('Local discovery or live update failed')
    finally:
        if app.poll() is None:
            app.terminate()
            try:
                app.wait(timeout=5)
            except subprocess.TimeoutExpired:
                app.kill()
                app.wait()
PY
