// Pure calculations for crossing stamps, flash rate limiting, hand trails, thumb-up hold, and stage projection.

const MIN_RATE = 0.6;
const MAX_RATE = 2.2;

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

export function speedRatio(speed, max = 12) {
  const v = Number(speed);
  if (!Number.isFinite(v) || v <= 0 || max <= 0) return 0;
  return clamp(v / max, 0, 1);
}

export function speedWord(speed) {
  const v = Number(speed);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v < 2) return 'SLOW';
  if (v < 4.5) return 'QUICK';
  if (v < 8) return 'FAST';
  return 'INSANE!';
}

export function rateIntensity(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r)) return 0;
  return clamp((r - MIN_RATE) / (MAX_RATE - MIN_RATE), 0, 1);
}

export function stampSpec({ rate = 1, posture = '', isDouble = false, to = 'right' } = {}) {
  const intensity = rateIntensity(rate);
  const scale = 0.85 + intensity * 0.7;
  // Video is mirrored horizontally: moving to camera-right goes screen-left.
  const lean = to === 'right' ? -1 : 1;
  const tiltDeg = lean * (3 + intensity * 13);

  let text = 'HUSS!';
  let badge = '';
  if (isDouble) {
    text = 'DOUBLE HUSS!';
    if (posture === 'fist') badge = 'DEEP HUSS!';
  } else if (posture === 'fist') {
    text = 'DEEP HUSS!';
  }

  const echoes =
    posture === 'victory'
      ? [1, 2, 3].map((step) => ({
          delayMs: step * 150,
          scale: Math.max(0.42, scale * 0.74 ** step),
          opacity: Math.max(0.35, 0.9 * 0.76 ** (step - 1)),
          dx: lean * -step * 58,
          dy: -step * 46,
        }))
      : [];

  return { text, badge, intensity, scale, tiltDeg, echoes };
}

export function createImpactLimiter({ minRate = 1.9, maxFlashesPerSecond = 3 } = {}) {
  const flashTimes = [];

  return {
    check(t, rate, reducedMotion = false) {
      if (reducedMotion || !Number.isFinite(rate) || rate <= minRate) {
        return { flash: false, shake: false };
      }
      const now = Number.isFinite(t) ? t : 0;
      while (flashTimes.length && now - flashTimes[0] >= 1000) {
        flashTimes.shift();
      }
      if (flashTimes.length >= maxFlashesPerSecond) {
        return { flash: false, shake: true };
      }
      flashTimes.push(now);
      return { flash: true, shake: true };
    },
    reset() {
      flashTimes.length = 0;
    },
  };
}

export function createTrails({ maxAgeMs = 500 } = {}) {
  const byId = new Map();

  function update({ t, hands = [], crossings = [] } = {}) {
    const crossingSpeedById = new Map();
    for (const ev of crossings) {
      if (ev && ev.id !== undefined) {
        const prev = crossingSpeedById.get(ev.id) || 0;
        crossingSpeedById.set(ev.id, Math.max(prev, Number(ev.speed) || 0));
      }
    }

    for (const hand of hands) {
      if (hand.id === undefined || !Number.isFinite(hand.x) || !Number.isFinite(hand.y)) continue;
      let pts = byId.get(hand.id);
      if (!pts) {
        pts = [];
        byId.set(hand.id, pts);
      }
      const speed = Math.max(Number(hand.speed) || 0, crossingSpeedById.get(hand.id) || 0);
      pts.push({ x: hand.x, y: hand.y, t, speed });
    }

    const active = [];
    for (const [id, pts] of byId) {
      while (pts.length && t - pts[0].t > maxAgeMs) pts.shift();
      if (!pts.length) {
        byId.delete(id);
        continue;
      }
      if (pts.length >= 2) {
        active.push({
          id,
          points: pts.map((p) => ({
            x: p.x,
            y: p.y,
            speed: p.speed,
            age: clamp((t - p.t) / maxAgeMs, 0, 1),
          })),
        });
      }
    }
    return active;
  }

  function reset() {
    byId.clear();
  }

  return { update, reset };
}

