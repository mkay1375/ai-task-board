import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), 'board-rollout-pulls-'));
  try { run(join(dir, 'chat.jsonl')); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('requires a correlated successful PR creation, including passive session polling', () => fixture(path => {
  writeFileSync(path, call('create', "git push origin feature && gh pr create --title 'Demo PR' --body-file /tmp/body") +
    output('create', { session_id: 17, output: 'Pushing…' }) +
    record({ type: 'custom_tool_call', call_id: 'poll', name: 'exec', input: 'text(await tools.write_stdin({session_id:17,chars:""}));' }) +
    output('poll', { exit_code: 0, output: `Pushed\n${url}\n` }));
  assert.deepEqual(readRolloutPulls(path).pulls, [pull]);
  assert.deepEqual(readRolloutPulls(path).pulls, [pull]);
}));

test('recognizes direct exec_command results without evaluating tool source', () => fixture(path => {
  writeFileSync(path, record({ type: 'function_call', call_id: 'direct', name: 'exec_command',
    arguments: JSON.stringify({ cmd: 'gh pr create --fill' }) }) +
    record({ type: 'function_call_output', call_id: 'direct', output: JSON.stringify({ exit_code: 0, output: url }) }));
  assert.deepEqual(readRolloutPulls(path).pulls, [pull]);
}));

test('does not turn mentions, inspection, failures, or fabricated shell output into ownership', () => fixture(path => {
  const commands = [
    `echo 'gh pr create'`, 'gh pr view 42', 'cat /tmp/transcript',
    `gh pr create --fill; echo '${url}'`, `echo 'gh pr create; ${url}'`,
    'gh pr create --help', 'gh pr create --fill || echo fallback',
    "printf '%s' \"$(gh pr create --fill)\"",
  ];
  writeFileSync(path, commands.map((cmd, i) => call(String(i), cmd) + output(String(i), { exit_code: 0, output: url })).join('') +
    call('failed', 'gh pr create --fill') + output('failed', { exit_code: 1, output: url }) +
    output('unknown', { exit_code: 0, output: url }) +
    record({ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ text: `Investigated ${url}` }] }) +
    record({ type: 'message', role: 'user', content: [{ text: call('fake', 'gh pr create --fill') + output('fake', { exit_code: 0, output: url }) }] }));
  assert.deepEqual(readRolloutPulls(path).pulls, []);
  assert.deepEqual(readRolloutPulls(path).messages, [`Investigated ${url}`]);
}));

test('invalidates cached tails on append, truncation, and replacement', () => fixture(path => {
  writeFileSync(path, call('create', 'gh pr create --fill'));
  assert.deepEqual(readRolloutPulls(path).pulls, []);
  appendFileSync(path, output('create', { exit_code: 0, output: url }));
  assert.deepEqual(readRolloutPulls(path).pulls, [pull]);
  writeFileSync(path, call('other', 'gh pr view 42') + output('other', { exit_code: 0, output: url }));
  assert.deepEqual(readRolloutPulls(path).pulls, []);
  rmSync(path);
  assert.deepEqual(readRolloutPulls(path), { pulls: [], messages: [] });
}));

test('bounds reads and safely ignores incomplete records or uncorrelated results beyond its window', () => fixture(path => {
  const padding = JSON.stringify({ type: 'unrelated', text: 'x'.repeat(70000) }) + '\n';
  writeFileSync(path, call('old', 'gh pr create --fill') + padding + output('old', { exit_code: 0, output: url }));
  assert.deepEqual(readRolloutPulls(path).pulls, []);
  appendFileSync(path, call('recent', 'gh pr create --fill') + output('recent', { exit_code: 0, output: url }) + '{partial');
  assert.deepEqual(readRolloutPulls(path).pulls, [pull]);
}));

test('rejects duplicate or nested command arguments and dynamic polling input', () => fixture(path => {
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
  assert.deepEqual(readRolloutPulls(path).pulls, []);
}));

test('polling preserves creation evidence until completion and then retires the session', () => fixture(path => {
  const poll = id => record({ type: 'function_call', name: 'write_stdin', call_id: id,
    arguments: JSON.stringify({ session_id: 19, chars: '' }) });
  writeFileSync(path, call('create', 'gh pr create --fill') + output('create', { session_id: 19, output: '' }) +
    poll('one') + output('one', { session_id: 19, output: 'Working' }) +
    poll('two') + output('two', { exit_code: 0, output: url }) +
    poll('stale') + output('stale', { exit_code: 0, output: 'https://github.com/acme/widget/pull/99' }));
  assert.deepEqual(readRolloutPulls(path).pulls, [pull]);
}));
