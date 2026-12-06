import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { parsePullUrl, pullUrl, repoKey } from './github.mjs';

const cache = new Map();
const tailBytes = 64 * 1024;

// Deliberately recognize a small static command subset, never evaluate shell or JS.
// A quoted mention, PR inspection, or command after creation cannot prove ownership.
function createsPull(command) {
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

// Flat literal arguments cover ordinary tool calls without interpreting JavaScript.
// Reject duplicate keys, spreads, nested values, getters, and computed expressions.
function literalArguments(source) {
  const args = Object.create(null);
  const entry = /\s*(?:"((?:\\.|[^"\\])*)"|([A-Za-z_$][\w$]*))\s*:\s*("(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?|true|false|null)\s*(,|$)/y;
  let offset = 0;
  while (source.slice(offset).trim()) {
    entry.lastIndex = offset;
    const match = entry.exec(source);
    if (!match) return null;
    const key = match[1] === undefined ? match[2] : JSON.parse(`"${match[1]}"`);
    if (Object.hasOwn(args, key)) return null;
    args[key] = JSON.parse(match[3]);
    offset = entry.lastIndex;
  }
  return args;
}

function commandCall(item) {
  let name;
  let args;
  try {
    if (item.type === 'function_call') {
      name = item.name?.split('.').at(-1);
      const source = item.arguments?.trim();
      if (!source?.startsWith('{') || !source.endsWith('}')) return null;
      args = literalArguments(source.slice(1, -1));
    } else if (item.type === 'custom_tool_call' && item.name === 'exec' && typeof item.input === 'string') {
      const match = item.input.match(/^\s*(?:text\(\s*)?await tools\.(exec_command|write_stdin)\(\s*\{([\s\S]*)\}\s*\)\s*\)?;?\s*$/);
      if (!match) return null;
      name = match[1];
      args = literalArguments(match[2]);
    }
  } catch { return null; }
  if (!args) return null;
  if (name === 'exec_command') return { create: createsPull(args.cmd) };
  if (name === 'write_stdin' && (args.chars === undefined || args.chars === '') && Number.isSafeInteger(args.session_id)) {
    return { session: args.session_id };
  }
  return null;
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

export function readRolloutPulls(path) {
  const empty = { pulls: [], messages: [] };
  if (!path) return empty;
  let fd;
  try {
    const info = statSync(path, { bigint: true });
    const version = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    const previous = cache.get(path);
    if (previous?.version === version) return previous.result;
    const size = Number(info.size);
    const length = Math.min(size, tailBytes);
    const buffer = Buffer.allocUnsafe(length);
    fd = openSync(path, 'r');
    const count = readSync(fd, buffer, 0, length, size - length);
    const lines = buffer.toString('utf8', 0, count).split('\n');
    if (size > length) lines.shift(); // Never parse a partial first record.
    const calls = new Map();
    const sessions = new Map();
    const pulls = new Map();
    const messages = [];
    for (const line of lines) {
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      const item = event.payload;
      if (event.type === 'event_msg' && item?.type === 'task_complete' && item.last_agent_message) messages.push(item.last_agent_message);
      if (event.type !== 'response_item' || !item) continue;
      if (item.type === 'message' && item.role === 'assistant' && item.phase === 'final_answer') {
        const text = (item.content || []).map(part => part.text || '').join('\n');
        if (text) messages.push(text);
      }
      if (['function_call', 'custom_tool_call'].includes(item.type)) calls.set(item.call_id, commandCall(item));
      if (!['function_call_output', 'custom_tool_call_output'].includes(item.type)) continue;
      const call = calls.get(item.call_id);
      if (!call) continue;
      const session = sessions.get(call.session);
      if (!call.create && !session) continue;
      const output = results(item.output);
      // Multiple returned operations cannot be reliably associated with one command.
      if (output.length !== 1) continue;
      const result = output[0];
      if (result.exit_code != null) {
        if (call.session !== undefined) sessions.delete(call.session);
        if (result.session_id !== undefined) sessions.delete(result.session_id);
      }
      if (typeof result.output !== 'string') continue;
      // Poll output contains only newly emitted bytes. Keep a bounded suffix until
      // successful completion, including URLs split across multiple chunks.
      const accumulated = Buffer.from((session?.output || '') + result.output).subarray(-tailBytes).toString('utf8');
      if (result.exit_code == null) {
        const sessionId = result.session_id ?? call.session;
        if (Number.isSafeInteger(sessionId)) sessions.set(sessionId, { output: accumulated });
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
      if (pull && url === pullUrl(pull)) pulls.set(`${repoKey(pull)}/${pull.number}`, pull);
    }
    const result = { pulls: [...pulls.values()], messages: [...new Set(messages)].reverse().slice(0, 3) };
    // Bound lifetime memory independently of the number of sessions ever visited.
    if (cache.size >= 512) cache.delete(cache.keys().next().value);
    cache.set(path, { version, result });
    return result;
  } catch {
    return empty;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
