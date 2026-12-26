// Three of the app's four pages: Decide (what waits for a founder's choice),
// Updates (what he only needs to know, alarms first, with the results of his
// asks) and Org (how the organization stands). To do, the fourth, is app.js's
// task list. In three files of the data repo:
//   desk.json        decisions and updates. Written by Claude and the
//                    organization, only read here.
//   desk-state.json  each founder's answers and what he has read. Written only
//                    here, through the same store and sync engine as the lists.
//   builds.json      the build of the app each founder's devices last ran.
//                    Written only here; a file of its own, so it never wakes
//                    the organization or meets an answer in a save.
//   status.json      the organization's status, copied here by its hourly
//                    pass. Only read here; the Dashboard tab (dash.js) shows it.
// Turning this device's notifications on and off is in push.js.
// This module wires itself in and leaves app.js alone: it shows and hides its
// own <main>, and a body attribute hides the task list while it is open.

// part: the app's reading and writing of its files (head in store.js)
import { GitHubStore, LocalStore } from './store.js';
import { Sync } from './sync.js';
import { createPush, deviceName } from './push.js';
import { STATUS_PATH, STATUS_CODEC, dashModel, renderDash } from './dash.js';
import { itemKind, plainText, blocksWork, faceLinks, pageOf, liveUrl, URL_IN_TEXT } from './logic.js';
import { BUILD } from './version.js';

const DESK_PATH = 'desk.json';
const STATE_PATH = 'desk-state.json';
const POLL_MS = 60000;
// An answer the organization hasn't acted on after this long says so on its card.
const ACT_MS = 30 * 60000;

// --- the two files ------------------------------------------------------------

const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && x.id) : []);
const bag = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export const DESK_CODEC = {
  emptyState: () => ({ version: 1, decisions: [], updates: [] }),
  deserialize(text) {
    try {
      const raw = JSON.parse(text);
      if (!raw || typeof raw !== 'object') return null;
      return { version: 1, decisions: list(raw.decisions), updates: list(raw.updates) };
    } catch {
      return null;
    }
  },
  serialize: (s) => JSON.stringify(s, null, 1) + '\n',
  // Read-only here: nothing is ever applied or saved.
  applyMutation: (s) => s,
  applyAll: (s) => s,
  commitMessage: () => 'desk: sync',
};

function normalizeState(raw) {
  const out = { version: 1, answers: {}, read: {} };
  for (const [who, a] of Object.entries(bag(raw.answers))) out.answers[who] = { ...bag(a) };
  for (const [who, r] of Object.entries(bag(raw.read))) out.read[who] = { ...bag(r) };
  return out;
}

export function applyStateMutation(state, m) {
  const s = normalizeState(state);
  if (!m || !m.who) return s;
  if (m.op === 'answer') {
    s.answers[m.who] = { ...s.answers[m.who], [m.id]: { choice: m.choice, note: m.note || '', at: m.at } };
  } else if (m.op === 'unanswer') {
    const mine = { ...s.answers[m.who] };
    delete mine[m.id];
    s.answers[m.who] = mine;
  } else if (m.op === 'read') {
    const mine = { ...s.read[m.who] };
    for (const id of m.ids || []) {
      if (m.val) mine[id] = mine[id] || m.at || 1; // when he first read it; 1 from a build before 26 Dec 2026
      else delete mine[id];
    }
    s.read[m.who] = mine;
  }
  return s;
}

export const STATE_CODEC = {
  emptyState: () => ({ version: 1, answers: {}, read: {} }),
  deserialize(text) {
    try {
      const raw = JSON.parse(text);
      return raw && typeof raw === 'object' ? normalizeState(raw) : null;
    } catch {
      return null;
    }
  },
  serialize: (s) => JSON.stringify(s, null, 1) + '\n',
  applyMutation: applyStateMutation,
  applyAll: (s, ms) => ms.reduce(applyStateMutation, s),
  commitMessage(ms) {
    if (ms.length !== 1) return `desk: ${ms.length} changes`;
    const m = ms[0];
    if (m.op === 'answer') return `desk: ${m.who} answered ${m.id}: ${String(m.choice).slice(0, 50)}`;
    if (m.op === 'unanswer') return `desk: ${m.who} reopened ${m.id}`;
    return `desk: ${m.who} read ${(m.ids || []).length} update${(m.ids || []).length === 1 ? '' : 's'}`;
  },
};

// builds.json: which build of the app each device of each founder last ran,
// the proof that a change to the app reached him, not only GitHub (9 Dec
// retro). Keyed by device, so two devices on two builds never overwrite each
// other: each writes once per build.
const BUILDS_PATH = 'builds.json';

function applyBuild(state, m) {
  const s = { version: 1, builds: {} };
  for (const [who, devs] of Object.entries(bag(bag(state).builds))) s.builds[who] = { ...bag(devs) };
  if (!m || m.op !== 'build' || !m.who || !m.device) return s;
  const row = { build: String(m.build), at: m.at, on: m.on || '' };
  if (m.push) row.push = m.push; // the last notification that reached this device, as its service worker logged it
  if (m.perm) row.perm = m.perm; // this device's notification permission
  s.builds[m.who] = { ...s.builds[m.who], [m.device]: row };
  return s;
}

export const BUILDS_CODEC = {
  emptyState: () => ({ version: 1, builds: {} }),
  deserialize(text) {
    try {
      const raw = JSON.parse(text);
      return raw && typeof raw === 'object' ? applyBuild(raw, null) : null;
    } catch {
      return null;
    }
  },
  serialize: (s) => JSON.stringify(s, null, 1) + '\n',
  applyMutation: applyBuild,
  applyAll: (s, ms) => ms.reduce(applyBuild, s),
  commitMessage: (ms) => {
    const m = ms[ms.length - 1] || {};
    return `app: a device of ${m.who || 'someone'} runs build ${m.build || '?'}`;
  },
};

