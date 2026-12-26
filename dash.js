// The Org page: in one look, is the organization working, how it scores on
// its three measures, what it is doing now and where it is heading.
// It reads one file of the data repo, status.json, which the organization's
// pass copies there on every pass (the app's token reaches nothing else):
//   { copied: { at, by },
//     plain:  { bets: { <id>: { name, predicts, interim } }, goals: { <id>: "its intent" } },
//     status: { fresh, state, waits, path, bets, replans, loss, way, now, trends, waste } }
// `status` is the organization's own status file as it stands; `plain` holds
// the words behind the ids in it. Nothing is ever written from here.

import { pageOf } from './logic.js';
import { graphsModel, offOf, renderGraphs } from './graphs.js';
import { renderWaste, wasteModel } from './waste.js';

const bag = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);

// part: the app's reading and writing of its files (head in store.js)
export const STATUS_PATH = 'status.json';

export const STATUS_CODEC = {
  emptyState: () => ({ copied: null, pass: null, plain: { bets: {}, goals: {}, alarm: null }, status: null }),
  deserialize(text) {
    try {
      const raw = JSON.parse(text);
      if (!raw || typeof raw !== 'object') return null;
      const plain = bag(raw.plain);
      return {
        copied: raw.copied && typeof raw.copied === 'object' ? raw.copied : null,
        pass: raw.pass && typeof raw.pass === 'object' && !Array.isArray(raw.pass) ? raw.pass : null,
        plain: { bets: bag(plain.bets), goals: bag(plain.goals), alarm: plain.alarm && typeof plain.alarm === 'object' ? plain.alarm : null },
        status: raw.status && typeof raw.status === 'object' && !Array.isArray(raw.status) ? raw.status : null,
      };
    } catch {
      return null;
    }
  },
  brokenIsEmpty: true, // a status that can't be parsed is no status, and the Org page says so
  serialize: (s) => JSON.stringify(s) + '\n', // only ever for this device's own copy
  // Read-only here: nothing is ever applied or saved.
  applyMutation: (s) => s,
  applyAll: (s) => s,
  commitMessage: () => 'status: sync',
};

// --- time ----------------------------------------------------------------------
// The organization writes its times as the clock in Israel reads them, with no
// offset ("2026-12-09T14:34"). A phone may be anywhere, so they are placed in
// real time here, and shown as written.

const IL = 'Asia/Jerusalem';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HOUR = 3600e3;
const DAY = 24 * HOUR;
// Two drivers each start a pass at least once an hour, so a status over 75 minutes old means no pass finished
// in two turns (Gal's ding d-261212-11: the card stayed green an hour while every pass froze).
const STALE_MIN = 75;
const STUCK_MIN = 15; // a pass holds its turn at most this long (the router's LOCK_HOLD_MIN)
const LATE_MIN = 45; // a pass is due about every half hour: past this with none running, the card is amber
const OLD_MIN = 20; // past this, "Doing now" says what time it describes
const SLOW_H = 2; // a run still going after this long
const MIN = 60e3;

