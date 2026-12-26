// Exports the two recorders that take turns for replay.js, without canvas or page, and the choice of the file type.

const SHORTEST_MS = 2000;
const TRIES = 3;

export const REPLAY_TYPES = [
  'video/mp4;codecs="avc1.42E01F,mp4a.40.2"',
  'video/mp4',
  'video/webm;codecs="h264,opus"',
  'video/webm;codecs="vp8,opus"',
];

export function selectReplayType(Recorder) {
  if (typeof Recorder?.isTypeSupported !== 'function') return null;
  return REPLAY_TYPES.find((type) => Recorder.isTypeSupported(type)) ?? null;
}

// A recording cannot be cut at its beginning. So a new recorder starts every `seconds` seconds and runs for twice as long:
// the older one always holds at least the last `seconds` seconds. Its file is complete only after it has stopped.
export function createReplayRing({
  stream,
  seconds = 10,
  now = () => performance.now(),
  Recorder = globalThis.MediaRecorder,
  type = selectReplayType(Recorder),
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
  onTrouble = () => {},
} = {}) {
  const span = seconds * 1000;
  let active = []; // the older one first
  let timer = null;
  let nextAt = 0;
  let failures = 0;
  let isOn = false;

  function drop(entry) {
    active = active.filter((item) => item !== entry);
    entry.recorder.onerror = null;
    entry.recorder.onstop = null;
    try {
      if (entry.recorder.state !== 'inactive') entry.recorder.stop();
    } catch {}
  }

  function stop() {
    isOn = false;
    clearTimer(timer);
    active.forEach(drop);
  }

  function failed(entry) {
    if (entry) drop(entry);
    failures = entry && now() - entry.startedAt >= SHORTEST_MS ? 1 : failures + 1;
    if (failures < TRIES) return begin();
    stop();
    onTrouble();
  }

  function begin() {
    try {
      const recorder = new Recorder(stream, { mimeType: type, videoBitsPerSecond: 4000000 });
      const entry = { recorder, startedAt: now() };
      recorder.onerror = () => failed(entry);
      recorder.onstop = () => failed(entry);
      recorder.start();
      active.push(entry);
    } catch {
      failed();
    }
  }

  function wait() {
    clearTimer(timer);
    if (!isOn) return;
    nextAt = now() + span;
    timer = setTimer(turn, span);
  }

  function turn() {
    // After the page slept, all of them are too old and it begins anew. A timer may also come some milliseconds early.
    const heir = active.findLast(({ startedAt }) => now() - startedAt > span - 50 && now() - startedAt <= 2 * span);
    active.filter((entry) => entry !== heir).forEach(drop);
    begin();
    wait();
  }

  function start() {
    stop();
    failures = 0;
    isOn = true;
    begin();
    wait();
    return isOn;
  }

  async function take() {
    if (isOn && now() >= nextAt) turn();
    const entry = active[0];
    if (!entry || now() - entry.startedAt < SHORTEST_MS) return null;
    const { recorder, startedAt } = entry;
    const durationMs = now() - startedAt;
    const parts = [];
    active.shift();
    const ended = new Promise((resolve) => {
      const limit = setTimer(resolve, 3000);
      recorder.ondataavailable = (event) => {
        if (event.data?.size) parts.push(event.data);
      };
      recorder.onerror = null;
      recorder.onstop = () => {
        clearTimer(limit);
        resolve();
      };
    });
    recorder.stop();
    begin();
    wait();
    await ended;
    return parts.length ? { parts, startedAt, durationMs } : null;
  }

  return {
    start,
    stop,
    take,
    get isOn() {
      return isOn;
    },
  };
}