// --- what a founder sees -------------------------------------------------------
// Pure, so the tests can check the sorting without a browser.

const byWeight = (a, b) => (a.weight || 3) - (b.weight || 3) || (a.order || 0) - (b.order || 0);

export function sortDecisions(desk, state, who, editing = {}) {
  const mine = bag(bag(state.answers)[who]);
  const all = desk.decisions.slice().sort(byWeight);
  const open = all.filter((d) => d.status !== 'closed');
  const forMe = (d) => !d.for || d.for === 'both' || !who || d.for === who;
  const ready = (d) => d.ready !== false;
  const unanswered = (d) => !mine[d.id] || editing[d.id];
  return {
    waiting: open.filter((d) => forMe(d) && ready(d) && unanswered(d)),
    coming: open.filter((d) => forMe(d) && !ready(d)),
    answered: open.filter((d) => forMe(d) && ready(d) && !unanswered(d)),
    others: open.filter((d) => !forMe(d)),
    settled: all.filter((d) => d.status === 'closed'),
  };
}

// An update for one founder is shown only to him; one for both, or for nobody
// named, to both (Gal's ding d-261212-01: he read Gur's copy, "you and Gal choose").
export function sortUpdates(desk, state, who) {
  const read = bag(bag(state.read)[who]);
  const forMe = (u) => !u.for || u.for === 'both' || !who || u.for === who;
  const all = desk.updates.filter(forMe).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { all, unread: all.filter((u) => !read[u.id]), read };
}

// --- the phone's shade ---------------------------------------------------------
// A notification stays in the phone's shade until something closes it. The app
// closes each one whose item it no longer shows as needing this founder: a
// decision answered, closed or gone, an update read or gone, a step done or set
// waiting (Gur, 11 Dec 2026: four answered decisions stayed for hours). The
// clerk does the same by a quiet message while the app is shut. Tags are the
// clerk's: d:<id>, u:<id>, t:<id>, and desk-many for "N things need you". An
// item missing from this copy is closed only once its notification is older
// than GRACE_MS, so a notification that came before the copy caught up stays.
const GRACE_MS = 10 * 60000;

export function staleTags(notes, desk, state, board, who, now) {
  if (!who) return [];
  const forMe = (x) => !x.for || x.for === 'both' || x.for === who;
  const answers = bag(bag(state.answers)[who]);
  const read = bag(bag(state.read)[who]);
  const dec = new Map(desk.decisions.map((d) => [d.id, d]));
  const upd = new Map(desk.updates.map((u) => [u.id, u]));
  const tasks = new Map(((board && board.tasks) || []).filter((t) => t && t.id).map((t) => [t.id, t]));
  const liveD = (d) => d.status !== 'closed' && d.ready !== false && d.kind !== 'do' && forMe(d) && !answers[d.id];
  const liveU = (u) => forMe(u) && !read[u.id] && (u.alarm || (u.weight || 3) === 1);
  const liveT = (t) => itemKind(t) === 'do' && t.state !== 'waiting' && (!t.owner || t.owner === 'both' || t.owner === who);
  const anyLive = desk.decisions.some(liveD) || desk.updates.some(liveU) || [...tasks.values()].some(liveT);
  const out = [];
  for (const n of notes) {
    const tag = String(n.tag || '');
    const old = !(now - (+n.timestamp || now) < GRACE_MS);
    const m = /^([dut]):(.+)$/.exec(tag);
    let stale = false;
    if (tag === 'desk-many') stale = !anyLive;
    else if (m) {
      const [, k, id] = m;
      const item = (k === 'd' ? dec : k === 'u' ? upd : tasks).get(id);
      stale = item ? !(k === 'd' ? liveD : k === 'u' ? liveU : liveT)(item) : old;
    }
    if (stale) out.push(tag);
  }
  return out;
}

// --- wiring ------------------------------------------------------------------

if (typeof document !== 'undefined' && document.getElementById('dlist')) boot();

