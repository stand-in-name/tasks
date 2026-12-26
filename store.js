// Storage. One implementation of the read/write/conflict protocol, used by the
// app for both lists; tools/tasks.py speaks the same GitHub Contents API
// against the same files, so there is exactly one storage contract to reason
// about. What differs between the lists is the codec: how a file is read and
// written, and how a change is applied and described.

// ---- part: the app's reading and writing of its files ----
// Goal: what a founder sees is what the data repo holds, whatever a file's size (d-261226-01: "right now i dont see any
//   decisions on updates in my app").
// Principles:
//   1. A file that could not be read is an error, never an empty list. Why: from 24 to 26 Dec 2026 desk.json was over
//      1 MB, GitHub sent it with no content, and both founders saw an empty desk with no error (d-261226-01).
//      Pin: unpinned (start-up's check looks for its own tests; here tests/suite.js, 'a large file GitHub sends ...'
//      and 'a file that can’t be parsed ...')
//   2. A write never lands on a copy it didn't see. Why: two founders and the clerk write the same files.
//      Pin: unpinned (as above; here tests/suite.js, 'a conflicting save reloads ...' and 'a save whose retry fails ...')
// Choices: none (nothing a founder chose)
// Readers: sync.js, app.js, people.js and desk.js of this repo (each list the app shows); dash.js and push.js (the
//   files they read with a codec of their own); tools/tasks.py (the same rules in Python, for tools/people.py too)
// ----

import { deserialize, serialize, emptyState, applyAll, applyMutation } from './logic.js';

export const API = 'https://api.github.com';

// After our own write, GitHub can serve the copy we replaced for a second or
// two. Within this window, a read of a copy we replaced is treated as stale.
// Any other copy is the other person's newer write and shows at once.
export const STALE_WINDOW_MS = 15000;

