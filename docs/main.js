// Wires camera, vision, tracking, game, fight, sound, replay, totals, mini window, and poster UI; exposes window.hussCam.

import './no-network.js';
import { createArms } from './arms.js';
import { cameraTrouble, openCamera, stopCamera } from './camera.js';
import { createTracker, rateOf } from './crossing.js';
import { clearOverlay, drawOverlay } from './draw.js';
import { createImpactLimiter, createThumbHold, createTrails, stampSpec } from './effects.js';
import { createFight } from './fight.js';
import { createFightUI, guardStatus } from './fight-ui.js';
import { createGame } from './game.js';
import { createMiniWindow } from './mini.js';
import { createPlayer } from './player.js';
import { POSTURES } from './postures.js';
import { selectReplayType } from './replay-ring.js';
import { createReplay } from './replay.js';
import { DEFAULT_BEST, loadSavedState, loadTotals, saveBest, saveSettings, saveTotals } from './storage.js';
import { createTotals } from './totals.js';
import { createUI } from './ui.js';
import { createVision } from './vision.js';

const MAX_LOG = 200;
const MAX_ERRORS_IN_ROW = 10;
const TOTALS_SAVE_MS = 1000;

const video = document.getElementById('video');
const overlay = document.getElementById('overlay');

const saved = loadSavedState();
const settings = { ...saved.settings, sounds: { ...saved.settings.sounds } };
const log = [];
const stats = { isReady: false, picturesPerSecond: 0, handsMs: 0, bodyMs: 0, lookMs: 0 };

const tracker = createTracker({ sensitivity: settings.sensitivity });
const arms = createArms();
const eyes = createVision();
const player = createPlayer();
const game = createGame({ best: saved.best });
let fight = createFight({ best: saved.best.fight });
let totals = createTotals({ saved: loadTotals() });
const trails = createTrails({ maxAgeMs: 500 });
const thumbHold = createThumbHold({ posture: 'thumb-up', durationMs: 1000 });
const rockHold = createThumbHold({ posture: 'rock', durationMs: 1000 });
const impactLimiter = createImpactLimiter({ minRate: 1.9, maxFlashesPerSecond: 3 });

let replaySupported = Boolean(
  selectReplayType(globalThis.MediaRecorder) && typeof HTMLCanvasElement?.prototype?.captureStream === 'function'
);
const replay = createReplay({
  video,
  overlay,
  getSound: () => player.recordStream(),
});

player.setVolume(settings.volume);
player.setMuted(settings.muted);

const frameTimes = [];

const intro = document.getElementById('intro');
let replaced = false;
let visionReady = false;
let visionLoading = false;
let cameraActive = false;
let openController = null;
let frameHandle = null;
let firstFrameT = null;
let lastT = null;
let lastChest = null;
let lastRoundPhase = null;
let lastFightPhase = null;
let bestFight = saved.best.fight || 0;
let persistedBest = { ...saved.best };
let tickTimer = null;
let tickWin = null;
let consecutiveErrors = 0;
let handsAvgMs = null;
let bodyAvgMs = null;
let lookAvgMs = null;
let looking = false;
let runId = 0;
let activeStream = null;
let restartTimer = null;
let appliedCamera = settings.camera;
let appliedReplay = settings.replay;
let takingReplay = false;
let totalsDirty = false;
let totalsSaveTimer = null;
let lastTotalsSaveAt = -Infinity;

