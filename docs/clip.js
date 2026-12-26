// Clip storage, sound storage, file checks, moment finding, and sample processing.
const MAX_BYTES = 100 * 1024 * 1024;
const SOUND_SLOTS = new Set(['any', 'fist', 'victory', 'double']);

export function checkFile({ name = '', size = 0 } = {}) {
  if (!/\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|mp4|m4v|mov|webm)$/i.test(String(name))) {
    return 'Choose a sound or a video: MP3, WAV, OGG, M4A, MP4, MOV or WEBM.';
  }
  if (!Number.isFinite(size) || size <= 0) return 'The clip file is empty or unreadable.';
  if (size > MAX_BYTES) return 'The file must be 100 MB or smaller.';
  return null;
}

function database() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('Local clip storage is unavailable.'));
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open('huss-cam', 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('clips')) request.result.createObjectStore('clips', { keyPath: 'id' });
      if (!request.result.objectStoreNames.contains('sounds')) request.result.createObjectStore('sounds', { keyPath: 'slot' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local clip storage.'));
    request.onblocked = () => reject(new Error('Local clip storage is busy.'));
  });
}

function bytesToBuffer(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes.slice(0);
  if (ArrayBuffer.isView(bytes)) return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  throw new TypeError('Clip bytes must be an ArrayBuffer or typed array.');
}

export async function saveClip({ name, bytes }) {
  const db = await database();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('clips', 'readwrite');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Could not save the clip.'));
      tx.onabort = () => reject(tx.error || new Error('Could not save the clip.'));
      tx.objectStore('clips').put({ id: 'user', name: String(name || 'my-clip'), bytes: bytesToBuffer(bytes) });
    });
  } finally { db.close(); }
}

export async function loadClip() {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('clips', 'readonly');
      const request = tx.objectStore('clips').get('user');
      request.onsuccess = () => resolve(request.result ? { name: request.result.name, bytes: request.result.bytes } : null);
      request.onerror = () => reject(request.error || new Error('Could not load the clip.'));
    });
  } finally { db.close(); }
}

export async function removeClip() {
  const db = await database();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('clips', 'readwrite');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Could not remove the clip.'));
      tx.onabort = () => reject(tx.error || new Error('Could not remove the clip.'));
      tx.objectStore('clips').delete('user');
    });
  } finally { db.close(); }
}

function cleanChannels(channels) {
  const output = Array.from(channels || [], channel => channel instanceof Float32Array ? channel : Float32Array.from(channel || []));
  const length = output.reduce((shortest, channel) => Math.min(shortest, channel.length), Infinity);
  if (!output.length || !Number.isFinite(length)) return [];
  return output.map(channel => channel.length === length ? channel : channel.slice(0, length));
}

export function cutPiece(channels, sampleRate, start, end) {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const input = cleanChannels(channels);
  const length = input[0]?.length || 0;
  const minimum = Math.ceil(rate * 0.05);
  const maximum = Math.floor(rate * 5);
  if (!length || length < minimum || !Number.isFinite(start) || !Number.isFinite(end)) {
    return { channels: input.map(() => new Float32Array()), sampleRate: rate };
  }

  let first = Math.max(0, Math.min(length, Math.round(start * rate)));
  let last = Math.max(first, Math.min(length, Math.round(end * rate)));
  if (last - first < minimum) {
    last = Math.min(length, first + minimum);
    first = Math.max(0, last - minimum);
  }
  if (last - first > maximum) last = first + maximum;

  const output = input.map(channel => channel.slice(first, last));
  const count = output[0]?.length || 0;
  const fadeIn = Math.min(count, Math.max(1, Math.round(rate * 0.003)));
  const fadeOut = Math.min(count, Math.max(1, Math.round(rate * 0.015)));
  let peak = 0;
  for (const channel of output) {
    for (let i = 0; i < count; i++) {
      let value = Number.isFinite(channel[i]) ? channel[i] : 0;
      if (i < fadeIn) value *= fadeIn <= 1 ? 0 : i / (fadeIn - 1);
      if (i >= count - fadeOut) value *= fadeOut <= 1 ? 0 : (count - 1 - i) / (fadeOut - 1);
      channel[i] = value;
      peak = Math.max(peak, Math.abs(value));
    }
  }
  if (peak > 0) {
    const gain = 0.9 / peak;
    for (const channel of output) for (let i = 0; i < count; i++) channel[i] *= gain;
  }
  return { channels: output, sampleRate: rate };
}

