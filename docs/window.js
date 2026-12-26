(() => {
  // Only the laptop app has a server of its own. It stops when its last window closes.
  const alive = ['127.0.0.1', 'localhost'].includes(location.hostname) ? new EventSource('/alive') : null;
  const born = performance.timeOrigin;
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('huss-cam-window') : null;
  let replaced = false;

  const isNewer = (msg) =>
    msg &&
    typeof msg.born === 'number' &&
    typeof msg.id === 'string' &&
    (msg.born > born || (msg.born === born && msg.id > id));

  const isOlder = (msg) =>
    msg &&
    typeof msg.born === 'number' &&
    typeof msg.id === 'string' &&
    (msg.born < born || (msg.born === born && msg.id < id));

  if (channel) {
    channel.addEventListener('message', (event) => {
      if (replaced) return;
      const msg = event.data;
      if (isNewer(msg)) {
        replaced = true;
        channel.close();
        alive?.close();
        window.dispatchEvent(new Event('replaced'));
        window.close();
      } else if (isOlder(msg)) {
        channel.postMessage({ born, id });
      }
    });
    channel.postMessage({ born, id });
  }

  const cleanup = () => {
    alive?.close();
    if (channel) channel.close();
  };

  window.addEventListener('pagehide', cleanup);
  window.addEventListener('beforeunload', cleanup);
})();
