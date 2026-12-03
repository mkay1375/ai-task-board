import { statSync, watch } from 'node:fs';
import { basename, dirname } from 'node:path';

export function fileVersion(file) {
  try {
    const info = statSync(file, { bigint: true });
    return `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
  } catch {
    return null;
  }
}

// Watch the directory so atomic replacements keep working. Polling also covers
// missed notifications on Docker bind mounts and unavailable native watchers.
export function watchFile(file, onChange, { pollMs = 1000, nativeWatch = watch } = {}) {
  let version = fileVersion(file);
  let watcher;
  let closed = false;
  function check() {
    if (closed) return;
    const next = fileVersion(file);
    if (version === next) return;
    version = next;
    onChange();
  }
  try {
    watcher = nativeWatch(dirname(file), { persistent: false }, (_event, name) => {
      if (!name || String(name) === basename(file)) check();
    });
    watcher.on('error', () => { watcher.close(); });
  } catch {
    // The timer remains available when the directory or watcher is unavailable.
  }
  const timer = setInterval(check, pollMs);
  timer.unref();
  return () => { closed = true; watcher?.close(); clearInterval(timer); };
}
