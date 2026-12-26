// MediaPipe hand gesture and pose recognizers (with CPU body worker and in-page fallback); exports createVision.

import { FilesetResolver, GestureRecognizer, PoseLandmarker } from './mediapipe/vision_bundle.mjs';
import { cutOut } from './arms.js';
import { postureOf } from './postures.js';

const PALM_INDEXES = [0, 5, 9, 13, 17];
const HAND_DETECTION_CONFIDENCE = 0.5;
const HAND_PRESENCE_CONFIDENCE = 0.5;
const HAND_TRACKING_CONFIDENCE = 0.4;
const BODY_WIDTH = 640;
const WORKER_TIMEOUT_MS = 2000;
// Beside a game the worker loads for 15 seconds and more. One that fails says so at once, so this only ends a worker that hangs.
const WORKER_START_TIMEOUT_MS = 60000;

function closeQuietly(runner) {
  try {
    runner?.close();
  } catch {
    // Ignore cleanup errors on lost WebGL contexts.
  }
}

function parseHands(handRes, box) {
  const landmarks = handRes.landmarks || [];
  return landmarks.map((rawPoints, i) => {
    const points = rawPoints.map((p) => ({ x: box.x + p.x * box.w, y: box.y + p.y * box.h }));
    let sx = 0;
    let sy = 0;
    for (const idx of PALM_INDEXES) {
      sx += points[idx].x;
      sy += points[idx].y;
    }
    const g = handRes.gestures?.[i]?.[0];
    const label = handRes.handedness?.[i]?.[0]?.categoryName || '';
    return {
      x: sx / PALM_INDEXES.length,
      y: sy / PALM_INDEXES.length,
      label,
      posture: postureOf(g?.categoryName, g?.score ?? 0, points),
      points,
    };
  });
}

function parsePose(lm, vw, vh) {
  if (!lm) return { body: null, arms: null };
  const pt = (idx) =>
    lm[idx]
      ? { x: lm[idx].x * vw, y: lm[idx].y * vh, visibility: lm[idx].visibility ?? 1 }
      : null;
  const arm = (ids) => {
    const pts = ids.map(pt);
    return pts.every(Boolean) ? pts : null;
  };
  return {
    body: { left: pt(11), right: pt(12), nose: pt(0) },
    arms: [arm([15, 17, 19]), arm([16, 18, 20])],
  };
}