let ilFormat = null;
function ilParts(ms) {
  ilFormat = ilFormat || new Intl.DateTimeFormat('en-GB', {
    timeZone: IL, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const p = {};
  for (const x of ilFormat.formatToParts(new Date(ms))) p[x.type] = x.value;
  return p;
}
const ilOffset = (ms) => {
  const p = ilParts(ms);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60000) * 60000;
};
const ilDay = (ms) => {
  const p = ilParts(ms);
  return `${p.year}-${p.month}-${p.day}`;
};

const STAMP = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/;

// Israel wall-clock text -> milliseconds; NaN when it isn't a time.
export function israelMs(s) {
  const m = STAMP.exec(String(s || ''));
  if (!m) return NaN;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  return wall - ilOffset(wall - ilOffset(wall));
}

// "14:34" today, "yesterday 19:32", "8 Dec 19:32", "5 Jan 2027" for a date alone.
export function when(s, now) {
  const m = STAMP.exec(String(s || ''));
  if (!m) return '';
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const hm = m[4] ? `${m[4]}:${m[5]}` : '';
  const today = ilDay(now);
  if (hm && day === today) return hm;
  if (hm && day === ilDay(now - DAY)) return `yesterday ${hm}`;
  const year = m[1] !== today.slice(0, 4) ? ` ${m[1]}` : '';
  return `${+m[3]} ${MONTHS[+m[2] - 1]}${year}${hm ? ` ${hm}` : ''}`;
}

export function span(minutes) {
  const n = Math.max(0, Math.round(+minutes || 0));
  if (n < 60) return `${n} minute${n === 1 ? '' : 's'}`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? `${h} h ${m} min` : `${h} hour${h === 1 ? '' : 's'}`;
}

const many = (n, one, more) => `${n} ${n === 1 ? one : more || `${one}s`}`;
const cutAt = (s, n) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`);
const cap = (s) => { const t = String(s || '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; };
const nameOf = (id) => cap(id);

// --- the search for a venture ----------------------------------------------------
// The organization may wait for a founder on its main goal, but never unseen (Gal,
// 19 Dec 2026, g-261219-gal-08): what waits, for whom, since when, what is prepared,
// and what goes on meanwhile. `state.health.main_goal` and `waits.<founder>.main_goal`
// are the organization's own count; nothing is worked out again here.
function searchOf(st, plain, now, who) {
  const m = bag(bag(bag(st.state).health).main_goal);
  if (!m.built) return null; // an older status, or a count that failed: say nothing rather than "all is well"
  const waits = [];
  for (const [f, w] of Object.entries(bag(st.waits))) {
    for (const x of arr(bag(w).main_goal)) {
      if (!x || !x.goal) continue;
      const words = (v) => (v && !/^(none|-)$/i.test(String(v).trim()) ? String(v).trim() : '');
      const parts = words(x.prepared).split(/[,;]?\s+/).filter(Boolean);
      const pages = parts.map(pageOf).filter(Boolean);
      waits.push({
        mine: f === who,
        name: nameOf(f),
        text: cap(plain.goals[x.goal]) || `Goal ${x.goal}`,
        since: when(x.since, now),
        where: String(x.waits_on || '').startsWith('card:') ? 'Decide' : 'To do',
        pages, // each path or address in it opens
        prepared: pages.length === parts.length ? '' : words(x.prepared), // and what else it says is shown whole
        meanwhile: words(x.next_without_him),
      });
    }
  }
  waits.sort((a, b) => b.mine - a.mine);
  const since = when(m.last_step, now);
  const asked = [...new Set(waits.map((w) => (w.mine ? 'you' : w.name)))].join(' and ');
  return {
    still: !!m.idle,
    asked,
    // `idle_hours` leaves out hours a founder held, so what is said here is the time of the last step itself.
    line: m.excused && asked ? `Every open part of the search waits on ${asked}.`
      : m.idle && since ? `Nothing has started on the search since ${since}.`
        : since ? `Last piece of work on the search: ${since}.` : 'No work on the search has started yet.',
    waits,
  };
}

// --- the weeks to the commitment ---------------------------------------------------
// The top of the last page of weeks whose check passed, in its own words, and the
// page itself behind it (both founders, 13 Dec 2026, L-261213-wayh and -wayg: "seen
// as one weekly update and on the Org page"). Each Sunday morning brings a new one, so
// from Sunday noon a page from before that day says so: its "this week" is another
// week. After the commitment's day the section goes.
const WAY_END = '2027-01-31';
function lastSunday(now) { // the start of the last Sunday whose noon has passed, in Israel
  for (let i = 0; i < 9; i += 1) {
    const d = ilDay(now - i * DAY);
    if (new Date(`${d}T00:00Z`).getUTCDay() === 0 && now >= israelMs(`${d}T12:00`)) return israelMs(d);
  }
  return NaN;
}
function weeksOf(st, now) {
  const w = bag(st.way);
  const text = typeof w.in_short === 'string' ? w.in_short.trim() : '';
  if (w.built !== true || !text || ilDay(now) > WAY_END) return null; // no checked page yet, or an older status
  const at = String(w.at || '').trim().replace(' ', 'T');
  const lines = [];
  for (const block of text.split(/\n\s*\n/)) {
    let open = false; // a line break inside a paragraph is only the file's, but each founder's line is his own
    for (const raw of block.split('\n')) {
      const point = /^\s*[-*]\s+/.exec(raw);
      const line = (point ? raw.slice(point[0].length) : raw).trim();
      if (!line) continue;
      if (open && !point && !/^\**(This week, )?(Gur|Gal)\b[^.]{0,20}:/.test(line)) lines[lines.length - 1].text += ` ${line}`;
      else lines.push({ point: !!point, text: line });
      open = true;
    }
  }
  return {
    at: when(at, now),
    old: israelMs(at) < lastSunday(now),
    page: pageOf(w.page),
    lines: lines.map((l) => ({
      point: l.point,
      // **bold** as bold, `code` as its words; anything else stays text
      parts: l.text.replace(/`/g, '').split(/\*\*(.+?)\*\*/).map((t, i) => ({ bold: i % 2 === 1, text: t })).filter((x) => x.text),
    })),
  };
}

// --- what the tab says -----------------------------------------------------------
// Pure, so the tests can check every state without a browser clock.

const ROLES = {
  worker: ['A worker', ''],
  checker: ['A checker', 'judging a result it did not write'],
  strategist: ['The strategist', 'planning the stage and its bets'],
  'fixing-a-fault': ['The update loop', 'changing a method after a fault'],
  'writing-methods': ['A method writer', 'writing or changing a method'],
  'test-arm': ['A blind test', 'running a method on a case'],
  'test-judge': ['A blind judge', 'judging two runs of a test'],
  messenger: ['The messenger', 'writing what reaches you in the app'],
  librarian: ['The librarian', 'tidying one home of the record'],
  'source-reader': ['The source reader', 'reading your sources'],
  'roadmap-review': ['The roadmap review', 'checking the stages and their dates'],
  member: ['A member', 'filing what a founder said'],
  reader: ['A reader', 'judging a change of plan'],
  researcher: ['The researcher', 'looking something up on the web'],
};

// The pass: the router marks each one's start and end in the copy (status.json `pass`). A pass started and not
// ended is running, or, past STUCK_MIN, froze. Pure, for the tests.
export function passOf(file, now) {
  const p = bag(file.pass);
  const start = israelMs(p.started);
  if (Number.isNaN(start)) return { state: 'unknown' };
  const end = israelMs(p.ended);
  if (Number.isNaN(end) || end < start) {
    return { state: now - start >= STUCK_MIN * MIN ? 'stuck' : 'running', started: p.started };
  }
  return { state: p.finished === false ? 'stopped' : 'finished', started: p.started, ended: p.ended };
}

