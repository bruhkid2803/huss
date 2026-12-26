// Exports createStudio and pure waveform helpers: hasAudioSignal, defaultSelection, moveHandle, and spreadMarkers.

import { checkFile, cutPiece, findMoments, peaksOf, saveSound } from './clip.js';
import { micTrouble, recordPiece } from './mic.js';

const MIN_SPAN = 0.05;
const MAX_SPAN = 5;
const STEP_S = 0.01;
const BIG_STEP_S = 0.1;
const LONGEST_S = 600;
const INK = '#15120E';
const RED = '#E1251B';
const PAPER = '#FFC61A';
const STICKER = '#F6EBD2';

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function roundMs(seconds) {
  return Math.round(seconds * 1000) / 1000;
}

export function hasAudioSignal(channels, threshold = 1e-4) {
  if (!Array.isArray(channels) || !channels.length) return false;
  for (const channel of channels) {
    if (!channel || !channel.length) continue;
    for (let i = 0; i < channel.length; i++) {
      const value = channel[i];
      if (Number.isFinite(value) && Math.abs(value) > threshold) return true;
    }
  }
  return false;
}

function clampRange(rawStart, rawEnd, duration) {
  let start = clamp(rawStart, 0, Math.max(0, duration - MIN_SPAN));
  let end = clamp(rawEnd, start + MIN_SPAN, Math.min(duration, start + MAX_SPAN));
  if (end - start < MIN_SPAN) start = Math.max(0, end - MIN_SPAN);
  return { start: roundMs(start), end: roundMs(end) };
}

export function defaultSelection(channels, sampleRate, moments = []) {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 0;
  const length = channels?.[0]?.length || 0;
  if (!rate || !length) return null;
  const duration = length / rate;
  if (duration < MIN_SPAN) return null;
  if (!hasAudioSignal(channels)) return null;

  const first = Array.isArray(moments) && moments[0];
  if (first && Number.isFinite(first.start) && Number.isFinite(first.end)) {
    return clampRange(first.start, first.end, duration);
  }

  let peak = 0;
  for (const channel of channels) {
    for (let i = 0; i < length; i++) {
      const amp = Math.abs(channel[i] || 0);
      if (amp > peak) peak = amp;
    }
  }
  const threshold = peak * 0.05;
  let firstLoud = 0;
  outer: for (; firstLoud < length; firstLoud++) {
    for (const channel of channels) {
      if (Math.abs(channel[firstLoud] || 0) >= threshold) break outer;
    }
  }
  const start = clamp(firstLoud / rate - 0.01, 0, Math.max(0, duration - MIN_SPAN));
  const end = clamp(start + Math.min(1.5, duration - start), start + MIN_SPAN, Math.min(duration, start + MAX_SPAN));
  return { start: roundMs(start), end: roundMs(end) };
}

export function moveHandle({ start, end, duration, which, target, minSpan = MIN_SPAN, maxSpan = MAX_SPAN }) {
  if (!Number.isFinite(duration) || duration <= 0) return { start: 0, end: 0 };
  const spanMin = Math.min(minSpan, duration);
  const spanMax = Math.min(maxSpan, duration);
  let nextStart = clamp(Number.isFinite(start) ? start : 0, 0, duration);
  let nextEnd = clamp(Number.isFinite(end) ? end : duration, 0, duration);
  if (nextEnd < nextStart) [nextStart, nextEnd] = [nextEnd, nextStart];

  const cleanTarget = clamp(Number.isFinite(target) ? target : 0, 0, duration);
  if (which === 'start') {
    const low = Math.max(0, nextEnd - spanMax);
    const high = Math.max(0, nextEnd - spanMin);
    nextStart = clamp(cleanTarget, low, high);
  } else {
    const low = Math.min(duration, nextStart + spanMin);
    const high = Math.min(duration, nextStart + spanMax);
    nextEnd = clamp(cleanTarget, low, high);
  }
  return { start: roundMs(nextStart), end: roundMs(nextEnd) };
}