export function createVision() {
  let filesPromise = null;
  let gesture = null;
  let gestureCanvas = null;
  let pose = null;
  let worker = null;
  let pending = null;
  let nextMsgId = 1;
  let delegate = null;
  let lastHandTs = 0;
  let lastPoseTs = 0;
  let cut = null;
  let cutCtx = null;
  let box = null;
  let gen = 0;

  function getFiles() {
    if (!filesPromise) filesPromise = FilesetResolver.forVisionTasks('mediapipe/wasm');
    return filesPromise;
  }

  function stopWorker(reason = new Error('Body worker stopped')) {
    if (pending) {
      const p = pending;
      pending = null;
      clearTimeout(p.timer);
      p.reject(reason);
    }
    if (worker) {
      const w = worker;
      worker = null;
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
      try {
        w.terminate();
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  function askWorker(w, msg, transfer, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (pending) {
        const old = pending;
        pending = null;
        clearTimeout(old.timer);
        old.reject(new Error('Superseded worker request'));
      }
      const id = nextMsgId++;
      const timer = setTimeout(() => {
        if (pending?.id !== id) return;
        pending = null;
        reject(new Error('Body worker timed out'));
      }, timeoutMs);
      pending = { id, resolve, reject, timer };
      try {
        w.postMessage({ ...msg, id }, transfer);
      } catch (err) {
        for (const item of transfer) item?.close?.();
        if (pending?.id === id) {
          clearTimeout(timer);
          pending = null;
        }
        reject(err);
      }
    });
  }

  async function startWorker(myGen) {
    if (typeof Worker !== 'function' || typeof createImageBitmap !== 'function') return false;
    let w;
    try {
      // Started from a blob, the worker keeps the page's security rules. On a plain website its own file would come without any,
      // and it sees every camera picture.
      const code = `import ${JSON.stringify(new URL('./body-worker.js', import.meta.url).href)};`;
      w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), { type: 'module' });
    } catch {
      return false;
    }

    const fail = (reason) => {
      if (worker === w) {
        stopWorker(reason);
      } else {
        w.onmessage = null;
        w.onerror = null;
        w.onmessageerror = null;
        try {
          w.terminate();
        } catch {
          // Ignore cleanup errors.
        }
      }
    };

    w.onmessage = (event) => {
      const data = event.data;
      if (!pending || data?.id !== pending.id) return;
      const p = pending;
      pending = null;
      clearTimeout(p.timer);
      if (data.error) p.reject(new Error(data.error));
      else p.resolve(data);
    };
    w.onerror = (event) => {
      event?.preventDefault?.();
      fail(new Error(event?.message || 'Body worker failed'));
    };
    w.onmessageerror = () => {
      fail(new Error('Body worker message error'));
    };

    worker = w;
    try {
      await askWorker(w, { bitmap: null, t: 0 }, [], WORKER_START_TIMEOUT_MS);
      if (gen !== myGen || worker !== w) {
        fail(new Error('Body worker cancelled'));
        return false;
      }
      return true;
    } catch {
      fail(new Error('Body worker did not start'));
      return false;
    }
  }

  async function buildGesture(chosenDelegate) {
    const files = await getFiles();
    const canvas = document.createElement('canvas');
    const g = await GestureRecognizer.createFromOptions(files, {
      canvas,
      baseOptions: {
        modelAssetPath: 'models/gesture_recognizer.task',
        delegate: chosenDelegate,
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: HAND_DETECTION_CONFIDENCE,
      minHandPresenceConfidence: HAND_PRESENCE_CONFIDENCE,
      minTrackingConfidence: HAND_TRACKING_CONFIDENCE,
    });
    try {
      // Warm up once so shader compilation and first-run latency finish before ready.
      const warmup = document.createElement('canvas');
      warmup.width = 64;
      warmup.height = 64;
      g.recognizeForVideo(warmup, 0);
      gestureCanvas = canvas;
      return g;
    } catch (err) {
      closeQuietly(g);
      throw err;
    }
  }

  async function buildPose(chosenDelegate) {
    const files = await getFiles();
    const p = await PoseLandmarker.createFromOptions(files, {
      baseOptions: {
        modelAssetPath: 'models/pose_landmarker_lite.task',
        delegate: chosenDelegate,
      },
      runningMode: 'VIDEO',
      numPoses: 1,
    });
    try {
      const warmup = document.createElement('canvas');
      warmup.width = 64;
      warmup.height = 64;
      p.detectForVideo(warmup, 0);
      return p;
    } catch (err) {
      closeQuietly(p);
      throw err;
    }
  }

  async function loadLocalPose(preferred) {
    if (preferred === 'GPU') {
      try {
        return await buildPose('GPU');
      } catch {
        return buildPose('CPU');
      }
    }
    return buildPose('CPU');
  }

  async function ensureLocalPose(myGen) {
    if (pose) return pose;
    const p = await loadLocalPose(delegate);
    if (gen !== myGen) {
      closeQuietly(p);
      throw new Error('Vision recognizers were closed');
    }
    pose = p;
    return p;
  }

  async function load() {
    close();
    const myGen = gen;
    const workerReady = startWorker(myGen);

    let g = null;
    let chosenDelegate = 'GPU';
    try {
      try {
        g = await buildGesture('GPU');
      } catch {
        chosenDelegate = 'CPU';
        g = await buildGesture('CPU');
      }

      const workerOk = await workerReady;
      if (gen !== myGen) {
        closeQuietly(g);
        return;
      }

      let p = null;
      if (!workerOk) {
        p = await loadLocalPose(chosenDelegate);
        if (gen !== myGen) {
          closeQuietly(g);
          closeQuietly(p);
          return;
        }
      }

      gesture = g;
      pose = p;
      delegate = chosenDelegate;
      lastHandTs = 0;
      lastPoseTs = 0;
      box = null;
    } catch (err) {
      closeQuietly(g);
      if (gen === myGen) stopWorker();
      throw err;
    }
  }

  function close() {
    gen += 1;
    stopWorker();
    closeQuietly(gesture);
    closeQuietly(pose);
    gesture = null;
    pose = null;
    delegate = null;
    box = null;
  }

  function runLocalPose(localPose, video, poseTs) {
    if (!(video.videoWidth > 0 && video.videoHeight > 0)) {
      return { landmarks: null, ms: 0 };
    }
    const start = performance.now();
    const res = localPose.detectForVideo(video, poseTs);
    return { landmarks: res.landmarks?.[0] ?? null, ms: performance.now() - start };
  }

  async function look(video, t, chest) {
    if (!gesture) throw new Error('Vision recognizers are not loaded');
    // After a restart of the graphics driver the hand model gives no error, it only sees nothing any more.
    if (gestureCanvas.getContext('webgl2')?.isContextLost()) throw new Error('The graphics driver was restarted');

    const myGen = gen;
    const lookStart = performance.now();

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    box = cutOut(box, chest, vw, vh);
    if (!cut) {
      cut = document.createElement('canvas');
      cutCtx = cut.getContext('2d');
    }
    if (cut.width !== box.w || cut.height !== box.h) {
      cut.width = box.w;
      cut.height = box.h;
    }

    // The body model always gets the whole picture. The cut-out follows the chest that this model finds,
    // so with the cut-out one wrong body would keep it on the wrong spot for good.
    const poseTs = Math.max(lastPoseTs + 1, Math.round(t));
    lastPoseTs = poseTs;

    const handTs = Math.max(lastHandTs + 1, Math.round(t));
    lastHandTs = handTs;

    let bodyLm = null;
    let bodyMs = 0;
    let handRes;
    let handsMs;

    if (worker) {
      const resizeHeight = vw > 0 ? Math.max(1, Math.round((vh * BODY_WIDTH) / vw)) : BODY_WIDTH;
      const bitmapPromise = createImageBitmap(video, { resizeWidth: BODY_WIDTH, resizeHeight });
      cutCtx.drawImage(video, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);

      let bitmap;
      try {
        bitmap = await bitmapPromise;
      } catch {
        bitmap = null;
      }

      if (gen !== myGen) {
        bitmap?.close?.();
        throw new Error('Vision recognizers were closed');
      }

      if (bitmap && worker) {
        const workerPromise = askWorker(worker, { bitmap, t: poseTs }, [bitmap], WORKER_TIMEOUT_MS);

        let handErr = null;
        const hStart = performance.now();
        try {
          handRes = gesture.recognizeForVideo(cut, handTs);
        } catch (err) {
          handErr = err;
        }
        handsMs = performance.now() - hStart;

        if (handErr) {
          try {
            await workerPromise;
          } catch {
            // Ignore worker result while propagating the hand error.
          }
          throw handErr;
        }

        try {
          const poseOut = await workerPromise;
          if (gen !== myGen) throw new Error('Vision recognizers were closed');
          bodyLm = poseOut.landmarks;
          bodyMs = poseOut.ms;
        } catch (err) {
          if (gen !== myGen) throw err;
          stopWorker(err);
          const localPose = await ensureLocalPose(myGen);
          const local = runLocalPose(localPose, video, poseTs);
          bodyLm = local.landmarks;
          bodyMs = local.ms;
        }
      } else {
        bitmap?.close?.();
        stopWorker();
        const localPose = await ensureLocalPose(myGen);
        const local = runLocalPose(localPose, video, poseTs);
        bodyLm = local.landmarks;
        bodyMs = local.ms;

        const hStart = performance.now();
        handRes = gesture.recognizeForVideo(cut, handTs);
        handsMs = performance.now() - hStart;
      }
    } else {
      // In-page fallback looks at the body first while video still shows the picture in cut.
      const localPose = pose || (await ensureLocalPose(myGen));
      cutCtx.drawImage(video, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);

      const local = runLocalPose(localPose, video, poseTs);
      bodyLm = local.landmarks;
      bodyMs = local.ms;

      const hStart = performance.now();
      handRes = gesture.recognizeForVideo(cut, handTs);
      handsMs = performance.now() - hStart;
    }

    const hands = parseHands(handRes, box);
    const { body, arms } = parsePose(bodyLm, vw, vh);
    const lookMs = performance.now() - lookStart;

    return { hands, body, arms, handsMs, bodyMs, lookMs };
  }

  return {
    load,
    close,
    look,
    get delegate() {
      return delegate;
    },
  };
}