function health(file, now) {
  const st = bag(file.status);
  const fresh = bag(st.fresh);
  const state = bag(st.state);
  const hl = bag(state.health);
  const live = arr(state.live);
  const ready = arr(hl.ready_waiting);
  const refused = arr(hl.refused_rows);
  const built = israelMs(fresh.built_at);
  const ps = passOf(file, now);
  const off = offOf(file);
  const facts = [];
  const out = (level, word, line) => ({ level, word, line, facts });

  if (!file.status) {
    return out('grey', 'No status yet',
      'The organization’s status hasn’t reached the app. It comes with the next check the organization finishes.');
  }
  if (ps.state === 'running') facts.push(['Checking now', `since ${when(ps.started, now)}`]);
  if (fresh.built_at) facts.push(['Last updated', when(fresh.built_at, now)]);
  if (hl.last_start) facts.push(['Last work started', when(hl.last_start, now)]);
  const asOf = !Number.isNaN(built) && now - built >= OLD_MIN * MIN ? ` (as of ${when(fresh.built_at, now)})` : '';
  facts.push([`Running${asOf}`, live.length ? many(live.length, 'piece') + ' of work' : 'nothing']);
  facts.push(['Ready and waiting', ready.length ? many(ready.length, 'goal') : 'nothing']);
  if (refused.length) {
    facts.push(['Work lists refused', `${refused.length}. ${refused.map((r) => cap(bag(r).why || 'no reason kept')).join('. ')}`]);
  }
  const pa = bag(bag(file.plain).alarm);
  if (pa.title) {
    facts.push(['Last alarm', `${when(pa.at, now)}. ${pa.title}.`]);
  } else if (state.alarm) {
    const parts = String(state.alarm).split(' | ');
    facts.push(['Last alarm', parts.length >= 3 ? when(parts[0], now) : 'one, with no time kept']);
  }
  if (fresh.next_pass) facts.push(['Next check by', when(fresh.next_pass, now)]);
  const by = bag(file.copied).by;
  if (by && by !== 'the pass') facts.push(['Copied here by', `${by}, not by the organization`]);

  // Off because a founder said so, not because something failed (Gur, 23 Dec 2026, g-261223-gur-04).
  if (off) {
    facts.unshift(['Off since', when(off.since, now)]);
    return out('grey', 'Off', `The organization has been off since ${when(off.since, now)}. ${off.why}`.trim());
  }
  const running = String(state.running || '');
  if (running.startsWith('stopped')) {
    const m = /^stopped by (\S+) at (\S+)/.exec(running);
    return out('red', 'Stopped', m
      ? `Stopped by ${nameOf(m[1])} at ${when(m[2], now)}. Nothing new starts until a founder says go on.`
      : 'Stopped. Nothing new starts until a founder says go on.');
  }
  if (ps.state === 'stuck') {
    return out('red', 'Stuck', `A check of the organization started at ${when(ps.started, now)} and never finished. ` +
      `Nothing new starts until one does. The last finished check was at ${when(fresh.built_at, now) || 'a time not kept'}.`);
  }
  if (ps.state === 'running' && !Number.isNaN(built) && now - built >= STALE_MIN * MIN) {
    return out('amber', 'Catching up', `A check started at ${when(ps.started, now)}. None had finished since ${when(fresh.built_at, now)}.`);
  }
  if (Number.isNaN(built) || now - built >= STALE_MIN * MIN) {
    return out('red', 'No news', Number.isNaN(built)
      ? 'The status carries no time, so there is no telling how old it is.'
      : `No check has finished since ${when(fresh.built_at, now)}. ` + (ps.state === 'stopped' || ps.state === 'running'
        ? 'Checks are starting but not finishing.'
        : 'Nothing seems to be starting them, so the scheduled driver may have stopped.'));
  }
  if (fresh.by && fresh.by !== 'safe-app') {
    return out('red', 'Not from the safe', `This status was written by “${fresh.by}”, not by the organization’s own code. Don’t rely on it.`);
  }
  if (ps.state === 'stopped') {
    return out('amber', 'Check failed', `The last check, at ${when(ps.started, now)}, stopped before it finished. ` +
      `What follows is from ${when(fresh.built_at, now)}.`);
  }
  if (ps.state !== 'running' && now - built >= LATE_MIN * MIN) {
    return out('amber', 'Late', `No check has finished since ${when(fresh.built_at, now)}, and one is due about every half hour.`);
  }
  if (hl.stalled) {
    return out('red', 'Stalled',
      `No work has started since ${when(hl.since || hl.last_start, now) || 'the last check'}, though ${many(ready.length, 'goal is', 'goals are')} ready.`);
  }
  const oldest = Math.min(...live.map((r) => israelMs(bag(r).since)).filter((t) => !Number.isNaN(t)));
  if (live.length && now - oldest >= SLOW_H * HOUR) {
    return out('amber', 'Slow', `One piece of work has been running for ${span((now - oldest) / 60000)}. Work normally ends well within two hours.`);
  }
  if ((+hl.idle_passes || 0) >= 1 && ready.length) {
    return out('amber', 'Slow', `The last check started nothing, though ${many(ready.length, 'goal is', 'goals are')} ready.`);
  }
  if (ps.state === 'running') {
    return out('green', 'Working', `The organization is checking its work now, since ${when(ps.started, now)}.` +
      (live.length ? ` ${live.length === 1 ? 'One piece of work was' : `${live.length} pieces of work were`} running at ${when(fresh.built_at, now)}.` : ''));
  }
  if (live.length) {
    const newest = live.map((r) => String(bag(r).since || '')).sort().pop();
    return out('green', 'Working', `${live.length === 1 ? 'One piece of work is running' : `${live.length} pieces of work are running side by side`}, the newest since ${when(newest, now)}.`);
  }
  return out('green', 'Working', hl.last_start
    ? `Nothing is running right now. The last work started at ${when(hl.last_start, now)}.`
    : 'Nothing is running right now.');
}