export function spreadMarkers(moments, duration, minGapPct = 7) {
  if (!Array.isArray(moments) || !moments.length || !(duration > 0)) return [];
  const items = moments.map((moment, index) => {
    const mid = clamp(((moment.start + moment.end) * 0.5 / duration) * 100, 3, 97);
    return { index, number: index + 1, moment, rawPct: mid, pct: mid };
  });
  const ordered = [...items].sort((a, b) => a.rawPct - b.rawPct);
  const gap = Math.min(minGapPct, ordered.length > 1 ? 94 / (ordered.length - 1) : minGapPct);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].pct < ordered[i - 1].pct + gap) {
      ordered[i].pct = ordered[i - 1].pct + gap;
    }
  }
  const overflow = ordered.at(-1).pct - 97;
  if (overflow > 0) {
    ordered.at(-1).pct = 97;
    for (let i = ordered.length - 2; i >= 0; i--) {
      if (ordered[i].pct > ordered[i + 1].pct - gap) {
        ordered[i].pct = ordered[i + 1].pct - gap;
      }
    }
  }
  for (const item of ordered) item.pct = clamp(item.pct, 3, 97);
  return items;
}

// What the browser knows about a file before the sound is unpacked. null: it cannot read it.
function probe(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    const finish = (found) => {
      clearTimeout(timer);
      el.onloadedmetadata = el.onerror = null;
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(found);
    };
    const timer = setTimeout(finish, 3000, null);
    el.muted = true;
    el.preload = 'metadata';
    el.onloadedmetadata = () => finish({ seconds: el.duration, hasPicture: el.videoWidth > 0 });
    el.onerror = () => finish(null);
    el.src = url;
  });
}

function nextPaint() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
  });
}

