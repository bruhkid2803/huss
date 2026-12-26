// Mirrored poster-styled live overlay for hand trails, chest line, hand skeletons, posture stickers, and thumb-up hold ring.

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [13, 17], [17, 18], [18, 19], [19, 20],
];

const INK = '#15120E';
const YELLOW = '#FFC61A';
const RED = '#E1251B';
const STICKER = '#F6EBD2';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function trailColor(speed) {
  const heat = clamp((speed - 1.2) / 4.2, 0, 1);
  const r = Math.round(255 + (225 - 255) * heat);
  const g = Math.round(198 + (37 - 198) * heat);
  const b = Math.round(26 + (27 - 26) * heat);
  return `rgb(${r}, ${g}, ${b})`;
}

export function clearOverlay(canvas) {
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
}

export function drawOverlay(canvas, video, { hands = [], chest = null, trails = [], hold = null, rect = null } = {}) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    clearOverlay(canvas);
    return;
  }

  const box = rect && rect.width > 0 && rect.height > 0 ? rect : canvas.getBoundingClientRect();
  if (!box.width || !box.height) return;

  const scale = Math.min(box.width / vw, box.height / vh);
  const dispW = vw * scale;
  const dispH = vh * scale;
  const dpr = canvas.ownerDocument?.defaultView?.devicePixelRatio || window.devicePixelRatio || 1;
  const bw = Math.max(1, Math.round(dispW * dpr));
  const bh = Math.max(1, Math.round(dispH * dpr));

  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(bw / dispW, 0, 0, bh / dispH, 0, 0);
  ctx.clearRect(0, 0, dispW, dispH);

  // Mirror horizontally in canvas math so overlays match the CSS-mirrored video while text stays readable.
  const mx = (x) => (vw - x) * scale;
  const my = (y) => y * scale;

  // 1. Hand trails (last 500 ms, thicker and redder when fast, also bridging blur gaps)
  if (trails.length) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const trail of trails) {
      const pts = trail.points;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const ax = mx(a.x);
        const ay = my(a.y);
        const bx = mx(b.x);
        const by = my(b.y);
        if (Math.hypot(bx - ax, by - ay) < 3) continue;

        const segSpeed = Math.max(a.speed, b.speed);
        const freshness = 1 - b.age * 0.65;
        const innerW = Math.max(3, (5 + clamp(segSpeed / 7, 0, 1) * 14) * freshness);

        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.strokeStyle = INK;
        ctx.lineWidth = innerW + 4.5;
        ctx.stroke();

        ctx.strokeStyle = trailColor(segSpeed);
        ctx.lineWidth = innerW;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 2. Chest center line with top and bottom poster registration ticks
  if (chest) {
    const cx = mx(chest.x);
    const top = clamp(my(chest.top), 6, dispH - 6);
    const bottom = clamp(my(chest.bottom), 6, dispH - 6);

    ctx.save();
    ctx.lineCap = 'butt';
    ctx.setLineDash([16, 10]);
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx, bottom);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = YELLOW;
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(cx - 14, top);
    ctx.lineTo(cx + 14, top);
    ctx.moveTo(cx - 14, bottom);
    ctx.lineTo(cx + 14, bottom);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = RED;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();
  }

  // 3. Hand skeletons and poster posture stickers
  const compact = dispH < 380;
  const fontSize = compact
    ? Math.max(16, Math.round(dispH * 0.068))
    : Math.max(30, Math.round(dispH * 0.056));
  const labelFont = `700 ${fontSize}px Bahnschrift, 'Arial Narrow', Arial, sans-serif`;

  for (const hand of hands) {
    const special = hand.posture === 'fist' || hand.posture === 'victory';
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    if (Array.isArray(hand.points) && hand.points.length) {
      const pts = hand.points.map((p) => ({ x: mx(p.x), y: my(p.y) }));

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(pts[a].x, pts[a].y);
        ctx.lineTo(pts[b].x, pts[b].y);
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = 9.5;
      ctx.stroke();
      ctx.strokeStyle = special ? RED : YELLOW;
      ctx.lineWidth = 4.5;
      ctx.stroke();

      // Batch all 21 joints into two fill calls for speed.
      ctx.beginPath();
      for (const p of pts) {
        ctx.moveTo(p.x + 5.5, p.y);
        ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
      }
      ctx.fillStyle = INK;
      ctx.fill();

      ctx.beginPath();
      for (const p of pts) {
        ctx.moveTo(p.x + 3, p.y);
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      }
      ctx.fillStyle = STICKER;
      ctx.fill();
      ctx.restore();

      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    } else if (Number.isFinite(hand.x) && Number.isFinite(hand.y)) {
      const hx = mx(hand.x);
      const hy = my(hand.y);
      const r = 14;

      ctx.save();
      ctx.beginPath();
      ctx.arc(hx, hy, r, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(hx, hy, r - 5.5, 0, Math.PI * 2);
      ctx.fillStyle = YELLOW;
      ctx.fill();
      ctx.restore();

      minX = hx - r;
      maxX = hx + r;
      minY = hy - r;
      maxY = hy + r;
    } else {
      continue;
    }

    if (hand.name) {

      ctx.save();
      ctx.font = labelFont;
      const padX = 12;
      const padY = 6;
      const margin = 10;
      const boxW = Math.ceil(ctx.measureText(hand.name).width) + padX * 2;
      const boxH = fontSize + padY * 2;

      let bx;
      if (maxX + 14 + boxW + margin <= dispW) {
        bx = maxX + 14;
      } else if (minX - 14 - boxW >= margin) {
        bx = minX - 14 - boxW;
      } else {
        bx = clamp((minX + maxX - boxW) / 2, margin, Math.max(margin, dispW - boxW - margin));
      }
      const by = clamp((minY + maxY - boxH) / 2, margin, Math.max(margin, dispH - boxH - margin));

      // Hard offset poster ink shadow + crisp flat sticker
      ctx.fillStyle = INK;
      ctx.fillRect(bx + 4, by + 4, boxW, boxH);
      ctx.fillStyle = special ? YELLOW : STICKER;
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      ctx.strokeRect(bx, by, boxW, boxH);

      if (special) {
        ctx.fillStyle = RED;
        ctx.fillRect(bx, by, 7, boxH);
      }

      ctx.fillStyle = INK;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(hand.name, bx + padX + (special ? 4 : 0), by + boxH / 2 + 1);
      ctx.restore();
    }
  }

  // 4. 1-second posture hold ring (thumb-up for 30s round, rock on for fight)
  if (hold && hold.hand && hold.progress > 0.06) {
    const hx = mx(hold.hand.x);
    const hy = my(hold.hand.y);
    const radius = compact
      ? Math.max(22, Math.round(dispH * 0.095))
      : Math.max(36, Math.round(dispH * 0.085));
    const outerW = compact ? 12 : 18;
    const innerW = compact ? 7 : 10;
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + clamp(hold.progress, 0, 1) * Math.PI * 2;

    ctx.save();
    ctx.beginPath();
    ctx.arc(hx, hy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = INK;
    ctx.lineWidth = outerW;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(hx, hy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = STICKER;
    ctx.lineWidth = innerW;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(hx, hy, radius, startAngle, endAngle);
    ctx.strokeStyle = RED;
    ctx.lineWidth = innerW;
    ctx.lineCap = 'butt';
    ctx.stroke();

    ctx.font = labelFont;
    const tag = hold.label || '30s ROUND';
    const tagW = Math.ceil(ctx.measureText(tag).width) + 20;
    const tagH = fontSize + 10;
    const tx = clamp(hx - tagW / 2, 10, Math.max(10, dispW - tagW - 10));
    const ty = clamp(hy - radius - tagH - 12, 10, Math.max(10, dispH - tagH - 10));
    ctx.fillStyle = INK;
    ctx.fillRect(tx, ty, tagW, tagH);
    ctx.fillStyle = YELLOW;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, tx + tagW / 2, ty + tagH / 2 + 1);
    ctx.restore();
  }
}
