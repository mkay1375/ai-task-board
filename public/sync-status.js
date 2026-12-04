// Keep short background reads quiet without delaying data or error delivery.
export function createSyncStatus(render, formatTime, delayMs = 1500) {
  let board = {};
  let timer;
  let busy = false;
  function cancelDelay() {
    clearTimeout(timer);
    timer = undefined;
  }
  function publish() {
    render({ busy, text: busy ? 'Syncing…' : board.lastSync
      ? `Synced at ${formatTime(board.lastSync)}` : 'Waiting for first sync' });
  }
  return {
    update(data) {
      board = data;
      if (Object.values(board.sources || {}).some(Boolean)) {
        this.error('Sync issue');
        return;
      }
      if (!board.refreshing) {
        cancelDelay();
        busy = false;
      } else if (!busy && timer === undefined) {
        timer = setTimeout(() => {
          timer = undefined;
          busy = true;
          publish();
        }, delayMs);
      }
      publish();
    },
    startManual() {
      cancelDelay();
      busy = true;
      publish();
    },
    error(text) {
      cancelDelay();
      busy = false;
      render({ busy, text });
    },
  };
}
