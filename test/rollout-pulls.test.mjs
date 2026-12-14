import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readRolloutPulls } from '../src/integrations/rollout-pulls.mjs';

const url = 'https://github.com/acme/widget/pull/42';
const pull = { host: 'github.com', owner: 'acme', name: 'widget', number: 42 };
const record = payload => JSON.stringify({ type: 'response_item', payload }) + '\n';
const call = (id, command) => record({ type: 'custom_tool_call', call_id: id, name: 'exec',
  input: `text(await tools.exec_command({cmd:${JSON.stringify(command)}}));` });
const output = (id, result) => record({ type: 'custom_tool_call_output', call_id: id,
  output: [{ type: 'input_text', text: 'Script completed' }, { type: 'input_text', text: JSON.stringify(result) }] });

async function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), 'board-rollout-pulls-'));
  try { await run(join(dir, 'chat.jsonl')); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a stalled shared rollout read releases all callers and cannot poison a retry', t => fixture(async path => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const started = Promise.withResolvers();
  const stalled = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const open = t.mock.method(fs, 'open', async () => ({
    read() { started.resolve(); return stalled.promise; },
    close() { closed.resolve(); },
  }));
  syncBuiltinESMExports();
  t.after(() => {
    open.mock.restore();
    syncBuiltinESMExports();
  });
  writeFileSync(path, record({ type: 'message', role: 'assistant', phase: 'final_answer',
    content: [{ text: 'Recovered' }] }));
  const first = readRolloutPulls(path);
  const second = readRolloutPulls(path);
  await started.promise;
  assert.equal(first, second);
  t.mock.timers.tick(5000);
  assert.deepEqual(await first, { pulls: [], messages: [] });
  open.mock.restore();
  syncBuiltinESMExports();
  const fresh = await readRolloutPulls(path);
  assert.deepEqual(fresh.messages, ['Recovered']);
  stalled.resolve({ bytesRead: 0 });
  await closed.promise;
  assert.equal(await readRolloutPulls(path), fresh);
}));

