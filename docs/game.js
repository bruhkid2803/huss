// createGame({ best }) returns huss, round controls, resetBest, and state(t), with all supplied time values in milliseconds.
const ROUND_READY = 3000;
const ROUND_GO = 30000;
const ROUND_OVER = 6000;
const COMBO_MS = 1500;

export function createGame({ best = { speed: 0, combo: 0, round: 0 } } = {}) {
  let records = { speed: Number(best.speed) || 0, combo: Number(best.combo) || 0, round: Number(best.round) || 0 };
  let total = 0;
  let combo = 0;
  let lastHuss = null;
  let lastTime = 0;
  let round = null;

  function finishRound(t) {
    if (!round || round.phase === 'over') return;
    round.phase = 'over';
    round.overUntil = t + ROUND_OVER;
    round.isBest = round.count > round.bestAtStart;
    if (round.isBest && round.count > records.round) records.round = round.count;
  }

  function sync(t) {
    if (Number.isFinite(t)) lastTime = t;
    if (!round) return;
    if (round.phase === 'ready' && t >= round.goAt) round.phase = 'go';
    if ((round.phase === 'ready' || round.phase === 'go') && t >= round.endAt) finishRound(round.endAt);
    if (round.phase === 'over' && t >= round.overUntil) round = null;
  }

  return {
    huss({ t, id, speed = 0 }) {
      sync(t);
      total++;
      const nextCombo = lastHuss && t - lastHuss.t <= COMBO_MS ? combo + 1 : 1;
      combo = nextCombo;
      const isDouble = Boolean(lastHuss && lastHuss.id !== id && t >= lastHuss.t && t - lastHuss.t <= 250);
      const won = [];
      if (Number.isFinite(speed) && speed >= 0 && speed <= 16 && speed > records.speed) {
        records.speed = speed;
        won.push('speed');
      }
      if (combo > records.combo) {
        records.combo = combo;
        won.push('combo');
      }
      lastHuss = { t, id };
      if (round && round.phase === 'go' && t < round.endAt) round.count++;
      return { total, combo, isDouble, records: won };
    },
    startRound(t) {
      sync(t);
      round = { phase: 'ready', goAt: t + ROUND_READY, endAt: t + ROUND_READY + ROUND_GO, overUntil: Infinity, count: 0, bestAtStart: records.round, isBest: false };
    },
    stopRound() {
      sync(lastTime);
      if (round && round.phase !== 'over') finishRound(lastTime);
    },
    resetBest() { records = { speed: 0, combo: 0, round: 0 }; },
    state(t) {
      sync(t);
      const liveCombo = lastHuss && t - lastHuss.t <= COMBO_MS ? combo : 0;
      const comboLeft = lastHuss ? Math.max(0, Math.min(1, (COMBO_MS - (t - lastHuss.t)) / COMBO_MS)) : 0;
      let roundState = null;
      if (round) {
        const deadline = round.phase === 'ready' ? round.goAt : round.phase === 'go' ? round.endAt : round.overUntil;
        roundState = { phase: round.phase, left: Math.max(0, (deadline - t) / 1000), count: round.count, isBest: round.isBest || (round.phase !== 'over' && round.count > round.bestAtStart) };
      }
      return { total, combo: liveCombo, comboLeft, best: { ...records }, round: roundState };
    }
  };
}
