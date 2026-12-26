// Blocks fetch outside this page's origin so MediaPipe telemetry stops quietly without CSP errors.

const realFetch = globalThis.fetch?.bind(globalThis);
const ownOrigin = globalThis.location?.origin;

if (realFetch && ownOrigin) {
  globalThis.fetch = (input, init) => {
    let url;
    try {
      const raw = typeof input === 'string' || input instanceof URL ? input : input?.url;
      url = new URL(String(raw ?? ''), globalThis.location.href);
    } catch {
      return Promise.reject(new TypeError('Blocked external request'));
    }
    if (url.origin !== ownOrigin) {
      return Promise.reject(new TypeError('Blocked external request'));
    }
    return realFetch(input, init);
  };
}
