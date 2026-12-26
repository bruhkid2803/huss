// Module worker for CPU PoseLandmarker; handles { id, bitmap, t } and posts { id, landmarks, ms } or { id, error }.

import './no-network.js';
import { FilesetResolver, PoseLandmarker } from './mediapipe/vision_bundle.mjs';

let pose = null;
let initError = null;
let lastTs = 0;

async function init() {
  // The worker starts from a blob, which short addresses cannot build on.
  const files = await FilesetResolver.forVisionTasks(new URL('mediapipe/wasm', import.meta.url).href, true);
  const landmarker = await PoseLandmarker.createFromOptions(files, {
    baseOptions: {
      modelAssetPath: new URL('models/pose_landmarker_lite.task', import.meta.url).href,
      delegate: 'CPU',
    },
    runningMode: 'VIDEO',
    numPoses: 1,
  });
  const warmup = new OffscreenCanvas(64, 64);
  warmup.getContext('2d');
  landmarker.detectForVideo(warmup, 0);
  return landmarker;
}

const ready = init().then(
  (landmarker) => {
    pose = landmarker;
  },
  (err) => {
    initError = err;
  }
);

self.onmessage = async (event) => {
  const { id, bitmap, t } = event.data || {};
  try {
    await ready;
    if (initError || !pose) throw initError || new Error('Pose landmarker is not ready');
    if (!bitmap) {
      self.postMessage({ id, landmarks: null, ms: 0 });
      return;
    }
    const rawTs = Number.isFinite(t) ? Math.round(t) : lastTs + 1;
    const ts = Math.max(lastTs + 1, rawTs);
    lastTs = ts;
    const start = performance.now();
    const res = pose.detectForVideo(bitmap, ts);
    const ms = performance.now() - start;
    self.postMessage({ id, landmarks: res.landmarks?.[0] ?? null, ms });
  } catch (err) {
    self.postMessage({ id, error: err?.message || String(err) });
  } finally {
    bitmap?.close?.();
  }
};
