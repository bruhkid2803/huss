// Camera-free chest and hand tracking; exports rateOf and createTracker.

export function rateOf(speed) {
  const v = Math.max(0, Number(speed) || 0);
  const power = v ** 2.6;
  const base = 2.9 ** 2.6;
  return 0.6 + 1.6 * power / (power + base);
}

export function createTracker({ sensitivity = 0.5 } = {}) {
  const requestedSensitivity = Number(sensitivity);
  sensitivity = Number.isFinite(requestedSensitivity)
    ? Math.max(0, Math.min(1, requestedSensitivity)) : 0.5;
  let chestState = null;
  let chestAt = -Infinity;
  let shoulderDirection = 1;
  let nextId = 1;
  const lastCrossing = { left: -Infinity, right: -Infinity };
  const tracks = new Map();

  function updateChest(body, t) {
    if (t - chestAt > 5000) chestState = null;
    if (body === undefined) return;
    const good = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.visibility >= 0.5;
    const left = good(body?.left) ? body.left : null;
    const right = good(body?.right) ? body.right : null;
    const nose = good(body?.nose) ? body.nose : null;
    let measured;

    if (left && right) {
      const width = Math.abs(right.x - left.x);
      if (width > 1) {
        shoulderDirection = Math.sign(right.x - left.x) || shoulderDirection;
        measured = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2, width };
      }
    } else if (left || right) {
      const shoulder = left || right;
      if (chestState) {
        const x = left
          ? shoulder.x + shoulderDirection * chestState.width / 2
          : shoulder.x - shoulderDirection * chestState.width / 2;
        measured = { x, y: shoulder.y, width: chestState.width };
      } else if (nose) {
        const width = 2 * Math.abs(shoulder.x - nose.x);
        if (width > 1) measured = { x: nose.x, y: shoulder.y, width };
      }
    }

    if (measured) {
      if (!chestState) chestState = measured;
      else {
        const jump = Math.max(
          Math.abs(measured.x - chestState.x),
          Math.abs(measured.y - chestState.y),
          Math.abs(measured.width - chestState.width)
        ) > chestState.width * 0.5;
        const blend = (old, value) => jump ? value : old + 0.35 * (value - old);
        chestState = {
          x: blend(chestState.x, measured.x),
          y: blend(chestState.y, measured.y),
          width: blend(chestState.width, measured.width)
        };
      }
      chestAt = t;
    }
    if (t - chestAt > 5000) chestState = null;
  }

  function chestAtTime(t) {
    if (!chestState || t - chestAt > 5000) return null;
    const { x, y, width } = chestState;
    return { x, y, width, top: y - 0.35 * width, bottom: y + 1.1 * width };
  }

  function postureAt(track, t) {
    const counts = new Map();
    for (const sample of track.postures) {
      if (sample.id && t - sample.t <= 500) counts.set(sample.id, (counts.get(sample.id) || 0) + 1);
    }
    let best = '';
    let count = 0;
    for (const sample of track.postures) {
      const amount = counts.get(sample.id) || 0;
      if (amount >= count && amount > 0) {
        best = sample.id;
        count = amount;
      }
    }
    return best;
  }

  function commonLabel(track) {
    const counts = new Map();
    for (const label of track.labels) if (label) counts.set(label, (counts.get(label) || 0) + 1);
    let best = '';
    let count = 0;
    for (const label of track.labels) {
      const amount = counts.get(label) || 0;
      if (amount >= count && amount > 0) {
        best = label;
        count = amount;
      }
    }
    return best;
  }

  function velocity(track, width) {
    const latest = track.samples.at(-1);
    if (!latest) return { x: 0, y: 0, speed: 0 };
    const earlier = [...track.samples].reverse().find(s => latest.t - s.t >= 60);
    if (!earlier) return { x: 0, y: 0, speed: 0 };
    const seconds = (latest.t - earlier.t) / 1000;
    const x = (latest.x - earlier.x) / width / seconds;
    const y = (latest.y - earlier.y) / width / seconds;
    return { x, y, speed: Math.min(16, Math.hypot(x, y)) };
  }

  function expected(track, t, width) {
    const latest = track.samples.at(-1);
    if (!latest) return null;
    const v = velocity(track, width);
    const ahead = v.speed > 1 ? Math.min(150, Math.max(0, t - latest.t)) / 1000 : 0;
    return { x: latest.x + v.x * width * ahead, y: latest.y + v.y * width * ahead };
  }

  function doubtfulLeap(track, hand, hands, t, chest) {
    if (!chest || !track.samples.length) return false;
    const old = track.samples.at(-1);
    const predicted = expected(track, t, chest.width);
    const fromOld = Math.hypot(hand.x - old.x, hand.y - old.y) / chest.width;
    const fromExpected = Math.hypot(hand.x - predicted.x, hand.y - predicted.y) / chest.width;
    const nearMiddle = Math.min(Math.abs(old.x - chest.x), Math.abs(hand.x - chest.x)) / chest.width < 0.5;
    const own = commonLabel(track);
    // The hand that was seen with an arm is no stranger while that arm is out of sight.
    const isKnown = own && (hand.label === own ||
      hand.label && hand.label === track.seenAs && !hands.some(other => other.label === own));
    return fromOld > 0.7 && fromExpected > 0.7 && nearMiddle && !isKnown;
  }

  function sampleOf(hand, t) {
    return { x: hand.x, y: hand.y, t };
  }

  function makeTrack(hand, t) {
    const track = {
      id: nextId++, samples: [sampleOf(hand, t)], labels: hand.label ? [hand.label] : [], seenAs: hand.seenAs,
      postures: hand.posture ? [{ id: hand.posture, t }] : [], side: null,
      sideAnchor: null, pathGap: 0, speed: 0, missed: false, lastSeen: t
    };
    tracks.set(track.id, track);
    return track;
  }

  function crossingSpeed(track, current, width) {
    const anchor = [...track.samples].reverse().find(s => {
      const age = current.t - s.t;
      const distance = Math.hypot(current.x - s.x, current.y - s.y) / width;
      return age > 0 && (distance >= 0.6 || age >= 350);
    }) || track.samples.at(-1);
    const seconds = Math.max(0.001, (current.t - anchor.t) / 1000);
    return Math.min(16, Math.hypot(current.x - anchor.x, current.y - anchor.y) / width / seconds);
  }

  function updateSide(track, current, previous, t, chest) {
    if (!chest) {
      track.side = null;
      track.sideAnchor = null;
      track.pathGap = 0;
      return null;
    }
    const raw = Number(sensitivity);
    const s = Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0.5));
    const edge = s <= 0.5 ? 0.3 - 0.24 * s : 0.18 - 0.16 * (s - 0.5);
    const relative = (current.x - chest.x) / chest.width;
    const side = relative <= -edge ? -1 : relative >= edge ? 1 : 0;
    const dt = previous ? Math.max(0, t - previous.t) : 0;

    if (track.side === null) {
      if (side) {
        track.side = side;
        track.sideAnchor = current;
        track.pathGap = 0;
      }
      return null;
    }
    if (side === track.side) {
      track.sideAnchor = current;
      track.pathGap = 0;
      return null;
    }
    if (!side) {
      track.pathGap = Math.max(track.pathGap, dt);
      return null;
    }

    const from = track.sideAnchor || previous;
    const travel = from ? Math.hypot(current.x - from.x, current.y - from.y) / chest.width : 0;
    const travelSeconds = from ? Math.max(0.001, (t - from.t) / 1000) : Infinity;
    const moved = travel >= 0.3 && travel / travelSeconds >= 0.5;
    const lineStart = previous || from;
    const fraction = lineStart && current.x !== lineStart.x
      ? Math.max(0, Math.min(1, (chest.x - lineStart.x) / (current.x - lineStart.x)))
      : 0.5;
    const y = lineStart ? lineStart.y + fraction * (current.y - lineStart.y) : current.y;
    const speed = crossingSpeed(track, current, chest.width);
    const heightOk = y >= chest.top && y <= chest.bottom;
    const event = moved && speed >= 0.5 && heightOk
      ? { id: track.id, t, speed, rate: rateOf(speed), to: side > 0 ? 'right' : 'left', x: chest.x, y,
          posture: postureAt(track, t), gap: Math.max(track.pathGap, dt) }
      : null;

    track.side = side;
    track.sideAnchor = current;
    track.pathGap = 0;
    return event;
  }

  function assignment(hands, t, chest) {
    const known = [...tracks.values()];
    const names = known.map(commonLabel);
    const candidates = hands.map(hand => known.map(track => {
      if (doubtfulLeap(track, hand, hands, t, chest)) return Infinity;
      const target = chest ? expected(track, t, chest.width) : track.samples.at(-1);
      if (!target) return Infinity;
      const width = chest?.width || 1;
      const distance = Math.hypot(hand.x - target.x, hand.y - target.y) / width;
      const age = t - track.lastSeen;
      const old = track.samples.at(-1);
      const own = commonLabel(track);
      // The body model knows left from right, so an arm and its track stay together: the arm does not join another
      // track, and the track takes neither the other arm nor a false hand (often on the face) while its own is seen.
      const isArm = hand.label?.startsWith('arm');
      const foreign = hand.label !== own && (isArm && names.includes(hand.label) ||
        own.startsWith('arm') && (isArm || hands.some(other => other.label === own)));
      let allowance = Math.min(3.1, 0.7 + 16 * Math.min(age, 150) / 1000);
      if (chest && track.side) {
        const from = (old.x - chest.x) / width;
        const to = (hand.x - chest.x) / width;
        if (from * track.side > 0.5 && to * -track.side > 0.5) allowance = 3.1;
      }
      return distance <= allowance ? distance + (foreign ? 0.6 : 0) : Infinity;
    }));
    let best = null;
    function visit(index, used, chosen, matches, distance) {
      if (index === hands.length) {
        if (!best || matches > best.matches || matches === best.matches && distance < best.distance) {
          best = { chosen: [...chosen], matches, distance };
        }
        return;
      }
      visit(index + 1, used, [...chosen, null], matches, distance);
      for (let j = 0; j < known.length; j++) {
        if (used.has(j) || !Number.isFinite(candidates[index][j])) continue;
        used.add(j);
        visit(index + 1, used, [...chosen, known[j]], matches + 1, distance + candidates[index][j]);
        used.delete(j);
      }
    }
    visit(0, new Set(), [], 0, 0);
    return best.chosen;
  }

  function update({ t, hands = [], body }) {
    updateChest(body, t);
    const chest = chestAtTime(t);
    for (const [id, track] of tracks) if (t - track.lastSeen > 600) tracks.delete(id);

    const matches = assignment(hands, t, chest);
    const crossings = [];
    const output = hands.map((hand, i) => {
      let track = matches[i];
      if (!track) {
        track = makeTrack(hand, t);
        // The side counts from the first picture, because a fast hand can be across in the next one.
        updateSide(track, sampleOf(hand, t), null, t, chest);
      } else {
        const priorPosture = postureAt(track, t);
        const previous = track.samples.at(-1);
        const current = sampleOf(hand, t);
        const event = updateSide(track, current, previous, t, chest);
        if (event) {
          event.posture = priorPosture;
          if (t - lastCrossing[event.to] >= 250) {
            lastCrossing[event.to] = t;
            crossings.push(event);
          }
        }
        track.samples.push(current);
        track.samples = track.samples.filter(s => t - s.t <= 700);
        track.lastSeen = t;
        track.missed = false;
        track.speed = velocity(track, chest?.width || 1).speed;
        // Once a fixed arm label owns a track, drop earlier hand-model labels so they cannot outvote it.
        if (hand.label?.startsWith('arm')) track.labels = track.labels.filter(l => l.startsWith('arm'));
        track.labels.push(hand.label || '');
        if (hand.seenAs) track.seenAs = hand.seenAs;
        track.labels = track.labels.slice(-15);
        if (hand.posture) track.postures.push({ id: hand.posture, t });
        track.postures = track.postures.filter(s => t - s.t <= 500);
      }
      const speed = track.speed;
      return { id: track.id, speed, posture: postureAt(track, t) };
    });

    const seen = new Set(matches.filter(Boolean).map(track => track.id));
    for (const track of tracks.values()) if (!seen.has(track.id) && track.lastSeen < t) track.missed = true;
    if (!chest) for (const track of tracks.values()) {
      track.side = null;
      track.sideAnchor = null;
      track.pathGap = 0;
    }
    return { chest, hands: output, crossings };
  }

  return {
    update,
    get sensitivity() { return sensitivity; },
    set sensitivity(value) {
      const next = Number(value);
      sensitivity = Number.isFinite(next) ? Math.max(0, Math.min(1, next)) : 0.5;
    }
  };
}
