import { open, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parse } from 'acorn';
import { parsePullUrl, pullUrl, repoKey } from './github.mjs';

const cache = new Map();
const pending = new Map();
const scanTimeoutMs = 5000;
const tailBytes = 64 * 1024;

// Deliberately recognize a small static command subset, never evaluate shell or JS.
// A quoted mention, PR inspection, or command after creation cannot prove ownership.
function createsPull(command) {
  // A quoted heredoc writes an inert PR body before the actual creation command.
  // Unquoted delimiters, substitutions and additional shell syntax stay rejected.
  if (typeof command === 'string') {
    const body = command.match(/^cat[ \t]+>[ \t]*\/[A-Za-z0-9_./-]+[ \t]+<<[ \t]*'([A-Za-z_][A-Za-z0-9_]*)'[ \t]*\n/);
    if (body) {
      const end = command.indexOf(`\n${body[1]}\n`, body[0].length - 1);
      if (end === -1) return false;
      command = command.slice(end + body[1].length + 2);
    }
  }
  if (typeof command !== 'string' || /[$`<>|]/.test(command)) return false;
  const commands = [[]];
  let word = '';
  let quote = null;
  const flush = () => { if (word) commands.at(-1).push(word); word = ''; };
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (quote) {
      if (char === quote) quote = null;
      else word += char;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '\\' || char === '#') return false;
    else if (char === ';' || char === '\n' || char === '&') {
      if (char === '&' && command[++index] !== '&') return false;
      flush();
      if (commands.at(-1).length) commands.push([]);
    } else if (/\s/.test(char)) flush();
    else word += char;
  }
  if (quote) return false;
  flush();
  const operations = commands.filter(words => words.length);
  const last = operations.at(-1) || [];
  const creates = words => words[0] === 'gh' && words[1] === 'pr' && ['create', 'new'].includes(words[2]);
  return creates(last) && operations.filter(creates).length === 1 &&
    !last.some(word => ['--help', '-h', '--web', '-w', '--dry-run'].includes(word.split('=')[0]));
}

// Parse a conservative straight-line subset without executing rollout source. Tool
// results can be printed directly, stored first, or printed from a static batch.
function literalArguments(node) {
  if (node?.type !== 'ObjectExpression') return null;
  const args = Object.create(null);
  for (const property of node.properties) {
    if (property.type !== 'Property' || property.computed || property.method || property.kind !== 'init') return null;
    const key = property.key.name ?? property.key.value;
    if (typeof key !== 'string' || Object.hasOwn(args, key)) return null;
    if (property.value.type === 'Literal') args[key] = property.value.value;
    // Approval prefixes are static metadata on real exec_command calls. Accept
    // only string literals here; never expand spreads or evaluate expressions.
    else if (key === 'prefix_rule' && property.value.type === 'ArrayExpression' &&
        property.value.elements.every(element => element?.type === 'Literal' && typeof element.value === 'string')) {
      args[key] = property.value.elements.map(element => element.value);
    } else return null;
  }
  return args;
}

function toolCommand(name, args) {
  if (!args) return null;
  if (name === 'exec_command') return { create: createsPull(args.cmd) };
  if (name === 'write_stdin' && (args.chars === undefined || typeof args.chars === 'string') && Number.isSafeInteger(args.session_id)) {
    return { session: args.session_id, input: Boolean(args.chars) };
  }
  return null;
}

function commandCalls(item) {
  try {
    if (item.type === 'function_call') {
      const name = item.name?.split('.').at(-1);
      if (!['exec_command', 'write_stdin'].includes(name)) return null;
      const args = JSON.parse(item.arguments);
      if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
      // JSON.parse alone accepts duplicate keys; the AST check rejects them.
      const ast = parse(`(${item.arguments})`, { ecmaVersion: 'latest' });
      const command = toolCommand(name, literalArguments(ast.body[0]?.expression));
      return command ? { calls: [command], inputs: command.input ? [command.session] : [] } : null;
    }
    if (item.type !== 'custom_tool_call' || item.name !== 'exec' || typeof item.input !== 'string') return null;
    if (!/\btools\.(?:exec_command|write_stdin)\s*\(/.test(item.input)) return null;
    const program = parse(item.input, { ecmaVersion: 'latest', sourceType: 'module' });
    const variables = new Map();
    const printed = [];
    const inputs = new Set();
    const member = (node, object, property) => node?.type === 'MemberExpression' && !node.computed &&
      node.object.type === 'Identifier' && node.object.name === object && node.property.name === property;
    function value(node) {
      if (node?.type === 'AwaitExpression') return value(node.argument);
      if (node?.type === 'Identifier') return variables.get(node.name);
      if (node?.type !== 'CallExpression' || node.arguments.length !== 1) return null;
      for (const name of ['exec_command', 'write_stdin']) {
        if (member(node.callee, 'tools', name)) {
          const command = toolCommand(name, literalArguments(node.arguments[0]));
          if (command?.input) inputs.add(command.session);
          return command;
        }
      }
      if (['all', 'allSettled'].some(name => member(node.callee, 'Promise', name)) && node.arguments[0].type === 'ArrayExpression') {
        const entries = node.arguments[0].elements.map(value);
        return entries.every(entry => entry && !Array.isArray(entry)) ? entries : null;
      }
      return null;
    }
    function statement(node) {
      if (node.type === 'VariableDeclaration' && node.kind === 'const') {
        for (const declaration of node.declarations) {
          if (declaration.id.type !== 'Identifier' || variables.has(declaration.id.name) ||
              ['tools', 'text', 'Promise'].includes(declaration.id.name)) return false;
          const result = value(declaration.init);
          if (!result) return false;
          variables.set(declaration.id.name, result);
        }
        return true;
      }
      if (node.type === 'ExpressionStatement') {
        const expression = node.expression;
        if (expression.type === 'CallExpression' && expression.callee.type === 'Identifier' &&
            expression.callee.name === 'text' && expression.arguments.length === 1) {
          const result = value(expression.arguments[0]);
          if (!result || Array.isArray(result)) return false;
          printed.push(result);
          return true;
        }
        return Boolean(value(expression));
      }
      if (node.type === 'ForOfStatement' && !node.await && node.left.type === 'VariableDeclaration' &&
          node.left.kind === 'const' && node.left.declarations.length === 1) {
        const id = node.left.declarations[0].id;
        const entries = value(node.right);
        if (id.type !== 'Identifier' || variables.has(id.name) || ['tools', 'text', 'Promise'].includes(id.name) || !Array.isArray(entries)) return false;
        for (const entry of entries) {
          variables.set(id.name, entry);
          const body = node.body.type === 'BlockStatement' ? node.body.body : [node.body];
          if (!body.every(statement)) return false;
          variables.delete(id.name);
        }
        return true;
      }
      return node.type === 'EmptyStatement';
    }
    return program.body.every(statement) ? { calls: printed, inputs: [...inputs] } : null;
  } catch { return null; }
}

function results(output) {
  const values = Array.isArray(output) ? output.map(part => part.text).filter(Boolean) : [output];
  return values.flatMap(value => {
    if (typeof value !== 'string') return [];
    try {
      const parsed = JSON.parse(value);
      return parsed?.status === 'fulfilled' ? [parsed.value] : [parsed];
    } catch {
      // Native exec_command/write_stdin render metadata before stdout. Anchor the
      // complete header so quoted metadata in arbitrary output is not evidence.
      const native = value.match(/^Chunk ID: [^\n]+\nWall time: \d+(?:\.\d+)? seconds\n(?:Process exited with code (-?\d+)| ?Process running with session ID (\d+))\n(?:Original token count: \d+\n)?(?:Final output|Output):\n([\s\S]*)$/);
      if (!native) return [];
      return [{ output: native[3], ...(native[1] !== undefined
        ? { exit_code: Number(native[1]) } : { session_id: Number(native[2]) }) }];
    }
  }).filter(value => value && typeof value === 'object');
}

function remember(map, key, value, limit = 512) {
  if (!map.has(key) && map.size >= limit) map.delete(map.keys().next().value);
  map.set(key, value);
}

function processRecord(line, state) {
  let event;
  try { event = JSON.parse(line); } catch { return; }
  const item = event.payload;
  const message = text => { if (text) { state.messages.delete(text); remember(state.messages, text, text, 3); } };
  if (event.type === 'event_msg' && item?.type === 'task_complete') message(item.last_agent_message);
  if (event.type !== 'response_item' || !item) return;
  if (item.type === 'message' && item.role === 'assistant' && item.phase === 'final_answer') {
    message((item.content || []).map(part => part.text || '').join('\n'));
  }
  if (['function_call', 'custom_tool_call'].includes(item.type)) remember(state.calls, item.call_id, commandCalls(item));
  if (!['function_call_output', 'custom_tool_call_output'].includes(item.type)) return;
  const commands = state.calls.get(item.call_id);
  if (!commands) return;
  const { calls, inputs } = commands;
  // Execution and printing can have different orders. Conservatively invalidate
  // every session receiving input in this wrapper, even if its result is unprinted.
  for (const session of inputs) state.sessions.delete(session);
  const output = results(item.output);
  // Printed results have a known static order, including unrelated tool commands.
  if (output.length !== calls.length) return;
  state.calls.delete(item.call_id);
  for (let index = 0; index < calls.length; index++) {
    const call = calls[index];
    // Keep result positions for active input in a mixed batch, but invalidate its
    // session: typed commands can no longer prove the original PR creation.
    if (call.input || inputs.includes(call.session) || inputs.includes(output[index].session_id)) continue;
    const session = state.sessions.get(call.session);
    if (!call.create && !session) continue;
    const result = output[index];
    if (result.exit_code != null) {
      if (call.session !== undefined) state.sessions.delete(call.session);
      if (result.session_id !== undefined) state.sessions.delete(result.session_id);
    }
    if (typeof result.output !== 'string') continue;
    const accumulated = Buffer.from((session?.output || '') + result.output).subarray(-tailBytes).toString('utf8');
    if (result.exit_code == null) {
      const sessionId = result.session_id ?? call.session;
      if (Number.isSafeInteger(sessionId)) remember(state.sessions, sessionId, { output: accumulated });
      continue;
    }
    if (result.exit_code !== 0) continue;
    const lines = accumulated.trim().split('\n').map(line => line.trim());
    const urls = lines.filter(line => {
      const pull = parsePullUrl(line);
      return pull && line === pullUrl(pull);
    });
    if (urls.length !== 1) continue;
    const url = lines.at(-1);
    const pull = parsePullUrl(url);
    if (pull && url === pullUrl(pull)) remember(state.pulls, `${repoKey(pull)}/${pull.number}`, pull);
  }
}

// Parse complete records in bounded chunks once, then parse only appended records.
// Validate the old prefix before reuse: a growing same-inode rewrite can otherwise
// preserve stale ownership even when its trailing bytes have not changed.
export function readRolloutPulls(path) {
  if (pending.has(path)) return pending.get(path);
  // The board's request deadline cannot release a shared scan in the Mac
  // process. Bound the promise shared by all callers, including the first.
  const controller = new AbortController();
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      // An incremental scan may already have mutated the cached parser.
      cache.delete(path);
      resolve({ pulls: [], messages: [] });
    }, scanTimeoutMs);
  });
  const operation = Promise.race([scanRolloutPulls(path, controller.signal), timeout]).finally(() => {
    clearTimeout(timer);
    pending.delete(path);
  });
  pending.set(path, operation);
  return operation;
}

async function scanRolloutPulls(path, signal) {
  const empty = { pulls: [], messages: [] };
  if (!path) return empty;
  let fd;
  try {
    const info = await stat(path, { bigint: true });
    signal.throwIfAborted();
    const version = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    const previous = cache.get(path);
    if (previous?.version === version) return previous.result;
    const size = Number(info.size);
    fd = await open(path, 'r');
    signal.throwIfAborted();
    let state = previous;
    let hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(tailBytes);
    if (state && info.ino === state.ino && size > state.offset) {
      let offset = 0;
      while (offset < state.offset) {
        const { bytesRead: count } = await fd.read(buffer, 0, Math.min(buffer.length, state.offset - offset), offset);
        signal.throwIfAborted();
        if (!count) break;
        hash.update(buffer.subarray(0, count));
        offset += count;
      }
      if (offset !== state.offset || hash.copy().digest('hex') !== state.digest) state = null;
    } else state = null;
    if (!state) {
      hash = createHash('sha256');
      state = { ino: info.ino, offset: 0, remainder: Buffer.alloc(0), skipping: false,
        calls: new Map(), sessions: new Map(), pulls: new Map(), messages: new Map() };
    }
    while (state.offset < size) {
      const { bytesRead: count } = await fd.read(buffer, 0, Math.min(buffer.length, size - state.offset), state.offset);
      signal.throwIfAborted();
      if (!count) break;
      state.offset += count;
      hash.update(buffer.subarray(0, count));
      // Buffer records until newline so multibyte UTF-8 cannot be split by reads.
      const data = Buffer.concat([state.remainder, buffer.subarray(0, count)]);
      let start = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, start)) {
        if (!state.skipping && end - start <= 1024 * 1024) processRecord(data.toString('utf8', start, end), state);
        state.skipping = false;
        start = end + 1;
      }
      const remainder = data.subarray(start);
      state.skipping ||= remainder.length > 1024 * 1024;
      state.remainder = state.skipping ? Buffer.alloc(0) : Buffer.from(remainder);
    }
    state.digest = hash.digest('hex');
    state.version = version;
    state.result = { pulls: [...state.pulls.values()], messages: [...state.messages.values()].reverse() };
    remember(cache, path, state);
    return state.result;
  } catch {
    if (!signal.aborted) cache.delete(path);
    return empty;
  } finally {
    await fd?.close();
  }
}
