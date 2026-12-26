// Poster UI, WAAPI animations, scoreboard updates, Settings, Replay, My Stats, and Sound Studio wiring; exports createUI.

import { listCameras } from './camera.js';
import { loadClip, loadSounds, prepareSamples, removeClip, saveSound } from './clip.js';
import { mirrorPointToStage, speedRatio, speedWord, stampSpec } from './effects.js';
import { formatFightTime } from './fight-ui.js';
import { fileName } from './replay.js';
import { BUILT_IN } from './sounds.js';
import { createStudio } from './studio.js';

const STAMP_DURATION_MS = 700;
const COMBO_DURATION_MS = 1500;
const TOAST_DURATION_MS = 3200;
const BADGE_DURATION_MS = 3000;
const SOUND_SLOTS = ['any', 'fist', 'victory', 'double'];
const SLOT_LABELS = {
  any: 'every huss',
  fist: 'fist',
  victory: 'victory',
  double: 'double huss',
};
const BUILT_IN_IDS = new Set(BUILT_IN.map((item) => item.id));

function clamp(v, low, high) {
  return Math.max(low, Math.min(high, v));
}

function buildPreparedSamples(decoded) {
  const rawChannels = [];
  for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
    rawChannels.push(decoded.getChannelData(ch));
  }
  const prepared = prepareSamples(rawChannels, decoded.sampleRate);
  const length = prepared.channels[0]?.length || 0;
  if (!length) return null;

  let peak = 0;
  for (const ch of prepared.channels) {
    for (let i = 0; i < ch.length; i++) {
      const amp = Math.abs(ch[i]);
      if (amp > peak) peak = amp;
    }
  }
  if (peak === 0) return null;
  return prepared;
}