function roundNum(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function localDay(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function flushTotalsSave() {
  if (totalsSaveTimer !== null) {
    clearTimeout(totalsSaveTimer);
    totalsSaveTimer = null;
  }
  if (!totalsDirty) return;
  totalsDirty = false;
  lastTotalsSaveAt = performance.now();
  saveTotals(totals);
}

function markTotalsDirty() {
  totalsDirty = true;
  if (totalsSaveTimer !== null) return;
  const elapsed = performance.now() - lastTotalsSaveAt;
  const wait = elapsed >= TOTALS_SAVE_MS ? 0 : TOTALS_SAVE_MS - elapsed;
  if (wait === 0) flushTotalsSave();
  else totalsSaveTimer = setTimeout(flushTotalsSave, wait);
}

function persistBestIfChanged(best) {
  if (
    best.speed !== persistedBest.speed ||
    best.combo !== persistedBest.combo ||
    best.round !== persistedBest.round ||
    best.fight !== persistedBest.fight
  ) {
    persistedBest = saveBest({ ...persistedBest, ...best });
  }
}

function isRoundRunning(round) {
  return Boolean(round && (round.phase === 'ready' || round.phase === 'go'));
}

function isFightRunning(fightState) {
  return Boolean(
    fightState && (fightState.phase === 'ready' || fightState.phase === 'go' || fightState.phase === 'ko')
  );
}

function stopTicker() {
  if (tickTimer !== null) {
    try {
      (tickWin || window).clearInterval(tickTimer);
    } catch {
      clearInterval(tickTimer);
    }
    tickTimer = null;
    tickWin = null;
  }
}

function ensureTicker() {
  const hostWin = mini?.getWindow?.() || window;
  if (tickTimer !== null && tickWin === hostWin) return;
  if (tickTimer !== null) stopTicker();
  tickWin = hostWin;
  tickTimer = hostWin.setInterval(() => {
    syncGameUI(performance.now());
  }, 100);
}

function rebindTicker() {
  if (tickTimer === null) return;
  stopTicker();
  ensureTicker();
}

function getActiveCameraId() {
  try {
    return activeStream?.getVideoTracks?.()[0]?.getSettings?.().deviceId || '';
  } catch {
    return '';
  }
}

function startReplayIfReady() {
  if (settings.replay && replaySupported && cameraActive && visionReady && !replay.isOn) {
    replay.setCount(game.state(performance.now()).total);
    replay.start();
  }
}

let mini = null;

const ui = createUI({
  player,
  settings,
  replaySupported,
  getActiveCameraId,
  isMiniOpen: () => Boolean(mini?.isOpen),
  getStatsSnapshot() {
    const st = game.state(performance.now());
    return { totals: totals.state(localDay()), best: { ...st.best, fight: bestFight } };
  },
  onSettingsChange(next) {
    const clean = saveSettings(next);
    const replayChanged = clean.replay !== appliedReplay;
    const cameraChanged = clean.camera !== appliedCamera;
    settings.volume = clean.volume;
    settings.muted = clean.muted;
    settings.sensitivity = clean.sensitivity;
    settings.replay = clean.replay;
    settings.camera = clean.camera;
    settings.sounds = { ...clean.sounds };
    appliedReplay = clean.replay;
    appliedCamera = clean.camera;
    player.setVolume(clean.volume);
    player.setMuted(clean.muted);
    tracker.sensitivity = clean.sensitivity;

    if (replayChanged) {
      ui.setReplayAvailable(clean.replay, replaySupported);
      if (clean.replay) startReplayIfReady();
      else replay.stop();
    }
    if (cameraChanged && !replaced) {
      restart();
    }
  },
  onRoundToggle() {
    const now = performance.now();
    const curFight = fight.state(now);
    if (isFightRunning(curFight)) return;
    const cur = game.state(now).round;
    if (isRoundRunning(cur)) {
      game.stopRound();
    } else {
      if (curFight) fight.stop(now);
      game.startRound(now);
      thumbHold.reset();
      rockHold.reset();
    }
    syncGameUI(now);
  },
  onFightToggle() {
    const now = performance.now();
    const curRound = game.state(now).round;
    if (isRoundRunning(curRound)) return;
    const curFight = fight.state(now);
    if (isFightRunning(curFight)) {
      fight.stop(now);
    } else {
      fight.start(now);
      thumbHold.reset();
      rockHold.reset();
    }
    syncGameUI(now);
  },
  onMiniToggle() {
    if (!mini?.isSupported) return;
    mini.toggle();
  },
  async onReplayRequest() {
    if (!settings.replay || !replaySupported || takingReplay) return;
    takingReplay = true;
    try {
      const clip = await replay.take();
      if (!clip) {
        ui.showToast('Wait a moment, then try again.');
        return;
      }
      ui.openReplay(clip);
    } finally {
      takingReplay = false;
    }
  },
  onResetEverything() {
    if (totalsSaveTimer !== null) {
      clearTimeout(totalsSaveTimer);
      totalsSaveTimer = null;
    }
    totalsDirty = false;
    totals = createTotals();
    lastTotalsSaveAt = performance.now();
    saveTotals(totals);

    game.resetBest();
    fight = createFight({ best: 0 });
    bestFight = 0;
    lastFightPhase = null;
    const now = performance.now();
    persistedBest = saveBest({ ...DEFAULT_BEST });
    ui.showSpeed(0, 0);
    syncGameUI(now);
  },
});

const fightUI = createFightUI({ isReducedMotion: ui.isReducedMotion });

mini = createMiniWindow({
  stageSlot: document.getElementById('stage-slot'),
  stageFrame: document.getElementById('stage-frame'),
  placeholder: document.getElementById('mini-placeholder'),
  bringBackBtn: document.getElementById('bring-back-btn'),
  miniBtn: document.getElementById('mini-btn'),
  onStateChange({ win, flashEl }) {
    ui.attachStageWindow(win, { flashEl });
    rebindTicker();
    if (openController) {
      restart();
    } else if (cameraActive) {
      resumeVideoLoop();
    }
    syncGameUI(performance.now());
  },
  onLayout() {
    ui.measureLayout();
  },
  onKeydown(e) {
    ui.handleKeydown(e);
  },
  onPointerDown() {
    ui.tryUnlockAudio();
  },
  onTrouble(message) {
    ui.showToast(message, { isError: true });
  },
});

replay.onTrouble = () => {
  replaySupported = false;
  ui.setReplayAvailable(false, false);
};

function syncGameUI(now) {
  const st = game.state(now);
  const roundPhase = st.round ? st.round.phase : null;

  if (lastRoundPhase === 'ready' && roundPhase === 'go') {
    player.bell();
  } else if (lastRoundPhase === 'go' && roundPhase === 'over') {
    player.bell();
    const awards = totals.win('round', localDay());
    markTotalsDirty();
    if (awards.length) ui.showNewBadges(awards);
  }
  lastRoundPhase = roundPhase;

  const fightSt = fight.state(now);
  const fightPhase = fightSt ? fightSt.phase : null;

  if (lastFightPhase === 'ready' && fightPhase === 'go') {
    player.bell();
  } else if (lastFightPhase === 'go' && fightPhase === 'ko') {
    replay.banner('K.O.!');
  } else if (lastFightPhase === 'go' && fightPhase === 'won') {
    player.bell();
    replay.banner('YOU WON');
    const awards = totals.win('fight', localDay());
    markTotalsDirty();
    if (awards.length) ui.showNewBadges(awards);
  } else if (lastFightPhase === 'go' && fightPhase === 'lost') {
    player.bell();
  }
  lastFightPhase = fightPhase;

  if (fightSt && fightSt.best > 0) bestFight = fightSt.best;
  persistBestIfChanged({ ...st.best, fight: bestFight });

  ui.renderGame(st, { fightActive: fightSt !== null, fightRunning: isFightRunning(fightSt), bestFight });
  fightUI.render(fightSt, now);
  mini.update({ total: st.total, combo: st.combo });

  if (roundPhase !== null || fightPhase !== null || st.combo >= 2) {
    ensureTicker();
  } else {
    stopTicker();
  }
  return { gameState: st, fightState: fightSt };
}

function handleCrossingEffects(event, gameOut, now, fightHit = null) {
  const { gameState: st } = syncGameUI(now);

  const awards = totals.add({
    speed: event.speed,
    posture: event.posture,
    isDouble: gameOut.isDouble,
    combo: gameOut.combo,
    day: localDay(),
  });
  markTotalsDirty();
  if (awards.length) ui.showNewBadges(awards);

  ui.showSpeed(event.speed, st.best.speed, event.rate);
  if (gameOut.combo >= 2) {
    ui.startComboDrain(gameOut.combo);
  }

  ui.triggerStamp({
    x: event.x,
    y: event.y,
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    rate: event.rate,
    posture: event.posture,
    isDouble: gameOut.isDouble,
    to: event.to,
    fightHit,
  });

  if (fightHit) fightUI.pulseHit(fightHit);

  replay.setCount(gameOut.total);
  if (video.videoWidth > 0 && video.videoHeight > 0) {
    const spec = stampSpec({
      rate: event.rate,
      posture: event.posture,
      isDouble: gameOut.isDouble,
      to: event.to,
    });
    const rx = Number.isFinite(event.x) ? event.x : video.videoWidth * 0.5;
    const ry = Number.isFinite(event.y) ? event.y : video.videoHeight * 0.46;
    replay.stamp({ text: spec.text, x: rx, y: ry, rate: event.rate, to: event.to });
  }

  const impactRate =
    fightHit?.kind === 'blocked'
      ? 0
      : fightHit?.kind === 'break' || fightHit?.isKo
        ? 2.2
        : event.rate;
  const impact = impactLimiter.check(now, impactRate, ui.isReducedMotion());
  if (impact.flash || impact.shake) {
    ui.triggerImpact(impact);
  }

  return gameOut;
}

function triggerHuss({ speed = 4, posture = '', id = 'check', to = 'right', x, y } = {}) {
  const cleanSpeed = Number.isFinite(Number(speed)) ? Math.max(0, Number(speed)) : 4;
  const cleanPosture = typeof posture === 'string' ? posture : '';
  const rate = rateOf(cleanSpeed);
  const now = performance.now();

  // Compute double and fight hit before playing sound (pure arithmetic, no DOM), then sound before anything is drawn.
  const gameOut = game.huss({ t: now, id: id ?? 'check', speed: cleanSpeed });
  const fightHit = fight.hit({ t: now, speed: cleanSpeed, posture: cleanPosture, isDouble: gameOut.isDouble });
  player.huss({ rate, posture: cleanPosture, isDouble: gameOut.isDouble });
  ui.syncAudioBanner(true);

  const cx = Number.isFinite(x) ? x : lastChest ? lastChest.x : undefined;
  const cy = Number.isFinite(y) ? y : lastChest ? lastChest.y + lastChest.width * 0.25 : undefined;

  const event = {
    id: id ?? 'check',
    speed: cleanSpeed,
    rate,
    posture: cleanPosture,
    to: to === 'left' ? 'left' : 'right',
    x: cx,
    y: cy,
  };
  handleCrossingEffects(event, gameOut, now, fightHit);
  if (replay.isOn) replay.draw(now);

  log.push({
    s: firstFrameT === null ? 0 : roundNum((now - firstFrameT) / 1000, 2),
    to: event.to,
    speed: roundNum(cleanSpeed, 2),
    rate: roundNum(rate, 2),
    posture: cleanPosture,
    gap: 0,
  });
  if (log.length > MAX_LOG) log.shift();

  return { speed: cleanSpeed, rate, posture: cleanPosture, ...gameOut, fightHit };
}

function syncVideoSize() {
  ui.setVideoSize(video.videoWidth, video.videoHeight);
  mini.setVideoRatio(video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : null);
}

video.addEventListener('loadedmetadata', syncVideoSize);
video.addEventListener('resize', syncVideoSize);

function cancelVideoFrame() {
  if (frameHandle !== null && typeof video.cancelVideoFrameCallback === 'function') {
    try {
      video.cancelVideoFrameCallback(frameHandle);
    } catch {}
  }
  frameHandle = null;
}

function resumeVideoLoop() {
  if (!cameraActive || replaced) return;
  cancelVideoFrame();
  video.play().catch(() => {});
  if (typeof video.requestVideoFrameCallback === 'function') {
    frameHandle = video.requestVideoFrameCallback(onFrame);
  }
}

function stopLoop() {
  cameraActive = false;
  cancelVideoFrame();
}

function stopEverything() {
  clearTimeout(restartTimer);
  restartTimer = null;
  openController?.abort();
  openController = null;
  stopLoop();
  replay.stop();
  activeStream = null;
  lastChest = null;
  arms.reset();
  trails.reset();
  thumbHold.reset();
  rockHold.reset();
  stopCamera(video);
  ui.setVideoSize(0, 0);
  mini.setVideoRatio(null);
  clearOverlay(overlay);
}

function updateStats(nowMs, handsMs, bodyMs, lookMs) {
  frameTimes.push(nowMs);
  while (frameTimes.length > 1 && nowMs - frameTimes[0] > 1000) frameTimes.shift();
  if (frameTimes.length >= 2) {
    const span = (frameTimes.at(-1) - frameTimes[0]) / 1000;
    stats.picturesPerSecond = span > 0 ? roundNum((frameTimes.length - 1) / span, 1) : 0;
  }
  handsAvgMs = handsAvgMs === null ? handsMs : handsAvgMs * 0.8 + handsMs * 0.2;
  stats.handsMs = roundNum(handsAvgMs, 1);
  if (bodyMs !== null && bodyMs !== undefined) {
    bodyAvgMs = bodyAvgMs === null ? bodyMs : bodyAvgMs * 0.8 + bodyMs * 0.2;
    stats.bodyMs = roundNum(bodyAvgMs, 1);
  }
  if (lookMs !== null && lookMs !== undefined) {
    lookAvgMs = lookAvgMs === null ? lookMs : lookAvgMs * 0.8 + lookMs * 0.2;
    stats.lookMs = roundNum(lookAvgMs, 1);
  }
}

async function loadVision() {
  if (visionLoading || replaced) return;
  visionLoading = true;
  visionReady = false;
  stats.isReady = false;
  if (cameraActive) ui.showLoading('LOADING HAND TRACKING...', 'Everything runs on this device.');

  try {
    await eyes.load();
    if (replaced) {
      eyes.close();
      return;
    }
    visionReady = true;
    stats.isReady = cameraActive;
    if (cameraActive) {
      ui.hideLoading();
      startReplayIfReady();
    }
  } catch (err) {
    console.error('Hand tracking failed to load:', err);
    if (!replaced && cameraActive) {
      ui.showTrouble('Hand tracking could not start', 'Close other heavy tabs or restart Huss Cam, then try again.');
    }
  } finally {
    visionLoading = false;
  }
}

async function lookFrame(t, myRun) {
  looking = true;
  try {
    if (settings.replay && replaySupported) replay.hold();
    const seen = await hussCam.eyes.look(video, t, lastChest);
    if (!cameraActive || replaced || myRun !== runId || video.videoWidth === 0) return;

    consecutiveErrors = 0;

    const perfNow = performance.now();
    updateStats(perfNow, seen.handsMs, seen.bodyMs, seen.lookMs);

    const hands = arms.merge({
      t,
      hands: seen.hands,
      arms: seen.arms,
      chest: lastChest,
      width: video.videoWidth,
      height: video.videoHeight,
    });
    const out = hussCam.tracker.update({ t, hands, body: seen.body });
    lastChest = out.chest;

    const dialogOpen = ui.isDialogOpen();

    // Find out about doubles and fight hits first (pure math), then play sound before anything is drawn.
    if (!dialogOpen && out.crossings.length) {
      const hits = out.crossings.map((event) => {
        const gameOut = game.huss({ t: perfNow, id: event.id, speed: event.speed });
        const fightHit = fight.hit({
          t: perfNow,
          speed: event.speed,
          posture: event.posture,
          isDouble: gameOut.isDouble,
        });
        return { event, gameOut, fightHit };
      });
      for (const { event, gameOut } of hits) {
        player.huss({ rate: event.rate, posture: event.posture, isDouble: gameOut.isDouble });
      }
      ui.syncAudioBanner(true);
      for (const { event, gameOut, fightHit } of hits) {
        handleCrossingEffects(event, gameOut, perfNow, fightHit);
        log.push({
          s: roundNum((t - firstFrameT) / 1000, 2),
          to: event.to,
          speed: roundNum(event.speed, 2),
          rate: roundNum(event.rate, 2),
          posture: event.posture,
          gap: Math.round(event.gap),
        });
        if (log.length > MAX_LOG) log.shift();
      }
    }

    const { gameState, fightState } = syncGameUI(perfNow);
    ui.syncAudioBanner();

    const trackedHands = hands.map((hand, i) => ({
      id: out.hands[i]?.id,
      x: hand.x,
      y: hand.y,
      speed: out.hands[i]?.speed ?? 0,
      posture: out.hands[i]?.posture || hand.posture,
    }));

    const activeTrails = trails.update({
      t: perfNow,
      hands: trackedHands,
      crossings: dialogOpen ? [] : out.crossings,
    });

    const canStartByHold = !isRoundRunning(gameState.round) && !isFightRunning(fightState) && !dialogOpen;
    const thumb = thumbHold.update({
      t: perfNow,
      hands: trackedHands,
      chestWidth: out.chest?.width,
      lowestY: out.chest?.bottom,
      enabled: canStartByHold,
    });
    const rock = rockHold.update({
      t: perfNow,
      hands: trackedHands,
      chestWidth: out.chest?.width,
      lowestY: out.chest?.bottom,
      enabled: canStartByHold && !(thumb.progress > 0.06),
    });
    if (thumb.triggered) {
      if (fightState) fight.stop(perfNow);
      game.startRound(perfNow);
      rockHold.reset();
      syncGameUI(perfNow);
    } else if (rock.triggered) {
      fight.start(perfNow);
      thumbHold.reset();
      syncGameUI(perfNow);
    }

    if (!out.chest) {
      ui.setStatus('Show your shoulders');
    } else if (out.chest.width > video.videoWidth * 0.6) {
      ui.setStatus('Too close: sit back a little');
    } else if (fightState?.phase === 'go') {
      ui.setStatus(fightState.guard ? guardStatus(fightState.guard.posture) : `Fight! Beat ${fightState.foe.name}`);
    } else if (gameState.round?.phase === 'go') {
      ui.setStatus('Go! Cross your chest!');
    } else {
      ui.setStatus('Cross your chest with one hand');
    }

    const drawnHands = hands.map((hand, i) => {
      const posture = out.hands[i]?.posture || hand.posture;
      return {
        x: hand.x,
        y: hand.y,
        points: hand.points,
        posture,
        name: POSTURES[posture] || '',
      };
    });

    const activeHold =
      thumb.progress > 0.06
        ? { ...thumb, label: '30s ROUND' }
        : rock.progress > 0.06
          ? { ...rock, label: 'FIGHT' }
          : null;

    drawOverlay(overlay, video, {
      hands: drawnHands,
      chest: out.chest,
      trails: activeTrails,
      hold: activeHold,
      rect: ui.getOverlayRect(),
    });
    if (settings.replay && replaySupported) replay.draw(perfNow);
  } catch (err) {
    if (!cameraActive || replaced || myRun !== runId) return;
    consecutiveErrors += 1;
    if (consecutiveErrors >= MAX_ERRORS_IN_ROW) {
      consecutiveErrors = 0;
      console.error('Rebuilding hand tracking after repeated errors:', err);
      loadVision();
    }
  } finally {
    looking = false;
  }
}

// Video frames from the PiP document carry that document's timeOrigin; convert them back to main performance.now().
function frameTime(now, metadata) {
  const view = video.ownerDocument?.defaultView || window;
  const raw = Number.isFinite(metadata?.captureTime) && metadata.captureTime > 0 ? metadata.captureTime : now;
  if (view === window) return raw;
  const mainNow = performance.now();
  const offset = (view.performance?.timeOrigin ?? performance.timeOrigin) - performance.timeOrigin;
  const shifted = raw + offset;
  if (Math.abs(shifted - mainNow) < 2000) return shifted;
  if (Math.abs(raw - mainNow) < 2000) return raw;
  return mainNow;
}

function onFrame(now, metadata) {
  if (!cameraActive || replaced) return;
  frameHandle = video.requestVideoFrameCallback(onFrame);

  if (looking) return;

  if (!visionReady || visionLoading || video.videoWidth === 0) return;

  const rawT = frameTime(now, metadata);
  const t = lastT === null ? rawT : Math.max(lastT + 1, rawT);
  lastT = t;
  if (firstFrameT === null) firstFrameT = t;

  syncVideoSize();
  ui.hideLoading();
  stats.isReady = true;

  lookFrame(t, runId);
}

function scheduleRestart(delayMs = 300) {
  if (replaced || restartTimer !== null) return;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    if (!replaced) restart();
  }, delayMs);
}

