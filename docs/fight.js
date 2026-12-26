// createFight returns timed fight controls and state, with all supplied times in milliseconds.

const READY_MS = 3000;
const GO_MS = 90000;
const KO_MS = 2500;
const OVER_MS = 8000;
const GUARD_DELAY_MS = 4000;
const GUARD_GAP_MS = 5000;
const GUARD_MS = 6000;
const COMBO_MS = 1500;

export const FOES = Object.freeze([
  Object.freeze({ name: 'THE BAG', health: 100, guards: Object.freeze([]) }),
  Object.freeze({ name: 'IRON JAW', health: 200, guards: Object.freeze(['fist']) }),
  Object.freeze({ name: 'THE CHAMP', health: 320, guards: Object.freeze(['fist', 'victory', 'open']) }),
]);

function numberOr(value, fallback) {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function tenth(value) {
  return Math.round(value * 10) / 10;
}

export function createFight({ best = 0 } = {}) {
  let record = numberOr(best, 0);
  record = record >= 0 && record <= 90 ? tenth(record) : 0;
  let fight = null;
  let lastTime = 0;
  let lastHitAt = null;
  let comboFactor = 1;

  function timeOf(value) {
    if (Number.isFinite(value)) lastTime = Math.max(lastTime, value);
    return lastTime;
  }

  function startFoe(index, at) {
    fight.foeIndex = index;
    fight.health = FOES[index].health;
    fight.guard = { nextAt: at + GUARD_DELAY_MS, active: null, turn: 0 };
  }

  function guardAt(now) {
    const config = FOES[fight.foeIndex].guards;
    if (!config.length) return null;

    while (true) {
      if (fight.guard.active) {
        if (now < fight.guard.active.until) return fight.guard.active;
        fight.guard.nextAt = fight.guard.active.until + GUARD_GAP_MS;
        fight.guard.active = null;
      }
      if (now < fight.guard.nextAt) return null;
      const posture = config[fight.guard.turn % config.length];
      fight.guard.turn++;
      fight.guard.active = { posture, until: fight.guard.nextAt + GUARD_MS };
    }
  }

  function finishWin(now) {
    const seconds = Math.max(0.1, tenth(fight.usedMs / 1000));
    fight.isBest = record === 0 || seconds < record;
    if (fight.isBest) record = seconds;
    fight.phase = 'won';
    fight.phaseAt = now;
  }

  function advance(now) {
    while (fight) {
      if (fight.phase === 'ready') {
        const goAt = fight.phaseAt + READY_MS;
        if (now < goAt) return;
        fight.phase = 'go';
        fight.phaseAt = goAt;
        startFoe(0, goAt);
        continue;
      }

      if (fight.phase === 'go') {
        const endAt = fight.phaseAt + GO_MS - fight.usedMs;
        if (now < endAt) return;
        fight.usedMs = GO_MS;
        fight.phase = 'lost';
        fight.phaseAt = endAt;
        fight.isBest = false;
        continue;
      }

      if (fight.phase === 'ko') {
        const nextAt = fight.phaseAt + KO_MS;
        if (now < nextAt) return;
        fight.phase = 'go';
        fight.phaseAt = nextAt;
        startFoe(fight.foeIndex + 1, nextAt);
        continue;
      }

      if (now >= fight.phaseAt + OVER_MS) fight = null;
      return;
    }
  }

  function usedAt(now) {
    if (!fight) return 0;
    if (fight.phase !== 'go') return fight.usedMs;
    return Math.min(GO_MS, fight.usedMs + Math.max(0, now - fight.phaseAt));
  }

  function currentState(now) {
    if (!fight) return null;
    const used = usedAt(now);
    const activeGuard = fight.phase === 'go' ? guardAt(now) : null;
    const foe = FOES[fight.foeIndex];
    const guard = activeGuard
      ? { posture: activeGuard.posture, left: Math.max(0, (activeGuard.until - now) / 1000) }
      : null;
    return {
      phase: fight.phase,
      foe: { index: fight.foeIndex, name: foe.name, health: fight.health, max: foe.health },
      guard,
      left: Math.max(0, (GO_MS - used) / 1000),
      time: used / 1000,
      best: record,
      isBest: fight.isBest,
    };
  }

  return {
    start(t) {
      const now = timeOf(t);
      fight = { phase: 'ready', phaseAt: now, usedMs: 0, foeIndex: 0, health: FOES[0].health, guard: null, isBest: false };
      lastHitAt = null;
      comboFactor = 1;
    },
    stop(t) {
      timeOf(t);
      fight = null;
    },
    hit({ t, speed = 0, posture = '', isDouble = false } = {}) {
      const now = timeOf(t);
      advance(now);
      if (!fight || fight.phase !== 'go') return null;

      fight.usedMs = usedAt(now);
      fight.phaseAt = now;
      const nextSpeed = Math.max(0, Math.min(12, numberOr(speed, 0)));
      const doubled = Boolean(isDouble);
      const nextFactor = lastHitAt !== null && now - lastHitAt <= COMBO_MS
        ? Math.min(1.5, comboFactor + 0.1)
        : 1;
      comboFactor = nextFactor;
      lastHitAt = now;

      let damage = (4 + nextSpeed) * (posture === 'fist' ? 1.5 : 1);
      if (doubled) damage += 8;
      damage = Math.max(1, Math.round(damage * comboFactor));

      const activeGuard = guardAt(now);
      let kind = doubled ? 'double' : posture === 'fist' ? 'heavy' : 'hit';
      if (activeGuard) {
        if (activeGuard.posture === posture) {
          kind = 'break';
          damage *= 3;
          fight.guard.active = null;
          fight.guard.nextAt = now + GUARD_GAP_MS;
        } else {
          kind = 'blocked';
          damage = Math.max(1, Math.round(damage / 4));
        }
      }

      fight.health = Math.max(0, fight.health - damage);
      const isKo = fight.health === 0;
      const isWin = isKo && fight.foeIndex === FOES.length - 1;
      if (isWin) finishWin(now);
      else if (isKo) {
        fight.phase = 'ko';
        fight.phaseAt = now;
      }
      return { damage, kind, isKo, isWin };
    },
    state(t) {
      const now = timeOf(t);
      advance(now);
      return currentState(now);
    },
  };
}
