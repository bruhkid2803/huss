// recordPiece captures one local microphone clip; micTrouble returns plain-language errors.
function abortError() {
  const error = new Error('Microphone recording stopped.');
  error.name = 'AbortError';
  return error;
}

function stopTracks(stream) {
  try {
    for (const track of stream?.getTracks?.() || []) {
      try { track.stop(); } catch {}
    }
  } catch {}
}

function waitForStream(pending, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(pending).then(stream => {
      if (settled || signal?.aborted) {
        stopTracks(stream);
        if (!settled) onAbort();
        return;
      }
      settled = true;
      cleanup();
      resolve(stream);
    }, error => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });
    if (signal?.aborted) onAbort();
  });
}

export function micTrouble(error) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      title: 'Microphone not allowed',
      help: 'Allow microphone access in the browser settings, then try again.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      title: 'No microphone found',
      help: 'Connect a microphone or turn on your laptop microphone, then try again.',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      title: 'Microphone is in use',
      help: 'Close the other app using your microphone, then try again.',
    };
  }
  return {
    title: 'Microphone could not start',
    help: 'Check that your microphone is connected and not blocked, then try again.',
  };
}

export async function recordPiece({ seconds = 3, onLevel, signal } = {}) {
  const mediaDevices = globalThis.navigator?.mediaDevices;
  if (!mediaDevices?.getUserMedia) throw Object.assign(new Error('Microphone is unavailable.'), { name: 'NotSupportedError' });
  if (signal?.aborted) throw abortError();

  let stream = null;
  let audioContext = null;
  let recorder = null;
  let interval = null;
  let timer = null;
  let abortHandler = null;
  let abortRequested = false;
  try {
    const pending = mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false,
    });
    stream = await waitForStream(pending, signal);
    if (signal?.aborted) throw abortError();

    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    const MediaRecorderClass = globalThis.MediaRecorder;
    if (!AudioContextClass || !MediaRecorderClass) throw Object.assign(new Error('Audio recording is unavailable.'), { name: 'NotSupportedError' });
    audioContext = new AudioContextClass();
    if (typeof audioContext.decodeAudioData !== 'function') throw Object.assign(new Error('Audio decoding is unavailable.'), { name: 'NotSupportedError' });
    try { await audioContext.resume?.(); } catch {}
    if (signal?.aborted) throw abortError();
    const source = audioContext.createMediaStreamSource(stream);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);

    const sendLevel = () => {
      if (typeof onLevel !== 'function') return;
      try {
        const values = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(values);
        let sum = 0;
        for (const value of values) sum += value * value;
        onLevel(Math.max(0, Math.min(1, Math.sqrt(sum / Math.max(1, values.length)))));
      } catch {}
    };
    sendLevel();
    interval = setInterval(sendLevel, 50);

    const chunks = [];
    let resolveRecording;
    let rejectRecording;
    const stopped = new Promise((resolve, reject) => {
      resolveRecording = resolve;
      rejectRecording = reject;
    });
    recorder = new MediaRecorderClass(stream);
    recorder.ondataavailable = event => {
      if (event?.data?.size) chunks.push(event.data);
    };
    recorder.onerror = event => rejectRecording(event?.error || new Error('Microphone recording failed.'));
    recorder.onstop = () => resolveRecording();
    const stop = () => {
      try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (error) { rejectRecording(error); }
    };
    abortHandler = () => {
      abortRequested = true;
      stop();
    };
    signal?.addEventListener('abort', abortHandler, { once: true });
    recorder.start();
    const duration = Number.isFinite(seconds) ? Math.max(0.05, Math.min(30, seconds)) : 3;
    timer = setTimeout(stop, duration * 1000);
    await stopped;
    if (abortRequested || signal?.aborted) throw abortError();

    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    const bytes = await blob.arrayBuffer();
    if (!bytes.byteLength) throw new Error('Microphone recording was empty.');
    const decoded = await audioContext.decodeAudioData(bytes.slice(0));
    if (signal?.aborted) throw abortError();
    const channels = [];
    for (let i = 0; i < decoded.numberOfChannels; i++) channels.push(new Float32Array(decoded.getChannelData(i)));
    return { channels, sampleRate: decoded.sampleRate };
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (interval !== null) clearInterval(interval);
    if (abortHandler) signal?.removeEventListener('abort', abortHandler);
    try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch {}
    stopTracks(stream);
    try { await audioContext?.close?.(); } catch {}
  }
}
