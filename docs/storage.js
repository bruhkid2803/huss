// Safe localStorage persistence for settings, personal best scores, and totals.
import { BUILT_IN } from './sounds.js';

const SETTINGS_KEY = 'huss-cam:settings';
const BEST_KEY = 'huss-cam:best';
const TOTALS_KEY = 'huss-cam:totals';
const SOUND_IDS = new Set([...BUILT_IN.map(sound => sound.id), 'own']);

export const DEFAULT_SETTINGS = Object.freeze({
  volume: 0.8,
  muted: false,
  sensitivity: 0.5,
  replay: true,
  camera: '',
  sounds: Object.freeze({ any: '', fist: '', victory: '', double: '' }),
});

export const DEFAULT_BEST = Object.freeze({
  speed: 0,
  combo: 0,
  round: 0,
  fight: 0,
});

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function finiteNumber(value, fallback) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function sanitizeSettings(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS, sounds: { ...DEFAULT_SETTINGS.sounds } };
  const sounds = raw.sounds && typeof raw.sounds === 'object' ? raw.sounds : {};
  const sound = value => typeof value === 'string' && (value === '' || SOUND_IDS.has(value)) ? value : '';
  const camera = typeof raw.camera === 'string' ? raw.camera.slice(0, 300) : DEFAULT_SETTINGS.camera;
  return {
    volume: clamp(finiteNumber(raw.volume, DEFAULT_SETTINGS.volume), 0, 1),
    muted: Boolean(raw.muted),
    sensitivity: clamp(finiteNumber(raw.sensitivity, DEFAULT_SETTINGS.sensitivity), 0, 1),
    replay: raw.replay === undefined ? DEFAULT_SETTINGS.replay : Boolean(raw.replay),
    camera,
    sounds: {
      any: sound(sounds.any),
      fist: sound(sounds.fist),
      victory: sound(sounds.victory),
      double: sound(sounds.double),
    },
  };
}

export function sanitizeBest(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_BEST };
  const rawSpeed = finiteNumber(raw.speed, 0);
  const rawCombo = finiteNumber(raw.combo, 0);
  const rawRound = finiteNumber(raw.round, 0);
  const rawFight = finiteNumber(raw.fight, 0);
  return {
    speed: rawSpeed >= 0 && rawSpeed <= 16 ? rawSpeed : 0,
    combo: rawCombo >= 0 ? Math.floor(rawCombo) : 0,
    round: rawRound >= 0 ? Math.floor(rawRound) : 0,
    fight: rawFight >= 0 && rawFight <= 90 ? Math.round(rawFight * 10) / 10 : 0,
  };
}

function sanitizeTotals(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw;
}

function readJson(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const text = storage.getItem(key);
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function writeJson(storage, key, value) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadSavedState(storage = globalThis.localStorage) {
  return {
    settings: sanitizeSettings(readJson(storage, SETTINGS_KEY)),
    best: sanitizeBest(readJson(storage, BEST_KEY)),
  };
}

export function saveSettings(settings, storage = globalThis.localStorage) {
  const clean = sanitizeSettings(settings);
  writeJson(storage, SETTINGS_KEY, clean);
  return clean;
}

export function saveBest(best, storage = globalThis.localStorage) {
  const clean = sanitizeBest(best);
  writeJson(storage, BEST_KEY, clean);
  return clean;
}

export function loadTotals(storage = globalThis.localStorage) {
  return sanitizeTotals(readJson(storage, TOTALS_KEY));
}

export function saveTotals(totals, storage = globalThis.localStorage) {
  let saved = totals;
  try {
    if (totals && typeof totals.toSave === 'function') saved = totals.toSave();
  } catch {
    saved = {};
  }
  const clean = sanitizeTotals(saved);
  writeJson(storage, TOTALS_KEY, clean);
  return clean;
}
