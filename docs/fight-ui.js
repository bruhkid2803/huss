// Fight mode HUD, guard sign, banners, and formatting helpers; exports createFightUI, formatFightTime, guardPrompt, guardStatus, and fightLostDetail.

import { FOES } from './fight.js';

const READY_MS = 3000;
const GUARD_MAX_S = 6;

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

function clamp(v, low, high) {
  return Math.max(low, Math.min(high, v));
}

export function formatFightTime(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return '--';
  return `${(Math.round(value * 10) / 10).toFixed(1)}s`;
}

export function guardPrompt(posture) {
  if (posture === 'fist') return 'GUARD UP! USE A FIST';
  if (posture === 'victory') return 'GUARD UP! USE VICTORY';
  if (posture === 'open') return 'GUARD UP! USE OPEN HAND';
  return 'GUARD UP!';
}

export function guardStatus(posture) {
  if (posture === 'fist') return 'Guard up! Use a fist';
  if (posture === 'victory') return 'Guard up! Use victory';
  if (posture === 'open') return 'Guard up! Use open hand';
  return 'Guard up!';
}

export function fightLostDetail(foe, totalFoes = FOES.length) {
  const index = Math.max(0, Math.min(totalFoes, Number(foe?.index) || 0));
  const name = foe?.name || 'THE BAG';
  const hp = Math.max(0, Math.round(Number(foe?.health) || 0));
  return {
    kicker: `${index} OF ${totalFoes} K.O.`,
    sub: `STOPPED AT ${name} · ${hp} HP LEFT`,
  };
}

