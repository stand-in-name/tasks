// The founders' desk: what waits for a founder to decide or do, what Claude
// and the organization did, and how the organization stands. A third list
// beside Tasks and People, in three files of the data repo:
//   desk.json        decisions and updates. Written by Claude and the
//                    organization, only read here.
//   desk-state.json  each founder's answers and what he has read. Written only
//                    here, through the same store and sync engine as the lists.
//   status.json      the organization's status, copied here by its hourly
//                    pass. Only read here; the Dashboard tab (dash.js) shows it.
// Turning this device's notifications on and off is in push.js.
// This module wires itself in and leaves app.js alone: it shows and hides its
// own <main>, and a body attribute hides the other two lists while it is open.

import { GitHubStore, LocalStore } from './store.js';
import { Sync } from './sync.js';
import { createPush } from './push.js';
import { STATUS_PATH, STATUS_CODEC, dashModel, renderDash } from './dash.js';

const DESK_PATH = 'desk.json';
const STATE_PATH = 'desk-state.json';
const POLL_MS = 60000;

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
      if (m.val) mine[id] = 1;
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

export function sortUpdates(desk, state, who) {
  const read = bag(bag(state.read)[who]);
  const all = desk.updates.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { all, unread: all.filter((u) => !read[u.id]), read };
}

// --- wiring ------------------------------------------------------------------

if (typeof document !== 'undefined' && document.getElementById('dlist')) boot();

