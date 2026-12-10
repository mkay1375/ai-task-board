import { createServer } from 'node:http';
import { once } from 'node:events';
import { openConnectorStore } from '../../src/connector/bridge.mjs';

// Synthetic connector protocol server for native-dispatch tests. Production
// routing, input limits and origin checks are exercised by server-storage tests.
export async function startConnectorApi(directory, instances) {
  const queue = openConnectorStore(directory);
  const server = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      const method = request.url.split('/').at(-1);
      let value;
      if (method === 'instances') value = { instances: instances.publicList() };
      else if (method === 'claim') { queue.cleanup(); value = { request: queue.claim() }; }
      else if (method === 'complete-part') { queue.completePart(body.id, body.part, body.data, body.final); value = { ok: true }; }
      else if (method === 'complete') { queue.complete(body.id, body.result); value = { ok: true }; }
      else if (method === 'notify') { queue.notify(); value = { ok: true }; }
      else throw new Error('Unknown connector test route');
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: error.message })); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { port: server.address().port,
    async close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); queue.close(); } };
}