export function createThumbHold({
  posture = 'thumb-up',
  durationMs = 1000,
  graceMs = 180,
  maxMoveRatio = 0.28,
  maxSpeed = 1.4,
  cooldownMs = 1200,
} = {}) {
  let state = null;
  let cooldownUntil = -Infinity;

  function reset() {
    state = null;
  }

  // A hand that hangs beside the hip often looks like a thumb up, so a hand below lowestY does not count.
  function update({ t, hands = [], chestWidth = 180, lowestY = Infinity, enabled = true } = {}) {
    if (!enabled || t < cooldownUntil) {
      state = null;
      return { progress: 0, triggered: false, hand: null };
    }

    const width = Number.isFinite(chestWidth) && chestWidth > 20 ? chestWidth : 180;
    const thumbs = hands.filter(
      (h) => h && h.posture === posture && Number.isFinite(h.x) && Number.isFinite(h.y) && h.y <= lowestY
    );

    if (!thumbs.length) {
      if (state && t - state.lastSeen <= graceMs) {
        const progress = clamp((t - state.startedAt) / durationMs, 0, 1);
        return { progress, triggered: false, hand: { x: state.x, y: state.y, id: state.id } };
      }
      state = null;
      return { progress: 0, triggered: false, hand: null };
    }

    let chosen = null;
    if (state) {
      chosen = thumbs.find((h) => h.id === state.id) || null;
      if (!chosen) {
        chosen =
          thumbs.find((h) => Math.hypot(h.x - state.anchorX, h.y - state.anchorY) / width <= maxMoveRatio) ||
          null;
      }
    }
    if (!chosen) {
      chosen = thumbs[0];
      state = {
        id: chosen.id,
        anchorX: chosen.x,
        anchorY: chosen.y,
        x: chosen.x,
        y: chosen.y,
        startedAt: t,
        lastSeen: t,
      };
      return { progress: 0, triggered: false, hand: { x: chosen.x, y: chosen.y, id: chosen.id } };
    }

    const drift = Math.hypot(chosen.x - state.anchorX, chosen.y - state.anchorY) / width;
    const movingTooFast = Number.isFinite(chosen.speed) && chosen.speed > maxSpeed;

    if (drift > maxMoveRatio || movingTooFast) {
      state = {
        id: chosen.id,
        anchorX: chosen.x,
        anchorY: chosen.y,
        x: chosen.x,
        y: chosen.y,
        startedAt: t,
        lastSeen: t,
      };
      return { progress: 0, triggered: false, hand: { x: chosen.x, y: chosen.y, id: chosen.id } };
    }

    state.id = chosen.id;
    state.x = chosen.x;
    state.y = chosen.y;
    state.lastSeen = t;

    const elapsed = t - state.startedAt;
    if (elapsed >= durationMs) {
      const hand = { x: chosen.x, y: chosen.y, id: chosen.id };
      state = null;
      cooldownUntil = t + cooldownMs;
      return { progress: 1, triggered: true, hand };
    }

    return {
      progress: clamp(elapsed / durationMs, 0, 1),
      triggered: false,
      hand: { x: chosen.x, y: chosen.y, id: chosen.id },
    };
  }

  return { update, reset };
}

export function videoViewport(stageW, stageH, videoW, videoH) {
  if (!(stageW > 0 && stageH > 0 && videoW > 0 && videoH > 0)) {
    return { scale: 1, dispW: stageW || 0, dispH: stageH || 0, offsetX: 0, offsetY: 0 };
  }
  const scale = Math.min(stageW / videoW, stageH / videoH);
  const dispW = videoW * scale;
  const dispH = videoH * scale;
  return {
    scale,
    dispW,
    dispH,
    offsetX: (stageW - dispW) / 2,
    offsetY: (stageH - dispH) / 2,
  };
}

export function mirrorPointToStage(x, y, stageW, stageH, videoW, videoH) {
  const vp = videoViewport(stageW, stageH, videoW, videoH);
  return {
    x: vp.offsetX + (videoW - x) * vp.scale,
    y: vp.offsetY + y * vp.scale,
  };
}