function stageOf(st, now) {
  const s = arr(bag(st.path).stages)[0];
  if (!s) return null;
  const ms = arr(s.milestones).filter((m) => m && m.date);
  const end = israelMs(s.due);
  const id = /^b-(\d\d)(\d\d)(\d\d)-/.exec(String(s.id || ''));
  let start = id ? israelMs(`20${id[1]}-${id[2]}-${id[3]}`) : NaN;
  if (Number.isNaN(start)) start = Math.min(now, ...ms.map((m) => israelMs(m.date)).filter((t) => !Number.isNaN(t)));
  const total = end - start;
  const pct = (t) => (total > 0 ? Math.max(0, Math.min(100, ((t - start) / total) * 100)) : 0);
  const today = ilDay(now);
  let nextSeen = false;
  const milestones = ms.map((m) => {
    const done = !!m.done;
    const next = !done && !nextSeen;
    if (next) nextSeen = true;
    return { pct: pct(israelMs(m.date)), date: when(m.date, now), what: String(m.what || m.id || ''), done, next, late: !done && String(m.date) < today };
  });
  const days = total > 0 ? Math.round(total / DAY) : 0;
  return {
    name: String(s.name || 'The stage'),
    forWhat: String(s.for || ''),
    doneWhen: String(s.done_when || ''),
    from: Number.isNaN(start) ? '' : when(ilDay(start), now),
    due: when(s.due, now),
    todayPct: pct(now),
    dayLine: days && now >= start ? (now > end ? 'Past its date' : `Day ${Math.min(days, Math.floor((now - start) / DAY) + 1)} of ${days}`) : '',
    milestones,
  };
}

function betsOf(st, plain, now) {
  const today = ilDay(now);
  return arr(bag(st.bets).open).filter((b) => b && b.kind === 'direction').map((b) => {
    const words = bag(plain.bets[b.id]);
    const results = arr(b.results).length;
    const chips = [{ text: results ? `${many(results, 'result')} in` : 'No result yet', tone: results ? 'good' : '' }];
    if (b.interim_due) {
      const late = !results && String(b.interim_due) < today;
      chips.push({ text: `${late ? 'First check was due' : 'First check'} ${when(b.interim_due, now)}`, tone: late ? 'late' : '' });
    }
    if (b.due) chips.push({ text: `Settles by ${when(b.due, now)}`, tone: String(b.due) < today ? 'late' : '' });
    return { id: b.id, name: String(words.name || words.predicts || b.predicts || b.id), predicts: String(words.predicts || ''), chips };
  });
}

// The loss: up to four scores, never summed, each from 0 (good) to 1 (bad) over
// the last days, computed in the safe from measures no agent sees. Only the
// scores and their targets come here; never what is measured behind them.
const PILLARS = [['right_thing', 'The right thing'], ['right_thing_effort', 'Our effort goes there'], ['right_way', 'Done well'], ['with_them', 'Your taste']];
function lossOf(st, now) {
  const loss = bag(st.loss);
  const p = bag(loss.pillars);
  const out = [];
  for (const [key, label] of PILLARS) {
    const x = bag(p[key]);
    if (!('score' in x) && !('days' in x)) continue;
    const score = Number.isFinite(+x.score) && x.score !== null ? Math.max(0, Math.min(1, +x.score)) : null;
    const target = Number.isFinite(+x.target) && x.target !== null ? +x.target : null;
    const days = arr(x.days).slice(-7).map((d) => ({ day: when(bag(d).day, now), score: bag(d).score == null ? null : Math.max(0, Math.min(1, +bag(d).score)) }));
    const short = score != null && target != null && score > target;
    const word = score == null ? 'No score yet' : short ? 'Short of its target' : 'On target';
    out.push({ key, label: String(x.label || label), score, target, short, worse: !!x.worse_past_band, word, days, noData: x.data && x.data !== 'ok' });
  }
  const view = typeof loss.founders_view === 'string' && /^https:\/\//.test(loss.founders_view) ? loss.founders_view : '';
  return { pillars: out, asOf: when(loss.as_of, now), window: +loss.window_days || 0, view };
}

