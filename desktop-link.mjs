import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const launch = promisify(execFile);

export async function openChat(instances, url, open = launch) {
  const match = typeof url === 'string' && url.match(
    /^(?:ai-task-board:\/\/([a-z0-9-]+)\/|codex:\/\/)threads\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i,
  );
  const id = match && (match[1] || 'local');
  if (!id || !instances.get(id)?.enabled || instances.link(id, match[2]) !== url) {
    throw new Error('This chat has no available Codex desktop link.');
  }
  try {
    await open('/usr/bin/open', [url], { timeout: 5000 });
    return { requested: true };
  } catch {
    throw new Error('macOS could not open the Codex desktop link.');
  }
}
