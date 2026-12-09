import { connectorResponseChunkCharacters } from './bridge.mjs';

export function connectorHttpClient(port = process.env.AI_BOARD_PORT || 4177) {
  if (!/^\d+$/.test(String(port)) || Number(port) < 1024 || Number(port) > 65535) throw new Error('Invalid board connector port.');
  const base = `http://127.0.0.1:${port}`;
  return async (method, body) => {
    const response = await fetch(`${base}/api/connector/${method}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: base, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(5000),
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || `Connector HTTP ${response.status}`);
    return value;
  };
}

// Large history replies have no aggregate HTTP-body cap: send bounded pieces,
// then let the server assemble and complete the existing request atomically.
export async function completeConnectorResponse(request, id, result) {
  const serialized = JSON.stringify(result);
  if (serialized.length <= connectorResponseChunkCharacters) return request('complete', { id, result });
  for (let offset = 0, part = 0; offset < serialized.length; offset += connectorResponseChunkCharacters, part++) {
    await request('complete-part', { id, part, data: serialized.slice(offset, offset + connectorResponseChunkCharacters),
      final: offset + connectorResponseChunkCharacters >= serialized.length });
  }
}
