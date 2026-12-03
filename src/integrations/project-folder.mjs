import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const folders = new Map();

// Git lists the main checkout first, including when cwd is a linked worktree.
export async function mainProjectFolder(cwd) {
  if (!isAbsolute(cwd || '')) return null;
  const cached = folders.get(cwd);
  if (cached?.expires > Date.now()) return cached.folder;
  // Local sync runs every second; share in-flight lookups and bound the cache.
  if (folders.size >= 512) folders.delete(folders.keys().next().value);
  const folder = readMainProjectFolder(cwd);
  folders.set(cwd, { folder, expires: Date.now() + 60000 });
  return folder;
}

async function readMainProjectFolder(cwd) {
  try {
    const { stdout } = await exec('git', ['-C', cwd, 'worktree', 'list', '--porcelain', '-z'], { timeout: 2000 });
    const [first] = stdout.split('\0\0');
    const fields = first.split('\0');
    const folder = fields[0]?.slice('worktree '.length);
    return fields[0]?.startsWith('worktree ') && !fields.includes('bare') && isAbsolute(folder) ? folder : null;
  } catch {
    return null;
  }
}
