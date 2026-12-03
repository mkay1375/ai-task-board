export function createBoardStream(snapshot) {
  const clients = new Set();
  let pending;
  function send(res, message) {
    if (res.destroyed || res.writableLength > 1024 * 1024) {
      clients.delete(res);
      res.destroy();
      return;
    }
    res.write(message);
  }
  const heartbeat = setInterval(() => {
    for (const res of clients) send(res, ': keepalive\n\n');
  }, 15000);
  heartbeat.unref();
  return {
    connect(req, res) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      req.socket.setNoDelay(true);
      res.flushHeaders();
      clients.add(res);
      res.on('close', () => clients.delete(res));
      send(res, `retry: 1000\nevent: board\ndata: ${JSON.stringify(snapshot())}\n\n`);
    },
    publish() {
      pending ||= setTimeout(() => {
        pending = null;
        if (!clients.size) return;
        const message = `event: board\ndata: ${JSON.stringify(snapshot())}\n\n`;
        for (const res of clients) send(res, message);
      }, 10);
      pending.unref();
    },
    close() {
      clearInterval(heartbeat);
      clearTimeout(pending);
      for (const res of clients) res.destroy();
      clients.clear();
    },
  };
}
