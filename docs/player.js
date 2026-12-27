// createPlayer returns sound controls, preview controls, audio decoding, and a record stream.
import { makeBell, makeHuss } from './huss-sound.js';
import { BUILT_IN, makeBuiltIn } from './sounds.js';

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const slots = new Set(['any', 'fist', 'victory', 'double']);
const builtInIds = new Set(BUILT_IN.map(item => item.id));

function channelData(channels) {
  const output = Array.from(channels || [], channel => channel instanceof Float32Array ? channel : Float32Array.from(channel || []));
  const length = output.reduce((shortest, channel) => Math.min(shortest, channel.length), Infinity);
  if (!output.length || !Number.isFinite(length) || length < 1) return [];
  return output.map(channel => channel.length === length ? channel : channel.slice(0, length));
}

function audioBufferLike(value) {
  return Boolean(value && typeof value.getChannelData === 'function' && Number.isFinite(value.duration));
}

function makeContextBuffer(context, { channels, sampleRate } = {}) {
  if (!context?.createBuffer) return null;
  const input = channelData(channels);
  const length = input[0]?.length || 0;
  if (!length) return null;
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : context.sampleRate;
  try {
    const buffer = context.createBuffer(input.length, length, rate);
    for (let i = 0; i < input.length; i++) {
      const target = buffer.getChannelData(i);
      for (let j = 0; j < length; j++) target[j] = Number.isFinite(input[i][j]) ? input[i][j] : 0;
    }
    return buffer;
  } catch { return null; }
}

export function makeBuffer({ channels, sampleRate } = {}) {
  const input = channelData(channels);
  const length = input[0]?.length || 0;
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const AudioBufferClass = globalThis.AudioBuffer;
  if (!AudioBufferClass || !length) return null;
  try {
    const buffer = new AudioBufferClass({ numberOfChannels: input.length, length, sampleRate: rate });
    for (let i = 0; i < input.length; i++) {
      const target = buffer.getChannelData(i);
      for (let j = 0; j < length; j++) target[j] = Number.isFinite(input[i][j]) ? input[i][j] : 0;
    }
    return buffer;
  } catch { return null; }
}

