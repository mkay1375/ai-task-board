import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const launch = promisify(execFile);

export async function openTerminal(instances, { instanceId, cwd }, open = launch) {
  if (!instances.get(instanceId)?.enabled) throw new Error('Enable this Codex instance in settings.');
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.length > 4096 || cwd.includes('\0') ||
      !await stat(cwd).then(info => info.isDirectory(), () => false)) {
    throw new Error('The task’s working directory no longer exists on the Mac.');
  }
  try {
    await open('/usr/bin/open', ['-b', 'com.apple.Terminal', cwd], { timeout: 5000 });
    return { requested: true };
  } catch {
    throw new Error('macOS could not open Terminal in the task’s working directory.');
  }
}

export async function openChat(instances, url, open = launch) {
  const match = typeof url === 'string' && url.match(
    /^(?:ai-task-board:\/\/([a-z0-9-]+)\/|codex:\/\/)threads\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i,
  );
  const id = match && (match[1] || 'local');
  let projectValid = false;
  try {
    const project = new URL(url);
    const instanceId = project.protocol === 'codex:' ? 'local' : project.hostname;
    if ((project.protocol === 'codex:' && project.hostname === 'new' && project.pathname === '') ||
        (project.protocol === 'ai-task-board:' && project.pathname === '/new')) {
      projectValid = instances.projectLink(instanceId, project.searchParams.get('path')) === url;
    }
  } catch { /* Invalid or unavailable project link. */ }
  if (!projectValid && (!id || !instances.get(id)?.enabled || instances.link(id, match[2]) !== url)) {
    throw new Error('This chat has no available Codex desktop link.');
  }
  try {
    await open('/usr/bin/open', [url], { timeout: 5000 });
    return { requested: true };
  } catch {
    throw new Error('macOS could not open the Codex desktop link.');
  }
}