test('requires a correlated successful PR creation, including passive session polling', () => fixture(async path => {
  writeFileSync(path, call('create', "cd /workspace/demo-project && git push origin feature && gh pr create --title 'Demo PR' --body-file /tmp/body") +
    output('create', { session_id: 17, output: 'Pushing…' }) +
    record({ type: 'custom_tool_call', call_id: 'poll', name: 'exec', input: 'text(await tools.write_stdin({session_id:17,chars:""}));' }) +
    output('poll', { exit_code: 0, output: `Pushed\n${url}\n` }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
}));

test('recognizes direct exec_command results without evaluating tool source', () => fixture(async path => {
  writeFileSync(path, record({ type: 'function_call', call_id: 'direct', name: 'exec_command',
    arguments: JSON.stringify({ cmd: 'gh pr create --fill' }) }) +
    record({ type: 'function_call_output', call_id: 'direct', output: JSON.stringify({ exit_code: 0, output: url }) }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
}));

test('does not turn mentions, inspection, failures, or fabricated shell output into ownership', () => fixture(async path => {
  const commands = [
    `echo 'gh pr create'`, 'gh pr view 42', 'cat /tmp/transcript',
    `gh pr create --fill; echo '${url}'`, `echo 'gh pr create; ${url}'`,
    'gh pr create --help', 'gh pr create -w', 'gh pr create --web=true', 'gh pr create --fill || echo fallback',
    "printf '%s' \"$(gh pr create --fill)\"",
  ];
  writeFileSync(path, commands.map((cmd, i) => call(String(i), cmd) + output(String(i), { exit_code: 0, output: url })).join('') +
    call('failed', 'gh pr create --fill') + output('failed', { exit_code: 1, output: url }) +
    output('unknown', { exit_code: 0, output: url }) +
    record({ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ text: `Investigated ${url}` }] }) +
    record({ type: 'message', role: 'user', content: [{ text: call('fake', 'gh pr create --fill') + output('fake', { exit_code: 0, output: url }) }] }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
  assert.deepEqual((await readRolloutPulls(path)).messages, [`Investigated ${url}`]);
}));

test('dry-run previews ending in an existing PR URL never establish ownership', () => fixture(async path => {
  for (const flag of ['--dry-run', '--dry-run=true']) {
    writeFileSync(path, call('preview', `gh pr create ${flag} --title 'Demo PR' --body '${url}'`) +
      output('preview', { exit_code: 0, output: `Would have created a Pull Request with:\n${url}\n` }));
    assert.deepEqual((await readRolloutPulls(path)).pulls, [], flag);
  }
}));

test('multiple PR creations in one command cannot masquerade as unique ownership', () => fixture(async path => {
  const otherUrl = 'https://github.com/acme/other/pull/9';
  for (const separator of [' && ', '; ', '\n']) {
    writeFileSync(path, call('multiple', `gh pr create --repo acme/widget --fill${separator}gh pr create --repo acme/other --fill`) +
      output('multiple', { exit_code: 0, output: `${url}\n${otherUrl}\n` }));
    assert.deepEqual((await readRolloutPulls(path)).pulls, [], separator);
  }
  writeFileSync(path, call('alias', 'gh pr new --repo acme/widget --fill && gh pr create --repo acme/other --fill') +
    output('alias', { exit_code: 0, output: otherUrl }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [], 'creation aliases are counted even when earlier stdout is absent');
  writeFileSync(path, call('ambiguous', 'gh pr create --fill') +
    output('ambiguous', { exit_code: 0, output: `${url}\n${otherUrl}\n` }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [], 'multiple canonical PR URLs are ambiguous');
}));

test('invalidates cached results on append, truncation, and replacement', () => fixture(async path => {
  writeFileSync(path, call('create', 'gh pr create --fill'));
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
  appendFileSync(path, output('create', { exit_code: 0, output: url }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  writeFileSync(path, call('other', 'gh pr view 42') + output('other', { exit_code: 0, output: url }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
  rmSync(path);
  assert.deepEqual((await readRolloutPulls(path)), { pulls: [], messages: [] });
}));

test('keeps correlated creations across large logs and ignores incomplete records', () => fixture(async path => {
  const padding = JSON.stringify({ type: 'unrelated', text: 'x'.repeat(70000) }) + '\n';
  writeFileSync(path, call('old', 'gh pr create --fill') + padding + output('old', { exit_code: 0, output: url }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  appendFileSync(path, call('recent', 'gh pr create --fill') + output('recent', { exit_code: 0, output: url }) + '{partial');
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
}));

test('rejects duplicate or nested command arguments and dynamic polling input', () => fixture(async path => {
  const sources = [
    'text(await tools.exec_command({cmd:"gh pr create",cmd:"gh pr view 42"}));',
    'text(await tools.exec_command({extra:{cmd:"gh pr create"},cmd:"gh pr view 42"}));',
    'text(await tools.exec_command({cmd:"gh pr create",...options}));',
    'text(await tools.exec_command({cmd:process.env.CMD}));',
    'text(await tools.exec_command({get cmd(){return "gh pr create";}}));',
  ];
  writeFileSync(path, sources.map((input, i) => record({ type: 'custom_tool_call', call_id: String(i), name: 'exec', input }) +
    output(String(i), { exit_code: 0, output: url })).join('') +
    call('pending', 'gh pr create --fill') + output('pending', { session_id: 17, output: '' }) +
    record({ type: 'custom_tool_call', call_id: 'input', name: 'exec', input: 'text(await tools.write_stdin({session_id:17,chars:input}));' }) +
    output('input', { exit_code: 0, output: url }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
}));

test('polling preserves creation evidence until completion and then retires the session', () => fixture(async path => {
  const poll = id => record({ type: 'function_call', name: 'write_stdin', call_id: id,
    arguments: JSON.stringify({ session_id: 19, chars: '' }) });
  writeFileSync(path, call('create', 'gh pr create --fill') + output('create', { session_id: 19, output: '' }) +
    poll('one') + output('one', { session_id: 19, output: 'Working\n' }) +
    poll('two') + output('two', { exit_code: 0, output: url }) +
    poll('stale') + output('stale', { exit_code: 0, output: 'https://github.com/acme/widget/pull/99' }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
}));

test('accepts native rendered results only with their full command-result header', () => fixture(async path => {
  const nativeOutput = (id, value) => record({ type: 'function_call_output', call_id: id, output: value });
  const direct = (id, cmd) => record({ type: 'function_call', name: 'exec_command', call_id: id,
    arguments: JSON.stringify({ cmd }) });
  const header = 'Chunk ID: b8d3f2\nWall time: 0.321 seconds\nProcess exited with code 0\nFinal output:\n';
  writeFileSync(path, direct('view', 'gh pr view 42') + nativeOutput('view', header + url) +
    direct('quoted', 'gh pr create --fill') + nativeOutput('quoted', 'Example result:\n' + header + url));
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
  appendFileSync(path, direct('create', 'gh pr create --fill') + nativeOutput('create', header + url + '\n'));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
}));

test('preserves pending URLs and split chunks until successful completion', () => fixture(async path => {
  const poll = id => record({ type: 'function_call', name: 'write_stdin', call_id: id,
    arguments: JSON.stringify({ session_id: 23, chars: '' }) });
  writeFileSync(path, call('create', 'gh pr create --fill') + output('create', { session_id: 23, output: url }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [], 'A URL without successful completion is not ownership');
  appendFileSync(path, poll('done') + output('done', { exit_code: 0, output: '' }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  writeFileSync(path, call('create', 'gh pr create --fill') + output('create', { session_id: 23, output: url.slice(0, 20) }) +
    poll('middle') + output('middle', { session_id: 23, output: url.slice(20, 35) }) +
    poll('done') + output('done', { exit_code: 0, output: url.slice(35) + '\n' }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
}));

test('native pending output is accumulated and failed sessions cannot be reused', () => fixture(async path => {
  const native = (id, status, text) => record({ type: 'function_call_output', call_id: id,
    output: `Chunk ID: a1b2c3\nWall time: 1.001 seconds\n${status}\nOriginal token count: 15\nOutput:\n${text}` });
  const direct = (id, name, args) => record({ type: 'function_call', name, call_id: id, arguments: JSON.stringify(args) });
  writeFileSync(path, direct('create', 'exec_command', { cmd: 'gh pr create --fill' }) +
    native('create', 'Process running with session ID 29', url.slice(0, 25)) +
    direct('middle', 'write_stdin', { session_id: 29, chars: '' }) +
    native('middle', 'Process running with session ID 29', url.slice(25)) +
    direct('done', 'write_stdin', { session_id: 29, chars: '' }) +
    native('done', 'Process exited with code 0', ''));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  writeFileSync(path, direct('create', 'exec_command', { cmd: 'gh pr create --fill' }) +
    native('create', 'Process running with session ID 29', url) +
    direct('fail', 'write_stdin', { session_id: 29, chars: '' }) + native('fail', 'Process exited with code 1', '') +
    direct('stale', 'write_stdin', { session_id: 29, chars: '' }) + native('stale', 'Process exited with code 0', url));
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
}));


test('recognizes ordinary variable wrappers and static result batches', () => fixture(async path => {
  const wrapped = input => record({ type: 'custom_tool_call', call_id: 'wrapper', name: 'exec', input });
  for (const input of [
    'const result = await tools.exec_command({cmd:"gh pr create --fill"}); text(result);',
    '// @exec: {"yield_time_ms":1000}\nconst result = await tools.exec_command({cmd:"gh pr create --fill"}); text(result);',
    'const results = await Promise.allSettled([tools.exec_command({cmd:"gh pr create --fill"})]); for (const result of results) text(result);',
  ]) {
    writeFileSync(path, wrapped(input) + output('wrapper', { exit_code: 0, output: url }));
    assert.deepEqual((await readRolloutPulls(path)).pulls, [pull], input);
  }
  writeFileSync(path, wrapped('const results = await Promise.allSettled([tools.exec_command({cmd:"gh pr view 9"}), tools.exec_command({cmd:"gh pr create --fill"})]); for (const result of results) text(result);') +
    record({ type: 'custom_tool_call_output', call_id: 'wrapper', output: [
      { type: 'input_text', text: JSON.stringify({ status: 'fulfilled', value: { exit_code: 0, output: 'https://github.com/acme/widget/pull/9' } }) },
      { type: 'input_text', text: JSON.stringify({ status: 'fulfilled', value: { exit_code: 0, output: url } }) },
    ] }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull], 'static settled results preserve command association');
  writeFileSync(path, wrapped('text(await tools.exec_command({cmd:"gh pr view 9"})); text(await tools.exec_command({cmd:"gh pr create --fill"}));') +
    record({ type: 'custom_tool_call_output', call_id: 'wrapper', output: [
      { type: 'input_text', text: JSON.stringify({ exit_code: 0, output: 'https://github.com/acme/widget/pull/9' }) },
      { type: 'input_text', text: JSON.stringify({ exit_code: 0, output: url }) },
    ] }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull], 'only the matching creation result establishes ownership');
}));

test('does not infer execution from dead code, dynamic wrappers, or fabricated results', () => fixture(async path => {
  const sources = [
    'if (false) text(await tools.exec_command({cmd:"gh pr create --fill"}));',
    'const run = () => tools.exec_command({cmd:"gh pr create --fill"});',
    'text({exit_code:0,output:"https://github.com/acme/widget/pull/42"});',
    'const result = await tools.exec_command({cmd:"gh pr view 42"}); text(result);',
    'const result = await tools.exec_command({cmd:"gh pr create --fill"}); result.output="fake"; text(result);',
    'const text = console.log; text(await tools.exec_command({cmd:"gh pr create --fill"}));',
  ];
  for (const input of sources) {
    writeFileSync(path, record({ type: 'custom_tool_call', call_id: 'wrapper', name: 'exec', input }) +
      output('wrapper', { exit_code: 0, output: url }));
    assert.deepEqual((await readRolloutPulls(path)).pulls, [], input);
  }
}));

test('preserves ownership after a large append and parses split records incrementally', () => fixture(async path => {
  writeFileSync(path, call('create', 'gh pr create --fill') + output('create', { exit_code: 0, output: url }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  appendFileSync(path, JSON.stringify({ type: 'unrelated', text: 'x'.repeat(2 * 1024 * 1024) }) + '\n');
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  const completed = record({ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ text: 'Synthetic review complete ✓' }] });
  const bytes = Buffer.from(completed);
  const split = bytes.indexOf(Buffer.from('✓')) + 1;
  appendFileSync(path, bytes.subarray(0, split));
  assert.deepEqual((await readRolloutPulls(path)).messages, []);
  appendFileSync(path, bytes.subarray(split));
  assert.deepEqual((await readRolloutPulls(path)), { pulls: [pull], messages: ['Synthetic review complete ✓'] });
  // Reopening a previously unseen path proves the initial scan also keeps old evidence.
  const copy = path + '.copy';
  writeFileSync(copy, call('create', 'gh pr create --fill') + output('create', { exit_code: 0, output: url }) +
    JSON.stringify({ type: 'unrelated', text: 'x'.repeat(2 * 1024 * 1024) }) + '\n' + completed);
  assert.deepEqual((await readRolloutPulls(copy)), { pulls: [pull], messages: ['Synthetic review complete ✓'] });
}));


test('invalidates cached ownership after a growing same-inode rewrite with an unchanged suffix', () => fixture(async path => {
  const creation = call('create', 'gh pr create --fill') + output('create', { exit_code: 0, output: url });
  const padding = JSON.stringify({ type: 'unrelated', text: 'x'.repeat(300) }) + '\n';
  writeFileSync(path, creation + padding);
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  const rewritten = creation.replace('gh pr create --fill', 'gh pr view 42     ') + padding +
    JSON.stringify({ type: 'unrelated', text: 'appended after rewrite' }) + '\n';
  // writeFileSync truncates and rewrites this inode; its old trailing 128 bytes survive.
  writeFileSync(path, rewritten);
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
  const fresh = path + '.fresh';
  writeFileSync(fresh, rewritten);
  assert.deepEqual((await readRolloutPulls(path)), (await readRolloutPulls(fresh)));
}));

test('shares in-flight same-path reads without racing cached parser state', () => fixture(async path => {
  writeFileSync(path, call('create', 'gh pr create --fill') + output('create', { exit_code: 0, output: url }));
  const first = readRolloutPulls(path);
  const concurrent = readRolloutPulls(path);
  assert.equal(first, concurrent);
  assert.deepEqual((await first).pulls, [pull]);
  appendFileSync(path, record({ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ text: 'Complete' }] }));
  const results = await Promise.all(Array.from({ length: 8 }, () => readRolloutPulls(path)));
  assert.ok(results.every(result => result === results[0]));
  assert.deepEqual(results[0], { pulls: [pull], messages: ['Complete'] });
}));

test('accepts static approval prefixes on wrapped and direct creation calls with passive polling', () => fixture(async path => {
  for (const direct of [false, true]) {
    const args = { cmd: 'gh pr create --fill', prefix_rule: ['gh', 'pr', 'create'], sandbox_permissions: 'require_escalated' };
    writeFileSync(path, record(direct
      ? { type: 'function_call', call_id: 'create', name: 'exec_command', arguments: JSON.stringify(args) }
      : { type: 'custom_tool_call', call_id: 'create', name: 'exec', input: `text(await tools.exec_command(${JSON.stringify(args)}));` }) +
      output('create', { session_id: 29, output: '' }) +
      record({ type: 'custom_tool_call', call_id: 'poll', name: 'exec',
        input: 'text(await tools.write_stdin({session_id:29,chars:""}));' }) +
      output('poll', { exit_code: 0, output: url }));
    assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  }
}));

test('approval metadata does not relax command validation or permit dynamic arguments', () => fixture(async path => {
  const args = [
    'cmd:"gh pr create",prefix_rule:[prefix]',
    'cmd:"gh pr create",prefix_rule:[...prefix]',
    'cmd:"gh pr create",prefix_rule:[,"gh"]',
    'cmd:"gh pr create",prefix_rule:[["gh"]]',
    'cmd:"gh pr create",prefix_rule:[42]',
    'cmd:"gh pr create",prefix_rule:["gh"],prefix_rule:["pr"]',
    'cmd:"gh pr create",other:["gh"]',
    'cmd:"gh pr view 42",prefix_rule:["gh","pr","create"]',
    'cmd:"echo gh pr create",prefix_rule:["gh"]',
  ];
  writeFileSync(path, args.map((args, index) => record({ type: 'custom_tool_call', call_id: String(index), name: 'exec',
    input: `text(await tools.exec_command({${args}}));` }) + output(String(index), { exit_code: 0, output: url })).join('') +
    record({ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ text: `See ${url}` }] }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
  assert.deepEqual((await readRolloutPulls(path)).messages, [`See ${url}`]);
}));

test('correlates a creation poll beside inspection and active input to another session', () => fixture(async path => {
  writeFileSync(path, call('create', 'gh pr create --fill') + output('create', { session_id: 17, output: '' }) +
    record({ type: 'custom_tool_call', call_id: 'batch', name: 'exec', input: `
text(await tools.write_stdin({session_id:17,chars:""}));
text(await tools.exec_command({cmd:"gh pr view 42",prefix_rule:["gh","pr"]}));
text(await tools.write_stdin({session_id:99,chars:"\\u0003"}));` }) +
    record({ type: 'custom_tool_call_output', call_id: 'batch', output: [
      { text: JSON.stringify({ exit_code: 0, output: url }) },
      { text: JSON.stringify({ exit_code: 0, output: url }) },
      { text: JSON.stringify({ exit_code: 130, output: '' }) },
    ] }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
}));

test('active session input retires pending creation evidence', () => fixture(async path => {
  const poll = (id, chars) => record({ type: 'custom_tool_call', call_id: id, name: 'exec',
    input: `text(await tools.write_stdin({session_id:17,chars:${JSON.stringify(chars)}}));` });
  writeFileSync(path, call('create', 'gh pr create --fill') + output('create', { session_id: 17, output: '' }) +
    poll('input', 'echo fake\n') + output('input', { session_id: 17, output: '' }) +
    poll('poll', '') + output('poll', { exit_code: 0, output: url }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, []);
}));

test('accepts a literal PR body heredoc followed by creation without trusting body mentions', () => fixture(async path => {
  const body = "cat > /tmp/pr-body.md <<'EOF'\nText with `code`, $variables, > and a quoted PR mention.\nEOF\n";
  writeFileSync(path, call('create', body + 'gh pr create --body-file /tmp/pr-body.md') + output('create', { exit_code: 0, output: url }));
  assert.deepEqual((await readRolloutPulls(path)).pulls, [pull]);
  for (const command of [
    body + 'gh pr view 42', body + `echo '${url}'`,
    body + `gh pr create --fill; echo '${url}'`,
    "cat > /tmp/body <<EOF\n$(gh pr create)\nEOF\ngh pr create --fill",
    "cat > /tmp/body <<'EOF'\nMention gh pr create\nEOF\n",
    "cat > /tmp/body <<'EOF'\nEOF\n# gh pr create",
  ]) {
    writeFileSync(path, call('bad', command) + output('bad', { exit_code: 0, output: url }));
    assert.deepEqual((await readRolloutPulls(path)).pulls, [], command);
  }
}));

test('active input invalidates evidence even when unprinted or printed out of execution order', () => fixture(async path => {
  const active = 'await tools.write_stdin({session_id:17,chars:"echo fake\\n"})';
  const passive = 'await tools.write_stdin({session_id:17,chars:""})';
  const pending = { session_id: 17, output: '' };
  const done = { exit_code: 0, output: url };
  for (const [input, values] of [
    [`${active}; text(${passive});`, [done]],
    [`const input = ${active}; const poll = ${passive}; text(poll); text(input);`, [done, pending]],
    [`const poll = ${passive}; text(${active}); text(poll);`, [pending, done]],
    [`${active};`, []],
  ]) {
    writeFileSync(path, call('create', 'gh pr create --fill') + output('create', pending) +
      record({ type: 'custom_tool_call', call_id: 'batch', name: 'exec', input }) +
      record({ type: 'custom_tool_call_output', call_id: 'batch', output: values.map(value => ({ text: JSON.stringify(value) })) }) +
      record({ type: 'custom_tool_call', call_id: 'later', name: 'exec', input: `text(${passive});` }) + output('later', done));
    assert.deepEqual((await readRolloutPulls(path)).pulls, [], input);
  }
}));