export function createPlayer() {
  let context = null;
  let volume = null;
  let mute = null;
  let analyser = null;
  let recordGain = null;
  let recordStream = null;
  let previewVoice = null;
  const sounds = new Map();
  let groups = [];
  let realHuss = null;

  try {
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (AudioContextClass) {
      context = new AudioContextClass({ latencyHint: 'interactive' });
      volume = context.createGain();
      mute = context.createGain();
      const limiter = context.createDynamicsCompressor();
      analyser = context.createAnalyser();
      volume.gain.value = 0.25;
      mute.gain.value = 1;
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.15;
      analyser.fftSize = 2048;
      volume.connect(mute);
      mute.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(context.destination);

      const silence = context.createGain();
      silence.gain.value = 0;
      silence.connect(mute);
      for (let i = 0; i < 2; i++) {
        const source = context.createBufferSource();
        source.buffer = makeContextBuffer(context, { channels: [makeHuss({ sampleRate: context.sampleRate })], sampleRate: context.sampleRate });
        source.connect(silence);
        source.onended = () => { try { source.disconnect(); } catch {} };
        source.start();
      }
    }
  } catch {
    context = volume = mute = analyser = null;
  }

  // A recorded huss takes the place of the one made in code. The website has one of its own, a fresh copy of the laptop app has none.
  if (context) {
    fetch('huss.wav')
      .then(answer => answer.ok ? answer.arrayBuffer() : null)
      .then(async bytes => { if (bytes) realHuss = await context.decodeAudioData(bytes); })
      .catch(() => {});
  }

  function ensureRecordStream() {
    if (recordStream) return recordStream;
    if (!context || typeof context.createMediaStreamDestination !== 'function') return null;
    try {
      const destination = context.createMediaStreamDestination();
      if (!destination.stream) return null;
      const limiter = context.createDynamicsCompressor();
      recordGain = context.createGain();
      recordGain.gain.value = 0.62;
      limiter.threshold.value = -6;
      limiter.knee.value = 3;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.12;
      recordGain.connect(limiter);
      limiter.connect(destination);
      recordStream = destination.stream;
      return recordStream;
    } catch {
      recordGain = null;
      return null;
    }
  }

  function connectVoice(envelope, record = true) {
    envelope.connect(volume);
    if (record && recordGain) envelope.connect(recordGain);
  }

  function addVoice(buffer, rate, gain, at, group, record = true) {
    if (!context || !buffer) return null;
    try {
      const source = context.createBufferSource();
      const envelope = context.createGain();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      envelope.gain.value = gain;
      source.connect(envelope);
      connectVoice(envelope, record);
      const voice = { source, envelope, endAt: at + buffer.duration / rate };
      group.voices.push(voice);
      source.onended = () => {
        try { source.disconnect(); envelope.disconnect(); } catch {}
        group.voices = group.voices.filter(item => item !== voice);
        if (previewVoice === voice) previewVoice = null;
      };
      source.start(at);
      return voice;
    } catch { return null; }
  }

  function stopOldest(now) {
    const oldest = groups.shift();
    if (!oldest) return;
    for (const voice of oldest.voices) {
      try {
        const param = voice.envelope.gain;
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.linearRampToValueAtTime(0, now + 0.035);
        voice.source.stop(now + 0.04);
      } catch {}
    }
  }

  function playBuffer(buffer, rate, record = true) {
    if (!context || !buffer) return;
    try {
      const now = context.currentTime;
      groups = groups.filter(group => group.voices.some(voice => voice.endAt > now));
      if (groups.length >= 8) stopOldest(now);
      const group = { voices: [] };
      groups.push(group);
      addVoice(buffer, rate, 1, now, group, record);
    } catch {}
  }

  function builtInBuffer(id, deep = false, rate = 1) {
    if (!context || !builtInIds.has(id)) return null;
    if (id === 'huss' && realHuss) return realHuss;
    try {
      const samples = id === 'huss'
        ? makeHuss({ sampleRate: context.sampleRate, rate, deep })
        : makeBuiltIn(id, { sampleRate: context.sampleRate, rate: 1, deep });
      return makeContextBuffer(context, { channels: [samples], sampleRate: context.sampleRate });
    } catch { return null; }
  }

  function selectedSound(posture, isDouble) {
    if (isDouble && sounds.has('double')) return { sound: sounds.get('double'), ownPosture: false, special: false };
    if ((posture === 'fist' || posture === 'victory') && sounds.has(posture)) {
      return { sound: sounds.get(posture), ownPosture: true, special: false };
    }
    if (sounds.has('any')) return { sound: sounds.get('any'), ownPosture: false, special: false };
    return { sound: { builtIn: 'huss' }, ownPosture: false, special: true };
  }

  function soundBuffer(sound, deep, rate) {
    if (audioBufferLike(sound)) return sound;
    if (sound && builtInIds.has(sound.builtIn)) return builtInBuffer(sound.builtIn, deep, rate);
    return null;
  }

  function stopPreview() {
    if (!context || !previewVoice) return;
    try { previewVoice.source.stop(context.currentTime); } catch {}
    previewVoice = null;
  }

  function setSound(slot, sound) {
    if (!slots.has(slot)) throw new RangeError('Unknown sound slot.');
    if (sound == null) {
      sounds.delete(slot);
      return true;
    }
    if (sound && typeof sound === 'object' && typeof sound.builtIn === 'string') {
      if (!builtInIds.has(sound.builtIn)) throw new RangeError('Unknown built-in sound.');
      sounds.set(slot, { builtIn: sound.builtIn });
      return true;
    }
    if (!audioBufferLike(sound)) throw new TypeError('Sound must be an AudioBuffer, a built-in sound, or null.');
    sounds.set(slot, sound);
    return true;
  }

  return {
    get isBlocked() {
      try { return !context || context.state !== 'running'; } catch { return true; }
    },
    async unlock() {
      if (!context) return;
      try { await context.resume(); } catch {}
    },
    huss({ rate = 1, posture = '', isDouble = false, record = true } = {}) {
      rate = Number.isFinite(rate) ? clamp(rate, 0.6, 2.2) : 1;
      const choice = selectedSound(posture, isDouble);
      const deep = posture === 'fist' && !choice.ownPosture && !isDouble;
      const buffer = choice.special
        ? builtInBuffer('huss', deep, rate)
        : soundBuffer(choice.sound, deep, rate);
      // The real huss follows the hand gently, like the pitch of the one made in code. At full speed its "ss" would leave what people hear.
      if (buffer === realHuss) rate **= 0.4;
      // A recording gets deeper by playing slower. The sounds made in code are deep already.
      const soundRate = deep && (buffer === realHuss || audioBufferLike(choice.sound)) ? rate * 0.72 : rate;
      playBuffer(buffer, soundRate, record);
    },
    bell() {
      try { if (context) playBuffer(makeContextBuffer(context, { channels: [makeBell({ sampleRate: context.sampleRate })], sampleRate: context.sampleRate }), 1); } catch {}
    },
    setVolume(value) {
      if (!volume) return;
      const level = Number.isFinite(value) ? clamp(value, 0, 1) : 0;
      try { volume.gain.setTargetAtTime(level * level, context.currentTime, 0.012); } catch {}
    },
    setMuted(value) {
      if (!mute) return;
      try { mute.gain.setTargetAtTime(value ? 0 : 1, context.currentTime, 0.008); } catch {}
    },
    setSound,
    setClip(value) { setSound('any', value || null); },
    makeBuffer(data) { return makeContextBuffer(context, data); },
    playPiece(sound, { rate = 1 } = {}) {
      stopPreview();
      if (!context) return;
      const speed = Number.isFinite(rate) ? clamp(rate, 0.25, 4) : 1;
      const buffer = audioBufferLike(sound) ? sound : soundBuffer(sound, false, speed);
      if (!buffer) return;
      const group = { voices: [] };
      const voice = addVoice(buffer, speed, 1, context.currentTime, group, false);
      previewVoice = voice;
    },
    stopPiece() { stopPreview(); },
    recordStream() { return ensureRecordStream(); },
    async decode(bytes) {
      if (!context || typeof context.decodeAudioData !== 'function') return null;
      try {
        const data = bytes instanceof ArrayBuffer
          ? bytes.slice(0)
          : ArrayBuffer.isView(bytes)
            ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
            : null;
        if (!data) return null;
        return await context.decodeAudioData(data);
      } catch { return null; }
    },
    level() {
      if (!context || !analyser) return 0;
      try {
        const values = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(values);
        let peak = 0;
        for (const value of values) peak = Math.max(peak, Math.abs(value));
        return peak;
      } catch { return 0; }
    }
  };
}