export function createFightUI({ isReducedMotion = () => false } = {}) {
  const fightBtn = document.getElementById('fight-btn');
  const hudEl = document.getElementById('fight-hud');
  const foeNumEl = document.getElementById('fight-foe-num');
  const foeNameEl = document.getElementById('fight-foe-name');
  const clockEl = document.getElementById('fight-clock');
  const hpTextEl = document.getElementById('fight-hp-text');
  const barEl = document.getElementById('fight-bar');
  const barFillEl = document.getElementById('fight-bar-fill');

  const guardEl = document.getElementById('fight-guard');
  const guardTextEl = document.getElementById('fight-guard-text');
  const guardTimeEl = document.getElementById('fight-guard-time');
  const guardFillEl = document.getElementById('fight-guard-fill');

  const bannerEl = document.getElementById('fight-banner');
  const cardEl = document.getElementById('fight-card');
  const kickerEl = document.getElementById('fight-kicker');
  const bigEl = document.getElementById('fight-big');
  const subEl = document.getElementById('fight-sub');
  const newBestEl = document.getElementById('fight-new-best');

  const anims = new Map();
  let readyAt = null;
  let lastCountdown = '';
  let lastPhase = null;
  let lastFoeIndex = -1;
  let lastRatio = 1;
  let lastGuardRatio = null;

  function replaceAnim(key, el, keyframes, options) {
    const prev = anims.get(key);
    if (prev) prev.cancel();
    if (!el || typeof el.animate !== 'function') return null;
    const anim = el.animate(keyframes, options);
    anims.set(key, anim);
    return anim;
  }

  function setBarRatio(ratio, instant) {
    const next = clamp(ratio, 0, 1);
    const from = instant || isReducedMotion() ? next : lastRatio;
    lastRatio = next;
    replaceAnim(
      'hp-fill',
      barFillEl,
      [{ transform: `scaleX(${from})` }, { transform: `scaleX(${next})` }],
      {
        duration: instant || isReducedMotion() ? 1 : 180,
        easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
        fill: 'forwards',
      }
    );
  }

  function setGuardRatio(ratio) {
    const next = clamp(ratio, 0, 1);
    if (lastGuardRatio !== null && Math.abs(next - lastGuardRatio) < 0.005) return;
    lastGuardRatio = next;
    replaceAnim(
      'guard-fill',
      guardFillEl,
      [{ transform: `scaleX(${next})` }, { transform: `scaleX(${next})` }],
      { duration: 1, fill: 'forwards' }
    );
  }

  function pulseHit(hit) {
    if (!hit || isReducedMotion()) return;
    if (hit.kind === 'blocked') {
      replaceAnim(
        'guard-pulse',
        guardEl,
        [
          { transform: 'translateX(0px)' },
          { transform: 'translateX(-4px)' },
          { transform: 'translateX(4px)' },
          { transform: 'translateX(0px)' },
        ],
        { duration: 140, easing: 'linear' }
      );
      return;
    }

    const strong = hit.kind === 'break' || hit.isKo;
    const shift = strong ? 9 : 4;
    replaceAnim(
      'bar-pulse',
      barEl,
      [
        { transform: 'translate(0px, 0px)' },
        { transform: `translate(${-shift}px, ${strong ? -2 : 0}px)` },
        { transform: `translate(${shift}px, ${strong ? 2 : 0}px)` },
        { transform: `translate(${-Math.round(shift / 2)}px, 0px)` },
        { transform: 'translate(0px, 0px)' },
      ],
      { duration: strong ? 240 : 150, easing: 'linear' }
    );
  }

  function renderHud(state) {
    const showHud = Boolean(state && (state.phase === 'go' || state.phase === 'ko'));
    hudEl.hidden = !showHud;
    if (!showHud) {
      lastFoeIndex = -1;
      guardEl.hidden = true;
      lastGuardRatio = null;
      return;
    }

    const foe = state.foe;
    const isNewFoe = foe.index !== lastFoeIndex;
    lastFoeIndex = foe.index;

    setText(foeNumEl, `${foe.index + 1}/${FOES.length}`);
    setText(foeNameEl, foe.name);

    const secs = Math.max(0, Math.ceil(state.left));
    setText(clockEl, `${secs}s`);
    clockEl.classList.toggle('fight-clock-low', secs <= 10);

    setText(hpTextEl, `${foe.health} / ${foe.max}`);
    const ratio = foe.max > 0 ? foe.health / foe.max : 0;
    barEl.setAttribute('aria-valuemax', String(foe.max));
    barEl.setAttribute('aria-valuenow', String(foe.health));
    setBarRatio(ratio, isNewFoe);

    const guard = state.phase === 'go' ? state.guard : null;
    guardEl.hidden = !guard;
    if (guard) {
      setText(guardTextEl, guardPrompt(guard.posture));
      setText(guardTimeEl, `${Math.max(1, Math.ceil(guard.left))}s`);
      setGuardRatio(guard.left / GUARD_MAX_S);
    } else {
      lastGuardRatio = null;
    }
  }

  function renderBanner(state, now) {
    if (!state || state.phase === 'go') {
      readyAt = null;
      lastCountdown = '';
      bannerEl.hidden = true;
      return;
    }

    bannerEl.hidden = false;
    cardEl.classList.toggle('round-card-countdown', state.phase === 'ready');
    cardEl.classList.toggle('fight-card-ko', state.phase === 'ko');
    cardEl.classList.toggle('fight-card-won', state.phase === 'won');
    cardEl.classList.toggle('fight-card-lost', state.phase === 'lost');

    if (state.phase === 'ready') {
      if (readyAt === null) readyAt = now;
      const readyLeft = Math.max(0, (READY_MS - (now - readyAt)) / 1000);
      const num = String(Math.max(1, Math.min(3, Math.ceil(readyLeft))));
      bigEl.classList.remove('round-big-result');
      setText(kickerEl, 'FIGHT');
      setText(bigEl, num);
      setText(subEl, `1/${FOES.length} · ${FOES[0].name}`);
      newBestEl.hidden = true;

      if (num !== lastCountdown) {
        lastCountdown = num;
        if (!isReducedMotion()) {
          replaceAnim('fight-pop', bigEl, [{ transform: 'scale(1.22)' }, { transform: 'scale(1)' }], {
            duration: 240,
            easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
          });
        }
      }
      return;
    }

    readyAt = null;
    lastCountdown = '';
    bigEl.classList.add('round-big-result');

    if (state.phase === 'ko') {
      const nextFoe = FOES[state.foe.index + 1];
      setText(kickerEl, `${state.foe.name} DOWN`);
      setText(bigEl, 'K.O.!');
      setText(subEl, nextFoe ? `NEXT: ${nextFoe.name}` : '');
      newBestEl.hidden = true;
    } else if (state.phase === 'won') {
      const shownTime = formatFightTime(Math.max(0.1, state.time));
      const bestText = state.best > 0 && !state.isBest ? ` · BEST ${formatFightTime(state.best)}` : '';
      setText(kickerEl, `ALL ${FOES.length} DOWN`);
      setText(bigEl, 'YOU WON');
      setText(subEl, `${shownTime}${bestText}`);
      newBestEl.hidden = !state.isBest;
    } else if (state.phase === 'lost') {
      const detail = fightLostDetail(state.foe, FOES.length);
      setText(kickerEl, detail.kicker);
      setText(bigEl, "TIME'S UP");
      setText(subEl, detail.sub);
      newBestEl.hidden = true;
    }

    if (state.phase !== lastPhase && !isReducedMotion()) {
      replaceAnim(
        'fight-card-in',
        cardEl,
        [{ transform: 'scale(0.84)' }, { transform: 'scale(1.06)', offset: 0.45 }, { transform: 'scale(1)' }],
        { duration: 280, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' }
      );
    }
  }

  function render(state, now = performance.now()) {
    const running = Boolean(state && (state.phase === 'ready' || state.phase === 'go' || state.phase === 'ko'));
    setText(fightBtn, running ? 'STOP' : 'FIGHT');
    fightBtn?.classList.toggle('btn-red', running);
    fightBtn?.classList.toggle('btn-ink', !running);

    renderHud(state);
    renderBanner(state, now);
    lastPhase = state ? state.phase : null;
  }

  return {
    render,
    pulseHit,
  };
}