function waitMs(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function formatSeconds(value) {
  return `${Math.max(0, value).toFixed(2)} s`;
}

export function createStudio({ player, isMuted = () => false, onSave, onRequestFile, onClose }) {
  const dialog = document.getElementById('studio-dialog');
  const closeBtn = document.getElementById('studio-close');
  const busyView = document.getElementById('studio-busy');
  const busyTextEl = document.getElementById('studio-busy-text');
  const errorView = document.getElementById('studio-error-view');
  const errorTitleEl = document.getElementById('studio-error-title');
  const errorTextEl = document.getElementById('studio-error-text');
  const errorChooseBtn = document.getElementById('studio-error-choose');
  const errorRecordBtn = document.getElementById('studio-error-record');
  const errorCancelBtn = document.getElementById('studio-error-cancel');

  const micView = document.getElementById('studio-mic-view');
  const micKickerEl = document.getElementById('studio-mic-kicker');
  const micBigEl = document.getElementById('studio-mic-big');
  const micHelpEl = document.getElementById('studio-mic-help');
  const levelWrapEl = document.getElementById('studio-level-wrap');
  const levelFillEl = document.getElementById('studio-level-fill');
  const micCancelBtn = document.getElementById('studio-mic-cancel');

  const editorView = document.getElementById('studio-editor');
  const sourceEl = document.getElementById('studio-source');
  const momentsEl = document.getElementById('studio-moments');
  const momentsHintEl = document.getElementById('studio-moments-hint');
  const waveBoxEl = document.getElementById('studio-wave-box');
  const waveCanvas = document.getElementById('studio-wave');
  const handleStart = document.getElementById('studio-handle-start');
  const handleEnd = document.getElementById('studio-handle-end');
  const playBtn = document.getElementById('studio-play');
  const timeEl = document.getElementById('studio-time');
  const noteEl = document.getElementById('studio-editor-note');
  const slotInputs = [...dialog.querySelectorAll('input[name="studio-slot"]')];
  const useBtn = document.getElementById('studio-use');
  const cancelBtn = document.getElementById('studio-cancel');

  let jobId = 0;
  let micController = null;
  let current = null; // { name, channels, sampleRate, duration, peaks, moments, start, end, activeMoment }
  let dragState = null;

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function showView(view) {
    busyView.hidden = view !== 'busy';
    errorView.hidden = view !== 'error';
    micView.hidden = view !== 'mic';
    editorView.hidden = view !== 'editor';
  }

  function openModal() {
    if (!dialog.open) dialog.showModal();
  }

  function cancelActiveWork() {
    jobId += 1;
    if (micController) {
      micController.abort();
      micController = null;
    }
    player.stopPiece();
  }

  function closeStudio() {
    cancelActiveWork();
    current = null;
    dragState = null;
    if (dialog.open) dialog.close();
  }

  function selectedSlot() {
    const checked = slotInputs.find((input) => input.checked);
    return checked ? checked.value : 'any';
  }

  function setSlot(slot) {
    const target = slotInputs.some((input) => input.value === slot) ? slot : 'any';
    for (const input of slotInputs) input.checked = input.value === target;
  }

  function showBusy(message = 'Looking for the huss...') {
    setText(busyTextEl, message);
    showView('busy');
    openModal();
  }

  function showError(title, message) {
    setText(errorTitleEl, title);
    setText(errorTextEl, message);
    showView('error');
    openModal();
    errorChooseBtn.focus();
  }

  function syncHandles() {
    if (!current) return;
    const { start, end, duration } = current;
    const leftPct = (start / duration) * 100;
    const rightPct = (end / duration) * 100;
    handleStart.style.left = `${leftPct}%`;
    handleEnd.style.left = `${rightPct}%`;

    handleStart.setAttribute('aria-valuemin', String(roundMs(Math.max(0, end - MAX_SPAN))));
    handleStart.setAttribute('aria-valuemax', String(roundMs(Math.max(0, end - MIN_SPAN))));
    handleStart.setAttribute('aria-valuenow', String(roundMs(start)));
    handleStart.setAttribute('aria-valuetext', formatSeconds(start));

    handleEnd.setAttribute('aria-valuemin', String(roundMs(Math.min(duration, start + MIN_SPAN))));
    handleEnd.setAttribute('aria-valuemax', String(roundMs(Math.min(duration, start + MAX_SPAN))));
    handleEnd.setAttribute('aria-valuenow', String(roundMs(end)));
    handleEnd.setAttribute('aria-valuetext', formatSeconds(end));

    const span = Math.max(0, end - start);
    setText(timeEl, `${formatSeconds(span)} (${formatSeconds(start)} to ${formatSeconds(end)})`);
  }

  function drawWaveform() {
    if (!current) return;
    const ctx = waveCanvas.getContext('2d');
    if (!ctx) return;
    const rect = waveCanvas.getBoundingClientRect();
    const cssW = Math.max(200, Math.round(rect.width || 640));
    const cssH = Math.max(100, Math.round(rect.height || 160));
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);
    if (waveCanvas.width !== bw || waveCanvas.height !== bh) {
      waveCanvas.width = bw;
      waveCanvas.height = bh;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = STICKER;
    ctx.fillRect(0, 0, cssW, cssH);

    const { peaks, duration, start, end } = current;
    const startX = (start / duration) * cssW;
    const endX = (end / duration) * cssW;

    ctx.fillStyle = PAPER;
    ctx.fillRect(startX, 0, Math.max(2, endX - startX), cssH);

    // Center baseline
    ctx.fillStyle = 'rgba(21, 18, 14, 0.22)';
    ctx.fillRect(0, cssH / 2 - 1, cssW, 2);

    const cols = peaks.length;
    const maxPeak = peaks.reduce((m, v) => Math.max(m, v), 0) || 1;
    const barW = cssW / cols;
    const midY = cssH / 2;
    const maxHalfH = cssH * 0.44;

    for (let i = 0; i < cols; i++) {
      const x = i * barW;
      const t = ((i + 0.5) / cols) * duration;
      const inChoice = t >= start && t <= end;
      const norm = peaks[i] / maxPeak;
      const h = Math.max(2, norm * maxHalfH);
      ctx.fillStyle = inChoice ? RED : INK;
      ctx.fillRect(x, midY - h, Math.max(1, barW - 0.5), h * 2);
    }

    // Crisp selection edge lines
    ctx.fillStyle = INK;
    ctx.fillRect(Math.max(0, startX - 1.5), 0, 3, cssH);
    ctx.fillRect(Math.min(cssW - 3, endX - 1.5), 0, 3, cssH);
  }

  function syncMomentButtons() {
    if (!current) return;
    const buttons = momentsEl.querySelectorAll('button[data-moment]');
    for (const btn of buttons) {
      const idx = Number(btn.dataset.moment);
      btn.setAttribute('aria-pressed', String(idx === current.activeMoment));
    }
  }

  function renderMomentButtons() {
    momentsEl.textContent = '';
    if (!current || !current.moments.length) {
      momentsEl.hidden = true;
      setText(momentsHintEl, 'Move the two handles to pick the part you want.');
      return;
    }

    momentsEl.hidden = false;
    setText(momentsHintEl, 'Numbered buttons mark the best moments found (1 is best).');
    const markers = spreadMarkers(current.moments, current.duration, 9);
    for (const item of markers) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'studio-moment-btn';
      btn.dataset.moment = String(item.index);
      btn.textContent = String(item.number);
      btn.style.left = `${item.pct}%`;
      btn.setAttribute('aria-label', `Moment ${item.number}${item.index === 0 ? ', best match' : ''}`);
      btn.setAttribute('aria-pressed', String(item.index === current.activeMoment));
      btn.addEventListener('click', () => {
        if (!current) return;
        const chosen = clampRange(item.moment.start, item.moment.end, current.duration);
        current.start = chosen.start;
        current.end = chosen.end;
        current.activeMoment = item.index;
        setText(noteEl, '');
        syncMomentButtons();
        syncHandles();
        drawWaveform();
        playSelected();
      });
      momentsEl.appendChild(btn);
    }
  }

  async function playSelected() {
    if (!current) return;
    await player.unlock();
    const piece = cutPiece(current.channels, current.sampleRate, current.start, current.end);
    if (!hasAudioSignal(piece.channels, 0)) {
      setText(noteEl, 'That part is silent. Pick a louder part.');
      return;
    }
    const buffer = player.makeBuffer(piece);
    if (!buffer) return;
    player.playPiece(buffer);
    setText(noteEl, isMuted() ? 'Sound is muted.' : '');
  }

  function openEditor({ name, channels, sampleRate, moments, autoPlay = true }) {
    const selection = defaultSelection(channels, sampleRate, moments);
    if (!selection) {
      const duration = (channels?.[0]?.length || 0) / (sampleRate || 1);
      if (duration < MIN_SPAN && hasAudioSignal(channels)) {
        showError('SOUND IS TOO SHORT', 'This sound is too short. Use a sound that is at least 0.05 seconds long.');
      } else {
        showError('NO SOUND IN FILE', 'This file has no sound. Choose a file with audio or record your own.');
      }
      return;
    }

    const duration = channels[0].length / sampleRate;
    const peaks = peaksOf(channels, 320);
    current = {
      name,
      channels,
      sampleRate,
      duration,
      peaks,
      moments,
      start: selection.start,
      end: selection.end,
      activeMoment: moments.length ? 0 : -1,
    };

    setText(sourceEl, `${name} (${duration.toFixed(2)} s)`);
    setText(noteEl, '');
    showView('editor');
    openModal();
    renderMomentButtons();
    syncHandles();
    drawWaveform();
    playBtn.focus();

    if (autoPlay) playSelected();
  }

  async function openFile(file, { slot = 'any' } = {}) {
    if (!file) return;
    cancelActiveWork();
    const myJob = jobId;
    setSlot(slot);

    const problem = checkFile({ name: file.name, size: file.size });
    if (problem) {
      const title = problem.includes('100 MB') ? 'FILE IS TOO BIG' : 'CANNOT USE THIS FILE';
      showError(title, problem);
      return;
    }

    showBusy('Looking for the huss...');
    await nextPaint();
    // Unpacked, a sound takes 23 MB for every minute: a small MP3 of two hours would fill the memory.
    // shortcut: a file that does not tell its length (Infinity) is let through, look at its size when that causes trouble.
    const found = await probe(file);
    if (myJob !== jobId || !dialog.open) return;
    if (Number.isFinite(found?.seconds) && found.seconds > LONGEST_S) {
      showError('FILE IS TOO LONG', 'This file is longer than 10 minutes. Cut it shorter, or record your own.');
      return;
    }

    let bytes;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      if (myJob !== jobId || !dialog.open) return;
      showError('COULD NOT READ FILE', 'Could not read this file. Try another sound or video.');
      return;
    }
    if (myJob !== jobId || !dialog.open) return;

    const decoded = await player.decode(bytes);
    if (myJob !== jobId || !dialog.open) return;

    if (!decoded) {
      if (found?.hasPicture) {
        showError('NO SOUND IN FILE', 'This file has no sound. Choose a file with audio or record your own.');
      } else {
        showError('COULD NOT READ FILE', 'This file looks broken or is not supported. Try another sound or video.');
      }
      return;
    }

    const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
    const sampleRate = decoded.sampleRate;
    const duration = (channels[0]?.length || 0) / (sampleRate || 1);
    if (!hasAudioSignal(channels)) {
      showError('NO SOUND IN FILE', 'This file has no sound. Choose a file with audio or record your own.');
      return;
    }
    if (duration < MIN_SPAN) {
      showError('SOUND IS TOO SHORT', 'This sound is too short. Use a sound that is at least 0.05 seconds long.');
      return;
    }

    await nextPaint();
    if (myJob !== jobId || !dialog.open) return;

    const moments = findMoments(channels, sampleRate, { count: 5 });
    if (myJob !== jobId || !dialog.open) return;

    openEditor({ name: file.name || 'My sound', channels, sampleRate, moments, autoPlay: true });
  }

  async function openRecord({ slot = 'any' } = {}) {
    cancelActiveWork();
    const myJob = jobId;
    const controller = new AbortController();
    micController = controller;
    setSlot(slot);

    setText(micKickerEl, 'GET READY');
    setText(micBigEl, '3');
    setText(micHelpEl, 'Do your huss right after 1.');
    levelWrapEl.hidden = true;
    levelFillEl.style.transform = 'scaleX(0)';
    showView('mic');
    openModal();
    micCancelBtn.focus();

    try {
      for (const num of ['3', '2', '1']) {
        setText(micBigEl, num);
        await waitMs(800, controller.signal);
        if (myJob !== jobId || !dialog.open) return;
      }

      setText(micKickerEl, 'RECORDING');
      setText(micBigEl, 'HUSS!');
      setText(micHelpEl, 'Recording for 3 seconds...');
      levelWrapEl.hidden = false;
      levelFillEl.style.transform = 'scaleX(0)';

      const recorded = await recordPiece({
        seconds: 3,
        signal: controller.signal,
        onLevel(level) {
          if (myJob !== jobId) return;
          const visual = clamp(level * 4.2, 0.02, 1);
          levelFillEl.style.transform = `scaleX(${visual.toFixed(3)})`;
        },
      });
      if (myJob !== jobId || !dialog.open) return;

      micController = null;
      showBusy('Looking for the huss...');
      await nextPaint();
      if (myJob !== jobId || !dialog.open) return;

      if (!hasAudioSignal(recorded.channels)) {
        showError('NO SOUND HEARD', 'No sound was heard. Check your microphone and try again.');
        return;
      }

      const moments = findMoments(recorded.channels, recorded.sampleRate, { count: 5 });
      if (myJob !== jobId || !dialog.open) return;

      openEditor({
        name: 'My recording',
        channels: recorded.channels,
        sampleRate: recorded.sampleRate,
        moments,
        autoPlay: true,
      });
    } catch (err) {
      if (err?.name === 'AbortError' || myJob !== jobId || !dialog.open) return;
      micController = null;
      const { title, help } = micTrouble(err);
      showError(title.toUpperCase(), help);
    } finally {
      if (micController === controller) micController = null;
    }
  }

  function updateEdge(which, target) {
    if (!current) return;
    const next = moveHandle({
      start: current.start,
      end: current.end,
      duration: current.duration,
      which,
      target,
    });
    current.start = next.start;
    current.end = next.end;
    current.activeMoment = -1;
    setText(noteEl, '');
    syncMomentButtons();
    syncHandles();
    drawWaveform();
  }

  function bindHandle(el, which) {
    el.addEventListener('pointerdown', (e) => {
      if (!current) return;
      e.preventDefault();
      el.focus();
      el.setPointerCapture(e.pointerId);
      const rect = waveCanvas.getBoundingClientRect();
      const edgeTime = which === 'start' ? current.start : current.end;
      const edgePx = rect.left + (edgeTime / current.duration) * rect.width;
      dragState = { which, pointerId: e.pointerId, offsetPx: e.clientX - edgePx };
    });

    el.addEventListener('pointermove', (e) => {
      if (!dragState || dragState.which !== which || dragState.pointerId !== e.pointerId || !current) return;
      const rect = waveCanvas.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const edgePx = e.clientX - dragState.offsetPx;
      const target = ((edgePx - rect.left) / rect.width) * current.duration;
      updateEdge(which, target);
    });

    const endDrag = (e) => {
      if (!dragState || dragState.pointerId !== e.pointerId) return;
      dragState = null;
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);

    el.addEventListener('keydown', (e) => {
      if (!current) return;
      const step = e.shiftKey ? BIG_STEP_S : STEP_S;
      const value = which === 'start' ? current.start : current.end;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        updateEdge(which, value - step);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        updateEdge(which, value + step);
      } else if (e.key === 'Home') {
        e.preventDefault();
        updateEdge(which, which === 'start' ? Math.max(0, current.end - MAX_SPAN) : current.start + MIN_SPAN);
      } else if (e.key === 'End') {
        e.preventDefault();
        updateEdge(which, which === 'start' ? current.end - MIN_SPAN : Math.min(current.duration, current.start + MAX_SPAN));
      }
    });
  }

  bindHandle(handleStart, 'start');
  bindHandle(handleEnd, 'end');

  waveCanvas.addEventListener('pointerdown', (e) => {
    if (!current) return;
    const rect = waveCanvas.getBoundingClientRect();
    if (!(rect.width > 0)) return;
    const clicked = clamp((e.clientX - rect.left) / rect.width, 0, 1) * current.duration;
    const which = Math.abs(clicked - current.start) <= Math.abs(clicked - current.end) ? 'start' : 'end';
    updateEdge(which, clicked);
    (which === 'start' ? handleStart : handleEnd).focus();
  });

  playBtn.addEventListener('click', () => {
    playSelected();
  });

  useBtn.addEventListener('click', async () => {
    if (!current || useBtn.disabled) return;
    const piece = cutPiece(current.channels, current.sampleRate, current.start, current.end);
    if (!hasAudioSignal(piece.channels, 0)) {
      setText(noteEl, 'That part is silent. Pick a louder part.');
      return;
    }
    const buffer = player.makeBuffer(piece);
    if (!buffer) {
      setText(noteEl, 'Could not prepare this sound. Try again.');
      return;
    }

    const slot = selectedSlot();
    const name = current.name || 'My sound';
    const myJob = jobId;
    useBtn.disabled = true;
    let saved = true;
    try {
      await saveSound(slot, { name, channels: piece.channels, sampleRate: piece.sampleRate });
    } catch {
      saved = false;
    } finally {
      useBtn.disabled = false;
    }
    if (myJob !== jobId || !dialog.open) return;

    onSave?.({ slot, name, buffer, saved });
    closeStudio();
  });

  cancelBtn.addEventListener('click', closeStudio);
  closeBtn.addEventListener('click', closeStudio);
  errorCancelBtn.addEventListener('click', closeStudio);
  micCancelBtn.addEventListener('click', closeStudio);

  errorChooseBtn.addEventListener('click', () => {
    onRequestFile?.(selectedSlot());
  });

  errorRecordBtn.addEventListener('click', () => {
    openRecord({ slot: selectedSlot() });
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) closeStudio();
  });

  dialog.addEventListener('close', () => {
    cancelActiveWork();
    current = null;
    dragState = null;
    onClose?.();
  });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      if (dialog.open && current) drawWaveform();
    }).observe(waveBoxEl);
  }

  return {
    openFile,
    openRecord,
    close: closeStudio,
    isOpen: () => dialog.open,
  };
}
