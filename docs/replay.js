// Exports the local replay canvas, stamps, recorder control, and fileName helper.

import { createReplayRing, selectReplayType } from './replay-ring.js';

const INK = '#15120E';
const RED = '#E1251B';
const PAPER = '#FFC61A';
const STICKER = '#F6EBD2';
const FRAME_MS = 1000 / 30;
const STAMP_MS = 700;

function even(value) {
  return Math.max(2, Math.round(value / 2) * 2);
}

function canvasSize(video) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!(vw > 0 && vh > 0)) return null;
  const scale = Math.min(1, 960 / vw);
  return { width: even(vw * scale), height: even(vh * scale), videoWidth: vw, videoHeight: vh };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function fileExtension(type) {
  return String(type || '').toLowerCase().includes('webm') ? 'webm' : 'mp4';
}

export function fileName(date = new Date(), type = 'video/mp4') {
  const value = date instanceof Date ? date : new Date(date);
  const pad = number => String(number).padStart(2, '0');
  const stamp = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}-${pad(value.getHours())}${pad(value.getMinutes())}`;
  return `huss-cam-${stamp}.${fileExtension(type)}`;
}

export function createReplay({
  video,
  overlay,
  getSound = () => null,
  seconds = 10,
  now = () => performance.now(),
  Recorder = globalThis.MediaRecorder,
  makeCanvas = () => globalThis.document.createElement('canvas'),
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = id => globalThis.clearTimeout(id),
} = {}) {
  let canvas = null;
  let context = null;
  let held = null;
  let isHeld = false;
  let size = null;
  let capture = null;
  let ring = null;
  let lastDraw = -Infinity;
  let stamps = [];
  let currentBanner = null;
  let count = 0;
  let type = null;
  let isWanted = false;
  let onTrouble = () => {};

  function notifyTrouble() {
    isWanted = false;
    stopRecording();
    try { onTrouble(); } catch {}
  }

  function ensureCanvas() {
    if (canvas) return Boolean(context);
    try {
      canvas = makeCanvas();
      context = canvas?.getContext?.('2d') || null;
    } catch {
      canvas = null;
      context = null;
    }
    return Boolean(context);
  }

  function stopCapture() {
    const tracks = capture?.getVideoTracks?.() || capture?.getTracks?.().filter(track => track.kind === 'video') || [];
    for (const track of tracks) {
      try { track.stop(); } catch {}
    }
    capture = null;
    ring = null;
  }

  function stopRecording() {
    const current = ring;
    ring = null;
    current?.stop();
    stopCapture();
  }

  function addSound(stream) {
    if (!stream?.getAudioTracks || !capture?.addTrack) return;
    for (const track of stream.getAudioTracks()) {
      try { capture.addTrack(track); } catch {}
    }
  }

  function beginRecording(next) {
    stopRecording();
    type = selectReplayType(Recorder);
    if (!type || !ensureCanvas() || typeof canvas.captureStream !== 'function') {
      notifyTrouble();
      return false;
    }
    size = next;
    canvas.width = next.width;
    canvas.height = next.height;
    try {
      capture = canvas.captureStream(30);
      let sound = null;
      try { sound = getSound(); } catch {}
      addSound(sound);
    } catch {
      notifyTrouble();
      return false;
    }
    ring = createReplayRing({
      stream: capture,
      seconds,
      now,
      Recorder,
      type,
      setTimer,
      clearTimer,
      onTrouble: notifyTrouble,
    });
    return ring.start();
  }

  // Without a camera picture yet, the first draw() begins the recording.
  function start() {
    stop();
    isWanted = true;
    const next = canvasSize(video);
    if (next) beginRecording(next);
  }

  function stop() {
    isWanted = false;
    stopRecording();
    stamps = [];
    currentBanner = null;
    lastDraw = -Infinity;
    isHeld = false;
    if (canvas) canvas.width = canvas.height = 0;
    if (held) held.width = held.height = 0;
  }

  // Keeps the picture that the tracking is about to look at. Call it right before that, and draw() when the overlay shows
  // what was found: on a newer picture the lines would lie beside the hand.
  function hold() {
    const next = isWanted && canvasSize(video);
    if (!next) return;
    held ??= makeCanvas();
    if (held.width !== next.width || held.height !== next.height) {
      held.width = next.width;
      held.height = next.height;
    }
    held.getContext('2d').drawImage(video, 0, 0, next.width, next.height);
    isHeld = true;
  }

  function draw(t) {
    const next = isWanted && canvasSize(video);
    if (!next) return false;
    const isNew = !ring || size.videoWidth !== next.videoWidth || size.videoHeight !== next.videoHeight;
    if (isNew && !beginRecording(next)) return false;
    const at = Number.isFinite(t) ? t : now();
    if (!isNew && at - lastDraw < FRAME_MS - 2) return false;
    lastDraw = at;

    context.setTransform(-1, 0, 0, 1, size.width, 0);
    context.drawImage(isHeld ? held : video, 0, 0, size.width, size.height);
    isHeld = false;
    context.setTransform(1, 0, 0, 1, 0, 0);
    if (overlay?.width > 0 && overlay?.height > 0) context.drawImage(overlay, 0, 0, size.width, size.height);

    stamps = stamps.filter(stamp => at - stamp.at < STAMP_MS);
    for (const stamp of stamps) drawStamp(stamp, at);
    if (currentBanner && at - currentBanner.at < 2500) drawBanner(currentBanner.text);
    else currentBanner = null;
    drawFooter();
    return true;
  }

  function drawStamp(stamp, at) {
    const age = at - stamp.at;
    const pop = clamp(age / 80, 0, 1);
    const eased = 1 - (1 - pop) ** 3;
    const rate = Number.isFinite(stamp.rate) ? stamp.rate : 1;
    const scale = 0.85 + clamp((rate - 0.6) / 1.6, 0, 1) * 0.65;
    const popScale = scale * (0.4 + eased * 0.6);
    const fade = age > 600 ? clamp((700 - age) / 100, 0, 1) : 1;
    const y = stamp.y * size.height / size.videoHeight;
    context.save();
    context.font = `400 ${Math.round(Math.max(50, size.height * 0.17))}px Impact, 'Arial Black', sans-serif`;
    const half = Math.min(size.width, (context.measureText(stamp.text).width + 24) * scale) / 2;
    const x = clamp(size.width - stamp.x * size.width / size.videoWidth, half, size.width - half);
    context.translate(x, y);
    context.rotate((stamp.to === 'right' ? -6 : 6) * Math.PI / 180);
    context.scale(popScale, popScale);
    context.globalAlpha = fade;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    context.shadowColor = INK;
    context.shadowBlur = 0;
    context.shadowOffsetX = 6;
    context.shadowOffsetY = 6;
    context.lineWidth = 16;
    context.strokeStyle = STICKER;
    context.strokeText(stamp.text, 0, 0);
    context.shadowOffsetX = 0;
    context.shadowOffsetY = 0;
    context.lineWidth = 7;
    context.strokeStyle = INK;
    context.strokeText(stamp.text, 0, 0);
    context.fillStyle = RED;
    context.fillText(stamp.text, 0, 0);
    context.restore();
  }

  function drawBanner(text) {
    const fontSize = Math.max(24, size.height * 0.07);
    const padX = Math.max(14, fontSize * 0.35);
    const padY = Math.max(8, fontSize * 0.2);
    context.save();
    context.font = `700 ${Math.round(fontSize)}px Bahnschrift, 'Arial Narrow', Arial, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const measured = context.measureText(text).width;
    const width = Math.min(size.width - 24, measured + padX * 2);
    const height = fontSize + padY * 2;
    const x = (size.width - width) / 2;
    const y = Math.max(12, size.height * 0.035);
    context.fillStyle = STICKER;
    context.fillRect(x, y, width, height);
    context.strokeStyle = INK;
    context.lineWidth = 4;
    context.strokeRect(x, y, width, height);
    context.fillStyle = RED;
    context.fillText(text, size.width / 2, y + height / 2, width - padX);
    context.restore();
  }

  function drawFooter() {
    const fontSize = Math.max(18, Math.min(28, size.height * 0.045));
    const padX = Math.max(10, fontSize * 0.45);
    const padY = Math.max(5, fontSize * 0.25);
    const bottom = size.height - Math.max(10, fontSize * 0.3);
    context.save();
    context.font = `700 ${Math.round(fontSize)}px Bahnschrift, 'Arial Narrow', Arial, sans-serif`;
    context.textBaseline = 'middle';
    for (const item of [
      { text: 'HUSS CAM', left: true },
      { text: String(count), left: false },
    ]) {
      const textWidth = context.measureText(item.text).width;
      const width = textWidth + padX * 2;
      const height = fontSize + padY * 2;
      const x = item.left ? 12 : size.width - width - 12;
      const y = bottom - height;
      context.fillStyle = INK;
      context.fillRect(x, y, width, height);
      context.fillStyle = item.left ? PAPER : STICKER;
      context.textAlign = item.left ? 'left' : 'right';
      context.fillText(item.text, item.left ? x + padX : x + width - padX, y + height / 2);
    }
    context.restore();
  }

  function stamp({ text, x, y, rate = 1, to = 'right' } = {}) {
    if (typeof text !== 'string' || !Number.isFinite(x) || !Number.isFinite(y)) return;
    stamps.push({ text, x, y, rate, to, at: now() });
    if (stamps.length > 64) stamps.splice(0, stamps.length - 64);
  }

  function banner(text) {
    if (typeof text !== 'string' || !text) {
      currentBanner = null;
      return;
    }
    currentBanner = { text, at: now() };
  }

  function setCount(value) {
    count = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  }

  // The file is complete only after its recorder has stopped, so the answer comes a moment later.
  async function take() {
    const snapshot = await ring?.take();
    if (!snapshot) return null;
    const blob = new Blob(snapshot.parts, { type });
    return { blob, type: blob.type, extension: fileExtension(blob.type), seconds: Math.round(snapshot.durationMs / 1000) };
  }

  return {
    start,
    stop,
    hold,
    draw,
    stamp,
    banner,
    setCount,
    take,
    get isOn() { return Boolean(ring?.isOn); },
    get onTrouble() { return onTrouble; },
    set onTrouble(callback) { onTrouble = typeof callback === 'function' ? callback : () => {}; },
  };
}