export function peaksOf(channels, columns) {
  const count = Number.isFinite(columns) ? Math.max(0, Math.floor(columns)) : 0;
  const peaks = new Float32Array(count);
  const input = cleanChannels(channels);
  const length = input[0]?.length || 0;
  if (!length || !count) return peaks;
  for (let column = 0; column < count; column++) {
    const first = Math.floor(column * length / count);
    const last = Math.floor((column + 1) * length / count);
    if (last <= first) continue;
    let peak = 0;
    for (const channel of input) {
      for (let i = first; i < Math.min(last, length); i++) {
        if (Number.isFinite(channel[i])) peak = Math.max(peak, Math.abs(channel[i]));
      }
    }
    peaks[column] = peak;
  }
  return peaks;
}

const FRAME = 0.01;
const median = values => values.sort()[values.length >> 1];

// The loudness of every 10 ms, once of everything and once of what lies above 2.5 kHz: breath is loud up there, music and voices are not.
function loudness(input, rate) {
  const size = Math.max(1, Math.round(rate * FRAME));
  const frames = Math.ceil(input[0].length / size);
  const all = new Float32Array(frames);
  const high = new Float32Array(frames);
  const keep = 1 / (1 + (2 * Math.PI * 2500) / rate);
  for (const channel of input) {
    let x = 0, a = 0, b = 0, c = 0;
    for (let i = 0; i < channel.length; i++) {
      const sample = Number.isFinite(channel[i]) ? channel[i] : 0;
      const nextA = keep * (a + sample - x);
      const nextB = keep * (b + nextA - a);
      c = keep * (c + nextB - b);
      x = sample;
      a = nextA;
      b = nextB;
      const frame = Math.floor(i / size);
      all[frame] += sample * sample;
      high[frame] += c * c;
    }
  }
  for (const level of [all, high]) for (let i = 0; i < frames; i++) level[i] = Math.sqrt(level[i] / (size * input.length));
  return { all, high, seconds: size / rate };
}

// Every place where the level jumps up against the half second before it, and how long it stays up. The median hides short hi-hats.
function burstsIn(level, seconds) {
  const top = level.reduce((most, value) => Math.max(most, value), 0);
  const steps = time => Math.max(1, Math.round(time / seconds));
  const found = [];
  if (top < 0.001) return found;
  for (let i = 0; i < level.length; i++) {
    if (level[i] < top * 0.08) continue;
    const before = level.slice(Math.max(0, i - steps(0.5)), i);
    const base = Math.max(before.length ? median(before) : 0, top * 0.002);
    const near = Math.max(level[i - 1] ?? 0, level[i - 2] ?? 0);
    if (level[i] < base * 2.5 || level[i] < near * 1.35) continue;
    let peak = 0, last = i;
    for (let j = i; j < level.length && j - last <= steps(0.04); j++) {
      peak = Math.max(peak, level[j]);
      if (level[j] >= Math.max(peak * 0.1, base * 1.4)) last = j;
    }
    const length = (last + 1 - i) * seconds;
    if (length < 0.08) continue;
    if (length <= 1.5) found.push({ first: i, last, base, length, loud: peak / top, contrast: Math.min(1, Math.log2(peak / base) / 5) });
    i += steps(0.03);
  }
  return found;
}

export function findMoments(channels, sampleRate, { count = 5 } = {}) {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 0;
  const input = cleanChannels(channels);
  const length = input[0]?.length || 0;
  const wanted = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 5;
  if (!rate || length < rate * 0.08 || !wanted) return [];

  const { all, high, seconds } = loudness(input, rate);
  const worth = ({ loud, contrast, length: long }) => loud * contrast * (long < 0.2 ? 0.4 + (long - 0.08) * 5 : long > 0.9 ? 0.7 : 1);
  const breaths = burstsIn(high, seconds).map(burst => ({ ...burst, score: worth(burst) }));
  // A sound without breath, like a boom, only counts where no breath is.
  const others = burstsIn(all, seconds).map(burst => ({ ...burst, score: worth(burst) * 0.4 }));

  const chosen = [];
  for (const burst of [...breaths, ...others].sort((a, b) => b.score - a.score)) {
    if (chosen.length === wanted) break;
    if (chosen.every(other => burst.first > other.last || burst.last < other.first)) chosen.push(burst);
  }
  return chosen.map(({ first, last, score }) => ({
    start: Math.max(0, (first - 1) * seconds),
    end: Math.min(length / rate, (last + 1) * seconds),
    score,
  }));
}

