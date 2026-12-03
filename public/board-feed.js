export function createBoardFeed({ fetchBoard, onBoard, onError, EventSource = globalThis.EventSource }) {
  let sequence = 0;
  let timer;
  let connected = false;
  let closed = false;
  let events;
  function schedulePoll() {
    clearTimeout(timer);
    if (!closed) timer = setTimeout(load, connected ? 30000 : 3000);
  }
  async function load() {
    if (closed) return;
    clearTimeout(timer);
    const current = ++sequence;
    try {
      const data = await fetchBoard();
      if (current === sequence && !closed) onBoard(data);
    } catch (error) {
      if (current === sequence && !closed) onError(error);
    } finally {
      if (current === sequence) schedulePoll();
    }
  }
  if (EventSource) {
    events = new EventSource('/api/events');
    events.onopen = () => { connected = true; schedulePoll(); };
    events.onerror = () => {
      const wasConnected = connected;
      connected = false;
      // Reconnect attempts must not keep postponing the fallback poll.
      if (wasConnected) schedulePoll();
    };
    events.addEventListener('board', event => {
      if (closed) return;
      try {
        const data = JSON.parse(event.data);
        ++sequence; // Ignore an older HTTP response still in flight.
        onBoard(data);
        schedulePoll();
      } catch { void load(); }
    });
  }
  return {
    load,
    close() { closed = true; ++sequence; clearTimeout(timer); events?.close(); },
  };
}