// btoa() throws on anything outside Latin-1, which would break the moment a
// task is written in Hebrew. Encode UTF-8 bytes first.
export function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function fromBase64(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export class AuthError extends Error {}
export class OfflineError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class GitHubStore {
  constructor({
    owner, repo, path = 'tasks.json', branch = 'main', token, fetchImpl,
    retryDelays = [400, 1000, 2000], now = () => Date.now(), api = API, codec = TASKS_CODEC,
  }) {
    Object.assign(this, { owner, repo, path, branch, token, retryDelays, now, api, codec });
    this.fetch = fetchImpl || ((...a) => fetch(...a));
    this.sha = null;
    this.replaced = new Map(); // sha of a copy we wrote over -> when
  }

  get url() {
    return `${this.api}/repos/${this.owner}/${this.repo}/contents/${this.path}`;
  }

  headers() {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  async _read(url) {
    let res;
    try {
      res = await this.fetch(url, { headers: this.headers(), cache: 'no-store' });
    } catch (e) {
      throw new OfflineError(e.message);
    }
    if (res.status === 401 || res.status === 403) throw new AuthError(`GitHub rejected the token (${res.status})`);
    return res;
  }

  // `known` is the sha of the copy the caller already holds: a large file that
  // has not changed is not downloaded again, and its state comes back null.
  async _get(known = null) {
    const c = this.codec;
    const res = await this._read(`${this.url}?ref=${encodeURIComponent(this.branch)}&t=${this.now()}`);
    if (res.status === 404) return { sha: null, state: c.emptyState() }; // first run: no file yet
    if (!res.ok) throw new Error(`GitHub load failed: ${res.status}`);
    const body = await res.json();
    let content = body.content;
    if (!content && body.size !== 0) {
      // Over 1 MB this address answers 200 with no content (`encoding: none`).
      // The file itself is then read by its sha, so it is the very copy named.
      if (known && body.sha === known) return { sha: body.sha, state: null };
      const blob = await this._read(`${this.api}/repos/${this.owner}/${this.repo}/git/blobs/${body.sha}`);
      if (!blob.ok) throw new Error(`GitHub load failed: ${blob.status}`);
      content = (await blob.json()).content;
      if (!content) throw new Error('GitHub load failed: the file came back with no content');
    }
    const text = fromBase64(content);
    const state = c.deserialize(text);
    // Only a file with nothing in it is an empty list: a save would write the
    // empty list over anything else. A codec whose file is never merged into
    // says `brokenIsEmpty`.
    if (!state && text.trim() && !c.brokenIsEmpty) throw new Error(`GitHub load failed: ${this.path} can't be parsed`);
    return { sha: body.sha, state: state || c.emptyState() };
  }

  async load() {
    const { sha, state } = await this._get();
    this.sha = sha;
    return state;
  }

  // Polls for the other person's changes. Returns the new state, or null when
  // nothing changed or the copy GitHub served predates our own last write.
  async refresh() {
    const { sha, state } = await this._get(this.sha);
    if (sha === this.sha) return null;
    const at = this.replaced.get(sha);
    if (at !== undefined && this.now() - at < STALE_WINDOW_MS) return null;
    this.sha = sha;
    return state;
  }

  // Writes `state`. If the remote moved underneath us (409/422 on a stale sha),
  // reload and replay `mutations` on top of the fresh state instead of
  // clobbering it, then retry. This is why every UI action is a mutation.
  async save(state, mutations = []) {
    const held = this.sha;
    try {
      return await this._save(state, mutations, 0);
    } catch (e) {
      // The reloaded copy goes with this failed save, and the caller never saw
      // it: with its sha, the next save would write over the other's change.
      this.sha = held;
      throw e;
    }
  }

  async _save(state, mutations, attempt) {
    const c = this.codec;
    const payload = {
      message: c.commitMessage(mutations),
      content: toBase64(c.serialize(state)),
      branch: this.branch,
    };
    if (this.sha) payload.sha = this.sha;

    let res;
    try {
      res = await this.fetch(this.url, {
        method: 'PUT',
        headers: { ...this.headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      throw new OfflineError(e.message);
    }

    if (res.status === 401 || res.status === 403) throw new AuthError(`GitHub rejected the token (${res.status})`);

    if ((res.status === 409 || res.status === 422) && attempt < this.retryDelays.length) {
      // The other writer got there first. A read right after their write can
      // still be stale, hence the growing pause before each retry.
      await sleep(this.retryDelays[attempt]);
      const fresh = await this.load();
      const merged = c.applyAll(fresh, mutations);
      return this._save(merged, mutations, attempt + 1);
    }

    if (!res.ok) throw new Error(`GitHub save failed: ${res.status}`);
    const body = await res.json();
    const t = this.now();
    if (payload.sha) this.replaced.set(payload.sha, t);
    for (const [sha, at] of this.replaced) if (t - at >= STALE_WINDOW_MS) this.replaced.delete(sha);
    this.sha = body.content && body.content.sha;
    return c.deserialize(c.serialize(state));
  }
}

const LABELS = {
  add: 'add', delete: 'done', setState: 'mark', setOwner: 'own', move: 'move',
  setText: 'edit', setNote: 'note', restore: 'undo',
};

export function commitMessage(mutations) {
  if (!mutations.length) return 'tasks: sync';
  if (mutations.length === 1) {
    const m = mutations[0];
    const what = m.task ? m.task.text : m.text || m.id;
    const who = m.op === 'setOwner' ? ` → ${m.owner || 'both'}` : '';
    return `tasks: ${LABELS[m.op] || m.op} ${String(what).slice(0, 60)}${who}`;
  }
  return `tasks: ${mutations.length} changes`;
}

export const TASKS_CODEC = { emptyState, serialize, deserialize, applyMutation, applyAll, commitMessage };

// A store backed by localStorage. Used for running the app (and its tests)
// with no network at all.
export class LocalStore {
  constructor({ key = 'tasks.state', storage, codec = TASKS_CODEC } = {}) {
    this.key = key;
    this.codec = codec;
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : new MemoryStorage());
  }
  async load() {
    const raw = this.storage.getItem(this.key);
    return (raw && this.codec.deserialize(raw)) || this.codec.emptyState();
  }
  async refresh() {
    return null;
  }
  async save(state) {
    this.storage.setItem(this.key, this.codec.serialize(state));
    return state;
  }
}

export class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null;
  }
  setItem(k, v) {
    this.map.set(k, String(v));
  }
  removeItem(k) {
    this.map.delete(k);
  }
}