function boot() {
  const $ = (id) => document.getElementById(id);
  const LS = window.localStorage;
  const get = (k) => { try { return LS.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { LS.setItem(k, v); } catch { /* blocked: the view just won't be remembered */ } };

  // A notification opens the app as ?desk=decisions or ?desk=updates; a link
  // may also name ?desk=dashboard.
  const TABS = ['decisions', 'updates', 'dashboard'];
  const asked = new URLSearchParams(location.search).get('desk');
  // A task that blocks work rings as ?desk=tasks: app.js shows Tasks, the desk stays shut.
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

  const WD = { 1: 'Blocks work now', 2: 'This week', 3: 'When you have time' };
  const WU = { 1: 'Know this', 2: 'To go over', 3: 'Small' };

  const view = {
    active: get('tasks.desk') === '1',
    tab: TABS.includes(get('desk.tab')) ? get('desk.tab') : 'decisions',
    filter: 'all',
    showRead: false,
    editing: {},
    drafts: {},
    deferred: false,
  };

  const me = () => get('tasks.me') || '';
  const nameOf = (id) => (id ? id.charAt(0).toUpperCase() + id.slice(1) : '');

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
  function start() {
    const pending = state ? state.pending : null;
    desk = makeSync(DESK_PATH, DESK_CODEC, { mirror: 'desk.mirror', queue: 'desk.queue' }, 'desk.local');
    state = makeSync(STATE_PATH, STATE_CODEC, { mirror: 'desk.state.mirror', queue: 'desk.state.queue' }, 'desk.state.local');
    status = makeSync(STATUS_PATH, STATUS_CODEC, { mirror: 'desk.status.mirror', queue: 'desk.status.queue' }, 'desk.status.local');
    if (pending) state.pending = pending;
    for (const s of [desk, state, status]) s.addEventListener('state', render);
    return Promise.all([desk.start(), state.start(), status.start()]).then(render).then(() => { if (connected()) push.check(); });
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

  // Text with its https links made tappable. Everything else stays text.
  function linked(text) {
    const out = [];
    let last = 0;
    for (const m of String(text).matchAll(/https:\/\/[^\s<>"')\]]+/g)) {
      const url = m[0].replace(/[.,;:!?]+$/, '');
      out.push(text.slice(last, m.index), h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: url.replace(/^https:\/\//, '') }));
      last = m.index + url.length;
    }
    out.push(text.slice(last));
    return out;
  }

  // --- showing and hiding the desk ---

  function apply() {
    document.body.toggleAttribute('data-desk', view.active);
    $('dlist').hidden = !view.active;
    $('list-desk').setAttribute('aria-pressed', String(view.active));
    if (view.active) {
      $('list-tasks').setAttribute('aria-pressed', 'false');
      $('list-people').setAttribute('aria-pressed', 'false');
    }
    render();
  }

  function setActive(on) {
    if (view.active === on) return;
    view.active = on;
    set('tasks.desk', on ? '1' : '0');
    apply();
    if (on) refresh();
  }

  $('list-desk').addEventListener('click', () => setActive(true));
  // Capture phase, so this runs before app.js presses its own button: leaving
  // the desk must happen first, or the observer below would unpress it again.
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('#list-tasks, #list-people')) setActive(false);
  }, true);
  // app.js re-renders on every sync and presses Tasks or People each time.
  new MutationObserver((records) => {
    if (!view.active) return;
    // Never the Desk's own button: it is the one that should stay pressed.
    for (const r of records) if (r.target.id !== 'list-desk' && r.target.getAttribute('aria-pressed') === 'true') r.target.setAttribute('aria-pressed', 'false');
  }).observe($('lists'), { attributes: true, attributeFilter: ['aria-pressed'], subtree: true });

  // --- rendering ---

  function render() {
    const who = me();
    const d = sortDecisions(desk.state, state.state, who, view.editing);
    const u = sortUpdates(desk.state, state.state, who);
    const hot = d.waiting.filter((x) => x.weight === 1).length;
    const badge = $('desk-n');
    badge.hidden = d.waiting.length === 0;
    badge.textContent = d.waiting.length;
    badge.dataset.hot = String(hot > 0);
    if (!view.active) return;

    const box = $('dlist');
    const focused = document.activeElement;
    if (focused && focused.tagName === 'TEXTAREA' && box.contains(focused)) {
      view.deferred = true; // never rebuild the DOM under someone typing a note
      return;
    }
    view.deferred = false;

    const dm = dashModel(status.state, { now: Date.now(), who, decisions: d.waiting.length, hot });
    const tabs = h('div', { class: 'seg desk-tabs', role: 'group', 'aria-label': 'Desk view' }, [
      tabButton('decisions', 'Decisions', d.waiting.length),
      tabButton('updates', 'Updates', u.unread.length),
      tabButton('dashboard', 'Dashboard', null, dm.health),
    ]);
    const body = view.tab === 'dashboard' ? renderDash(h, dm, { openDecisions: () => showTab('decisions'), openTasks })
      : view.tab === 'updates' ? updatesView(u, who) : decisionsView(d, who, hot);
    const top = pushPanel(true);
    box.replaceChildren(tabs, ...notices(), ...(top ? [top] : []), body, ...(top ? [] : [pushPanel(false)].filter(Boolean)));
  }

  function showTab(id) {
    view.tab = id;
    set('desk.tab', id);
    render();
  }

  // The Dashboard's button carries the health as a coloured mark, not a count.
  function tabButton(id, label, n, health) {
    return h('button', {
      type: 'button', class: 'seg-btn', id: `desk-tab-${id}`, 'aria-pressed': String(view.tab === id),
      onclick: () => showTab(id),
    }, [label, ' ', health
      ? h('b', { class: `dash-mark ${health.level}`, title: health.word, 'aria-label': health.word })
      : h('b', { class: 'desk-count', text: n })]);
  }

  // From the Dashboard to the founder's own tasks.
  function openTasks() {
    $('list-tasks').click();
    const mine = $('who-mine');
    if (mine && mine.getAttribute('aria-pressed') !== 'true') mine.click();
  }

  function notices() {
    const out = [];
    if (!connected()) out.push(h('p', { class: 'desk-note', text: 'Not connected to GitHub yet. Tap ⚙ above, pick who you are and paste your token.' }));
    else if (!me()) out.push(h('p', { class: 'desk-note', text: 'Tap ⚙ above and pick who you are, so your answers are saved under your name.' }));
    if (connected() && !desk.loaded && desk.status !== 'loading') out.push(h('p', { class: 'desk-note', text: 'The desk can’t be reached right now. What you see may be out of date.' }));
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
      kids.push(h('p', { text: top ? 'Get a notification on this device when something blocks work, or when the organization raises an alarm.' : 'Notifications are off on this device.' }));
      acts.push(btn('push-on', top ? 'Turn on notifications' : 'Turn on', () => push.turnOn(), top ? 'desk-opt' : 'link'));
      if (top) acts.push(btn('push-hide', 'Not on this device', hide(true)));
    } else if (st === 'install') {
      kids.push(h('p', { text: top ? 'To get notifications on this iPhone, add this app to the Home Screen (the Share button, then Add to Home Screen) and open it from there.' : 'Notifications need this app on the Home Screen.' }));
      acts.push(top ? btn('push-hide', 'Hide this', hide(true)) : btn('push-show', 'How', hide(false)));
    } else if (st === 'on') {
      kids.push(h('p', { text: 'Notifications are on for this device.' }));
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

  function decisionsView(d, who, hot) {
    const kids = [];
    const total = d.waiting.length;
    const mins = d.waiting.reduce((n, x) => n + (+x.minutes || 0), 0);
    const any = desk.state.decisions.length > 0;
    kids.push(h('p', { class: 'desk-sum' }, !any
      ? [desk.status === 'loading' ? 'Loading the desk…' : 'Nothing on the desk yet.']
      : [
        h('b', { text: `${total} ${total === 1 ? 'thing waits' : 'things wait'} for you` }),
        total ? `, about ${mins} minutes in all. ` : '. ',
        hot ? h('b', { class: 'desk-hot', text: `${hot} ${hot === 1 ? 'blocks' : 'block'} work now.` }) : 'Nothing blocks work right now.',
      ]));
    for (const w of [1, 2, 3]) {
      const group = d.waiting.filter((x) => (x.weight || 3) === w);
      if (group.length) kids.push(band(WD[w], w, group.length), cards(group.map((x) => card(x, 'open', who))));
    }
    if (d.coming.length) kids.push(band('Coming', 0, 'being prepared for you'), cards(d.coming.map((x) => card(x, 'coming', who))));
    if (d.answered.length) kids.push(band('You answered', 0, 'Claude reads these here'), cards(d.answered.map((x) => card(x, 'answered', who))));
    if (d.others.length) {
      kids.push(band(`Waiting for ${[...new Set(d.others.map((x) => nameOf(x.for)))].join(' and ')}`, 0, d.others.length),
        cards(d.others.map((x) => card(x, 'other', who))));
    }
    if (d.settled.length) kids.push(band('Settled', 0, ''), cards(d.settled.map((x) => card(x, 'settled', who))));
    return h('div', { class: 'desk-body' }, kids);
  }

  const band = (title, w, side) => h('div', { class: `desk-band w${w}` }, [h('h2', { text: title }), h('span', { class: 'muted', text: side })]);
  const cards = (list) => h('div', { class: 'desk-cards' }, list);

  function othersAnswers(d, who) {
    const out = [];
    for (const [id, a] of Object.entries(bag(state.state.answers))) {
      if (id === who || !a || !a[d.id]) continue;
      out.push(h('p', { class: 'desk-other', dir: 'auto', text: `${nameOf(id)} answered: ${a[d.id].choice}${a[d.id].note ? ' · ' + a[d.id].note : ''}` }));
    }
    return out;
  }

  function card(d, mode, who) {
    const mine = bag(bag(state.state.answers)[who])[d.id];
    const forLabel = d.for === 'both' ? 'Both of you' : d.for ? nameOf(d.for) : null;
    const kids = [
      h('div', { class: 'desk-chips' }, [
        h('span', { text: d.kind === 'do' ? 'Only you can do this' : 'Decide' }),
        forLabel && h('span', { text: forLabel }),
        d.minutes && h('span', { text: `about ${d.minutes} min` }),
        d.undo && h('span', { class: d.undo === 'hard' ? 'hard' : '', text: d.undo === 'hard' ? 'Hard to undo' : 'Easy to undo' }),
      ]),
      h('h3', { dir: 'auto', text: d.title || d.id }),
    ];
    const cls = (extra) => `desk-card w${d.weight || 3} ${extra || ''}`;

    if (mode === 'answered') {
      kids.push(h('p', { class: 'desk-ans', dir: 'auto' }, ['You answered: ', h('b', { text: mine.choice }), mine.note ? ` · ${mine.note}` : '']));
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

    if (d.why) kids.push(h('p', { dir: 'auto', text: d.why }));
    const facts = [];
    if (d.ifNothing) facts.push(h('dt', { text: 'If you do nothing' }), h('dd', { dir: 'auto', text: d.ifNothing }));
    if (d.lean) facts.push(h('dt', { text: 'Claude’s lean' }), h('dd', { dir: 'auto', text: d.lean }));
    if (facts.length) kids.push(h('dl', { class: 'desk-facts' }, facts));
    if (d.context || d.where) {
      kids.push(h('details', { class: 'desk-more' }, [
        h('summary', { text: 'More' }),
        d.context && h('p', { dir: 'auto' }, linked(d.context)),
        d.where && h('p', { class: 'muted' }, linked(`Where: ${d.where}`)),
      ]));
    }
    kids.push(...othersAnswers(d, who));
    if (mode === 'coming') {
      kids.push(h('p', { class: 'desk-waits', dir: 'auto', text: `Not ready yet. ${d.waits || ''}` }));
      return h('article', { class: cls(), 'data-id': d.id }, kids);
    }

    const note = h('textarea', { class: 'desk-notebox', dir: 'auto', rows: '2', placeholder: 'A note for Claude (optional)', 'aria-label': `Note for ${d.title || d.id}` });
    note.value = view.drafts[d.id] != null ? view.drafts[d.id] : (mine && mine.note) || '';
    note.addEventListener('input', () => { view.drafts[d.id] = note.value; });
    note.addEventListener('blur', () => { if (view.deferred) setTimeout(render, 150); });
    kids.push(h('div', { class: 'desk-opts' }, (d.options || ['Done']).map((label) => h('button', {
      type: 'button', class: 'desk-opt', disabled: !who, text: label, onclick: () => answer(d, label, note.value),
    }))));
    kids.push(note);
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

  function updatesView(u, who) {
    const fits = (x) => view.filter === 'all' || String(x.weight || 3) === view.filter;
    const shown = (view.showRead ? u.all : u.unread).filter(fits);
    const canMark = who ? shown.filter((x) => !u.read[x.id]) : [];
    const markRead = (ids, val) => state.apply({ op: 'read', who, ids, val });

    const filters = h('div', { class: 'desk-filters' }, [['all', 'Everything'], ['1', WU[1]], ['2', WU[2]], ['3', WU[3]]].map(([id, label]) =>
      h('button', { type: 'button', class: 'desk-filt', 'aria-pressed': String(view.filter === id), text: label, onclick: () => { view.filter = id; render(); } })));
    const bar = h('div', { class: 'desk-upbar' }, [
      canMark.length ? h('button', { type: 'button', class: 'link', id: 'desk-all-read', text: 'Mark all as read', onclick: () => markRead(canMark.map((x) => x.id), true) }) : null,
      h('button', { type: 'button', class: 'link', id: 'desk-show-read', text: view.showRead ? 'Hide read' : `Show read (${u.all.length - u.unread.length})`, onclick: () => { view.showRead = !view.showRead; render(); } }),
    ]);
    const kids = [filters, bar];
    if (!shown.length) {
      kids.push(h('p', { class: 'empty', text: !u.all.length ? 'No updates yet.' : u.unread.length ? 'Nothing unread of this kind.' : 'You have read everything.' }));
      return h('div', { class: 'desk-body' }, kids);
    }
    let lastDay = null;
    let group = null;
    for (const x of shown) {
      const t = new Date(x.at);
      const ok = !Number.isNaN(t.getTime());
      const day = ok ? t.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) : '';
      if (day !== lastDay) {
        lastDay = day;
        group = h('div', { class: 'desk-cards' });
        kids.push(h('h2', { class: 'desk-day', text: day }), group);
      }
      const w = x.weight || 3;
      const isRead = !!u.read[x.id];
      group.appendChild(h('article', { class: `desk-up w${w}${isRead ? ' read' : ''}`, 'data-id': x.id }, [
        h('div', { class: 'desk-meta' }, [
          h('span', { class: 'kind', text: WU[w] }),
          ok && h('span', { text: t.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }) }),
          x.by && h('span', { text: x.by }),
        ]),
        h('h3', { dir: 'auto', text: x.title || '' }),
        x.body && h('p', { class: 'desk-text', dir: 'auto' }, linked(x.body)),
        x.where && h('p', { class: 'muted' }, linked(`Where: ${x.where}`)),
        who && h('button', { type: 'button', class: 'desk-mark', text: isRead ? 'Mark unread' : 'Mark read', onclick: () => markRead([x.id], !isRead) }),
      ]));
    }
    return h('div', { class: 'desk-body' }, kids);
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
  // A tap on a notification while the app is open: go to the tab it names.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      const tab = e.data && e.data.desk;
      if (tab === 'tasks') { $('list-tasks').click(); return; }
      if (!TABS.includes(tab)) return;
      view.tab = tab;
      set('desk.tab', tab);
      if (view.active) { render(); refresh(); } else setActive(true);
    });
  }
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => {
    if (document.hidden) return;
    refresh();
    // The health line also ages by itself: a status nobody renews turns red.
    if (view.active && view.tab === 'dashboard') render();
  }, POLL_MS);

  start();
  apply();

  // Exposed for the test harness only.
  window.__desk = { get desk() { return desk; }, get state() { return state; }, get status() { return status; }, view, render, push };
}
