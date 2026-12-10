import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

// Exercise the real board API in isolated processes, with no Codex/GitHub access.
const script = fileURLToPath(import.meta.url);
const checkout = resolve(dirname(script), '..');
const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];

async function worker(root, count, operations) {
  const { createBoard } = await import(pathToFileURL(join(root, 'src/board/board.mjs')));
  const directory = await mkdtemp(join(tmpdir(), 'board-storage-benchmark-'));
  const file = join(directory, 'tasks.json');
  const instance = { id: 'demo', name: 'Demo', enabled: true };
  const instances = { legacyId: 'demo', all: () => [instance], publicList: () => [instance],
    get: id => id === 'demo' ? instance : null, link: () => null };
  const now = Math.floor(Date.now() / 1000);
  const tasks = Array.from({ length: count }, (_, index) => ({
    id: `demo-chat-${index}`, threadId: `chat-${index}`, instanceId: 'demo', title: `Synthetic task ${index}`,
    project: 'Demo project', projectFolder: '/workspace/demo-project', createdAt: now - 60,
    updatedAt: now, codexStatus: 'Ready', note: '', pullSuggestions: [],
  }));
  try {
    await writeFile(file, JSON.stringify(tasks), { mode: 0o600 });
    let started = performance.now();
    const board = await createBoard(file, 14, instances, async () => { throw new Error('Unexpected external request'); });
    const firstOpenMs = performance.now() - started;
    const samples = [];
    for (let index = 0; index < operations; index++) {
      started = performance.now();
      if (!await board.setNote(`demo-chat-${index % count}`, `Synthetic note ${index}`)) throw new Error('Write failed');
      samples.push(performance.now() - started);
    }
    started = performance.now();
    const restored = await createBoard(file, 14, instances, async () => { throw new Error('Unexpected external request'); });
    const reopenMs = performance.now() - started;
    if (restored.snapshot().tasks.length !== count) throw new Error('Restart lost tasks');
    if (restored.snapshot().tasks.find(task => task.id === 'demo-chat-0')?.note !== 'Synthetic note 0') {
      throw new Error('Restart lost a saved note');
    }
    const snapshots = [];
    for (let index = 0; index < 20; index++) {
      started = performance.now();
      if (restored.snapshot().tasks.length !== count) throw new Error('Snapshot lost tasks');
      snapshots.push(performance.now() - started);
    }
    const sizes = {};
    for (const name of await readdir(directory)) sizes[name] = (await stat(join(directory, name))).size;
    board.close?.();
    restored.close?.();
    return { count, operations, firstOpenMs, reopenMs, snapshotP50Ms: percentile(snapshots, 0.5),
      snapshotP95Ms: percentile(snapshots, 0.95), p50Ms: percentile(samples, 0.5),
      p95Ms: percentile(samples, 0.95), totalWriteMs: samples.reduce((sum, value) => sum + value, 0), sizes };
  } finally { await rm(directory, { recursive: true, force: true }); }
}

if (process.argv[2] === '--worker') {
  console.log(JSON.stringify(await worker(process.argv[3], Number(process.argv[4]), Number(process.argv[5]))));
} else {
  const baseline = process.argv[2];
  if (!baseline) throw new Error('Usage: node scripts/benchmark-storage.mjs /path/to/JSON-baseline-checkout [rounds=3] [operations=100]');
  const rounds = Number(process.argv[3] || 3);
  const operations = Number(process.argv[4] || 100);
  if (!Number.isSafeInteger(rounds) || rounds < 1 || !Number.isSafeInteger(operations) || operations < 1 || operations > 100) {
    throw new Error('Rounds must be positive; operations must be between 1 and 100.');
  }
  const results = [];
  for (const count of [100, 1000, 10000]) {
    // Alternate order per round to reduce systematic warm-cache/order effects.
    for (let round = 0; round < rounds; round++) {
      const variants = [['json', resolve(baseline)], ['sqlite', checkout]];
      if (round % 2) variants.reverse();
      for (const [variant, root] of variants) {
        const output = execFileSync(process.execPath, [script, '--worker', root, String(count), String(operations)],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
        results.push({ variant, round: round + 1, ...JSON.parse(output) });
      }
    }
  }
  console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
    rounds, operations, results }, null, 2));
}