async function restart() {
  // The camera stays off until somebody has pressed START.
  if (replaced || !intro.hidden) return;
  runId += 1;
  stopEverything();
  ui.hideTrouble();

  firstFrameT = null;
  frameTimes.length = 0;
  log.length = 0;
  consecutiveErrors = 0;
  stats.isReady = false;
  stats.picturesPerSecond = 0;

  ui.showLoading('STARTING CAMERA...', 'Getting hand tracking ready.');

  const controller = new AbortController();
  openController = controller;

  try {
    const stream = await openCamera(video, { deviceId: settings.camera, signal: controller.signal });
    if (replaced || openController !== controller) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    activeStream = stream;
    cameraActive = true;
    syncVideoSize();
    stats.isReady = visionReady;
    if (!visionReady) {
      ui.showLoading('LOADING HAND TRACKING...', 'Everything runs on this device.');
      // Only with the camera on it says so when it fails. While an earlier one still loads, this does nothing.
      loadVision();
    } else {
      ui.hideLoading();
      startReplayIfReady();
    }

    const track = stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener(
        'ended',
        () => {
          if (activeStream === stream && !replaced) {
            stopEverything();
            scheduleRestart(300);
          }
        },
        { once: true }
      );
    }

    frameHandle = video.requestVideoFrameCallback(onFrame);
  } catch (err) {
    if (controller.signal.aborted || replaced) return;
    const { title, help } = cameraTrouble(err);
    ui.showTrouble(title, help, { showRetry: true });
  } finally {
    if (openController === controller) openController = null;
  }
}

