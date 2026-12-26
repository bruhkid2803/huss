// createTotals returns crossing totals, streak state, badge awards, and a compact save value.
import { speedWord } from './effects.js';

const DAY_MS = 86400000;
const BADGES = Object.freeze([
  Object.freeze({ id: 'first-huss', name: 'FIRST HUSS', how: 'Land your first crossing.' }),
  Object.freeze({ id: 'warmed-up', name: 'WARMED UP', how: 'Land 100 crossings in one day.' }),
  Object.freeze({ id: 'thousand', name: 'THOUSAND', how: 'Land 1,000 crossings.' }),
  Object.freeze({ id: 'double-trouble', name: 'DOUBLE TROUBLE', how: 'Land your first double.' }),
  Object.freeze({ id: 'insane', name: 'INSANE', how: 'Land an INSANE! crossing.' }),
  Object.freeze({ id: 'on-fire', name: 'ON FIRE', how: 'Reach a combo of 10.' }),
  Object.freeze({ id: 'rock-hard', name: 'ROCK HARD', how: 'Land 50 fist crossings.' }),
  Object.freeze({ id: 'knockout', name: 'KNOCKOUT', how: 'Win your first fight.' }),
  Object.freeze({ id: 'week', name: 'WEEK', how: 'Play seven days in a row.' }),
]);

function count(value) {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function addOne(value) {
  return Math.min(Number.MAX_SAFE_INTEGER, value + 1);
}

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { text: value, number: Math.floor(date.getTime() / DAY_MS) };
}

function cleanSaved(saved) {
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

export function createTotals({ saved } = {}) {
  const data = cleanSaved(saved);
  let all = count(data.all);
  let lastDay = parseDay(data.lastDay);
  let today = lastDay ? count(data.today) : 0;
  let streak = lastDay ? count(data.streak) : 0;
  let longest = count(data.longest);
  if (streak > longest) longest = streak;
  let doubles = count(data.doubles);
  let insane = count(data.insane);
  let bestCombo = count(data.bestCombo);
  let fists = count(data.fists);
  let fights = count(data.fights);
  let warmedUp = data.warmedUp === true || today >= 100;

  function badgeWon(id) {
    if (id === 'first-huss') return all >= 1;
    if (id === 'warmed-up') return warmedUp;
    if (id === 'thousand') return all >= 1000;
    if (id === 'double-trouble') return doubles >= 1;
    if (id === 'insane') return insane >= 1;
    if (id === 'on-fire') return bestCombo >= 10;
    if (id === 'rock-hard') return fists >= 50;
    if (id === 'knockout') return fights >= 1;
    return longest >= 7;
  }

  function wonIds() {
    return new Set(BADGES.filter(badge => badgeWon(badge.id)).map(badge => badge.id));
  }

  function newAwards(before) {
    return BADGES
      .filter(badge => !before.has(badge.id) && badgeWon(badge.id))
      .map(badge => ({ ...badge, isWon: true }));
  }

  function touchDay(value, crossing) {
    const nextDay = parseDay(value);
    if (!nextDay) return;

    if (!lastDay) {
      lastDay = nextDay;
      today = 0;
      streak = 1;
    } else if (nextDay.text !== lastDay.text) {
      const gap = nextDay.number - lastDay.number;
      streak = gap === 1 ? addOne(streak) : 1;
      today = 0;
      lastDay = nextDay;
    }

    if (crossing) {
      today = addOne(today);
      if (today >= 100) warmedUp = true;
    }
    longest = Math.max(longest, streak);
  }

  return {
    add(input = {}) {
      const { speed = 0, posture = '', isDouble = false, combo = 0, day } = input && typeof input === 'object' ? input : {};
      const before = wonIds();
      all = addOne(all);
      if (isDouble) doubles = addOne(doubles);
      if (posture === 'fist') fists = addOne(fists);
      if (speedWord(speed) === 'INSANE!') insane = addOne(insane);
      bestCombo = Math.max(bestCombo, count(combo));
      touchDay(day, true);
      return newAwards(before);
    },
    win(kind, day) {
      const before = wonIds();
      if (kind !== 'fight' && kind !== 'round') return [];
      if (kind === 'fight') fights = addOne(fights);
      touchDay(day, false);
      return newAwards(before);
    },
    state(day) {
      const queryDay = parseDay(day);
      const gap = queryDay && lastDay ? queryDay.number - lastDay.number : null;
      return {
        all,
        today: queryDay && lastDay && queryDay.text === lastDay.text ? today : 0,
        days: gap === 0 || gap === 1 ? streak : 0,
        longest,
        badges: BADGES.map(badge => ({ ...badge, isWon: badgeWon(badge.id) })),
      };
    },
    toSave() {
      return {
        all,
        today,
        lastDay: lastDay ? lastDay.text : '',
        streak,
        longest,
        doubles,
        insane,
        bestCombo,
        fists,
        fights,
        warmedUp,
      };
    },
  };
}
