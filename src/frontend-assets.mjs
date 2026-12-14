import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDirectory = fileURLToPath(new URL('../frontend/dist/', import.meta.url));
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.wav': 'audio/wav',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

export async function readFrontendFile(path, directory = frontendDirectory) {
  let decoded;
  try { decoded = decodeURIComponent(path); } catch { return null; }
  if (decoded.includes('\\') || decoded.includes('\0')) return null;
  const entry = decoded === '/' || /^\/chats\/[\w-]+$/.test(decoded);
  if (!entry && !decoded.startsWith('/assets/')) return null;
  const name = entry ? 'index.html' : decoded.slice(1);
  const type = types[extname(name)];
  if (!type) return null;
  try {
    const root = await realpath(directory);
    const file = await realpath(resolve(root, name));
    const assetRoot = resolve(root, 'assets') + sep;
    if (entry ? file !== resolve(root, 'index.html') : !file.startsWith(assetRoot)) return null;
    return { body: await readFile(file), type };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) return null;
    throw error;
  }
}
