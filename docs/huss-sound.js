// makeHuss({ sampleRate, rate, deep, random }) returns a new mono Float32Array; makeBell({ sampleRate }) returns a 1.5 s ring.
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

function biquad(kind, frequency, width, sampleRate) {
  const f = clamp(frequency, 20, sampleRate * 0.46);
  const w = 2 * Math.PI * f / sampleRate;
  const c = Math.cos(w);
  let b0, b1, b2, a0, a1, a2;
  if (kind === 'band') {
    const q = f / width;
    const alpha = Math.sin(w) / (2 * q);
    b0 = alpha; b1 = 0; b2 = -alpha;
    a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
  } else {
    const q = width;
    const alpha = Math.sin(w) / (2 * q);
    if (kind === 'high') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
    else { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
    a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
}

function tick(f, x) {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
  f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
  return y;
}

function bandSet(sampleRate, correction, deep, centers, widths) {
  const scale = correction * (deep ? 0.72 : 1);
  return centers.map((center, i) => {
    const width = widths[i] * scale;
    return { filter: biquad('band', center * scale, width, sampleRate), gain: Math.sqrt(sampleRate / (Math.PI * width / 2)) };
  });
}

export function makeHuss({ sampleRate = 48000, rate = 1, deep = false, random = Math.random } = {}) {
  sampleRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  rate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const duration = 0.5;
  const count = Math.round(sampleRate * duration);
  const output = new Float32Array(count);
  const correction = rate ** -0.6;
  const hBands = bandSet(sampleRate, correction, deep, [720, 1300, 2600, 3500], [520, 700, 1100, 1400]);
  const uhBands = bandSet(sampleRate, correction, deep, [720, 1300, 2600, 3500], [160, 200, 240, 300]);
  const glideBands = bandSet(sampleRate, correction, deep, [520, 1900], [170, 220]);
  const high = [0.517638, 0.707107, 1.931852].map(q => biquad('high', 5000 * correction * (deep ? 0.72 : 1), q, sampleRate));
  const low = [0.541196, 1.306563].map(q => biquad('low', 8500 * correction * (deep ? 0.72 : 1), q, sampleRate));
  const randomValue = () => {
    const value = Number(random());
    return Number.isFinite(value) ? clamp(value, 0, 0.999999999) : 0.5;
  };
  let pulsePhase = randomValue() * Math.PI * 2;
  let pulseHz = 120;
  let bodyPhase = randomValue() * Math.PI * 2;
  let peak = 0;

  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    const noise = randomValue() * 2 - 1;
    const attack = clamp(t / 0.003, 0, 1);
    const hEnv = t < 0.045 ? attack * Math.exp(-t / 0.024) * Math.min(1, (0.045 - t) / 0.005) : 0;
    let h = 0;
    if (hEnv > 0) {
      const gains = [0.2, 0.171, 0.114, 0.037];
      for (let j = 0; j < hBands.length; j++) h += tick(hBands[j].filter, noise) * hBands[j].gain * gains[j];
    }

    const uhAttack = clamp((t - 0.03) / 0.004, 0, 1);
    const uhTail = t <= 0.1 ? 1 : clamp((0.14 - t) / 0.04, 0, 1);
    const uhEnv = uhAttack * uhTail;
    let uh = 0;
    if (uhEnv > 0) {
      const drift = clamp((t - 0.1) / 0.04, 0, 1);
      const gains = [0.759 * (1 - 0.38 * drift), 0.713 * (1 - 0.42 * drift), 0.414, 0.115];
      for (let j = 0; j < uhBands.length; j++) uh += tick(uhBands[j].filter, noise) * uhBands[j].gain * gains[j];
      const pulseJitter = 0.98 + randomValue() * 0.04;
      pulseHz = 120 - 25 * clamp((t - 0.03) / 0.11, 0, 1);
      pulsePhase += 2 * Math.PI * pulseHz * pulseJitter / sampleRate;
      const throat = 1 - 0.33 * (0.5 + 0.5 * Math.sin(pulsePhase));
      const glide = clamp((t - 0.1) / 0.04, 0, 1);
      uh += tick(glideBands[0].filter, noise) * glideBands[0].gain * 0.43 * glide;
      uh += tick(glideBands[1].filter, noise) * glideBands[1].gain * 0.46 * glide;
      uh *= 0.5 * throat * uhEnv;
    }

    const sAttack = clamp((t - 0.115) / 0.025, 0, 1);
    const sEnv = t < 0.115 ? 0 : sAttack * (t <= 0.26 ? 1 : Math.exp(-(t - 0.26) / 0.085));
    let s = 0;
    if (sEnv > 0) {
      let filtered = noise;
      for (const filter of high) filtered = tick(filter, filtered);
      for (const filter of low) filtered = tick(filter, filtered);
      s = filtered * 2.5 / Math.sqrt(correction * (deep ? 0.72 : 1)) * sEnv;
    }

    const bodyEnv = t < 0.07 ? Math.exp(-t / 0.032) : 0;
    const bodyHz = (240 - 140 * clamp(t / 0.07, 0, 1)) * correction * (deep ? 0.72 : 1);
    bodyPhase += 2 * Math.PI * bodyHz / sampleRate;
    const body = Math.sin(bodyPhase) * (deep ? 1.16 : 0.875) * bodyEnv;
    const value = h * hEnv + uh + s + body;
    output[i] = value;
    peak = Math.max(peak, Math.abs(value));
  }

  const drive = peak > 0 ? Math.atanh(0.9) / peak : 0;
  const edge = Math.max(1, Math.round(sampleRate * 0.003));
  for (let i = 0; i < count; i++) {
    const fadeIn = Math.min(1, i / edge);
    const fadeOut = Math.min(1, (count - 1 - i) / edge);
    output[i] = Math.tanh(output[i] * drive) * Math.min(fadeIn, fadeOut);
  }
  output[0] = 0;
  output[count - 1] = 0;
  return output;
}

export function makeBell({ sampleRate = 48000 } = {}) {
  sampleRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const count = Math.round(sampleRate * 1.5);
  const output = new Float32Array(count);
  const partials = [[620, 1, 0.72, 0.25], [1240, 0.58, 0.52, 1.2], [1711.2, 0.38, 0.42, 2.4], [3348, 0.22, 0.29, 0.8]];
  let peak = 0;
  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    const strike = Math.exp(-t / 0.0025) * Math.sin(2 * Math.PI * 7600 * t) * 0.18;
    let value = strike;
    for (const [frequency, amp, decay, phase] of partials) {
      value += amp * Math.exp(-t / decay) * Math.sin(2 * Math.PI * frequency * t + phase);
    }
    value *= 1 - Math.exp(-t / 0.0012);
    output[i] = value;
    peak = Math.max(peak, Math.abs(value));
  }
  const drive = peak > 0 ? Math.atanh(0.9) / peak : 0;
  const edge = Math.max(1, Math.round(sampleRate * 0.005));
  for (let i = 0; i < count; i++) {
    const fadeOut = Math.min(1, (count - 1 - i) / edge);
    output[i] = Math.tanh(output[i] * drive) * fadeOut;
  }
  return output;
}
