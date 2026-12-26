// Notifications from the desk to this device.
//
// The app has no server. A phone is told through three files of the data repo:
//   push/key.json   the public half of the notifications key, written by the
//                   repo's clerk (its Action) from a secret only it can read.
//   push/subs.json  where each founder's devices can be reached. Written here.
//   desk-in/…       a note for the clerk: a file put here makes it run.
// The clerk decides what is worth a notification and sends it; this module
// only turns a device on or off. See the data repo's CLAUDE.md.

// part: the app's reading and writing of its files (head in store.js)
import { GitHubStore } from './store.js';

const KEY_PATH = 'push/key.json';
const SUBS_PATH = 'push/subs.json';
const bag = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// --- the files ---------------------------------------------------------------

export function applySub(state, m) {
  const s = { version: 1, subs: {} };
  for (const [who, devs] of Object.entries(bag(bag(state).subs))) s.subs[who] = { ...bag(devs) };
  if (!m || !m.who || !m.device) return s;
  if (m.op === 'sub') {
    s.subs[m.who] = { ...s.subs[m.who], [m.device]: { endpoint: m.sub.endpoint, keys: m.sub.keys, at: m.at, on: m.on || '' } };
  } else if (m.op === 'unsub') {
    const mine = { ...s.subs[m.who] };
    delete mine[m.device];
    s.subs[m.who] = mine;
  }
  return s;
}

const json = {
  deserialize(text) { try { return JSON.parse(text); } catch { return null; } },
  serialize: (s) => JSON.stringify(s, null, 1) + '\n',
};

export const SUBS_CODEC = {
  ...json,
  emptyState: () => ({ version: 1, subs: {} }),
  deserialize(text) { const raw = json.deserialize(text); return raw && typeof raw === 'object' ? applySub(raw, null) : null; },
  applyMutation: applySub,
  applyAll: (s, ms) => ms.reduce(applySub, s),
  commitMessage(ms) {
    const m = ms[ms.length - 1] || {};
    return m.op === 'unsub' ? `desk: a device of ${m.who} no longer takes notifications` : `desk: a device of ${m.who || 'someone'} takes notifications`;
  },
};

// A file read or written whole: the key, and notes for the clerk.
const WHOLE = {
  ...json,
  emptyState: () => null,
  brokenIsEmpty: true, // a broken key is asked for again, a broken note is written over
  applyMutation: (s) => s,
  applyAll: (s) => s,
  commitMessage: (ms) => (ms[0] && ms[0].message) || 'desk: a note for the clerk',
};

// --- small things ------------------------------------------------------------