export function createUI({
  player,
  settings,
  replaySupported = true,
  getActiveCameraId = () => '',
  getStatsSnapshot = () => ({ totals: { all: 0, today: 0, days: 0, longest: 0, badges: [] }, best: { speed: 0, combo: 0, round: 0, fight: 0 } }),
  isMiniOpen = () => false,
  onSettingsChange,
  onRoundToggle,
  onFightToggle,
  onMiniToggle,
  onReplayRequest,
  onResetEverything,
}) {
  const posterEl = document.querySelector('.poster');
  const paperFlashEl = document.getElementById('paper-flash');
  const stageFrameEl = document.getElementById('stage-frame');
  const stageEl = document.getElementById('stage');
  const overlayEl = document.getElementById('overlay');
  const stampsEl = document.getElementById('stamps');
  const statusEl = document.getElementById('status');
  const unlockBtn = document.getElementById('unlock-btn');
  const roundBtn = document.getElementById('round-btn');
  const fightBtn = document.getElementById('fight-btn');
  const replayBtn = document.getElementById('replay-btn');
  const muteBtn = document.getElementById('mute-btn');
  const settingsBtn = document.getElementById('settings-btn');

  const badgePopupEl = document.getElementById('badge-popup');
  const badgePopupNameEl = document.getElementById('badge-popup-name');
  const badgePopupHowEl = document.getElementById('badge-popup-how');

  const loadingEl = document.getElementById('loading');
  const loadingTitleEl = document.getElementById('loading-title');
  const loadingHelpEl = document.getElementById('loading-help');

  const troubleEl = document.getElementById('trouble');
  const troubleTitleEl = document.getElementById('trouble-title');
  const troubleHelpEl = document.getElementById('trouble-help');
  const retryBtn = document.getElementById('retry');

  const roundBannerEl = document.getElementById('round-banner');
  const roundCardEl = document.getElementById('round-card');
  const roundKickerEl = document.getElementById('round-kicker');
  const roundBigEl = document.getElementById('round-big');
  const roundSubEl = document.getElementById('round-sub');
  const roundNewBestEl = document.getElementById('round-new-best');

  const countPanelEl = document.getElementById('count-panel');
  const countIdleEl = document.getElementById('count-idle');
  const countRoundEl = document.getElementById('count-round');
  const totalCountEl = document.getElementById('total-count');
  const roundClockEl = document.getElementById('round-clock');
  const roundCountEl = document.getElementById('round-count');

  const bestSpeedLabelEl = document.getElementById('best-speed-label');
  const lastSpeedEl = document.getElementById('last-speed');
  const speedWordEl = document.getElementById('speed-word');
  const speedRateEl = document.getElementById('speed-rate');
  const speedMeterEl = document.getElementById('speed-meter');
  const speedFillEl = document.getElementById('speed-fill');
  const speedPbEl = document.getElementById('speed-pb');

  const comboIdleEl = document.getElementById('combo-idle');
  const comboLiveEl = document.getElementById('combo-live');
  const bestRoundEl = document.getElementById('best-round');
  const bestFightEl = document.getElementById('best-fight');
  const bestComboLabelEl = document.getElementById('best-combo-label');
  const liveBestComboEl = document.getElementById('live-best-combo');
  const comboCountEl = document.getElementById('combo-count');
  const comboFillEl = document.getElementById('combo-fill');

  const toastEl = document.getElementById('toast');
  const dropOverlayEl = document.getElementById('drop-overlay');
  const studioFileInput = document.getElementById('studio-file-input');

  const settingsDialog = document.getElementById('settings-dialog');
  const settingsCloseBtn = document.getElementById('settings-close');
  const volumeRange = document.getElementById('volume-range');
  const volumeValueEl = document.getElementById('volume-value');
  const dialogMuteBtn = document.getElementById('dialog-mute-btn');
  const sensitivityRange = document.getElementById('sensitivity-range');
  const sensitivityValueEl = document.getElementById('sensitivity-value');
  const hearBtn = document.getElementById('hear-btn');
  const settingsNoteEl = document.getElementById('settings-note');
  const cameraGroupEl = document.getElementById('camera-group');
  const cameraSelect = document.getElementById('camera-select');
  const replaySwitch = document.getElementById('replay-switch');
  const replaySwitchNoteEl = document.getElementById('replay-switch-note');
  const chooseFileBtn = document.getElementById('choose-file-btn');
  const recordHussBtn = document.getElementById('record-huss-btn');
  const soundSelects = {
    any: document.getElementById('sound-any'),
    fist: document.getElementById('sound-fist'),
    victory: document.getElementById('sound-victory'),
    double: document.getElementById('sound-double'),
  };
  const soundPlayBtns = [...settingsDialog.querySelectorAll('.sound-play-btn')];

  const replayDialog = document.getElementById('replay-dialog');
  const replayCloseBtn = document.getElementById('replay-close');
  const replayVideo = document.getElementById('replay-video');
  const replayNoteEl = document.getElementById('replay-note');
  const replaySaveBtn = document.getElementById('replay-save-btn');
  const replayDiscardBtn = document.getElementById('replay-discard-btn');

  const statsDialog = document.getElementById('stats-dialog');
  const statsCloseBtn = document.getElementById('stats-close');
  const statsAllEl = document.getElementById('stats-all');
  const statsTodayEl = document.getElementById('stats-today');
  const statsDaysEl = document.getElementById('stats-days');
  const statsLongestEl = document.getElementById('stats-longest');
  const statsBestSpeedEl = document.getElementById('stats-best-speed');
  const statsBestComboEl = document.getElementById('stats-best-combo');
  const statsBestRoundEl = document.getElementById('stats-best-round');
  const statsBestFightEl = document.getElementById('stats-best-fight');
  const statsBadgeCountEl = document.getElementById('stats-badge-count');
  const statsBadgesEl = document.getElementById('stats-badges');
  const resetIdleEl = document.getElementById('reset-idle');
  const resetAllBtn = document.getElementById('reset-all-btn');
  const statsNoteEl = document.getElementById('stats-note');
  const resetConfirmEl = document.getElementById('reset-confirm');
  const resetYesBtn = document.getElementById('reset-yes-btn');
  const resetNoBtn = document.getElementById('reset-no-btn');

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const isReducedMotion = () => reducedMotionQuery.matches;

  const anims = new Map();
  const ownSounds = { any: null, fist: null, victory: null, double: null };
  const badgeQueue = [];

  let stageWin = window;
  let stageRO = null;
  let activeFlashEl = paperFlashEl;
  let stageRect = { width: 0, height: 0 };
  let overlayRect = { width: 0, height: 0 };
  let lastVideoW = 0;
  let lastVideoH = 0;
  let speedMeterWidth = 0;
  let lastBestSpeed = 0;
  let lastPbPx = null;
  let lastSpeedRatio = 0;
  let lastPrimaryStamp = null;
  let lastShownCountdown = '';
  let toastTimer = null;
  let noteTimer = null;
  let badgeTimer = null;
  let dragDepth = 0;
  let audioCheckArmed = false;
  let canRecordReplay = Boolean(replaySupported);
  let replayUrl = null;
  let replayClip = null;
  let pendingFileSlot = 'any';
  let returnFocusTo = null;

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function replaceAnim(key, el, keyframes, options) {
    const prev = anims.get(key);
    if (prev) prev.cancel();
    if (typeof el.animate !== 'function') return null;
    const anim = el.animate(keyframes, options);
    anims.set(key, anim);
    return anim;
  }

  function emitSettings() {
    onSettingsChange({ ...settings, sounds: { ...settings.sounds } });
  }

  function closeOtherDialogs(except) {
    if (except !== settingsDialog && settingsDialog.open) settingsDialog.close();
    if (except !== statsDialog && statsDialog.open) statsDialog.close();
    if (except !== replayDialog && replayDialog.open) replayDialog.close();
    if (except !== 'studio' && studio.isOpen()) studio.close();
  }

  function restoreFocus(target) {
    const el = target || returnFocusTo;
    returnFocusTo = null;
    if (el && el.isConnected && !el.hidden && typeof el.focus === 'function') {
      el.focus();
    }
  }

  function measureLayout() {
    const sRect = stageEl.getBoundingClientRect();
    stageRect = { width: sRect.width, height: sRect.height };
    const oRect = overlayEl.getBoundingClientRect();
    overlayRect = { width: oRect.width, height: oRect.height };
    speedMeterWidth = speedMeterEl.clientWidth;
    positionBestMark(lastBestSpeed, true);
  }

  function setVideoSize(vw, vh) {
    const valid = Number.isFinite(vw) && Number.isFinite(vh) && vw > 0 && vh > 0;
    const w = valid ? Math.round(vw) : 0;
    const h = valid ? Math.round(vh) : 0;
    if (w === lastVideoW && h === lastVideoH) return;
    lastVideoW = w;
    lastVideoH = h;
    if (w > 0 && h > 0) {
      posterEl.style.setProperty('--stage-ratio', String(w / h));
    } else {
      posterEl.style.removeProperty('--stage-ratio');
    }
    measureLayout();
  }

  function attachStageWindow(win = window, { flashEl = null } = {}) {
    if (stageRO) {
      stageRO.disconnect();
      stageRO = null;
    }
    if (stageWin && stageWin !== window) {
      stageWin.removeEventListener('resize', measureLayout);
    }
    stageWin = win || window;
    activeFlashEl = flashEl || paperFlashEl;

    const shakeAnim = anims.get('frame-shake');
    if (shakeAnim) {
      shakeAnim.cancel();
      anims.delete('frame-shake');
    }

    const RO = stageWin.ResizeObserver || ResizeObserver;
    if (typeof RO === 'function') {
      stageRO = new RO(() => measureLayout());
      stageRO.observe(stageEl);
      stageRO.observe(overlayEl);
    }
    if (stageWin !== window) {
      stageWin.addEventListener('resize', measureLayout);
    }
    measureLayout();
  }

  if (typeof ResizeObserver === 'function') {
    const mainRO = new ResizeObserver(() => measureLayout());
    mainRO.observe(speedMeterEl);
  }
  window.addEventListener('resize', measureLayout);
  attachStageWindow(window);

  function setStatus(text) {
    setText(statusEl, text);
  }

  function showLoading(title, help = 'Getting hand tracking ready.') {
    setText(loadingTitleEl, title);
    setText(loadingHelpEl, help);
    loadingEl.hidden = false;
    troubleEl.hidden = true;
    setStatus(title);
  }

  function hideLoading() {
    loadingEl.hidden = true;
  }

  function showTrouble(title, help, { showRetry = true } = {}) {
    loadingEl.hidden = true;
    setText(troubleTitleEl, title);
    setText(troubleHelpEl, help);
    retryBtn.hidden = !showRetry;
    troubleEl.hidden = false;
    setStatus(title);
  }

  function hideTrouble() {
    troubleEl.hidden = true;
  }

  function showToast(message, { isError = false } = {}) {
    clearTimeout(toastTimer);
    setText(toastEl, message);
    toastEl.classList.toggle('toast-error', isError);
    toastEl.hidden = false;
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, TOAST_DURATION_MS);
  }

  function showSettingsNote(message) {
    clearTimeout(noteTimer);
    setText(settingsNoteEl, message);
    noteTimer = setTimeout(() => {
      setText(settingsNoteEl, '');
    }, 2400);
  }

  function syncAudioBanner(force = false) {
    if (!audioCheckArmed && !force) return;
    const blocked = player.isBlocked;
    unlockBtn.hidden = !blocked;
    statusEl.hidden = blocked;
  }

  setTimeout(() => {
    audioCheckArmed = true;
    syncAudioBanner(true);
  }, 250);

  async function tryUnlockAudio() {
    if (!player.isBlocked) return;
    await player.unlock();
    syncAudioBanner(true);
  }

  unlockBtn.addEventListener('click', () => {
    tryUnlockAudio();
  });

  window.addEventListener(
    'pointerdown',
    () => {
      if (player.isBlocked) tryUnlockAudio();
    },
    { passive: true }
  );

  // Per-slot sounds & v1 clip migration
  function effectiveSlotValue(slot) {
    const saved = settings.sounds?.[slot] || '';
    if (saved === 'own' && ownSounds[slot]) return 'own';
    if (BUILT_IN_IDS.has(saved)) return saved;
    return slot === 'any' ? 'huss' : '';
  }

  function applySlotSound(slot) {
    const val = effectiveSlotValue(slot);
    if (val === 'own' && ownSounds[slot]) {
      player.setSound(slot, ownSounds[slot].buffer);
    } else if (BUILT_IN_IDS.has(val)) {
      player.setSound(slot, { builtIn: val });
    } else {
      player.setSound(slot, null);
    }
  }

  function renderSoundSelects() {
    for (const slot of SOUND_SLOTS) {
      const select = soundSelects[slot];
      if (!select) continue;
      select.textContent = '';

      if (slot !== 'any') {
        const same = document.createElement('option');
        same.value = '';
        same.textContent = 'Same as every huss';
        select.appendChild(same);
      }

      for (const item of BUILT_IN) {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = item.name;
        select.appendChild(opt);
      }

      if (ownSounds[slot]) {
        const own = document.createElement('option');
        own.value = 'own';
        own.textContent = 'My sound';
        select.appendChild(own);
      }

      select.value = effectiveSlotValue(slot);
    }
  }

  async function restoreSavedSounds() {
    for (const slot of SOUND_SLOTS) applySlotSound(slot);
    renderSoundSelects();

    try {
      const saved = await loadSounds();
      for (const slot of SOUND_SLOTS) {
        const item = saved?.[slot];
        if (!item || !item.channels?.length) continue;
        const buffer = player.makeBuffer({ channels: item.channels, sampleRate: item.sampleRate });
        if (buffer) ownSounds[slot] = { name: item.name || 'My sound', buffer };
      }
    } catch {}

    // Carry forward a clip saved by version 1 as "My sound" of every huss.
    if (!ownSounds.any) {
      try {
        const legacy = await loadClip();
        if (legacy && legacy.bytes) {
          const decoded = await player.decode(legacy.bytes);
          const prepared = decoded ? buildPreparedSamples(decoded) : null;
          const buffer = prepared ? player.makeBuffer(prepared) : null;
          if (buffer) {
            const name = legacy.name || 'My sound';
            ownSounds.any = { name, buffer };
            if (!settings.sounds.any) {
              settings.sounds.any = 'own';
              emitSettings();
            }
            const length = prepared.channels[0]?.length || 0;
            if (length >= Math.ceil(prepared.sampleRate * 0.05)) {
              try {
                await saveSound('any', { name, channels: prepared.channels, sampleRate: prepared.sampleRate });
                await removeClip();
              } catch {}
            }
          }
        }
      } catch {}
    }

    for (const slot of SOUND_SLOTS) applySlotSound(slot);
    renderSoundSelects();
    return Boolean(ownSounds.any || ownSounds.fist || ownSounds.victory || ownSounds.double);
  }

  // Camera picker (shown in Settings only when more than one camera is available)
  async function refreshCameras() {
    const cameras = await listCameras();
    if (cameras.length <= 1) {
      cameraGroupEl.hidden = true;
      cameraSelect.textContent = '';
      return cameras;
    }

    cameraSelect.textContent = '';
    for (const cam of cameras) {
      const opt = document.createElement('option');
      opt.value = cam.id;
      opt.textContent = cam.name;
      cameraSelect.appendChild(opt);
    }

    const activeId = getActiveCameraId();
    const chosen = cameras.some((c) => c.id === settings.camera)
      ? settings.camera
      : cameras.some((c) => c.id === activeId)
        ? activeId
        : cameras[0].id;
    cameraSelect.value = chosen;
    cameraGroupEl.hidden = false;
    return cameras;
  }

  // Replay availability & dialog
  function setReplayAvailable(enabled, supported = canRecordReplay) {
    canRecordReplay = Boolean(supported);
    const active = Boolean(enabled) && canRecordReplay;
    replayBtn.hidden = !active;
    replaySwitch.disabled = !canRecordReplay;
    replaySwitch.checked = active;
    if (!canRecordReplay) {
      setText(replaySwitchNoteEl, 'Replay recording is not supported in this browser.');
      replaySwitchNoteEl.hidden = false;
    } else {
      setText(replaySwitchNoteEl, '');
      replaySwitchNoteEl.hidden = true;
    }
  }

  function releaseReplayMemory() {
    replayVideo.pause();
    replayVideo.removeAttribute('src');
    replayVideo.load();
    if (replayUrl) {
      URL.revokeObjectURL(replayUrl);
      replayUrl = null;
    }
    replayClip = null;
    setText(replayNoteEl, '');
  }

  function openReplay(clip) {
    if (!clip || !clip.blob) return;
    closeOtherDialogs(replayDialog);
    releaseReplayMemory();

    returnFocusTo = !replayBtn.hidden ? replayBtn : null;
    replayClip = clip;
    replayUrl = URL.createObjectURL(clip.blob);
    replayVideo.src = replayUrl;
    replayVideo.muted = false;
    replayVideo.loop = true;
    setText(replayNoteEl, '');
    if (!replayDialog.open) replayDialog.showModal();
    replaySaveBtn.focus();
    replayVideo.play().catch(() => {});
  }

  replaySaveBtn.addEventListener('click', () => {
    if (!replayClip || !replayUrl) return;
    const link = document.createElement('a');
    link.href = replayUrl;
    link.download = fileName(new Date(), replayClip.type);
    replayDialog.appendChild(link);
    link.click();
    link.remove();
    setText(replayNoteEl, 'Saved in your Downloads folder.');
  });

  function closeReplay() {
    releaseReplayMemory();
    if (replayDialog.open) replayDialog.close();
  }

  replayCloseBtn.addEventListener('click', closeReplay);
  replayDiscardBtn.addEventListener('click', closeReplay);
  replayDialog.addEventListener('click', (e) => {
    if (e.target === replayDialog) closeReplay();
  });
  replayDialog.addEventListener('close', () => {
    releaseReplayMemory();
    restoreFocus();
  });

  // Sound Studio integration
  const studio = createStudio({
    player,
    isMuted: () => Boolean(settings.muted),
    onSave({ slot, name, buffer, saved }) {
      ownSounds[slot] = { name, buffer };
      settings.sounds[slot] = 'own';
      applySlotSound(slot);
      renderSoundSelects();
      emitSettings();
      if (slot === 'any') removeClip().catch(() => {});
      if (saved) {
        showToast(`Sound ready for ${SLOT_LABELS[slot] || 'every huss'}.`);
      } else {
        showToast('Sound ready for now, but could not be saved on this computer.', { isError: true });
      }
    },
    onRequestFile(slot) {
      pendingFileSlot = slot || 'any';
      studioFileInput.click();
    },
    onClose() {
      restoreFocus();
    },
  });

  // New-badge corner sticker (3 s, never covers center, never stops game)
  function pumpBadgeQueue() {
    if (badgeTimer !== null) return;
    const next = badgeQueue.shift();
    if (!next) {
      badgePopupEl.hidden = true;
      return;
    }

    setText(badgePopupNameEl, next.name);
    setText(badgePopupHowEl, next.how);
    badgePopupEl.hidden = false;

    const keyframes = isReducedMotion()
      ? [
          { opacity: 0, offset: 0 },
          { opacity: 1, offset: 0.05 },
          { opacity: 1, offset: 0.88 },
          { opacity: 0, offset: 1 },
        ]
      : [
          { transform: 'rotate(-1.5deg) translateY(-14px) scale(0.84)', opacity: 0, offset: 0 },
          { transform: 'rotate(-1.5deg) translateY(0px) scale(1.04)', opacity: 1, offset: 0.08 },
          { transform: 'rotate(-1.5deg) translateY(0px) scale(1)', opacity: 1, offset: 0.16 },
          { transform: 'rotate(-1.5deg) translateY(0px) scale(1)', opacity: 1, offset: 0.88 },
          { transform: 'rotate(-1.5deg) translateY(-8px) scale(0.96)', opacity: 0, offset: 1 },
        ];
    replaceAnim('badge-popup', badgePopupEl, keyframes, { duration: BADGE_DURATION_MS, fill: 'both' });

    badgeTimer = (badgePopupEl.ownerDocument?.defaultView || window).setTimeout(() => {
      badgeTimer = null;
      badgePopupEl.hidden = true;
      pumpBadgeQueue();
    }, BADGE_DURATION_MS);
  }

  function showNewBadges(badges) {
    if (!Array.isArray(badges) || !badges.length) return;
    for (const badge of badges) {
      if (badge && badge.name) badgeQueue.push(badge);
    }
    pumpBadgeQueue();
  }

  // My Stats dialog
  function resetStatsConfirmUI() {
    resetConfirmEl.hidden = true;
    resetIdleEl.hidden = false;
  }

  function renderStatsDialog() {
    const { totals, best } = getStatsSnapshot();
    setText(statsAllEl, Number(totals.all || 0).toLocaleString('en-US'));
    setText(statsTodayEl, Number(totals.today || 0).toLocaleString('en-US'));
    setText(statsDaysEl, String(totals.days || 0));
    setText(statsLongestEl, String(totals.longest || 0));
    setText(statsBestSpeedEl, Number(best.speed || 0).toFixed(1));
    setText(statsBestComboEl, best.combo >= 2 ? `x${best.combo}` : String(best.combo || 0));
    setText(statsBestRoundEl, String(best.round || 0));
    setText(statsBestFightEl, formatFightTime(best.fight));

    const badges = Array.isArray(totals.badges) ? totals.badges : [];
    const wonCount = badges.filter((b) => b.isWon).length;
    setText(statsBadgeCountEl, `${wonCount} / ${badges.length}`);

    statsBadgesEl.textContent = '';
    for (const badge of badges) {
      const card = document.createElement('div');
      card.className = `badge-card ${badge.isWon ? 'badge-won' : 'badge-locked'}`;

      const head = document.createElement('div');
      head.className = 'badge-head';

      const name = document.createElement('span');
      name.className = 'badge-name';
      name.textContent = badge.name;
      head.appendChild(name);

      if (badge.isWon) {
        const stamp = document.createElement('span');
        stamp.className = 'badge-stamp';
        stamp.textContent = 'WON';
        head.appendChild(stamp);
      }

      const how = document.createElement('p');
      how.className = 'badge-how';
      how.textContent = badge.how;

      card.appendChild(head);
      card.appendChild(how);
      statsBadgesEl.appendChild(card);
    }
  }

  countPanelEl.addEventListener('click', () => {
    tryUnlockAudio();
    closeOtherDialogs(statsDialog);
    returnFocusTo = countPanelEl;
    resetStatsConfirmUI();
    setText(statsNoteEl, '');
    renderStatsDialog();
    if (!statsDialog.open) statsDialog.showModal();
    statsCloseBtn.focus();
  });

  statsCloseBtn.addEventListener('click', () => {
    if (statsDialog.open) statsDialog.close();
  });

  statsDialog.addEventListener('click', (e) => {
    if (e.target === statsDialog) statsDialog.close();
  });

  statsDialog.addEventListener('close', () => {
    resetStatsConfirmUI();
    setText(statsNoteEl, '');
    restoreFocus();
  });

  resetAllBtn.addEventListener('click', () => {
    resetIdleEl.hidden = true;
    resetConfirmEl.hidden = false;
    resetNoBtn.focus();
  });

  resetNoBtn.addEventListener('click', () => {
    resetStatsConfirmUI();
    resetAllBtn.focus();
  });

  resetYesBtn.addEventListener('click', () => {
    onResetEverything();
    resetStatsConfirmUI();
    renderStatsDialog();
    setText(statsNoteEl, 'Everything cleared.');
    resetAllBtn.focus();
  });

  // Settings controls
  function syncSettingsControls(current) {
    const volPct = Math.round(current.volume * 100);
    const sensPct = Math.round(current.sensitivity * 100);
    volumeRange.value = String(volPct);
    setText(volumeValueEl, `${volPct}%`);
    sensitivityRange.value = String(sensPct);
    setText(sensitivityValueEl, `${sensPct}%`);

    const mutedText = current.muted ? 'MUTED' : 'MUTE';
    muteBtn.setAttribute('aria-pressed', String(current.muted));
    setText(muteBtn, mutedText);
    dialogMuteBtn.setAttribute('aria-pressed', String(current.muted));
    setText(dialogMuteBtn, mutedText);

    setReplayAvailable(current.replay, canRecordReplay);
    renderSoundSelects();
  }

  function positionBestMark(bestSpeed, force = false) {
    lastBestSpeed = bestSpeed;
    if (!(bestSpeed > 0)) {
      speedPbEl.hidden = true;
      lastPbPx = null;
      return;
    }
    speedPbEl.hidden = false;
    const trackW = speedMeterWidth || speedMeterEl.clientWidth;
    if (!(trackW > 0)) return;
    const px = Math.round(speedRatio(bestSpeed, 12) * Math.max(0, trackW - 8));
    if (!force && px === lastPbPx) return;
    lastPbPx = px;
    const tx = `translateX(${px}px)`;
    replaceAnim('speed-pb', speedPbEl, [{ transform: tx }, { transform: tx }], {
      duration: 1,
      fill: 'forwards',
    });
  }

  function showSpeed(speed, bestSpeed, rate = null) {
    const cleanSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    const hasSpeed = cleanSpeed > 0;
    const word = hasSpeed ? speedWord(cleanSpeed) : '';
    const cleanRate = hasSpeed && Number.isFinite(rate) && rate > 0 ? rate : null;

    setText(lastSpeedEl, cleanSpeed.toFixed(1));
    lastSpeedEl.classList.toggle('stat-num-red', cleanSpeed >= 5.5);
    setText(speedWordEl, word);
    speedWordEl.classList.toggle('speed-word-hot', cleanSpeed >= 8);
    setText(speedRateEl, cleanRate !== null ? `SOUND x${cleanRate.toFixed(1)}` : '');
    speedMeterEl.setAttribute('aria-valuenow', cleanSpeed.toFixed(1));
    const ratio = speedRatio(cleanSpeed, 12);
    const fromRatio = isReducedMotion() ? ratio : lastSpeedRatio;
    lastSpeedRatio = ratio;
    replaceAnim(
      'speed-fill',
      speedFillEl,
      [{ transform: `scaleX(${fromRatio})` }, { transform: `scaleX(${ratio})` }],
      {
        duration: isReducedMotion() ? 1 : 170,
        easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
        fill: 'forwards',
      }
    );
    setText(bestSpeedLabelEl, `BEST ${bestSpeed.toFixed(1)}`);
    positionBestMark(bestSpeed);
  }

  function startComboDrain(combo) {
    if (combo < 2) return;
    replaceAnim(
      'combo-fill',
      comboFillEl,
      [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
      {
        duration: COMBO_DURATION_MS,
        easing: 'linear',
        fill: 'forwards',
      }
    );
    if (!isReducedMotion()) {
      replaceAnim(
        'combo-pop',
        comboCountEl,
        [{ transform: 'scale(1.24)' }, { transform: 'scale(1)' }],
        { duration: 180, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' }
      );
    }
  }

  function spawnStampElement({
    text,
    badge,
    damage = 0,
    intensity,
    scale,
    tiltDeg,
    x,
    y,
    delayMs = 0,
    baseOpacity = 1,
    isEcho = false,
    variant = '',
  }) {
    const doc = stampsEl.ownerDocument || document;
    const view = doc.defaultView || window;

    const el = doc.createElement('div');
    const classes = ['stamp'];
    if (isEcho) classes.push('stamp-echo');
    if (variant) classes.push(`stamp-${variant}`);
    el.className = classes.join(' ');

    const row = doc.createElement('div');
    row.className = 'stamp-row';

    const word = doc.createElement('div');
    word.className = 'stamp-word';

    const bgHot = doc.createElement('span');
    bgHot.className = 'stamp-bg-hot';
    bgHot.setAttribute('aria-hidden', 'true');
    word.appendChild(bgHot);

    const base = doc.createElement('span');
    base.className = 'stamp-base';
    base.textContent = text;
    word.appendChild(base);

    const hot = doc.createElement('span');
    hot.className = 'stamp-hot';
    hot.textContent = text;
    word.appendChild(hot);

    row.appendChild(word);

    if (damage > 0 && !isEcho) {
      const dmg = doc.createElement('span');
      dmg.className = 'stamp-dmg';
      dmg.textContent = `-${damage}`;
      row.appendChild(dmg);
    }

    el.appendChild(row);

    if (badge) {
      const sub = doc.createElement('span');
      sub.className = 'stamp-sub';
      sub.textContent = badge;
      el.appendChild(sub);
    }

    stampsEl.appendChild(el);

    const solidVariant = variant === 'deep' || variant === 'double' || variant === 'blocked' || variant === 'break' || variant === 'ko';
    if (!isEcho && !solidVariant) {
      if (typeof bgHot.animate === 'function') {
        bgHot.animate([{ opacity: intensity }, { opacity: intensity }], { duration: 1, fill: 'forwards' });
      }
      const lightTextOpacity = intensity >= 0.45 ? Math.min(1, (intensity - 0.35) / 0.35) : 0;
      if (typeof hot.animate === 'function') {
        hot.animate([{ opacity: lightTextOpacity }, { opacity: lightTextOpacity }], {
          duration: 1,
          fill: 'forwards',
        });
      }
    } else if (isEcho && typeof hot.animate === 'function') {
      hot.animate([{ opacity: intensity }, { opacity: intensity }], { duration: 1, fill: 'forwards' });
    }

    const pos = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)`;
    const rot = `rotate(${tiltDeg.toFixed(1)}deg)`;
    const duration = isEcho ? 560 : STAMP_DURATION_MS;
    const reduced = isReducedMotion();
    const entryEasing = 'cubic-bezier(0.2, 0.9, 0.3, 1)';

    const keyframes = reduced
      ? isEcho
        ? [
            { transform: `${pos} ${rot} scale(${scale.toFixed(2)})`, opacity: 0, offset: 0 },
            { transform: `${pos} ${rot} scale(${scale.toFixed(2)})`, opacity: baseOpacity, offset: 0.02 },
            { transform: `${pos} ${rot} scale(${scale.toFixed(2)})`, opacity: baseOpacity, offset: 0.82 },
            { transform: `${pos} ${rot} scale(${scale.toFixed(2)})`, opacity: 0, offset: 1 },
          ]
        : [
            { transform: `${pos} ${rot} scale(${scale.toFixed(2)})`, opacity: baseOpacity, offset: 0 },
            { transform: `${pos} ${rot} scale(${scale.toFixed(2)})`, opacity: baseOpacity, offset: 0.82 },
            { transform: `${pos} ${rot} scale(${scale.toFixed(2)})`, opacity: 0, offset: 1 },
          ]
      : [
          {
            transform: `${pos} ${rot} scale(${(scale * 0.6).toFixed(2)})`,
            opacity: 0,
            offset: 0,
            easing: entryEasing,
          },
          {
            transform: `${pos} ${rot} scale(${(scale * 1.1).toFixed(2)})`,
            opacity: baseOpacity,
            offset: 0.09,
            easing: entryEasing,
          },
          { transform: `${pos} ${rot} scale(${scale.toFixed(2)})`, opacity: baseOpacity, offset: 0.2 },
          { transform: `${pos} ${rot} scale(${(scale * 1.02).toFixed(2)})`, opacity: baseOpacity, offset: 0.82 },
          { transform: `${pos} ${rot} scale(${(scale * 0.95).toFixed(2)})`, opacity: 0, offset: 1 },
        ];

    const cleanup = () => {
      if (lastPrimaryStamp?.el === el) lastPrimaryStamp = null;
      if (el.isConnected) el.remove();
    };

    if (typeof el.animate === 'function') {
      const anim = el.animate(keyframes, {
        duration,
        delay: delayMs,
        fill: 'both',
        easing: 'linear',
      });
      anim.onfinish = cleanup;
      anim.oncancel = cleanup;
      view.setTimeout(() => {
        if (anim.playState !== 'paused') cleanup();
      }, duration + delayMs + 120);
    } else {
      view.setTimeout(cleanup, duration + delayMs + 120);
    }
    return el;
  }

  function triggerStamp({ x, y, videoWidth, videoHeight, rate, posture, isDouble, to, fightHit = null }) {
    const sw = stageRect.width || stageEl.clientWidth;
    const sh = stageRect.height || stageEl.clientHeight;
    if (!(sw > 0 && sh > 0)) return;

    const spec = stampSpec({ rate, posture, isDouble, to });

    const now = performance.now();
    if (isDouble && lastPrimaryStamp && now - lastPrimaryStamp.at <= 300 && lastPrimaryStamp.el.isConnected) {
      lastPrimaryStamp.el.remove();
      lastPrimaryStamp = null;
    }

    let pt;
    if (Number.isFinite(x) && Number.isFinite(y) && videoWidth > 0 && videoHeight > 0) {
      pt = mirrorPointToStage(x, y, sw, sh, videoWidth, videoHeight);
    } else {
      pt = { x: sw * 0.5, y: sh * 0.48 };
    }

    const padX = Math.min(sw * (fightHit ? 0.3 : 0.28), fightHit ? 240 : 210);
    const padY = clamp(sh * 0.28, 56, 120);
    const topPad = fightHit ? Math.max(padY, sh * 0.27) : padY;
    const bottomPad = fightHit ? Math.max(padY, sh * 0.24) : padY;
    const cx = clamp(pt.x, padX, Math.max(padX, sw - padX));
    const cy = clamp(pt.y, topPad, Math.max(topPad, sh - bottomPad));

    let variant = isDouble ? 'double' : posture === 'fist' ? 'deep' : '';
    let badge = spec.badge;
    let scale = spec.scale;
    let intensity = spec.intensity;
    let baseOpacity = 1;
    let showEchoes = true;

    if (fightHit) {
      if (fightHit.kind === 'blocked') {
        variant = 'blocked';
        badge = 'BLOCKED';
        scale = spec.scale * 0.72;
        intensity = 0;
        baseOpacity = 0.74;
        showEchoes = false;
      } else if (fightHit.kind === 'break') {
        variant = 'break';
        badge = 'GUARD BROKEN!';
        scale = Math.min(1.65, spec.scale * 1.18);
        intensity = 1;
      } else if (fightHit.isKo) {
        variant = 'ko';
        scale = Math.min(1.65, spec.scale * 1.15);
        intensity = 1;
      }
    }

    const primaryEl = spawnStampElement({
      text: spec.text,
      badge,
      damage: fightHit?.damage || 0,
      intensity,
      scale,
      tiltDeg: spec.tiltDeg,
      x: cx,
      y: cy,
      baseOpacity,
      variant,
    });
    lastPrimaryStamp = { el: primaryEl, at: now };

    if (showEchoes) {
      for (const echo of spec.echoes) {
        const ex = clamp(cx + echo.dx, 70, Math.max(70, sw - 70));
        const ey = clamp(cy + echo.dy, 50, Math.max(50, sh - 50));
        spawnStampElement({
          text: 'HUSS!',
          badge: '',
          intensity: spec.intensity * 0.85,
          scale: echo.scale,
          tiltDeg: spec.tiltDeg * 0.85,
          x: ex,
          y: ey,
          delayMs: echo.delayMs,
          baseOpacity: echo.opacity,
          isEcho: true,
        });
      }
    }
  }

  function triggerImpact({ flash, shake }) {
    if (flash && activeFlashEl && typeof activeFlashEl.animate === 'function') {
      replaceAnim(
        'paper-flash',
        activeFlashEl,
        [{ opacity: 0.88 }, { opacity: 0.34, offset: 0.42 }, { opacity: 0 }],
        { duration: 220, easing: 'ease-out', fill: 'forwards' }
      );
    }
    if (shake && typeof stageFrameEl.animate === 'function') {
      replaceAnim(
        'frame-shake',
        stageFrameEl,
        [
          { transform: 'translate(0px, 0px)' },
          { transform: 'translate(-8px, -4px)' },
          { transform: 'translate(8px, 4px)' },
          { transform: 'translate(-6px, 3px)' },
          { transform: 'translate(5px, -3px)' },
          { transform: 'translate(-2px, 1px)' },
          { transform: 'translate(0px, 0px)' },
        ],
        { duration: 250, easing: 'linear' }
      );
    }
  }

  function renderGame(state, { fightActive = false, fightRunning = false, bestFight = 0 } = {}) {
    setText(totalCountEl, String(state.total));
    setText(bestSpeedLabelEl, `BEST ${state.best.speed.toFixed(1)}`);
    positionBestMark(state.best.speed);
    setText(bestRoundEl, String(state.best.round));
    setText(bestFightEl, formatFightTime(bestFight));

    const bestComboText = state.best.combo >= 2 ? `BEST x${state.best.combo}` : '';
    setText(bestComboLabelEl, bestComboText);
    setText(liveBestComboEl, bestComboText);

    const activeCombo = state.combo >= 2;
    comboLiveEl.hidden = !activeCombo;
    comboIdleEl.hidden = activeCombo;
    if (activeCombo) {
      setText(comboCountEl, `x${state.combo}`);
    }

    const round = state.round;
    const isRunning = Boolean(round && (round.phase === 'ready' || round.phase === 'go'));
    setText(roundBtn, isRunning ? 'STOP' : '30s ROUND');
    // Only one of round and fight runs at a time.
    roundBtn.setAttribute('aria-disabled', String(fightRunning));
    fightBtn.setAttribute('aria-disabled', String(isRunning));

    if (round && round.phase === 'go') {
      countIdleEl.hidden = true;
      countRoundEl.hidden = false;
      countPanelEl.classList.add('stat-card-round');
      const secs = Math.max(0, Math.ceil(round.left));
      setText(roundClockEl, String(secs));
      roundClockEl.classList.toggle('stat-num-red', secs <= 5);
      setText(roundCountEl, String(round.count));
    } else {
      countIdleEl.hidden = false;
      countRoundEl.hidden = true;
      countPanelEl.classList.remove('stat-card-round');
    }

    if (fightActive) {
      lastShownCountdown = '';
      roundBannerEl.hidden = true;
      return;
    }

    if (round && round.phase === 'ready') {
      const num = String(Math.max(1, Math.min(3, Math.ceil(round.left))));
      roundBannerEl.hidden = false;
      roundCardEl.classList.add('round-card-countdown');
      roundBigEl.classList.remove('round-big-result');
      setText(roundKickerEl, 'GET READY');
      setText(roundBigEl, num);
      setText(roundSubEl, '30 SECOND ROUND');
      roundNewBestEl.hidden = true;

      if (num !== lastShownCountdown) {
        lastShownCountdown = num;
        if (!isReducedMotion()) {
          replaceAnim('countdown-pop', roundBigEl, [{ transform: 'scale(1.22)' }, { transform: 'scale(1)' }], {
            duration: 240,
            easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
          });
        }
      }
    } else if (round && round.phase === 'over') {
      lastShownCountdown = '';
      roundBannerEl.hidden = false;
      roundCardEl.classList.remove('round-card-countdown');
      roundBigEl.classList.add('round-big-result');
      setText(roundKickerEl, 'TIME!');
      setText(roundBigEl, `${round.count} ${round.count === 1 ? 'HUSS' : 'HUSSES'}`);
      setText(roundSubEl, round.isBest ? 'ROUND RECORD!' : `BEST ${state.best.round}`);
      roundNewBestEl.hidden = !round.isBest;
    } else {
      lastShownCountdown = '';
      roundBannerEl.hidden = true;
    }
  }

  // Masthead & Settings buttons
  roundBtn.addEventListener('click', () => {
    tryUnlockAudio();
    onRoundToggle();
  });

  fightBtn?.addEventListener('click', () => {
    tryUnlockAudio();
    onFightToggle?.();
  });

  replayBtn.addEventListener('click', () => {
    tryUnlockAudio();
    onReplayRequest?.();
  });

  function toggleMute() {
    settings.muted = !settings.muted;
    syncSettingsControls(settings);
    emitSettings();
  }

  muteBtn.addEventListener('click', toggleMute);
  dialogMuteBtn.addEventListener('click', toggleMute);

  settingsBtn.addEventListener('click', () => {
    tryUnlockAudio();
    closeOtherDialogs(settingsDialog);
    returnFocusTo = settingsBtn;
    setText(settingsNoteEl, '');
    syncSettingsControls(settings);
    refreshCameras();
    if (!settingsDialog.open) settingsDialog.showModal();
    settingsCloseBtn.focus();
  });

  settingsCloseBtn.addEventListener('click', () => {
    if (settingsDialog.open) settingsDialog.close();
  });

  settingsDialog.addEventListener('click', (e) => {
    if (e.target === settingsDialog) settingsDialog.close();
  });

  settingsDialog.addEventListener('close', () => {
    player.stopPiece();
    restoreFocus();
  });

  volumeRange.addEventListener('input', () => {
    settings.volume = clamp(Number(volumeRange.value) / 100, 0, 1);
    setText(volumeValueEl, `${Math.round(settings.volume * 100)}%`);
    emitSettings();
  });

  sensitivityRange.addEventListener('input', () => {
    settings.sensitivity = clamp(Number(sensitivityRange.value) / 100, 0, 1);
    setText(sensitivityValueEl, `${Math.round(settings.sensitivity * 100)}%`);
    emitSettings();
  });

  cameraSelect.addEventListener('change', () => {
    settings.camera = cameraSelect.value;
    emitSettings();
  });

  replaySwitch.addEventListener('change', () => {
    settings.replay = Boolean(replaySwitch.checked);
    setReplayAvailable(settings.replay, canRecordReplay);
    emitSettings();
  });

  for (const slot of SOUND_SLOTS) {
    soundSelects[slot]?.addEventListener('change', () => {
      settings.sounds[slot] = soundSelects[slot].value;
      applySlotSound(slot);
      emitSettings();
    });
  }

  async function previewSlot(slot) {
    await tryUnlockAudio();
    player.stopPiece();
    if (slot === 'fist') player.huss({ rate: 1, posture: 'fist', isDouble: false, record: false });
    else if (slot === 'victory') player.huss({ rate: 1, posture: 'victory', isDouble: false, record: false });
    else if (slot === 'double') player.huss({ rate: 1, posture: '', isDouble: true, record: false });
    else player.huss({ rate: 1, posture: '', isDouble: false, record: false });
    if (settings.muted) showSettingsNote('Sound is muted.');
  }

  for (const btn of soundPlayBtns) {
    btn.addEventListener('click', () => {
      previewSlot(btn.dataset.slot);
    });
  }

  hearBtn.addEventListener('click', () => {
    previewSlot('any');
  });

  chooseFileBtn.addEventListener('click', () => {
    pendingFileSlot = 'any';
    studioFileInput.click();
  });

  recordHussBtn.addEventListener('click', () => {
    const opener = settingsBtn;
    closeOtherDialogs('studio');
    returnFocusTo = opener;
    studio.openRecord({ slot: 'any' });
  });

  studioFileInput.addEventListener('change', () => {
    const file = studioFileInput.files?.[0];
    studioFileInput.value = '';
    if (!file) return;
    const opener = settingsDialog.open ? settingsBtn : null;
    closeOtherDialogs('studio');
    if (opener) returnFocusTo = opener;
    studio.openFile(file, { slot: pendingFileSlot });
  });

  function isDialogOpen() {
    return Boolean(settingsDialog.open || statsDialog.open || replayDialog.open || studio.isOpen());
  }

  // Keyboard shortcuts (F, P, R, M, Space do nothing while typing or while any dialog is open; P still brings the small window back)
  function handleKeydown(e) {
    if (player.isBlocked) tryUnlockAudio();
    if (e.ctrlKey || e.altKey || e.metaKey) return;

    const target = e.target;
    const tag = target?.tagName;
    const isTyping =
      tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target?.isContentEditable);
    if (isTyping) return;

    if (e.key === 'p' || e.key === 'P') {
      if (isMiniOpen() || !isDialogOpen()) {
        e.preventDefault();
        onMiniToggle?.();
      }
      return;
    }

    if (isDialogOpen()) return;

    if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      toggleMute();
      return;
    }

    if (e.key === 'r' || e.key === 'R') {
      if (!replayBtn.hidden) {
        e.preventDefault();
        onReplayRequest?.();
      }
      return;
    }

    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      onFightToggle?.();
      return;
    }

    if (e.code === 'Space' && tag !== 'BUTTON') {
      e.preventDefault();
      onRoundToggle();
    }
  }

  window.addEventListener('keydown', handleKeydown);

  // Drag and drop anywhere on the window opens Sound Studio; never let the browser navigate to the file.
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    if (e.dataTransfer?.types?.includes('Files')) {
      dropOverlayEl.hidden = false;
    }
  });

  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlayEl.hidden = true;
  });

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlayEl.hidden = true;
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    closeOtherDialogs('studio');
    studio.openFile(file, { slot: 'any' });
  });

  window.addEventListener('blur', () => {
    dragDepth = 0;
    dropOverlayEl.hidden = true;
  });

  syncSettingsControls(settings);
  measureLayout();

  return {
    retryBtn,
    studio,
    isDialogOpen,
    isReducedMotion,
    getOverlayRect: () => overlayRect,
    attachStageWindow,
    measureLayout,
    handleKeydown,
    tryUnlockAudio,
    setVideoSize,
    setStatus,
    showLoading,
    hideLoading,
    showTrouble,
    hideTrouble,
    showToast,
    syncAudioBanner,
    showSpeed,
    startComboDrain,
    triggerStamp,
    triggerImpact,
    renderGame,
    showNewBadges,
    setReplayAvailable,
    openReplay,
    refreshCameras,
    restoreSavedSounds,
  };
}
