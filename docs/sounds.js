// BUILT_IN lists the built-in sounds; makeBuiltIn returns a generated mono sound.
import { makeHuss } from './huss-sound.js';

export const BUILT_IN = [
  { id: 'huss', name: 'Huss' },
  { id: 'whip', name: 'Whip' },
  { id: 'punch', name: 'Punch' },
  { id: 'bonk', name: 'Bonk' },
  { id: 'laser', name: 'Laser' },
  { id: 'horn', name: 'Horn' },
];

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function finish(samples, sampleRate) {
  let peak = 0;
  for (const sample of samples) if (Number.isFinite(sample)) peak = Math.max(peak, Math.abs(sample));
  const fade = Math.min(samples.length, Math.max(1, Math.round(sampleRate * 0.004)));
  const gain = peak > 0 ? Math.min(1, 0.9 / peak) : 1;
  for (let i = 0; i < samples.length; i++) {
    const fadeIn = i < fade ? i / Math.max(1, fade - 1) : 1;
    const fadeOut = i >= samples.length - fade ? (samples.length - 1 - i) / Math.max(1, fade - 1) : 1;
    const value = Number.isFinite(samples[i]) ? samples[i] * gain * Math.min(fadeIn, fadeOut) : 0;
    samples[i] = value === 0 ? 0 : value;
  }
  return samples;
}

function randomSource(random) {
  return () => {
    const value = Number(random());
    return Number.isFinite(value) ? clamp(value, 0, 0.999999999) * 2 - 1 : 0;
  };
}

export function makeBuiltIn(id, { sampleRate = 48000, rate = 1, deep = false, random = Math.random } = {}) {
  sampleRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  rate = Number.isFinite(rate) && rate > 0 ? clamp(rate, 0.25, 4) : 1;
  random = typeof random === 'function' ? random : Math.random;
  if (id === 'huss') return makeHuss({ sampleRate, rate, deep, random });
  if (!BUILT_IN.some(item => item.id === id)) throw new RangeError('Unknown built-in sound.');

  const baseDuration = { whip: 0.42, punch: 0.26, bonk: 0.38, laser: 0.34, horn: 0.82 }[id];
  const length = Math.max(1, Math.round(sampleRate * baseDuration / rate));
  const samples = new Float32Array(length);
  const noise = randomSource(random);
  const pitch = deep ? 0.72 : 1;
  let phaseA = 0;
  let phaseB = 0;
  let filtered = 0;

  for (let i = 0; i < length; i++) {
    const time = i / sampleRate * rate;
    const progress = clamp(time / baseDuration, 0, 1);
    let value = 0;

    if (id === 'whip') {
      const white = noise();
      filtered += (white - filtered) * (0.07 + 0.38 * (1 - progress)) * pitch;
      const swoosh = Math.exp(-time / 0.095) * (0.48 * filtered + 0.22 * white);
      const snap = Math.exp(-time / 0.009) * noise() * 0.42;
      value = swoosh + snap;
    } else if (id === 'punch') {
      const frequency = (142 - 88 * progress) * pitch;
      phaseA += 2 * Math.PI * frequency * rate / sampleRate;
      const body = Math.sin(phaseA) * Math.exp(-time / 0.075) * 0.82;
      const thud = noise() * Math.exp(-time / 0.012) * 0.34;
      value = body + thud;
    } else if (id === 'bonk') {
      const envelope = Math.exp(-time / 0.13);
      phaseA += 2 * Math.PI * 390 * pitch * rate / sampleRate;
      phaseB += 2 * Math.PI * 675 * pitch * rate / sampleRate;
      value = envelope * (Math.sin(phaseA) * 0.7 + Math.sin(phaseB) * 0.24) + noise() * Math.exp(-time / 0.008) * 0.12;
    } else if (id === 'laser') {
      const frequency = (1480 - 1210 * progress ** 0.72) * pitch;
      phaseA += 2 * Math.PI * frequency * rate / sampleRate;
      phaseB += 2 * Math.PI * frequency * 1.51 * rate / sampleRate;
      const envelope = Math.exp(-time / 0.24);
      value = (Math.sin(phaseA) * 0.63 + Math.sin(phaseB) * 0.19) * envelope;
      value += noise() * Math.exp(-time / 0.006) * 0.12;
    } else {
      const envelope = time < 0.52 ? 1 : Math.exp(-(time - 0.52) / 0.14);
      const attack = Math.min(1, time / 0.009);
      phaseA += 2 * Math.PI * 196 * pitch * rate / sampleRate;
      phaseB += 2 * Math.PI * 247 * pitch * rate / sampleRate;
      const chord = Math.sin(phaseA) * 0.34 + Math.sin(phaseB) * 0.25 + Math.sin((phaseA + phaseB) * 0.5) * 0.2;
      const buzz = Math.sin(phaseA * 2) * 0.12 + Math.sin(phaseB * 2) * 0.08;
      value = (chord + buzz + noise() * Math.exp(-time / 0.009) * 0.08) * envelope * attack;
    }
    samples[i] = value;
  }

  return finish(samples, sampleRate);
}