export async function saveSound(slot, { name = 'my-sound', channels, sampleRate } = {}) {
  if (!SOUND_SLOTS.has(slot)) throw new RangeError('Unknown sound slot.');
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const input = cleanChannels(channels);
  const length = input[0]?.length || 0;
  if (length < Math.ceil(rate * 0.05) || length > Math.floor(rate * 5)) throw new RangeError('Sound must be 0.05 to 5 seconds long.');
  const piece = cutPiece(input, rate, 0, length / rate);
  const db = await database();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('sounds', 'readwrite');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Could not save the sound.'));
      tx.onabort = () => reject(tx.error || new Error('Could not save the sound.'));
      tx.objectStore('sounds').put({ slot, name: String(name || 'my-sound'), channels: piece.channels, sampleRate: rate });
    });
  } finally { db.close(); }
}

export async function loadSounds() {
  const db = await database();
  try {
    const records = await new Promise((resolve, reject) => {
      const tx = db.transaction('sounds', 'readonly');
      const request = tx.objectStore('sounds').getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error('Could not load sounds.'));
    });
    const sounds = {};
    for (const item of records) {
      if (SOUND_SLOTS.has(item.slot) && Array.isArray(item.channels) && item.channels.length) {
        sounds[item.slot] = {
          name: String(item.name || 'my-sound'),
          channels: item.channels.map(channel => channel instanceof Float32Array ? channel : Float32Array.from(channel || [])),
          sampleRate: Number.isFinite(item.sampleRate) && item.sampleRate > 0 ? item.sampleRate : 48000,
        };
      }
    }
    return sounds;
  } finally { db.close(); }
}

export async function removeSound(slot) {
  if (!SOUND_SLOTS.has(slot)) throw new RangeError('Unknown sound slot.');
  const db = await database();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('sounds', 'readwrite');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Could not remove the sound.'));
      tx.onabort = () => reject(tx.error || new Error('Could not remove the sound.'));
      tx.objectStore('sounds').delete(slot);
    });
  } finally { db.close(); }
}

export function prepareSamples(channels, sampleRate) {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const inputs = Array.from(channels || [], channel => channel instanceof Float32Array ? channel : Float32Array.from(channel || []));
  const length = inputs.reduce((shortest, channel) => Math.min(shortest, channel.length), Infinity);
  if (!inputs.length || !Number.isFinite(length) || length === 0) return { channels: inputs.map(() => new Float32Array()), sampleRate: rate };
  let peak = 0;
  for (const channel of inputs) for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(channel[i]));
  if (peak === 0) return { channels: inputs.map(() => new Float32Array(length)), sampleRate: rate };
  const threshold = peak * 0.05;
  let first = 0;
  outer: for (; first < length; first++) for (const channel of inputs) if (Math.abs(channel[first]) >= threshold) break outer;
  const start = Math.max(0, first - Math.round(rate * 0.005));
  const maxLength = Math.round(rate * 5);
  const end = Math.min(length, start + maxLength);
  const cut = end < length;
  const fadeLength = cut ? Math.min(Math.round(rate * 0.015), end - start) : 0;
  const output = inputs.map(channel => channel.slice(start, end));
  let finalPeak = 0;
  for (const channel of output) for (let i = 0; i < channel.length; i++) {
    if (cut && i >= channel.length - fadeLength) channel[i] *= (channel.length - 1 - i) / Math.max(1, fadeLength - 1);
    finalPeak = Math.max(finalPeak, Math.abs(channel[i]));
  }
  if (finalPeak > 0) {
    const gain = 0.9 / finalPeak;
    for (const channel of output) for (let i = 0; i < channel.length; i++) channel[i] *= gain;
  }
  return { channels: output, sampleRate: rate };
}