function boot() {
  const $ = (id) => document.getElementById(id);
  const LS = window.localStorage;
  const get = (k) => { try { return LS.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { LS.setItem(k, v); } catch { /* blocked: the view just won't be remembered */ } };

  // The three pages and their buttons at the top of the app.
  const TABS = ['decisions', 'updates', 'dashboard'];
  const BTN = { decisions: 'list-decide', updates: 'list-updates', dashboard: 'list-dash' };

  // A notification opens the app as ?desk=decisions or ?desk=updates; a link
  // may also name ?desk=dashboard.
  const asked = new URLSearchParams(location.search).get('desk');
  // A task that blocks work rings as ?desk=tasks: app.js shows To do, the desk stays shut.
  if (asked === 'tasks') {
    set('tasks.desk', '0');
    set('tasks.list', 'tasks');
    try { history.replaceState(null, '', location.pathname + location.hash); } catch { /* the address just keeps its tail */ }
  }
  if (TABS.includes(asked)) {
    set('tasks.desk', '1');
    set('desk.tab', asked);
    try { history.replaceState(null, '', location.pathname + location.hash); } catch { /* the address just keeps its tail */ }
  }

  const WU = { 1: 'Know this', 2: 'To go over', 3: 'Small' };

  const view = {
    active: get('tasks.desk') === '1',
    tab: TABS.includes(get('desk.tab')) ? get('desk.tab') : 'decisions',
    filter: 'all',
    showRead: false,
    editing: {},
    drafts: {},
    folds: {},
    opened: {}, // every fold's open or closed, by foldKey
    drawn: null, // the tab now in the DOM
    deferred: false,
  };

  const me = () => get('tasks.me') || '';
  const nameOf = (id) => (id ? id.charAt(0).toUpperCase() + id.slice(1) : '');
  // The task board, from app.js: the organization's steps and the results of
  // your asks live there.
  const board = () => (window.__tasks && window.__tasks.sync ? window.__tasks.sync.state : { tasks: [] });

  function config() {
    const h = location.hostname;
    return {
      owner: get('tasks.owner') || (h.endsWith('.github.io') ? h.slice(0, -'.github.io'.length) : ''),
      repo: get('tasks.repo') || 'tasks-data',
      token: get('tasks.token') || '',
      api: get('tasks.api') || undefined,
    };
  }
  const connected = () => { const c = config(); return !!(c.owner && c.repo && c.token); };

  function makeSync(path, codec, keys, localKey) {
    const c = config();
    const store = connected() ? new GitHubStore({ ...c, path, codec }) : new LocalStore({ key: localKey, codec });
    return new Sync({ store, storage: LS, codec, keys });
  }

  const push = createPush({ config, me, storage: LS, onChange: () => { if (desk && state) render(); } });

  let desk;
  let state;
  let status;
  let builds;
  // The files whose last read or save failed. Kept through a save under way, and
  // while a change that failed still waits though a read came through, so the
  // line that says it doesn't blink at every try.
  const lost = new Set();
  function noteLost(s) {
    if (s.status === 'saving' || s.status === 'loading') return;
    const bad = s.status !== 'idle';
    if (!bad && s.pending.length) return; // the save tried next will tell
    if (bad === lost.has(s)) return;
    if (bad) lost.add(s); else lost.delete(s);
    render();
  }
  function start() {
    const pending = state ? state.pending : null;
    desk = makeSync(DESK_PATH, DESK_CODEC, { mirror: 'desk.mirror', queue: 'desk.queue' }, 'desk.local');
    state = makeSync(STATE_PATH, STATE_CODEC, { mirror: 'desk.state.mirror', queue: 'desk.state.queue' }, 'desk.state.local');
    status = makeSync(STATUS_PATH, STATUS_CODEC, { mirror: 'desk.status.mirror', queue: 'desk.status.queue' }, 'desk.status.local');
    if (pending) state.pending = pending;
    for (const s of [desk, state, status]) s.addEventListener('state', render);
    for (const s of [desk, state]) s.addEventListener('status', () => noteLost(s));
    desk.addEventListener('state', () => { if (desk.loaded) heard.desk = Date.now(); });
    state.addEventListener('state', () => { if (state.loaded) heard.state = Date.now(); });
    builds = makeSync(BUILDS_PATH, BUILDS_CODEC, { mirror: 'desk.builds.mirror', queue: 'desk.builds.queue' }, 'desk.builds.local');
    builds.addEventListener('state', noteBuild);
    builds.start().then(noteBuild);
    return Promise.all([desk.start(), state.start(), status.start()]).then(render).then(() => { if (connected()) push.check(); });
  }

  // Once per build, founder and device: this device runs BUILD. Only on a
  // real copy of builds.json from GitHub, so an offline device writes nothing.
  function deviceId() {
    let id = get('desk.device');
    if (!id) {
      const b = new Uint8Array(5);
      crypto.getRandomValues(b);
      id = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
      set('desk.device', id);
    }
    return id;
  }
  // What this device's service worker logged of the last notification that
  // reached it (sw.js), or null.
  let lastPush = null;
  function readPushLog() {
    if (!('caches' in window)) return Promise.resolve(null);
    return caches.open('push-log').then((c) => c.match('./__push-log')).then((r) => (r ? r.json() : null)).catch(() => null)
      .then((x) => { lastPush = x && x.at ? x : null; return lastPush; });
  }
  const perm = () => (typeof Notification !== 'undefined' ? Notification.permission : 'none');
  function noteBuild() {
    const who = me();
    if (!who || !connected() || !builds || !builds.loaded || builds.pending.length) return;
    const dev = deviceId();
    readPushLog().then((p) => {
      if (builds.pending.length) return;
      const had = bag(bag(bag(builds.state.builds)[who])[dev]);
      const pushAt = p ? `${p.at}${p.shown === false ? ` not shown: ${p.error}` : ''}` : '';
      if (had.build === BUILD && (had.push || '') === pushAt && (had.perm || '') === perm()) return;
      builds.apply({ op: 'build', who, device: dev, build: BUILD, at: new Date().toISOString(), on: deviceName(navigator.userAgent), push: pushAt, perm: perm() });
      render();
    });
  }

  // --- small DOM helper: text only ever goes in as text ---

  function h(tag, attrs, kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids || []) {
      if (c == null || c === false) continue;
      e.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return e;
  }

  // Whether a text already holds this address (or these words), so it is not shown twice.
  function holds(text, what) {
    const t = String(text || '');
    return /^https:/.test(what) ? (t.match(URL_IN_TEXT) || []).some((u) => liveUrl(u) === what) : t.includes(what);
  }
  // An item's pages as buttons on its face, but not one its visible words already link.
  function faceRow(item, visible) {
    const links = faceLinks(item).filter((l) => !holds(visible, l.url));
    const row = links.length ? h('div', { class: 'desk-links' }, links.map((l) => h('a', { class: 'desk-open', dir: 'auto', href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.label }))) : null;
    return { row, links };
  }
  // `where` when it is not a button: words, or a page beside the item's own links.
  function whereLine(item, links, texts) {
    const w = String(item.where || '').trim();
    const page = pageOf(w);
    if (!w || links.some((l) => l.url === page) || texts.some((t) => holds(t, page || w))) return null;
    return h('p', { class: 'muted' }, ['Where: ', ...(page ? [h('a', { href: page, target: '_blank', rel: 'noopener noreferrer', text: w.replace(/^https:\/\//, '') })] : linked(w))]);
  }

  // Text with its https links made tappable. Everything else stays text. An address
  // that is one of the face's buttons (`links`) is named, not linked again (Gal, 14
  // Dec: "you put the same link twice").
  function linked(value, links) {
    const text = String(value);
    const out = [];
    let last = 0;
    for (const m of text.matchAll(URL_IN_TEXT)) {
      const raw = m[0].replace(/[.,;:!?]+$/, '');
      const url = liveUrl(raw);
      const button = (links || []).find((l) => l.url === url);
      out.push(text.slice(last, m.index), button ? `“${button.label}” above` : h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: raw.replace(/^https:\/\//, '') }));
      last = m.index + raw.length;
    }
    out.push(text.slice(last));
    return out;
  }

  // --- showing and hiding the desk's pages ---

  function pressButtons() {
    for (const t of TABS) $(BTN[t]).setAttribute('aria-pressed', String(view.active && view.tab === t));
    if (view.active) {
      $('list-tasks').setAttribute('aria-pressed', 'false');
      $('list-people').setAttribute('aria-pressed', 'false');
    }
  }

  function apply() {
    document.body.toggleAttribute('data-desk', view.active);
    $('dlist').hidden = !view.active;
    pressButtons();
    render();
  }

  function open(tab) {
    const was = view.active;
    view.tab = tab;
    set('desk.tab', tab);
    view.active = true;
    set('tasks.desk', '1');
    apply();
    window.scrollTo(0, 0);
    if (!was) refresh();
  }

  function close() {
    if (!view.active) return;
    view.active = false;
    set('tasks.desk', '0');
    apply();
  }

  for (const t of TABS) $(BTN[t]).addEventListener('click', () => open(t));
  // Capture phase, so this runs before app.js presses its own button: leaving
  // the desk must happen first, or the observer below would unpress it again.
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('#list-tasks, #list-people')) close();
  }, true);
  // app.js re-renders on every sync and presses To do or People each time.
  new MutationObserver((records) => {
    if (!view.active) return;
    const mine = BTN[view.tab];
    for (const r of records) {
      const pressed = r.target.getAttribute('aria-pressed') === 'true';
      if (r.target.id === mine ? !pressed : pressed) r.target.setAttribute('aria-pressed', String(r.target.id === mine));
    }
  }).observe($('lists'), { attributes: true, attributeFilter: ['aria-pressed'], subtree: true });

  // --- rendering ---

  // What the organization put on the board for a founder: its steps (Do:) and
  // the results of his asks (See:).
  function boardFor(who) {
    const mine = (t) => !t.owner || t.owner === who;
    const tasks = (board().tasks || []).filter((t) => t && t.state !== 'waiting');
    return {
      steps: tasks.filter((t) => itemKind(t) === 'do' && mine(t)),
      results: tasks.filter((t) => itemKind(t) === 'see' && mine(t)),
    };
  }

  // The other founder, from the app's own data: his open decisions and the
  // organization's steps for him.
  function others(who) {
    const out = [];
    for (const f of ['gur', 'gal']) {
      if (!who || f === who) continue;
      const d = sortDecisions(desk.state, state.state, f);
      const b = boardFor(f);
      out.push({ name: nameOf(f), decisions: d.waiting.length, steps: b.steps.length, hot: b.steps.filter(blocksWork).length + d.waiting.filter((x) => x.weight === 1).length });
    }
    return out;
  }

  function counts(who) {
    const d = sortDecisions(desk.state, state.state, who, view.editing);
    const u = sortUpdates(desk.state, state.state, who);
    const b = boardFor(who);
    // The Updates count is what shows in full: unread from the last three days,
    // and the results of his asks. Older unread ones fold away and don't count.
    const recent = u.unread.filter((x) => !(Date.parse(x.at) < Date.now() - 3 * 864e5));
    return { d, u, b, hot: d.waiting.filter((x) => x.weight === 1).length, unread: recent.length + b.results.length, alarms: recent.filter((x) => x.alarm).length };
  }

  function badge(id, n, hot) {
    const b = $(id);
    b.hidden = !n;
    b.textContent = n;
    b.dataset.hot = String(!!hot);
  }

  // Close the notifications this copy shows are settled. Only once the desk,
  // the answers and the board have each been fetched again since the app last
  // came back to the screen: a home-screen app is resumed, not reloaded, and a
  // copy from before could take a new notification for a settled one.
  let backAt = Date.now();
  const heard = { desk: 0, state: 0, board: 0 };
  let boardSync = null;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) backAt = Date.now(); });
  function tidyShade(who) {
    const sw = navigator.serviceWorker;
    const tasks = window.__tasks && window.__tasks.sync;
    if (tasks && tasks !== boardSync) {
      boardSync = tasks;
      tasks.addEventListener('state', () => { if (tasks.loaded) heard.board = Date.now(); });
      if (tasks.loaded) heard.board = Date.now();
    }
    if (!who || !sw || !desk.loaded || !state.loaded || !tasks || !tasks.loaded) return;
    if (Math.min(heard.desk, heard.state, heard.board) < backAt) return;
    sw.getRegistration().then((reg) => (reg ? reg.getNotifications() : [])).then((notes) => {
      const stale = new Set(staleTags(notes, desk.state, state.state, board(), who, Date.now()));
      notes.forEach((n) => { if (stale.has(String(n.tag || ''))) n.close(); });
    }).catch(() => {});
  }

  function render() {
    const who = me();
    const c = counts(who);
    tidyShade(who);
    badge('desk-n', c.d.waiting.length, c.hot > 0);
    badge('up-n', c.unread, c.alarms > 0);
    const dm = dashModel(status.state, { now: Date.now(), who, others: others(who) });
    const mark = $('dash-n');
    mark.className = `dash-mark ${dm.health.level}`;
    mark.setAttribute('aria-label', dm.health.word);
    mark.title = dm.health.word;
    if (!view.active) return;

    const box = $('dlist');
    const focused = document.activeElement;
    if (focused && focused.tagName === 'TEXTAREA' && box.contains(focused)) {
      view.deferred = true; // never rebuild the DOM under someone typing a note
      return;
    }
    view.deferred = false;

    const body = view.tab === 'dashboard' ? renderDash(h, dm)
      : view.tab === 'updates' ? updatesView(c.u, c.b, who) : decisionsView(c.d, who, c.hot);
    const top = pushPanel(true);
    // A rebuild (the poll, a sync) keeps what the founder opened or closed and
    // where he was reading (Gal's ding, 12 Dec: "More" closed under him).
    const same = view.drawn === view.tab;
    if (same) keepFolds(box);
    const y = window.scrollY;
    box.replaceChildren(...notices(dm), ...(top ? [top] : []), body, ...(top ? [] : [pushPanel(false)].filter(Boolean)));
    view.drawn = view.tab;
    restoreFolds(box);
    if (same && window.scrollY !== y) window.scrollTo(window.scrollX, y);
  }

  // A fold is known by its card and its summary's words, so the same fold of
  // the same card opens again after a rebuild, whatever moved around it.
  function foldKey(d) {
    const holder = d.closest('[data-id],[data-task]');
    const s = d.querySelector(':scope > summary');
    return [view.tab, d.id || '', holder ? (holder.getAttribute('data-id') || `task:${holder.getAttribute('data-task')}`) : '',
      d.className, s ? s.textContent.trim() : ''].join('|');
  }
  function keepFolds(box) {
    for (const d of box.querySelectorAll('details')) view.opened[foldKey(d)] = d.open;
  }
  function restoreFolds(box) {
    for (const d of box.querySelectorAll('details')) {
      const k = foldKey(d);
      if (k in view.opened && d.open !== view.opened[k]) d.open = view.opened[k];
      d.addEventListener('toggle', () => { view.opened[k] = d.open; });
    }
  }

  function notices(dm) {
    const out = [];
    // The organization gone quiet or frozen, on every page, by this phone's own clock (Gur, 16 Dec, g-261216-gur-05;
    // post-mortem 2026-12-16-quiet-alarm-rang-12-hours-late): the clerk's alarm waits on GitHub's schedule, which ran
    // 7 times in 5 days, so the page he opens says it too. The Org page says it in its own card.
    const hl = dm && dm.health;
    if (hl && hl.level === 'red' && (hl.word === 'No news' || hl.word === 'Stuck') && view.tab !== 'dashboard') {
      out.push(h('p', { class: 'desk-note desk-quiet', role: 'alert', text: `${hl.word}: ${hl.line}` }));
    }
    if (!connected()) out.push(h('p', { class: 'desk-note', text: 'Not connected to GitHub yet. Tap ⚙ above, pick who you are and paste your token.' }));
    else if (!me()) out.push(h('p', { class: 'desk-note', text: 'Tap ⚙ above and pick who you are, so your answers are saved under your name.' }));
    if (connected() && (lost.has(desk) || lost.has(state))) out.push(h('p', { class: 'desk-note', text: 'The desk can’t be reached right now. What you see may be out of date.' }));
    return out;
  }

  // --- notifications on this device ---
  // A box at the top while they are off and the founder has not said "not on
  // this device"; otherwise one quiet line at the bottom.

  function pushPanel(top) {
    if (!connected() || !me()) return null;
    const st = push.status();
    const hidden = get('desk.pushHide') === '1';
    const wantsTop = (st === 'off' || st === 'install') && !hidden;
    if (top !== wantsTop) return null;
    const busy = push.view.phase !== 'idle';
    const btn = (id, label, fn, cls) => h('button', { type: 'button', id, class: cls || 'link', disabled: busy, text: label, onclick: fn });
    const hide = (on) => () => { set('desk.pushHide', on ? '1' : '0'); render(); };
    const kids = [];
    const acts = [];
    if (st === 'off') {
      kids.push(h('p', { text: top ? 'Get a notification on this device whenever the organization needs you: a decision, a step for your hands, an update or an alarm.' : 'Notifications are off on this device.' }));
      acts.push(btn('push-on', top ? 'Turn on notifications' : 'Turn on', () => push.turnOn(), top ? 'desk-opt' : 'link'));
      if (top) acts.push(btn('push-hide', 'Not on this device', hide(true)));
    } else if (st === 'install') {
      kids.push(h('p', { text: top ? 'To get notifications on this iPhone, add this app to the Home Screen (the Share button, then Add to Home Screen) and open it from there.' : 'Notifications need this app on the Home Screen.' }));
      acts.push(top ? btn('push-hide', 'Hide this', hide(true)) : btn('push-show', 'How', hide(false)));
    } else if (st === 'on') {
      kids.push(h('p', { text: 'Notifications are on for this device.' }));
      kids.push(h('p', { class: 'desk-push-last', text: lastPush
        ? `The last one reached this device ${new Date(lastPush.at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}${lastPush.shown === false ? `, but it couldn’t be shown: ${lastPush.error}` : ''}.`
        : 'No notification has reached this device since this build.' }));
      acts.push(btn('push-test', 'Send a test', () => push.test()), btn('push-off', 'Turn off', () => push.turnOff()));
    } else if (st === 'blocked') {
      kids.push(h('p', { text: 'Notifications are blocked for this app in this device’s settings.' }));
    } else {
      kids.push(h('p', { text: 'This browser can’t show notifications.' }));
    }
    if (push.view.note) kids.push(h('p', { class: 'desk-push-note', role: 'status', text: push.view.note }));
    if (push.view.error) kids.push(h('p', { class: 'desk-push-err', role: 'alert', text: push.view.error }));
    if (acts.length) kids.push(h('div', { class: 'desk-push-acts' }, acts));
    return h('section', { class: `desk-push ${top ? 'top' : 'quiet'}`, 'data-status': st, 'aria-label': 'Notifications' }, kids);
  }

  // --- decisions ---
  // Only choices, and only what is yours to choose now; the rest folds away.

  const band = (title, w, side) => h('div', { class: `desk-band w${w}` }, [h('h2', { text: title }), side != null && side !== '' ? h('span', { class: 'muted', text: side }) : null]);
  const cards = (list) => h('div', { class: 'desk-cards' }, list);
  // A fold stays as the founder left it, across the re-renders of a sync.
  const fold = (id, title, n, list) => {
    const d = h('details', { class: 'desk-fold', id, open: view.folds[id] ? true : null }, [
      h('summary', {}, [h('span', { text: title }), h('span', { class: 'muted', text: String(n) })]),
      cards(list),
    ]);
    d.addEventListener('toggle', () => { view.folds[id] = d.open; });
    return d;
  };

  function decisionsView(d, who, hot) {
    const kids = [];
    const total = d.waiting.length;
    const mins = d.waiting.reduce((n, x) => n + (+x.minutes || 0), 0);
    const any = desk.state.decisions.length > 0;
    kids.push(h('p', { class: 'desk-sum' }, !any
      ? [desk.status === 'loading' ? 'Loading…' : 'Nothing to decide yet.']
      : !total ? ['Nothing waits for your choice.']
        : [
          h('b', { text: `${total} ${total === 1 ? 'choice waits' : 'choices wait'} for you` }),
          mins ? `, about ${mins} minutes in all. ` : '. ',
          hot ? h('b', { class: 'desk-hot', text: `${hot} ${hot === 1 ? 'blocks' : 'block'} work now.` }) : '',
        ]));
    const now = d.waiting.filter((x) => (x.weight || 3) === 1);
    const later = d.waiting.filter((x) => (x.weight || 3) !== 1);
    if (now.length) kids.push(band('Blocks work now', 1, ''), cards(now.map((x) => card(x, 'open', who))));
    if (later.length) kids.push(band(now.length ? 'The rest' : 'For you', 2, ''), cards(later.map((x) => card(x, 'open', who))));
    if (d.answered.length) kids.push(fold('desk-answered', 'You answered', d.answered.length, d.answered.map((x) => card(x, 'answered', who))));
    if (d.coming.length) kids.push(fold('desk-coming', 'Being prepared for you', d.coming.length, d.coming.map((x) => card(x, 'coming', who))));
    if (d.others.length) {
      kids.push(fold('desk-others', `Waiting for ${[...new Set(d.others.map((x) => nameOf(x.for)))].join(' and ')}`, d.others.length, d.others.map((x) => card(x, 'other', who))));
    }
    const settled = d.settled.slice().reverse();
    if (settled.length) kids.push(fold('desk-settled', 'Settled', settled.length, settled.map((x) => card(x, 'settled', who))));
    return h('div', { class: 'desk-body' }, kids);
  }

  function othersAnswers(d, who) {
    const out = [];
    for (const [id, a] of Object.entries(bag(state.state.answers))) {
      if (id === who || !a || !a[d.id]) continue;
      out.push(h('p', { class: 'desk-other', dir: 'auto', text: `${nameOf(id)} answered: ${a[d.id].choice}${a[d.id].note ? ' · ' + a[d.id].note : ''}` }));
    }
    return out;
  }

  // Every Decide and Update card shows its date and time in its title, in
  // Israel time whatever the phone's zone (Gal, 11 Dec).
  const when = (iso) => {
    const t = new Date(iso);
    if (!iso || Number.isNaN(t.getTime())) return '';
    const o = { timeZone: 'Asia/Jerusalem' };
    const day = t.toLocaleDateString('en-GB', { ...o, weekday: 'short', day: 'numeric', month: 'short' });
    const time = t.toLocaleTimeString('en-GB', { ...o, hour: '2-digit', minute: '2-digit', hour12: false });
    return `${day}, ${time}`;
  };
  const titled = (text, iso) => {
    const w = when(iso);
    return h('h3', { dir: 'auto' }, [w ? h('time', { class: 'desk-when', dir: 'ltr', datetime: iso, text: w }) : null, h('span', { class: 'desk-title', text })]);
  };

  const hm = (iso) => {
    const t = new Date(iso);
    return Number.isNaN(t.getTime()) ? '' : t.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  };

  // After a tap, the card says what became of it: every tap does something,
  // or says that it hasn't yet (Gal's ding, 9 Dec).
  function afterTap(mine) {
    const at = Date.parse(mine.at);
    const late = !Number.isNaN(at) && Date.now() - at > ACT_MS;
    return h('p', { class: `desk-acted${late ? ' late' : ''}`, text: late
      ? `The organization hasn’t acted on it yet, ${Math.round((Date.now() - at) / 60000)} minutes after your answer.`
      : `Sent${hm(mine.at) ? ` at ${hm(mine.at)}` : ''}. The organization acts on it next.` });
  }

  function card(d, mode, who) {
    const mine = bag(bag(state.state.answers)[who])[d.id];
    const forLabel = d.for === 'both' ? 'For both of you' : d.for && d.for !== who ? `For ${nameOf(d.for)}` : null;
    const chips = [
      forLabel && h('span', { text: forLabel }),
      d.minutes && h('span', { text: `about ${d.minutes} min` }),
      d.undo === 'hard' && h('span', { class: 'hard', text: 'Hard to undo' }),
    ].filter(Boolean);
    const kids = [
      chips.length ? h('div', { class: 'desk-chips' }, chips) : null,
      titled(d.title || d.id, d.at),
    ];
    const cls = (extra) => `desk-card w${d.weight || 3} ${extra || ''}`;

    if (mode === 'answered') {
      kids.push(h('p', { class: 'desk-ans', dir: 'auto' }, ['You answered: ', h('b', { text: mine.choice }), mine.note ? ` · ${mine.note}` : '']));
      kids.push(afterTap(mine));
      kids.push(...othersAnswers(d, who));
      kids.push(h('button', { type: 'button', class: 'link desk-change', text: 'Change my answer', onclick: () => { view.editing[d.id] = true; render(); } }));
      return h('article', { class: cls('small'), 'data-id': d.id }, kids);
    }
    if (mode === 'settled') {
      if (d.outcome) kids.push(h('p', { class: 'desk-ans', dir: 'auto', text: d.outcome }));
      return h('article', { class: 'desk-card w0 small', 'data-id': d.id }, kids);
    }
    if (mode === 'other') {
      kids.push(...othersAnswers(d, who));
      return h('article', { class: 'desk-card w0 small', 'data-id': d.id }, kids);
    }

    // What the choice changes, in plain words, is the one thing to read; the
    // reasons fold away under More.
    const what = d.change || d.why;
    if (what) kids.push(h('p', { class: 'desk-what', dir: 'auto' }, linked(what)));
    // The pages the card asks him to judge are buttons on its face, and are never
    // repeated below (Gal, 14 Dec: "you put the same link twice").
    const face = faceRow(d, what);
    if (face.row) kids.push(face.row);
    const more = [];
    if (d.change && d.why) more.push(h('p', { dir: 'auto' }, linked(d.why, face.links)));
    const facts = [];
    if (d.ifNothing) facts.push(h('dt', { text: 'If you do nothing' }), h('dd', { dir: 'auto', text: d.ifNothing }));
    if (d.lean) facts.push(h('dt', { text: 'Claude recommends' }), h('dd', { dir: 'auto', text: d.lean }));
    if (facts.length) more.push(h('dl', { class: 'desk-facts' }, facts));
    if (d.context && !face.links.some((l) => l.url === pageOf(d.context))) more.push(h('p', { dir: 'auto' }, linked(d.context, face.links)));
    const where = whereLine(d, face.links, [d.change, d.why, d.context]);
    if (where) more.push(where);
    kids.push(...othersAnswers(d, who));
    if (mode === 'coming') {
      if (more.length) kids.push(h('details', { class: 'desk-more' }, [h('summary', { text: 'More' }), ...more]));
      kids.push(h('p', { class: 'desk-waits', dir: 'auto', text: `Not ready yet. ${d.waits || ''}` }));
      return h('article', { class: cls(), 'data-id': d.id }, kids);
    }

    const note = h('textarea', { class: 'desk-notebox', dir: 'auto', rows: '2', placeholder: 'A note with your answer (optional)', 'aria-label': `Note for ${d.title || d.id}` });
    note.value = view.drafts[d.id] != null ? view.drafts[d.id] : (mine && mine.note) || '';
    note.addEventListener('input', () => { view.drafts[d.id] = note.value; });
    note.addEventListener('blur', () => { if (view.deferred) setTimeout(render, 150); });
    kids.push(h('div', { class: 'desk-opts' }, (d.options || ['Yes', 'No']).map((label) => h('button', {
      type: 'button', class: 'desk-opt', disabled: !who, text: label, onclick: () => answer(d, label, note.value),
    }))));
    more.push(note);
    kids.push(h('details', { class: 'desk-more', open: view.drafts[d.id] ? true : null }, [h('summary', { text: 'More, or add a note' }), ...more]));
    return h('article', { class: cls(), 'data-id': d.id }, kids);
  }

  function answer(d, choice, note) {
    const who = me();
    if (!who) return;
    delete view.editing[d.id];
    delete view.drafts[d.id];
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    state.apply({ op: 'answer', who, id: d.id, choice, note: (note || '').trim(), at: new Date().toISOString() });
  }

  // --- updates ---
  // What you only need to know: alarms first, then the results of your asks
  // (the board's "See:" items, which "Seen" takes off the board), then the rest by day.

  function updatesView(u, b, who) {
    const fits = (x) => view.filter === 'all' || String(x.weight || 3) === view.filter;
    const shown = (view.showRead ? u.all : u.unread).filter(fits);
    const alarms = shown.filter((x) => x.alarm && !u.read[x.id]);
    const rest = shown.filter((x) => !alarms.includes(x));
    const canMark = who ? shown.filter((x) => !u.read[x.id]) : [];
    const markRead = (ids, val) => state.apply({ op: 'read', who, ids, val, at: new Date().toISOString() });

    const kids = [];
    if (alarms.length) kids.push(band('Alarms', 1, ''), cards(alarms.map((x) => upCard(x, u, who, markRead))));
    if (b.results.length && view.filter === 'all') {
      // The result itself is behind the note's first link; the rest of the
      // note (how the old queue was answered) folds away.
      kids.push(band('Results of your asks', 2, ''), cards(b.results.map((t) => {
        const url = (/https:\/\/[^\s<>"')\]]+/.exec(t.note || '') || [''])[0].replace(/[.,;:!?]+$/, '');
        return h('article', { class: 'desk-up w2 result', 'data-task': t.id }, [
          titled(plainText(t), t.created),
          url && h('a', { class: 'desk-open', href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Open the result' }),
          t.note && h('details', { class: 'desk-more' }, [h('summary', { text: 'More' }), h('p', { class: 'desk-text', dir: 'auto' }, linked(t.note))]),
          who && h('button', { type: 'button', class: 'desk-mark', text: 'Seen', onclick: () => { if (window.__tasks) window.__tasks.completeTask(t); render(); } }),
        ]);
      })));
    }
    const filters = h('div', { class: 'desk-filters' }, [['all', 'Everything'], ['1', WU[1]], ['2', WU[2]], ['3', WU[3]]].map(([id, label]) =>
      h('button', { type: 'button', class: 'desk-filt', 'aria-pressed': String(view.filter === id), text: label, onclick: () => { view.filter = id; render(); } })));
    const bar = h('div', { class: 'desk-upbar' }, [
      canMark.length ? h('button', { type: 'button', class: 'link', id: 'desk-all-read', text: 'Mark all as read', onclick: () => markRead(canMark.map((x) => x.id), true) }) : null,
      h('button', { type: 'button', class: 'link', id: 'desk-show-read', text: view.showRead ? 'Hide read' : `Show read (${u.all.length - u.unread.length})`, onclick: () => { view.showRead = !view.showRead; render(); } }),
    ]);
    kids.push(filters, bar);
    if (!rest.length) {
      if (!alarms.length && !b.results.length) kids.push(h('p', { class: 'empty', text: !u.all.length ? 'No updates yet.' : u.unread.length ? 'Nothing unread of this kind.' : 'You have read everything.' }));
      return h('div', { class: 'desk-body' }, kids);
    }
    // The last three days in full; anything older and still unread folds away.
    const cut = Date.now() - 3 * 864e5;
    const old = view.showRead ? [] : rest.filter((x) => Date.parse(x.at) < cut);
    let lastDay = null;
    let group = null;
    for (const x of rest.filter((y) => !old.includes(y))) {
      const t = new Date(x.at);
      const ok = !Number.isNaN(t.getTime());
      const day = ok ? t.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Jerusalem' }) : '';
      if (day !== lastDay) {
        lastDay = day;
        group = h('div', { class: 'desk-cards' });
        kids.push(h('h2', { class: 'desk-day', text: day }), group);
      }
      group.appendChild(upCard(x, u, who, markRead));
    }
    if (old.length) {
      const f = fold('desk-older', 'Older, not read', old.length, old.map((x) => upCard(x, u, who, markRead)));
      if (who) f.appendChild(h('button', { type: 'button', class: 'link', id: 'desk-older-read', text: 'Mark these as read', onclick: () => markRead(old.map((x) => x.id), true) }));
      kids.push(f);
    }
    return h('div', { class: 'desk-body' }, kids);
  }

  // An update's body, made to skim (Gal's ding d-261211-06, 11 Dec: "a huge chunk of
  // text that is very difficult for me to understand things from"). Its first line,
  // or first sentence, is the lead and always shows. Lines that start with "- " are
  // points, and up to four of them show under it. The rest folds behind "More", so
  // nothing is lost. Since 14 Dec every body shows whole: Gal, "If they're long, that means
  // that there's a lot of information that needs to be conveyed, and that's okay" (after
  // "I think the updates you write me in the app are cutted"). The messenger's checks keep
  // a long body in short paragraphs and points, so it still reads easily.
  const LEAD_POINTS = 4;
  const SHORT_WORDS = Infinity;
  function bodyBlocks(lines) {
    const out = [];
    let list = null;
    for (const l of lines) {
      if (/^[-•]\s+/.test(l)) {
        if (!list) { list = h('ul', { class: 'desk-points', dir: 'auto' }, []); out.push(list); }
        list.append(h('li', {}, linked(l.replace(/^[-•]\s+/, ''))));
      } else {
        list = null;
        out.push(h('p', { class: 'desk-text', dir: 'auto' }, linked(l)));
      }
    }
    return out;
  }
  function bodyView(text) {
    const all = String(text).split('\n').map((l) => l.trim()).filter(Boolean);
    if (String(text).trim().split(/\s+/).length <= SHORT_WORDS || !all.length) {
      return h('div', { class: 'desk-body-text' }, bodyBlocks(all));
    }
    const point = (l) => /^[-•]\s+/.test(l);
    let lead = all[0];
    let rest = all.slice(1);
    let tail = [];
    if (all.length === 1) {  // one paragraph: its first sentence leads, the rest folds
      const m = lead.match(/^(.+?[.?!])\s+(\S[\s\S]*)$/);
      if (m) { lead = m[1]; tail = [m[2]]; }
    }
    const shown = [lead];
    let n = point(lead) ? 1 : 0;
    let i = 0;
    while (i < rest.length && n < LEAD_POINTS && point(rest[i])) { shown.push(rest[i++]); n++; }
    const hidden = [...tail, ...rest.slice(i)];
    const kids = bodyBlocks(shown);
    if (hidden.length) {
      kids.push(h('details', { class: 'desk-more' }, [h('summary', { text: 'More' }), ...bodyBlocks(hidden)]));
    }
    return h('div', { class: 'desk-body-text' }, kids);
  }

  function upCard(x, u, who, markRead) {
    const w = x.weight || 3;
    const isRead = !!u.read[x.id];
    const face = faceRow(x, x.body);
    return h('article', { class: `desk-up w${w}${isRead ? ' read' : ''}${x.alarm ? ' alarm' : ''}`, 'data-id': x.id }, [
      h('div', { class: 'desk-meta' }, [
        h('span', { class: 'kind', text: x.alarm ? 'Alarm' : WU[w] }),
        x.by && h('span', { text: x.by }),
      ]),
      titled(x.title || '', x.at),
      x.body && bodyView(x.body),
      face.row,
      whereLine(x, face.links, [x.body]),
      who && h('button', { type: 'button', class: 'desk-mark', text: isRead ? 'Mark unread' : 'Mark read', onclick: () => markRead([x.id], !isRead) }),
    ]);
  }

  // --- life cycle ---

  function refresh() {
    for (const s of [desk, state]) { s.refresh(); s.flushSoon(0); }
    status.refresh();
  }

  // Saving the settings may change the token or who "me" is: start again on it.
  $('settings').addEventListener('close', () => {
    if ($('settings').returnValue === 'save') setTimeout(start, 0);
  });
  // A tap on a notification while the app is open: go to the page it names.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      const tab = e.data && e.data.desk;
      if (tab === 'tasks') { $('list-tasks').click(); return; }
      if (!TABS.includes(tab)) return;
      open(tab);
      refresh();
    });
  }
  // The board changes under the Updates page and the counts: keep up with it.
  window.addEventListener('board', () => { if (desk && state) render(); });
  window.addEventListener('online', refresh);
  window.addEventListener('app-refresh', () => { if (desk && state) refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); noteBuild(); } });
  setInterval(() => {
    if (document.hidden) return;
    refresh();
    // The health line also ages by itself: a status nobody renews turns red.
    render();
  }, POLL_MS);

  start();
  apply();

  // Exposed for the test harness only.
  window.__desk = { get desk() { return desk; }, get state() { return state; }, get status() { return status; }, get builds() { return builds; }, view, render, push };
}
