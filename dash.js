// The Org page: in one look, is the organization working, how it scores on
// its three measures, what it is doing now and where it is heading.
// It reads one file of the data repo, status.json, which the organization's
// pass copies there on every pass (the app's token reaches nothing else):
//   { copied: { at, by },
//     plain:  { bets: { <id>: { name, predicts, interim } }, goals: { <id>: "its intent" } },
//     status: { fresh, state, waits, path, bets, replans, loss } }
// `status` is the organization's own status file as it stands; `plain` holds
// the words behind the ids in it. Nothing is ever written from here.

const bag = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);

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
const cap = (s) => { const t = String(s || '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; };
const nameOf = (id) => cap(id);

// --- what the tab says -----------------------------------------------------------
// Pure, so the tests can check every state without a browser clock.

const ROLES = {
  worker: ['A worker', ''],
  checker: ['A checker', 'judging a result it did not write'],
  dispatcher: ['The dispatcher', 'handing out the work that is ready'],
  strategist: ['The strategist', 'planning the stage and its bets'],
  keeper: ['The keeper', 'working on how the organization itself works'],
  member: ['A member', 'filing what a founder said'],
  reader: ['A reader', 'judging a change of plan'],
  diagnosis: ['A diagnosis', 'looking into why a score is short of its target'],
  researcher: ['The researcher', 'looking something up on the web'],
  dreaming: ['The night review', 'looking back over the day for faults nobody filed'],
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

// The loss: three scores, never summed, each from 0 (good) to 1 (bad) over
// the last days, computed in the safe from measures no agent sees. Only the
// scores and their targets come here; never what is measured behind them.
const PILLARS = [['right_thing', 'The right thing'], ['right_way', 'The right way'], ['with_them', 'Working smoothly with you']];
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
const RULES_URL = 'https://github.com/stand-in-name/start-up/blob/main/org/engine/work-or-overhead.md';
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
      sub: `${many(steps, 'step')} in ${many(+d.runs || 0, 'run')}${d.day ? `, ${when(d.day, now)}` : ''}`,
      unclassed: +d.unclassed || 0,
    });
  }
  return { line: '', days };
}

// The keeper's queue (Gur, 14 Dec: "add a visual of the queue to the dashboard"): what waits for the keeper, its
// oldest wait, and 24 hourly bars, from the pass's `state.keeper_queue` (start-up's engine/keeperq.py). An hour with
// no pass is a gap, never a zero.
function queueOf(state, now) {
  const q = bag(state.keeper_queue);
  if (!('soft' in q)) return null;
  const soft = +q.soft || 0;
  const founders = +q.founders || 0;
  const oh = q.oldest_hours == null ? null : +q.oldest_hours;
  const oldest = oh == null ? '' : oh < 1 ? 'under an hour' : oh < 48 ? `${Math.floor(oh)} hours` : `${Math.floor(oh / 24)} days`;
  const have = new Map(arr(q.history).filter((x) => Array.isArray(x) && x.length === 2).map(([hr, n]) => [String(hr), +n || 0]));
  const last = arr(q.history).length ? String(arr(q.history).slice(-1)[0][0]) : '';
  const bars = [];
  const lastMs = Date.parse(`${last}:00:00Z`);
  if (!Number.isNaN(lastMs)) {
    const top = Math.max(1, ...have.values());
    for (let i = 23; i >= 0; i -= 1) {
      const key = new Date(lastMs - i * 3600000).toISOString().slice(0, 13);
      bars.push(have.has(key) ? { pct: Math.max(4, Math.round((have.get(key) / top) * 100)), n: have.get(key) } : null);
    }
  }
  return {
    total: soft + founders,
    soft,
    founders,
    oldest,
    full: !!q.full,
    fullSince: q.full_since ? when(q.full_since, now) : '',
    perHour: +q.per_hour || 0,
    clearHours: q.clear_hours == null ? null : +q.clear_hours,
    bars,
  };
}

