import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { watchFile } from '../sync/watch-file.mjs';

export async function writeJson(file, value) {
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
  await rename(temp, file);
}

export function hostClient(directory) {
  return async (method, args) => {
    const id = randomUUID();
    const request = join(directory, `${id}.request`);
    const response = join(directory, `${id}.response`);
    const expires = Date.now() + 45000;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    let wake;
    const stop = watchFile(response, () => wake?.(), { pollMs: 25 });
    try {
      await writeJson(request, { method, args, expires });
      while (Date.now() < expires) {
        try {
          const result = JSON.parse(await readFile(response, 'utf8'));
          if (result.error) throw new Error(result.error);
          return result.value;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        // Native notifications usually wake this immediately. A short wait
        // covers a notification arriving between the read and registering wake.
        await new Promise(resolve => {
          const timer = setTimeout(() => { wake = null; resolve(); }, 25);
          wake = () => { clearTimeout(timer); wake = null; resolve(); };
        });
      }
      throw new Error('The local Codex connector did not respond. Check the target chat before sending again.');
    } finally {
      stop();
      await Promise.all([request, response].map(file => rm(file, { force: true })));
    }
  };
}
