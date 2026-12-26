// Exports openCamera, stopCamera, listCameras, and cameraTrouble.

const CONSTRAINTS = {
  audio: false,
  video: {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30 },
  },
};

const MAY_PASS = new Set(['NotReadableError', 'TrackStartError', 'NotFoundError', 'DevicesNotFoundError']);

function abortError() {
  return new DOMException('Camera start aborted', 'AbortError');
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function waitForDimensions(video, signal) {
  if (video.videoWidth > 0 && video.videoHeight > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onReady);
      video.removeEventListener('loadeddata', onReady);
      signal?.removeEventListener('abort', onAbort);
    };
    const onReady = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        cleanup();
        resolve();
      }
    };
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    video.addEventListener('loadedmetadata', onReady);
    video.addEventListener('loadeddata', onReady);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function cameraTrouble(error) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      title: 'Camera not allowed',
      help: 'Allow it with the camera sign at the top of this window. When Windows blocks it: Settings, Privacy & security, Camera.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      title: 'No camera found',
      help: 'Plug in a camera or turn on your laptop camera, then try again.',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      title: 'Camera is in use',
      help: 'Close Teams, Zoom, or the Camera app, then try again.',
    };
  }
  return {
    title: 'Camera could not start',
    help: 'Check that your camera is connected and not blocked, then try again.',
  };
}

export function stopCamera(video) {
  const stream = video?.srcObject;
  if (stream && typeof stream.getTracks === 'function') {
    for (const track of stream.getTracks()) track.stop();
  }
  if (video) video.srcObject = null;
}

function constraintsFor(deviceId) {
  // A phone gets the camera beside its screen. A camera that somebody chose must win, so then this wish stays out.
  const wish = typeof deviceId === 'string' && deviceId ? { deviceId: { ideal: deviceId } } : { facingMode: 'user' };
  return { audio: false, video: { ...CONSTRAINTS.video, ...wish } };
}

export async function listCameras() {
  const mediaDevices = globalThis.navigator?.mediaDevices;
  if (!mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d && d.kind === 'videoinput' && d.deviceId && typeof d.label === 'string' && d.label.trim())
      .map((d) => ({ id: d.deviceId, name: d.label.trim() }));
  } catch {
    return [];
  }
}

export async function openCamera(video, { deviceId, signal, retryMs = 2000, retryIntervalMs = 250 } = {}) {
  const mediaDevices = globalThis.navigator?.mediaDevices;
  if (!mediaDevices?.getUserMedia) {
    throw new DOMException('Camera is unavailable', 'NotSupportedError');
  }

  const constraints = constraintsFor(deviceId);
  const deadline = Date.now() + retryMs;
  let stream;

  while (true) {
    if (signal?.aborted) throw abortError();
    try {
      stream = await mediaDevices.getUserMedia(constraints);
      break;
    } catch (err) {
      // Right after a start or a wake-up, Windows can say "in use" or "not found" for a moment.
      const canPass = MAY_PASS.has(err?.name);
      const remaining = deadline - Date.now();
      if (!canPass || remaining <= 0) throw err;
      await wait(Math.min(retryIntervalMs, remaining), signal);
    }
  }

  if (signal?.aborted) {
    for (const track of stream.getTracks()) track.stop();
    throw abortError();
  }

  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;

  try {
    await video.play();
    await waitForDimensions(video, signal);
  } catch (err) {
    stopCamera(video);
    throw err;
  }

  if (signal?.aborted) {
    stopCamera(video);
    throw abortError();
  }

  return stream;
}