export function keyBytes(b64url) {
  const b64 = String(b64url).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function deviceName(ua) {
  const s = String(ua || '');
  if (/iPhone/.test(s)) return 'iPhone';
  if (/iPad/.test(s)) return 'iPad';
  if (/Android/.test(s)) return 'Android phone';
  if (/Windows/.test(s)) return 'Windows computer';
  if (/Macintosh|Mac OS X/.test(s)) return 'Mac';
  return 'a browser';
}

// 'ok', 'install' (an iPhone that has not put the app on its Home Screen) or 'none'.
export function support(win = window) {
  const nav = win.navigator;
  const able = 'serviceWorker' in nav && 'PushManager' in win && 'Notification' in win;
  if (able) return 'ok';
  const apple = /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
  return apple && nav.standalone !== true ? 'install' : 'none';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- turning a device on and off -------------------------------------------------

// `config()` gives { owner, repo, token, api }, `me()` the founder's id.
export function createPush({ config, me, storage, onChange = () => {}, win = window }) {
  const get = (k) => { try { return storage.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { if (v == null) storage.removeItem(k); else storage.setItem(k, v); } catch { /* blocked */ } };
  const num = (k, d) => { const n = +get(k); return n > 0 ? n : d; };

  const view = { phase: 'idle', note: '', error: '' };
  const say = (patch) => { Object.assign(view, patch); onChange(); };

  function device() {
    let id = get('desk.device');
    if (!id) {
      const b = new Uint8Array(5);
      win.crypto.getRandomValues(b);
      id = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
      set('desk.device', id);
    }
    return id;
  }
  const remembered = () => { try { return JSON.parse(get('desk.push') || 'null'); } catch { return null; } };
  const store = (path, codec) => new GitHubStore({ ...config(), path, codec });

  async function readKey() {
    const k = await store(KEY_PATH, WHOLE).load();
    return k && typeof k.publicKey === 'string' ? k.publicKey : null;
  }

  async function saveSubs(mutations) {
    const s = store(SUBS_PATH, SUBS_CODEC);
    const state = await s.load();
    await s.save(SUBS_CODEC.applyAll(state, mutations), mutations);
  }

  // A note in the clerk's inbox. Writing it is what makes the clerk run.
  async function note(name, body, message) {
    const s = store(`desk-in/${name}.json`, WHOLE);
    await s.load(); // a note of the same name may still be waiting: write over it
    await s.save(body, [{ message }]);
  }

  async function subscribe(who, key) {
    const reg = await win.navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    const mem = remembered();
    if (sub && !(mem && mem.endpoint === sub.endpoint && mem.key === key)) {
      // Made with another key, or not known to us: start clean.
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    const j = sub.toJSON();
    const changes = [];
    if (mem && mem.who && mem.who !== who) changes.push({ op: 'unsub', who: mem.who, device: device() });
    changes.push({ op: 'sub', who, device: device(), sub: { endpoint: j.endpoint, keys: j.keys }, at: new Date().toISOString(), on: deviceName(win.navigator.userAgent) });
    await saveSubs(changes);
    set('desk.push', JSON.stringify({ who, endpoint: j.endpoint, key }));
  }

  const failed = (e) => say({ phase: 'idle', note: '', error: e && e.name === 'NotAllowedError' ? 'This device refused. Allow notifications for this app in its settings, then try again.' : `That didn’t work: ${(e && e.message) || e}. Try again in a moment.` });

  return {
    view,
    device,
    support: () => support(win),
    // 'none' | 'install' | 'blocked' | 'on' | 'off'
    status() {
      const s = support(win);
      if (s !== 'ok') return s;
      if (win.Notification.permission === 'denied') return 'blocked';
      const mem = remembered();
      return mem && mem.who === me() && win.Notification.permission === 'granted' ? 'on' : 'off';
    },

    async turnOn() {
      const who = me();
      if (!who || view.phase !== 'idle') return;
      say({ phase: 'asking', note: '', error: '' });
      try {
        // First thing after the tap: an iPhone only asks while the tap is fresh.
        const perm = await win.Notification.requestPermission();
        if (perm !== 'granted') {
          say({ phase: 'idle', error: perm === 'denied' ? 'Notifications are blocked for this app on this device. Allow them in its settings, then try again.' : '' });
          return;
        }
        let key = await readKey();
        if (!key) {
          // No key file yet. If Gur has saved the key, a run of the clerk writes it.
          say({ phase: 'waiting', note: 'Looking for the notifications key. This can take two minutes.' });
          await note(`wake-${who}-${device()}`, { op: 'wake' }, `desk: ${who} asks for the notifications key`);
          const until = Date.now() + num('desk.pushWait', 150000);
          while (!key && Date.now() < until) {
            await sleep(num('desk.pushPoll', 10000));
            key = await readKey().catch(() => null);
          }
          if (!key) {
            say({ phase: 'idle', note: '', error: 'The notifications key isn’t set up yet. That is one step for Gur; it is on his desk. Try again after it.' });
            return;
          }
        }
        say({ phase: 'saving', note: 'Turning on…' });
        await subscribe(who, key);
        await note(`hello-${who}-${device()}`, { op: 'hello', who, device: device() }, `desk: ${who} turned notifications on`);
        say({ phase: 'idle', note: 'A test notification should reach this device within a minute.', error: '' });
      } catch (e) {
        failed(e);
      }
    },

    async test() {
      const who = me();
      if (!who || view.phase !== 'idle') return;
      say({ phase: 'saving', note: 'Asking for a test…', error: '' });
      try {
        await note(`hello-${who}-${device()}`, { op: 'hello', who, device: device() }, `desk: ${who} asks for a test notification`);
        say({ phase: 'idle', note: 'A test notification should reach this device within a minute.' });
      } catch (e) {
        failed(e);
      }
    },

    async turnOff() {
      const mem = remembered();
      if (!mem || view.phase !== 'idle') return;
      say({ phase: 'saving', note: 'Turning off…', error: '' });
      try {
        const reg = await win.navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) await sub.unsubscribe();
        await saveSubs([{ op: 'unsub', who: mem.who, device: device() }]);
        set('desk.push', null);
        say({ phase: 'idle', note: '' });
      } catch (e) {
        failed(e);
      }
    },

    // On opening the app: a device that was on stays on. Browsers replace a
    // device's address now and then, and the key can be replaced; either way
    // this device signs up again by itself. It never asks for permission.
    async check() {
      const mem = remembered();
      const who = me();
      if (!mem || mem.who !== who || support(win) !== 'ok' || win.Notification.permission !== 'granted' || view.phase !== 'idle') return false;
      try {
        const reg = await win.navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        const key = await readKey();
        if (!key || (sub && sub.endpoint === mem.endpoint && key === mem.key)) return false;
        await subscribe(who, key);
        onChange();
        return true;
      } catch {
        return false; // offline or refused: the next opening tries again
      }
    },
  };
}
