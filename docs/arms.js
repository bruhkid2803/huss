// Pure, camera-free chest cut-out and arm-first hand merging; exports cutOut and createArms.

const ARM_LABELS = ['arm15', 'arm16'];
const CUT_WIDTH_SW = 3.2;
const CUT_Y_OFFSET_SW = 0.2;
const CUT_MOVE_SW = 0.25;
const CUT_RESIZE_RATIO = 0.15;
const MATCH_RADIUS_SW = 0.6;
const BESIDE_MARGIN_SW = 0.6;
const RECENT_HAND_MS = 600;
const VIS_ALONE = 0.7;
const VIS_WITH_HAND = 0.5;
const VIS_LOST_HAND = 0.3;
const LOST_MARGIN_SW = 0.2;
const LEAP_WINDOW_MS = 120;
const LEAP_DIST_SW = 1;
const LEAP_SPEED_SW_S = 24;
const LEAP_COOLDOWN_MS = 300;

function validBox(box, width, height) {
  return Boolean(
    box &&
      Number.isFinite(box.x) &&
      Number.isFinite(box.y) &&
      Number.isFinite(box.w) &&
      Number.isFinite(box.h) &&
      box.w > 0 &&
      box.h > 0 &&
      box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.w <= width &&
      box.y + box.h <= height
  );
}

export function cutOut(previous, chest, width, height) {
  const fullW = Math.max(1, Math.round(width));
  const fullH = Math.max(1, Math.round(height));

  if (
    !chest ||
    !Number.isFinite(chest.x) ||
    !Number.isFinite(chest.y) ||
    !Number.isFinite(chest.width) ||
    chest.width <= 0
  ) {
    if (previous && previous.x === 0 && previous.y === 0 && previous.w === fullW && previous.h === fullH) {
      return previous;
    }
    return { x: 0, y: 0, w: fullW, h: fullH };
  }

  const sw = chest.width;
  const w = Math.max(1, Math.round(Math.min(fullW, CUT_WIDTH_SW * sw)));
  const h = Math.max(1, Math.round(Math.min(fullH, w)));
  const x = Math.round(Math.max(0, Math.min(fullW - w, chest.x - w / 2)));
  const y = Math.round(Math.max(0, Math.min(fullH - h, chest.y + CUT_Y_OFFSET_SW * sw - h / 2)));

  if (validBox(previous, fullW, fullH)) {
    const moved =
      Math.hypot(x + w / 2 - (previous.x + previous.w / 2), y + h / 2 - (previous.y + previous.h / 2)) >
      CUT_MOVE_SW * sw;
    const resized =
      Math.abs(w - previous.w) > CUT_RESIZE_RATIO * previous.w ||
      Math.abs(h - previous.h) > CUT_RESIZE_RATIO * previous.h;
    if (!moved && !resized) return previous;
  }

  return { x, y, w, h };
}

function readArm(points) {
  if (!Array.isArray(points) || points.length !== 3) return null;
  let sx = 0;
  let sy = 0;
  let sure = Infinity;
  for (const p of points) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    const vis = Number.isFinite(p.visibility) ? p.visibility : 0;
    sx += p.x;
    sy += p.y;
    if (vis < sure) sure = vis;
  }
  return { x: sx / 3, y: sy / 3, sure };
}

export function createArms() {
  let before = [null, null];
  let seenAt = [-Infinity, -Infinity];
  let badUntil = [-Infinity, -Infinity];

  function reset() {
    before = [null, null];
    seenAt = [-Infinity, -Infinity];
    badUntil = [-Infinity, -Infinity];
  }

  function merge({ t, hands = [], arms = null, chest = null, width = 0, height = 0 } = {}) {
    if (!chest || !Number.isFinite(chest.width) || chest.width <= 0 || !Array.isArray(arms)) {
      return [...hands];
    }

    const sw = chest.width;
    const radius = MATCH_RADIUS_SW * sw;
    const beside = BESIDE_MARGIN_SW * sw;
    const parsed = [];

    for (let i = 0; i < ARM_LABELS.length; i++) {
      const info = readArm(arms[i]);
      if (!info) continue;

      const prev = before[i];
      const dt = prev ? t - prev.t : Infinity;
      if (prev && dt > 0 && dt < LEAP_WINDOW_MS) {
        const dist = Math.hypot(info.x - prev.x, info.y - prev.y) / sw;
        if (dist > LEAP_DIST_SW && dist / (dt / 1000) > LEAP_SPEED_SW_S) {
          badUntil[i] = t + LEAP_COOLDOWN_MS;
        }
      }
      before[i] = { x: info.x, y: info.y, t };

      const steady = t >= badUntil[i] && info.x >= -beside && info.x <= width + beside && info.y >= 0;
      const usable = steady && info.y <= height;
      parsed.push({
        index: i,
        label: ARM_LABELS[i],
        x: info.x,
        y: info.y,
        sure: info.sure,
        usable,
        almost: steady && info.y <= height + LOST_MARGIN_SW * sw,
        eligible: usable && info.sure >= VIS_WITH_HAND,
        hasOwnHand: false,
        mine: [],
      });
    }

    if (!parsed.length) return [...hands];

    const claimed = new Set();
    for (let hi = 0; hi < hands.length; hi++) {
      const hand = hands[hi];
      let best = null;
      let bestDist = Infinity;
      for (const arm of parsed) {
        if (!arm.eligible) continue;
        const dist = Math.hypot(hand.x - arm.x, hand.y - arm.y);
        if (dist <= radius && dist < bestDist) {
          best = arm;
          bestDist = dist;
        }
      }
      if (best) {
        best.mine.push({ hand, dist: bestDist });
        claimed.add(hi);
        continue;
      }

      // A hand beside a temporarily low-visibility arm still refreshes its recent-hand window.
      let fallback = null;
      let fallbackDist = Infinity;
      for (const arm of parsed) {
        if (!arm.usable) continue;
        const dist = Math.hypot(hand.x - arm.x, hand.y - arm.y);
        if (dist <= radius && dist < fallbackDist) {
          fallback = arm;
          fallbackDist = dist;
        }
      }
      if (fallback) {
        seenAt[fallback.index] = t;
        fallback.hasOwnHand = true;
      }
    }

    const merged = hands.filter((_, hi) => !claimed.has(hi));
    for (const arm of parsed) {
      if (arm.mine.length) {
        arm.mine.sort((a, b) => a.dist - b.dist);
        seenAt[arm.index] = t;
      }
      // A blurred hand is lost for some pictures while its arm is still seen, only less surely. The arm goes on for it.
      const lost = !arm.mine.length && t - seenAt[arm.index] < RECENT_HAND_MS;
      const enough = arm.mine.length ? VIS_WITH_HAND : lost ? VIS_LOST_HAND : VIS_ALONE;
      if (!(lost ? arm.almost : arm.usable) || arm.hasOwnHand || arm.sure < enough) continue;
      const nearest = arm.mine[0]?.hand;
      merged.push({
        x: arm.x,
        y: arm.y,
        label: arm.label,
        seenAs: nearest?.label ?? '',
        posture: nearest?.posture ?? '',
        points: nearest?.points ?? null,
      });
    }

    return merged;
  }

  return { merge, reset };
}