// Work against overhead (Gal's ask g-261212-gal-01; goal g-261212-k-02): for
// today and yesterday, the share of the organization's steps on actual work and
// on itself, with the overhead's parts. An estimate by steps, never tokens; the
// rules of what counts as which are in one page a founder can correct.
const RULES_URL = 'https://github.com/stand-in-name/start-up/blob/main/engine/work-or-overhead.md';
const pctOf = (n, of) => `${Math.min(100, Math.max(0, Math.round((100 * (+n || 0)) / of)))}%`;
function efficiencyOf(state, now) {
  if (!('efficiency' in state)) return { line: 'Work against overhead: not counted yet.', days: [] };
  const ef = state.efficiency;
  if (!ef || typeof ef !== 'object' || 'error' in ef) {
    return { line: `Work against overhead: not counted this pass${ef && ef.error ? ` (${String(ef.error).slice(0, 80)})` : ''}.`, days: [] };
  }
  const named = arr(ef.overhead_is).filter((c) => typeof c === 'string' && c !== 'work');
  const parts = named.length ? named : ['self-repair', 'checking', 'messaging', 'rewriting'];
  const days = [];
  for (const [key, label] of [['today', 'Today'], ['yesterday', 'Yesterday']]) {
    const d = bag(ef[key]);
    const by = bag(d.by_class);
    const steps = +d.steps || 0;
    if (!steps) { days.push({ key, label, text: 'no steps counted', unclassed: 0 }); continue; }
    const over = parts.reduce((n, c) => n + (+bag(by[c]).steps || 0), 0);
    days.push({
      key, label,
      text: `Work ${pctOf(bag(by.work).steps, steps)}, overhead ${pctOf(over, steps)} (${parts.map((c) => `${c} ${pctOf(bag(by[c]).steps, steps)}`).join(', ')})`,
      on: d.day ? when(d.day, now) : '',
      sub: `${many(steps, 'step')} in ${many(+d.runs || 0, 'run')}${d.day ? `, ${when(d.day, now)}` : ''}`,
      unclassed: +d.unclassed || 0,
    });
  }
  return { line: '', days };
}

export function dashModel(file, { now = Date.now(), who = '', others = [] } = {}) {
  const f = file || STATUS_CODEC.emptyState();
  const st = bag(f.status);
  const plain = { bets: bag(bag(f.plain).bets), goals: bag(bag(f.plain).goals) };
  const state = bag(st.state);
  const goalText = (id) => cap(plain.goals[id] || '');

  // Runs of one kind on the same thing show as one line with a count.
  const live = [];
  for (const r of arr(state.live)) {
    if (!r) continue;
    const [role, does] = ROLES[r.task] || [cap(r.task) || 'A run', ''];
    const onGoal = r.goal && r.goal !== '-';
    const text = (onGoal && goalText(r.goal)) || cap(does) || (onGoal ? `On goal ${r.goal}` : '');
    const same = live.find((x) => x.role === role && x.text === text);
    if (same) {
      same.count += 1;
      if (String(r.since || '') < same.at) { same.at = String(r.since); same.since = when(r.since, now); }
    } else {
      live.push({ role, text, count: 1, at: String(r.since || ''), since: when(r.since, now) });
    }
  }
  const ready = arr(bag(state.health).ready_waiting);
  const next = ready.slice(0, 3).map((id) => ({ text: goalText(id) || `Goal ${id}` }));

  const workings = [];
  const cc = bag(state.checker_catch);
  if ('of' in cc) workings.push(['Checkers on planted faults', `caught ${+cc.caught || 0} of ${+cc.of || 0}, ${cc.counts ? 'counted' : 'too few to count yet'}`]);
  for (const [acct, w] of Object.entries(bag(state.week))) {
    if (w && w.room != null) workings.push([`Room left this week, on ${nameOf(acct)}’s account`, `${w.room}%`]);
  }
  for (const b of arr(bag(st.bets).open)) {
    if (!b) continue;
    const name = bag(plain.bets[b.id]).name;
    workings.push([`Bet ${b.id}`, `${name ? `${name} ` : ''}odds ${b.odds || '?'}%, stake ${b.stake || '?'}, ${b.rung || '?'}, due ${when(b.due, now) || '?'}`]);
  }

  // The goals being worked, the venture's first, and the founders' complaints not mended within 6 hours (Gal,
  // L-261213-gfx5: shown with their age, no ring), both as the pass counted them.
  const nowBlock = bag(st.now);
  const working = arr(nowBlock.goals).filter(Boolean).map((g) => ({
    text: cutAt(cap(plain.goals[g.goal]) || (/^\(no title\)$/.test(g.title || '') ? '' : cap(g.title)), 110), venture: g.track === 'venture',
  })).filter((g) => g.text); // one with no words of its own is counted with the agents below
  const late = arr(bag(state.dings_waiting).dings).filter((d) => d && d.late).map((d) => ({
    who: d.founder === who ? 'You' : nameOf(d.founder), at: when(d.at, now), text: cutAt(cap(d.title), 160), waits: cutAt(cap(d.holder), 160),
  }));

  const off = offOf(f);
  const wall = now + ilOffset(now);
  // A number that doesn't read takes the graphs away and says so, never the page: Decide and Updates build this model too.
  let graphs = null;
  let graphsError = bag(st.trends).error ? 'The last check could not count the graphs’ numbers.' : '';
  try {
    graphs = graphsModel(st.trends, { nowWall: wall, off, builtAt: bag(st.fresh).built_at });
  } catch {
    graphsError = 'The graphs’ numbers can’t be read right now.';
  }
  let waste = null;
  try { waste = wasteModel(st.waste, off); } catch { /* the rest of the page stands */ }
  const hl = health(f, now);
  if (graphs && (off || hl.level === 'green' || hl.level === 'amber')) hl.more = graphs.sentence;
  if (graphs && graphs.grown && hl.level === 'green') hl.level = 'amber'; // never a ring (Gur, 19 Dec)

  const place = bag(state.done_in_his_place);
  return {
    none: !f.status,
    health: hl,
    off,
    graphs,
    graphsError,
    graphsAt: graphs && graphs.stale ? when(graphs.at, now) : '',
    waste,
    wasteAt: waste && waste.at ? when(waste.at, now) : '',
    queueNow: bag(nowBlock.faults),
    working,
    late,
    asOf: (() => { const b = israelMs(bag(st.fresh).built_at); return !Number.isNaN(b) && now - b >= OLD_MIN * MIN ? when(bag(st.fresh).built_at, now) : ''; })(),
    loss: lossOf(st, now),
    search: f.status ? searchOf(st, plain, now, who) : null,
    weeks: weeksOf(st, now),
    stage: f.status ? stageOf(st, now) : null,
    bets: betsOf(st, plain, now),
    live,
    next,
    nextMore: Math.max(0, ready.length - next.length),
    done: { count: +place.count || 0, last: place.last ? String(place.last) : '' },
    replans: arr(bag(st.replans).entries).map((e) => ({ at: when(e.at, now), cause: String(e.cause || '') })),
    others: arr(others),
    workings,
    efficiency: efficiencyOf(state, now),
  };
}

