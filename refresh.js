// Pull to refresh (Gur, 10 Dec 2026: "Pull to refresh is enough"). A home-
// screen app has no reload of its own, so a pull down from the very top
// fetches every list again and, when GitHub Pages serves a newer build, loads
// it. Everything that refreshes listens for the window event 'app-refresh'.

import { BUILD } from './version.js';

export const PULL_PX = 70; // how far to pull before letting go refreshes

// Asks GitHub Pages which build it serves now. Resolves to that build, or
// null when it can't tell (offline, or the file is missing).
export async function servedBuild(fetchImpl = (...a) => fetch(...a)) {
  try {
    const res = await fetchImpl(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const v = await res.json();
    return (v && typeof v.build === 'string') ? v.build : null;
  } catch {
    return null;
  }
}

export function wirePull({ doc = document, win = window, note = () => {} } = {}) {
  const ind = doc.createElement('div');
  ind.id = 'pull';
  ind.className = 'pull';
  ind.setAttribute('aria-hidden', 'true');
  ind.innerHTML = '<span class="pull-arrow">↓</span><span class="pull-text">Pull to refresh</span>';
  doc.body.prepend(ind);
  const text = ind.querySelector('.pull-text');
  const arrow = ind.querySelector('.pull-arrow');

  let startY = null;
  let dy = 0;
  let busy = false;

  const atTop = () => (win.scrollY || doc.documentElement.scrollTop || 0) <= 0;
  // Not over an open sheet, and not while a task is being dragged.
  const blocked = () => busy || !!doc.querySelector('dialog[open], .dragging')
    || doc.body.classList.contains('reordering') || doc.body.classList.contains('grip-dragging');
  const show = (px) => {
    ind.style.height = `${px}px`;
    ind.classList.toggle('ready', px >= PULL_PX);
    text.textContent = px >= PULL_PX ? 'Let go to refresh' : 'Pull to refresh';
  };
  const reset = () => { startY = null; dy = 0; arrow.textContent = '↓'; ind.classList.remove('busy', 'ready'); show(0); };

  async function refresh() {
    busy = true;
    ind.classList.add('busy');
    arrow.textContent = '↻';
    text.textContent = 'Refreshing…';
    show(44);
    win.dispatchEvent(new Event('app-refresh'));
    const served = await servedBuild();
    if (served && served !== BUILD) {
      text.textContent = 'Loading the new build…';
      try {
        const reg = await win.navigator.serviceWorker?.getRegistration?.();
        // Never wait on it long: a slow update must not hold the pull.
        if (reg) await Promise.race([reg.update(), new Promise((r) => win.setTimeout(r, 2500))]);
      } catch { /* the page reload below still fetches the new files */ }
      // The service worker answers from the network first, so a reload is the
      // new build even before the new worker takes over.
      win.setTimeout(() => win.location.reload(), 300);
      return;
    }
    win.setTimeout(() => { busy = false; reset(); note('Up to date'); }, 600);
  }

  doc.addEventListener('touchstart', (e) => {
    if (blocked() || !atTop() || e.touches.length !== 1) { startY = null; return; }
    startY = e.touches[0].clientY;
    dy = 0;
  }, { passive: true });

  doc.addEventListener('touchmove', (e) => {
    if (startY === null || busy) return;
    if (blocked()) { startY = null; show(0); return; }
    dy = e.touches[0].clientY - startY;
    if (dy <= 0 || !atTop()) { show(0); return; }
    // Damped, so the strip trails the finger.
    show(Math.min(PULL_PX * 1.4, dy * 0.5));
  }, { passive: true });

  const end = () => {
    if (startY === null || busy) return;
    const go = dy * 0.5 >= PULL_PX;
    startY = null;
    if (go) refresh(); else reset();
  };
  doc.addEventListener('touchend', end, { passive: true });
  doc.addEventListener('touchcancel', reset, { passive: true });

  return { refresh };
}
