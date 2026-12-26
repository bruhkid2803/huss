// Camera-free MediaPipe gesture and landmark mapping; exports postureOf and POSTURES.

export const POSTURES = Object.freeze({
  open: 'Open hand',
  fist: 'Fist',
  point: 'Pointing',
  victory: 'Victory',
  'thumb-up': 'Thumb up',
  'thumb-down': 'Thumb down',
  love: 'I love you',
  rock: 'Rock on',
  call: 'Call me',
  ok: 'OK',
  three: 'Three',
  four: 'Four'
});

const gestures = {
  Closed_Fist: 'fist',
  Open_Palm: 'open',
  Pointing_Up: 'point',
  Thumb_Down: 'thumb-down',
  Thumb_Up: 'thumb-up',
  Victory: 'victory',
  ILoveYou: 'love'
};

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function postureOf(name, score, points) {
  if (score >= 0.5 && gestures[name]) return gestures[name];
  if (!Array.isArray(points) || points.length < 21 || points.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y))) return '';

  const wrist = points[0];
  const extended = [
    distance(wrist, points[4]) > distance(wrist, points[3]) * 1.08,
    distance(wrist, points[8]) > distance(wrist, points[6]) * 1.12,
    distance(wrist, points[12]) > distance(wrist, points[10]) * 1.12,
    distance(wrist, points[16]) > distance(wrist, points[14]) * 1.12,
    distance(wrist, points[20]) > distance(wrist, points[18]) * 1.12
  ];
  const [thumb, index, middle, ring, little] = extended;
  const count = extended.filter(Boolean).length;
  const palm = Math.max(1, distance(wrist, points[9]));
  const touching = distance(points[4], points[8]) < palm * 0.3;

  if (touching && middle && ring && little) return 'ok';
  if (thumb && index && little && !middle && !ring) return 'love';
  if (!thumb && index && little && !middle && !ring) return 'rock';
  if (thumb && little && !index && !middle && !ring) return 'call';
  if (!thumb && index && middle && !ring && !little) return 'victory';
  if (!thumb && index && !middle && !ring && !little) return 'point';
  if (count === 0) return 'fist';
  if (count === 5) return 'open';
  if (count === 4) return 'four';
  if (count === 3 && !thumb && index && middle && ring && !little) return 'three';

  if (thumb && !index && !middle && !ring && !little) {
    const alongPalm = ((points[4].x - wrist.x) * (points[9].x - wrist.x) +
      (points[4].y - wrist.y) * (points[9].y - wrist.y)) / (distance(wrist, points[4]) * palm || 1);
    if (alongPalm > 0.45) return 'thumb-up';
    if (alongPalm < -0.45) return 'thumb-down';
  }
  return '';
}