// --- drawing it ------------------------------------------------------------------
// `h` is the Desk's own DOM helper: text only ever goes in as text.

const ICON = { red: '▲', amber: '◆', green: '●', grey: '○' };

export function renderDash(h, m) {
  const kids = [];
  const band = (title, side) => h('div', { class: 'desk-band w0' }, [h('h2', { text: title }), side ? h('span', { class: 'muted', text: side }) : null]);

  // 1. Is it working?
  const hl = m.health;
  kids.push(h('details', { class: `dash-health ${hl.level}`, 'data-level': hl.level }, [
    h('summary', {}, [
      h('span', { class: 'dash-word' }, [h('span', { class: 'dash-icon', 'aria-hidden': 'true', text: ICON[hl.level] }), ' ', hl.word]),
      h('span', { class: 'dash-line-text', dir: 'auto', text: hl.line }),
      hl.more ? h('span', { class: 'dash-more', text: hl.more }) : null,
      hl.facts.length ? h('span', { class: 'dash-why', text: 'Details' }) : null,
    ]),
    hl.facts.length ? h('dl', { class: 'desk-facts' }, hl.facts.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { dir: 'auto', text: v })])) : null,
  ]));

  if (m.none) return h('div', { class: 'desk-body dash' }, kids);

  // Its work against its overhead, an estimate (g-261212-k-02): a tap under the venture's graph, or a box of its own
  // where no graph is drawn yet.
  const ef = m.efficiency;
  const efBox = ef.days.length
    ? ef.days.map((d) => h('p', { class: 'dash-ef', 'data-day': d.key }, [
      h('b', { text: `${m.off ? cap(d.on || d.label) : d.label}: ` }), d.text,
      d.sub ? h('span', { class: 'muted', text: ` · ${d.sub}` }) : null,
      d.unclassed ? h('span', { class: 'muted', text: ` · ${d.unclassed} unclassed` }) : null,
    ]))
    : [h('p', { class: 'dash-ef', text: ef.line })];
  efBox.push(h('p', { class: 'dash-sub' }, [
    'An estimate: steps, not tokens. ',
    h('a', { href: RULES_URL, target: '_blank', rel: 'noopener noreferrer', id: 'dash-ef-rules', text: 'What counts as which' }),
  ]));

  // 1b. Its health over the last days (Gur, 23 Dec 2026, L-261223-hg01).
  let drawn = null;
  if (m.graphs) {
    try {
      drawn = renderGraphs(h, m.graphs, {
        queueNow: m.queueNow,
        under: { venture: [h('div', { id: 'dash-efficiency' }, [h('p', { class: 'dash-sub' }, [h('b', { text: 'Work against overhead' })]), ...efBox])] },
      });
    } catch { /* said below; the rest of the page stands */ }
  }
  if (drawn || m.graphs || m.graphsError) {
    const problem = m.graphsError || (drawn ? '' : 'The graphs can’t be drawn right now.');
    kids.push(band('Its health, over 7 days', m.graphsAt ? `as of ${m.graphsAt}` : ''),
      problem ? h('p', { class: 'dash-sub', id: 'dash-graphs-problem', text: problem }) : null, drawn);
  }

  // 1c. Its use since it was switched on (Gur, 23 Dec 2026, L-261223-ld34).
  if (m.waste) kids.push(band('Since it was switched on', m.wasteAt ? `as of ${m.wasteAt}` : ''), renderWaste(h, m.waste));

  // 2. How it scores: the loss's parts, never summed.
  if (m.loss.pillars.length) {
    const L = m.loss;
    const rows = L.pillars.map((p) => h('article', { class: `dash-pillar${p.short ? ' short' : ''}`, 'data-key': p.key }, [
      h('div', { class: 'dash-prow' }, [
        h('h4', { text: p.label }),
        h('span', { class: `dash-pword${p.short ? ' short' : p.score == null ? '' : ' ok'}`, text: p.word }),
      ]),
      h('div', { class: 'dash-bar', role: 'img', 'aria-label': p.score == null ? 'no score' : `score ${p.score.toFixed(2)}${p.target != null ? `, target ${p.target.toFixed(2)} or less` : ''}` }, [
        p.score != null ? h('i', { class: 'fill', style: `width:${(p.score * 100).toFixed(1)}%` }) : null,
        p.target != null ? h('i', { class: 'target', style: `left:${(Math.min(1, p.target) * 100).toFixed(1)}%` }) : null,
      ]),
      h('div', { class: 'dash-days', 'aria-hidden': 'true' }, p.days.map((d) => h('i', {
        class: d.score == null ? 'none' : d.score > (p.target ?? 1) ? 'short' : 'ok', title: `${d.day}: ${d.score == null ? 'no score' : d.score.toFixed(2)}`,
      }))),
    ]));
    const foot = [h('span', { text: `0 is best, 1 is worst; the tick is the target. Over the last ${L.window || 3} days${L.asOf ? `, as of ${L.asOf}` : ''}.` })];
    if (L.view) foot.push(' ', h('a', { href: L.view, target: '_blank', rel: 'noopener noreferrer', id: 'dash-loss-view', text: 'What is behind the scores' }));
    rows.push(h('p', { class: 'dash-sub' }, foot));
    kids.push(band('How it scores', L.pillars.some((p) => p.short) ? `${L.pillars.filter((p) => p.short).length} of ${L.pillars.length} short of target` : ''),
      h('section', { class: 'dash-box', id: 'dash-loss' }, rows));
  }

  // 3. What it is doing now, and next.
  const doing = [];
  if (m.off) doing.push(h('p', { text: `Nothing starts while it is off.${m.live.length ? ' This is what it was doing when it stopped:' : ''}` }));
  else if (m.asOf) doing.push(h('p', { class: 'muted', text: `As of ${m.asOf}, the last check that finished.` }));
  if (m.working.length) {
    const goals = (list) => list.map((g) => h('li', {}, [h('p', { dir: 'auto' }, [g.text, g.venture ? h('em', { class: 'dash-tag', text: 'venture' }) : null])]));
    doing.push(h('p', { class: 'dash-sub' }, [h('b', { text: 'The goals being worked: ' })]),
      h('ul', { class: 'dash-list small', id: 'dash-goals' }, goals(m.working.slice(0, 5))));
    if (m.working.length > 5) {
      doing.push(h('details', { class: 'desk-more', id: 'dash-goals-more' }, [h('summary', { text: `and ${m.working.length - 5} more` }), h('ul', { class: 'dash-list small' }, goals(m.working.slice(5)))]));
    }
  }
  if (m.live.length) {
    const agents = h('ul', { class: 'dash-list', id: 'dash-live' }, m.live.map((r) => h('li', {}, [
      h('b', { text: r.role }), r.count > 1 ? h('span', { class: 'dash-times', text: ` × ${r.count}` }) : null,
      r.since ? h('span', { class: 'muted', text: ` since ${r.since}` }) : null,
      r.text ? h('p', { dir: 'auto', text: r.text }) : null,
    ])));
    doing.push(m.working.length ? h('details', { class: 'desk-more', id: 'dash-agents' }, [h('summary', { text: `The ${many(m.live.reduce((n, r) => n + r.count, 0), 'agent')} at work, by type` }), agents]) : agents);
  } else if (!m.off) {
    doing.push(h('p', { text: 'Nothing is running right now.' }));
  }
  if (m.next.length) {
    doing.push(h('p', { class: 'dash-sub' }, [h('b', { text: 'Ready, next: ' })]));
    doing.push(h('ul', { class: 'dash-list small', id: 'dash-next' }, [
      ...m.next.map((g) => h('li', {}, [h('p', { dir: 'auto', text: g.text })])),
      m.nextMore ? h('li', { class: 'muted', text: `and ${m.nextMore} more` }) : null,
    ]));
  }
  if (m.late.length) {
    doing.push(h('details', { class: 'desk-more', id: 'dash-late' }, [
      h('summary', { text: `${many(m.late.length, 'complaint')} from you two not mended within 6 hours` }),
      h('ul', { class: 'dash-list small' }, m.late.map((d) => h('li', {}, [
        h('b', { text: d.who }), d.at ? h('span', { class: 'muted', text: ` on ${d.at}` }) : null,
        h('p', { dir: 'auto', text: d.text }), d.waits ? h('p', { class: 'dash-sub', dir: 'auto', text: `Now: ${d.waits}` }) : null,
      ]))),
    ]));
  }
  kids.push(band(m.off ? 'What it was doing' : 'Doing now'), h('section', { class: 'dash-box', id: 'dash-doing' }, doing));

  // 3b. The search for a venture, and what in it waits on a founder.
  if (m.search) {
    const s = m.search;
    kids.push(band('The search', s.waits.length ? `${many(s.waits.length, 'thing')} ${s.waits.length === 1 ? 'waits' : 'wait'} on ${s.asked}` : ''),
      h('section', { class: 'dash-box', id: 'dash-search' }, [
        h('p', { class: s.still ? 'dash-still' : '', text: s.line }),
        s.waits.length
          ? h('ul', { class: 'dash-list' }, s.waits.map((w) => h('li', {}, [
            h('b', { text: w.mine ? 'Waits on you' : `Waits on ${w.name}` }),
            h('span', { class: 'muted', text: `${w.since ? ` since ${w.since}` : ''}, on ${w.mine ? 'your' : 'the'} ${w.where} page` }),
            h('p', { dir: 'auto', text: w.text }),
            w.pages.length ? h('p', { class: 'dash-sub' }, ['Prepared: ', ...w.pages.flatMap((u, i) => [i ? ', ' : null, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: w.pages.length > 1 ? `page ${i + 1}` : 'open it' })])]) : null,
            w.prepared ? h('p', { class: 'dash-sub', dir: 'auto', text: `Prepared: ${w.prepared}` }) : null,
            w.meanwhile ? h('p', { class: 'dash-sub', dir: 'auto', text: `Meanwhile: ${w.meanwhile}` }) : null,
          ])))
          : h('p', { class: 'dash-sub', text: 'No wait with its material ready is listed. What needs you is on To do and Decide.' }),
      ]));
  }

  // 3c. The weeks to the commitment.
  if (m.weeks) {
    const w = m.weeks;
    kids.push(band('The weeks to 31 Jan', w.at ? `as of ${w.at}` : ''), h('section', { class: 'dash-box', id: 'dash-weeks' }, [
      w.old ? h('p', { class: 'dash-still', text: 'No newer page has passed its check, so “this week” here is an earlier one.' }) : null,
      ...w.lines.map((l) => h('p', { class: l.point ? 'dash-point' : '', dir: 'auto' }, l.parts.map((x) => (x.bold ? h('b', { text: x.text }) : x.text)))),
      w.page ? h('p', { class: 'dash-sub' }, [h('a', { href: w.page, target: '_blank', rel: 'noopener noreferrer', text: 'Open the whole page' })]) : null,
    ]));
  }

  // 4. Where it is heading.
  if (m.stage || m.bets.length) {
    const s = m.stage;
    const box = [];
    if (s) {
      box.push(h('h3', { dir: 'auto', text: `Stage ${s.name}` }));
      if (s.forWhat) box.push(h('p', { class: 'dash-sub', dir: 'auto', text: s.forWhat }));
      if (s.milestones.length) {
        box.push(h('div', { class: 'dash-track', 'aria-hidden': 'true' }, [
          ...s.milestones.map((x) => h('i', { class: `dash-stop${x.done ? ' done' : ''}${x.late ? ' late' : ''}${x.next ? ' next' : ''}`, style: `left:${x.pct.toFixed(1)}%` })),
          h('i', { class: 'dash-today', style: `left:${s.todayPct.toFixed(1)}%` }),
        ]));
        box.push(h('div', { class: 'dash-ends' }, [h('span', { text: s.from }), h('span', { text: s.dayLine }), h('span', { text: s.due })]));
        box.push(h('ol', { class: 'dash-stops' }, s.milestones.map((x) => h('li', { class: `${x.done ? 'done' : ''}${x.late ? ' late' : ''}${x.next ? ' next' : ''}` }, [
          h('span', { class: 'dash-date', text: x.date }),
          h('span', { dir: 'auto' }, [x.what, x.done ? ' ✓' : '', x.next ? h('em', { text: x.late ? 'late' : 'next' }) : (x.late ? h('em', { text: 'late' }) : null)]),
        ]))));
      }
      if (s.doneWhen) box.push(h('p', { class: 'dash-sub', dir: 'auto' }, [h('b', { text: 'It ends when: ' }), s.doneWhen]));
    }
    for (const b of m.bets) {
      box.push(h('article', { class: 'dash-bet', 'data-id': b.id }, [
        h('h4', { dir: 'auto', text: b.name }),
        h('div', { class: 'desk-chips' }, b.chips.map((c) => h('span', { class: c.tone, text: c.text }))),
        b.predicts && b.predicts !== b.name ? h('details', { class: 'desk-more' }, [h('summary', { text: 'What it predicts' }), h('p', { dir: 'auto', text: b.predicts })]) : null,
      ]));
    }
    kids.push(band('Where it is heading', m.bets.length ? `${many(m.bets.length, 'open bet')} on the direction` : ''), h('section', { class: 'dash-box', id: 'dash-heading' }, box));
  }

  // 5. What it did without asking.
  const did = [h('p', {}, [
    h('b', { text: `Done in your place this week: ${m.done.count}` }),
    ` · changed its own plan: ${m.replans.length}`,
  ])];
  if (m.done.last) did.push(h('p', { class: 'dash-sub', dir: 'auto', text: `Last: ${m.done.last}` }));
  if (m.replans.length) {
    did.push(h('details', { class: 'desk-more' }, [
      h('summary', { text: 'The changes of plan' }),
      ...m.replans.map((r) => h('p', { dir: 'auto', text: `${r.at}: ${r.cause}${r.cause.length >= 160 ? '…' : ''}` })),
    ]));
  }
  kids.push(band('On its own'), h('section', { class: 'dash-box', id: 'dash-own' }, did));

  // 5b. Its work against its overhead, where no graph carries it.
  if (!drawn) kids.push(band('Work against overhead'), h('section', { class: 'dash-box', id: 'dash-efficiency' }, efBox));

  // 6. The other founder, from the app's own pages.
  if (m.others.length) {
    kids.push(band(m.others.length === 1 ? m.others[0].name : 'The founders'), h('section', { class: 'dash-box', id: 'dash-other' }, m.others.map((o) => h('p', {
      text: o.decisions || o.steps
        ? `${o.name}: ${many(o.decisions, 'choice')} to make, ${many(o.steps, 'step')} for his hands${o.hot ? `; ${o.hot} ${o.hot === 1 ? 'blocks' : 'block'} work` : ''}.`
        : `${o.name}: nothing waits for him.`,
    }))));
  }

  // 7. The workings, folded away.
  if (m.workings.length) {
    kids.push(h('details', { class: 'dash-workings desk-more', id: 'dash-workings' }, [
      h('summary', { text: 'Workings' }),
      h('dl', { class: 'desk-facts' }, m.workings.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { dir: 'auto', text: v })])),
    ]));
  }
  return h('div', { class: 'desk-body dash' }, kids.filter(Boolean));
}
