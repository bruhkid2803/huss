// Always-on-top small window via Document Picture-in-Picture; exports createMiniWindow and isMiniSupported.

const MINI_WIDTH = 420;
const MINI_HEIGHT = 330;

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

export function isMiniSupported(win = globalThis.window) {
  return Boolean(
    win?.documentPictureInPicture && typeof win.documentPictureInPicture.requestWindow === 'function'
  );
}

function copyStyles(fromDoc, toDoc, onStyleLoad) {
  const links = fromDoc.querySelectorAll?.('link[rel="stylesheet"], link[rel="icon"]') || [];
  for (const link of links) {
    const href = link.href || link.getAttribute?.('href');
    if (!href) continue;
    const copy = toDoc.createElement('link');
    copy.rel = link.rel || link.getAttribute?.('rel') || 'stylesheet';
    copy.href = href;
    if (link.type) copy.type = link.type;
    if (copy.rel === 'stylesheet' && onStyleLoad) {
      copy.addEventListener?.('load', onStyleLoad, { once: true });
    }
    toDoc.head.appendChild(copy);
  }
}

export function createMiniWindow({
  stageSlot,
  stageFrame,
  placeholder,
  bringBackBtn,
  miniBtn,
  mainWindow = globalThis.window,
  onStateChange = () => {},
  onLayout = () => {},
  onKeydown = () => {},
  onPointerDown = () => {},
  onTrouble = () => {},
} = {}) {
  const supported = isMiniSupported(mainWindow);
  if (miniBtn) {
    miniBtn.hidden = !supported;
    miniBtn.setAttribute('aria-pressed', 'false');
  }

  let pipWin = null;
  let flashEl = null;
  let countEl = null;
  let comboEl = null;
  let comboWrapEl = null;
  let lastTotal = 0;
  let lastCombo = 0;
  let videoRatio = null;
  let opening = false;
  let listeners = null;

  function renderBar() {
    if (!countEl || !comboEl) return;
    setText(countEl, String(lastTotal));
    const active = lastCombo >= 2;
    setText(comboEl, active ? `x${lastCombo}` : '--');
    comboWrapEl?.classList.toggle('mini-combo-hot', active);
  }

  function applyRatio(doc) {
    const root = doc?.documentElement;
    if (!root?.style) return;
    if (videoRatio > 0) root.style.setProperty('--stage-ratio', String(videoRatio));
    else root.style.removeProperty('--stage-ratio');
  }

  function buildChrome(doc) {
    doc.title = 'Huss Cam';
    doc.documentElement.classList?.add('mini-doc');
    applyRatio(doc);
    doc.body.className = 'mini-body';

    const flash = doc.createElement('div');
    flash.className = 'paper-flash mini-paper-flash';
    flash.setAttribute('aria-hidden', 'true');

    const shell = doc.createElement('div');
    shell.className = 'mini-shell';

    const wrap = doc.createElement('div');
    wrap.className = 'mini-stage-wrap';

    const bar = doc.createElement('footer');
    bar.className = 'mini-bar';
    bar.setAttribute('aria-label', 'Score');

    const countStat = doc.createElement('span');
    countStat.className = 'mini-stat';
    const countLabel = doc.createElement('span');
    countLabel.className = 'mini-label';
    countLabel.textContent = 'HUSSES';
    const countVal = doc.createElement('span');
    countVal.className = 'mini-val';
    countStat.appendChild(countLabel);
    countStat.appendChild(countVal);

    const comboStat = doc.createElement('span');
    comboStat.className = 'mini-stat mini-combo';
    const comboLabel = doc.createElement('span');
    comboLabel.className = 'mini-label';
    comboLabel.textContent = 'COMBO';
    const comboVal = doc.createElement('span');
    comboVal.className = 'mini-val mini-val-combo';
    comboStat.appendChild(comboLabel);
    comboStat.appendChild(comboVal);

    bar.appendChild(countStat);
    bar.appendChild(comboStat);

    shell.appendChild(wrap);
    shell.appendChild(bar);
    doc.body.appendChild(flash);
    doc.body.appendChild(shell);

    return { flash, wrap, countVal, comboVal, comboStat };
  }

  function bringBack() {
    if (!pipWin) return false;
    const win = pipWin;
    pipWin = null;

    if (listeners) {
      win.removeEventListener('pagehide', listeners.onPageHide);
      win.removeEventListener('keydown', listeners.onKey);
      win.removeEventListener('pointerdown', listeners.onPointer);
      listeners = null;
    }

    flashEl = null;
    countEl = null;
    comboEl = null;
    comboWrapEl = null;

    if (stageSlot && stageFrame) {
      if (placeholder && placeholder.parentNode === stageSlot) {
        stageSlot.insertBefore(stageFrame, placeholder);
      } else {
        stageSlot.appendChild(stageFrame);
      }
    }
    if (placeholder) placeholder.hidden = true;
    miniBtn?.setAttribute('aria-pressed', 'false');

    try {
      if (!win.closed) win.close();
    } catch {}

    onStateChange({ isOpen: false, win: mainWindow, flashEl: null });
    return true;
  }

  async function open() {
    if (!supported || pipWin || opening) return false;
    opening = true;

    let win;
    try {
      win = await mainWindow.documentPictureInPicture.requestWindow({
        width: MINI_WIDTH,
        height: MINI_HEIGHT,
      });
    } catch {
      opening = false;
      onTrouble('Could not open the small window.');
      return false;
    }
    opening = false;

    if (!win || win.closed) return false;

    copyStyles(mainWindow.document, win.document, () => {
      if (pipWin === win) onLayout();
    });

    const chrome = buildChrome(win.document);
    flashEl = chrome.flash;
    countEl = chrome.countVal;
    comboEl = chrome.comboVal;
    comboWrapEl = chrome.comboStat;

    chrome.wrap.appendChild(stageFrame);
    if (placeholder) placeholder.hidden = false;
    miniBtn?.setAttribute('aria-pressed', 'true');
    renderBar();

    const onPageHide = () => bringBack();
    const onKey = (e) => onKeydown(e, { fromMini: true });
    const onPointer = () => onPointerDown();
    listeners = { onPageHide, onKey, onPointer };

    win.addEventListener('pagehide', onPageHide);
    win.addEventListener('keydown', onKey);
    win.addEventListener('pointerdown', onPointer, { passive: true });

    pipWin = win;
    onStateChange({ isOpen: true, win, flashEl });
    if (typeof win.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => {
        if (pipWin === win) onLayout();
      });
    }
    return true;
  }

  function toggle() {
    if (pipWin) {
      bringBack();
      return Promise.resolve(false);
    }
    return open();
  }

  function update({ total = 0, combo = 0 } = {}) {
    lastTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
    lastCombo = Number.isFinite(combo) ? Math.max(0, Math.floor(combo)) : 0;
    renderBar();
  }

  function setVideoRatio(ratio) {
    videoRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : null;
    if (pipWin) applyRatio(pipWin.document);
  }

  miniBtn?.addEventListener('click', () => {
    toggle();
  });

  bringBackBtn?.addEventListener('click', () => {
    bringBack();
  });

  return {
    isSupported: supported,
    get isOpen() {
      return Boolean(pipWin);
    },
    getWindow() {
      return pipWin || mainWindow;
    },
    getFlashEl() {
      return flashEl;
    },
    open,
    close: bringBack,
    toggle,
    update,
    setVideoRatio,
  };
}