const hussCam = {
  log,
  stats,
  tracker,
  eyes,
  player,
  game,
  get fight() { return fight; },
  mini,
  replay,
  get totals() { return totals; },
  huss: triggerHuss,
  restart,
};
window.hussCam = hussCam;

const startBtn = document.getElementById('start-btn');
startBtn.addEventListener('click', () => {
  // Browsers allow sound only from a click on.
  ui.tryUnlockAudio();
  intro.hidden = true;
  document.querySelector('.poster').inert = false;
  restart();
});

ui.retryBtn.addEventListener('click', () => {
  restart();
});

navigator.mediaDevices?.addEventListener('devicechange', () => {
  ui.refreshCameras();
  if (!replaced && !cameraActive && !openController) {
    scheduleRestart(300);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || replaced) return;
  const track = activeStream?.getVideoTracks?.()[0];
  if (cameraActive && track && track.readyState === 'ended') {
    stopEverything();
    scheduleRestart(300);
  }
});

window.addEventListener('replaced', () => {
  replaced = true;
  stats.isReady = false;
  flushTotalsSave();
  mini.close();
  stopTicker();
  stopEverything();
  eyes.close();
  ui.showTrouble('Huss Cam is open in another window.', 'Close the other window or use that one instead.', {
    showRetry: false,
  });
});

window.addEventListener('pagehide', () => {
  flushTotalsSave();
  mini.close();
  stopTicker();
  stopEverything();
  eyes.close();
});

window.addEventListener('beforeunload', () => {
  flushTotalsSave();
});

syncGameUI(performance.now());
ui.restoreSavedSounds();
// Loading freezes the page for some seconds. So the opening runs first, down to its last part, and START can be pressed only after
// the loading. If that failed, the game tries again and says so.
const opening = intro.querySelector('.intro-by').getAnimations().map((part) => part.finished);
Promise.allSettled(opening).then(loadVision).then(() => {
  startBtn.textContent = 'START';
  startBtn.disabled = false;
  startBtn.focus();
});
