import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readFrontendFile } from '../src/frontend-assets.mjs';

test('serves built entries and typed assets without exposing arbitrary files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-frontend-'));
  const directory = join(root, 'dist');
  try {
    await mkdir(join(directory, 'assets'), { recursive: true });
    await writeFile(join(directory, 'index.html'), '<div id="root"></div>');
    await writeFile(join(directory, 'assets', 'main-example.js'), 'export const demo = true;');
    await writeFile(join(directory, 'assets', 'main-example.css'), ':root { color: black; }');
    await writeFile(join(root, 'private.js'), 'private');
    await symlink(join(root, 'private.js'), join(directory, 'assets', 'outside.js'));
    const index = await readFrontendFile('/', directory);
    assert.equal(index.type, 'text/html');
    assert.equal(index.body.toString(), '<div id="root"></div>');
    assert.deepEqual(await readFrontendFile('/chats/demo-chat', directory), index);
    assert.equal((await readFrontendFile('/assets/main-example.js', directory)).type, 'text/javascript');
    assert.equal((await readFrontendFile('/assets/main-example.css', directory)).type, 'text/css');
    for (const path of ['/api/board', '/unknown', '/assets/missing.js', '/assets/../../private.js',
      '/assets/%2e%2e/%2e%2e/private.js', '/assets/outside.js', '/assets/..%5cprivate.js', '/assets/%00.js', '/assets/%zz.js']) {
      assert.equal(await readFrontendFile(path, directory), null, path);
    }
    assert.equal(await readFrontendFile('/', join(root, 'missing')), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});