// The dings waiting for a fix (Gal's ding d-261213-08; goal g-261213-k-09): every founder ding whose fix is not on
// main, oldest first, with its age and what it waits on, from the pass's `state.dings_waiting` (start-up's
// engine/dingage.py). Before the pass counts it, or when its count failed, one line says so.
const DINGS_SHOWN = 8; // more than this fold under "N more", still listed
function dingsOf(state, now) {
  if (!('dings_waiting' in state)) return { line: 'Dings waiting for a fix: not counted yet.', rows: [] };
  const dw = state.dings_waiting;
  if (!dw || typeof dw !== 'object' || Array.isArray(dw) || 'error' in dw || dw.built !== true) {
    const err = dw && typeof dw === 'object' && dw.error ? ` (${String(dw.error).slice(0, 80)})` : '';
    return { line: `Dings waiting for a fix: not counted this pass${err}.`, rows: [] };
  }
  const rows = arr(dw.dings).filter((d) => d && typeof d === 'object').map((d) => {
    const id = String(d.id || d.ding || '').split('/').pop().replace(/\.md$/, '') || 'a ding';
    const hours = Number.isFinite(+d.hours) && d.hours !== null ? Math.max(0, +d.hours) : null;
    const age = typeof d.age === 'string' && d.age.trim() ? d.age.trim()
      : hours == null ? '' : hours >= 24 ? `${Math.floor(hours / 24)}d ${Math.floor(hours) % 24}h` : `${Math.floor(hours)}h`;
    const t = israelMs(d.at);
    return {
      id,
      at: Number.isNaN(t) ? (hours == null ? Infinity : now - hours * HOUR) : t,
      text: `${d.founder ? `${cap(d.founder)}’s ` : ''}${id}: ${age || 'age not kept'}, waits on ${String(d.waits || 'nothing named').slice(0, 200)}`,
      late: d.late === true,
    };
  }).sort((a, b) => a.at - b.at);
  const count = Number.isFinite(+dw.count) && dw.count !== null ? +dw.count : rows.length;
  const late = Number.isFinite(+dw.late) && dw.late !== null && typeof dw.late !== 'boolean' ? +dw.late : rows.filter((r) => r.late).length;
  return { line: '', count, late, rows };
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

  const place = bag(state.done_in_his_place);
  return {
    queue: queueOf(state, now),
    dings: dingsOf(state, now),
    none: !f.status,
    health: health(f, now),
    asOf: (() => { const b = israelMs(bag(st.fresh).built_at); return !Number.isNaN(b) && now - b >= OLD_MIN * MIN ? when(bag(st.fresh).built_at, now) : ''; })(),
    loss: lossOf(st, now),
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
      hl.facts.length ? h('span', { class: 'dash-why', text: 'Details' }) : null,
    ]),
    hl.facts.length ? h('dl', { class: 'desk-facts' }, hl.facts.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { dir: 'auto', text: v })])) : null,
  ]));

  if (m.none) return h('div', { class: 'desk-body dash' }, kids);

  // 2. How it scores: the loss's three measures, never summed.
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
  if (m.asOf) doing.push(h('p', { class: 'muted', text: `As of ${m.asOf}, the last check that finished.` }));
  if (m.live.length) {
    doing.push(h('ul', { class: 'dash-list', id: 'dash-live' }, m.live.map((r) => h('li', {}, [
      h('b', { text: r.role }), r.count > 1 ? h('span', { class: 'dash-times', text: ` × ${r.count}` }) : null,
      r.since ? h('span', { class: 'muted', text: ` since ${r.since}` }) : null,
      r.text ? h('p', { dir: 'auto', text: r.text }) : null,
    ]))));
  } else {
    doing.push(h('p', { text: 'Nothing is running right now.' }));
  }
  if (m.next.length) {
    doing.push(h('p', { class: 'dash-sub' }, [h('b', { text: 'Ready, next: ' })]));
    doing.push(h('ul', { class: 'dash-list small', id: 'dash-next' }, [
      ...m.next.map((g) => h('li', {}, [h('p', { dir: 'auto', text: g.text })])),
      m.nextMore ? h('li', { class: 'muted', text: `and ${m.nextMore} more` }) : null,
    ]));
  }
  kids.push(band('Doing now'), h('section', { class: 'dash-box', id: 'dash-doing' }, doing));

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

  // 4b. The keeper's queue: how many faults wait for it, and its last 24 hours.
  if (m.queue) {
    const q = m.queue;
    const box = [h('p', {}, [
      h('b', { text: `${many(q.total, 'fault')} waiting` }),
      q.founders ? ` · ${q.founders} of them your own dings` : '',
      q.oldest ? ` · the oldest has waited ${q.oldest}` : '',
    ])];
    box.push(h('p', { class: 'dash-sub', text: `It takes ${q.perHour} an hour${q.clearHours != null ? `, so about ${Math.round(q.clearHours)} hours to clear with none new` : ''}.` }));
    if (q.bars.length) {
      box.push(h('div', { class: 'dash-qbars', 'aria-label': 'Faults waiting, each hour of the last 24' }, q.bars.map((b) => (b
        ? h('i', { style: `height:${b.pct}%`, title: `${b.n}` })
        : h('i', { class: 'gap' })))));
      box.push(h('div', { class: 'dash-ends' }, [h('span', { text: '24 hours ago' }), h('span', { text: 'now' })]));
    }
    kids.push(band("The keeper's queue", q.full ? `full${q.fullSince ? ` since ${q.fullSince}` : ''}` : 'keeping up'),
      h('section', { class: `dash-box${q.full ? ' dash-qfull' : ''}`, id: 'dash-queue' }, box));
  }

  // 4c. The founders' dings still waiting for a fix, oldest first, those of 6 hours or more marked.
  const dg = m.dings;
  let dgBox;
  if (dg.line) {
    dgBox = [h('p', { class: 'dash-dline', text: dg.line })];
  } else if (!dg.count && !dg.rows.length) {
    dgBox = [h('p', { class: 'dash-dline', text: 'None: every ding’s fix is in.' })];
  } else {
    const li = (r) => h('li', { class: r.late ? 'late' : '', 'data-id': r.id }, [
      h('p', { dir: 'auto' }, [r.text, r.late ? h('em', { text: '6 hours or more' }) : null]),
    ]);
    dgBox = [h('p', { class: 'dash-dline' }, [
      h('b', { text: `${many(dg.count, 'ding')} waiting for a fix` }),
      ` · ${dg.late ? `${dg.late} of them 6 hours or more` : 'none of them 6 hours yet'}`,
    ])];
    dgBox.push(h('ul', { class: 'dash-list small dash-dings' }, dg.rows.slice(0, DINGS_SHOWN).map(li)));
    if (dg.rows.length > DINGS_SHOWN) {
      dgBox.push(h('details', { class: 'desk-more' }, [
        h('summary', { text: `${dg.rows.length - DINGS_SHOWN} more` }),
        h('ul', { class: 'dash-list small dash-dings' }, dg.rows.slice(DINGS_SHOWN).map(li)),
      ]));
    }
  }
  kids.push(band('Dings waiting for a fix', dg.line ? '' : dg.late ? `${dg.late} late` : ''),
    h('section', { class: 'dash-box', id: 'dash-dings' }, dgBox));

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

  // 5b. Its work against its overhead, an estimate (g-261212-k-02).
  const ef = m.efficiency;
  const efBox = ef.days.length
    ? ef.days.map((d) => h('p', { class: 'dash-ef', 'data-day': d.key }, [
      h('b', { text: `${d.label}: ` }), d.text,
      d.sub ? h('span', { class: 'muted', text: ` · ${d.sub}` }) : null,
      d.unclassed ? h('span', { class: 'muted', text: ` · ${d.unclassed} unclassed` }) : null,
    ]))
    : [h('p', { class: 'dash-ef', text: ef.line })];
  efBox.push(h('p', { class: 'dash-sub' }, [
    'An estimate: steps, not tokens. ',
    h('a', { href: RULES_URL, target: '_blank', rel: 'noopener noreferrer', id: 'dash-ef-rules', text: 'What counts as which' }),
  ]));
  kids.push(band('Work against overhead'), h('section', { class: 'dash-box', id: 'dash-efficiency' }, efBox));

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
  return h('div', { class: 'desk-body dash' }, kids);
}
