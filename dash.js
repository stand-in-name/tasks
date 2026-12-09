// The Dashboard: the Desk's third tab. In one look: is the organization
// working, what waits for me, where it is heading, what it is doing now.
// It reads one file of the data repo, status.json, which the organization's
// hourly pass copies there (the app's token reaches nothing else):
//   { copied: { at, by },
//     plain:  { bets: { <id>: { name, predicts, interim } }, goals: { <id>: "its intent" } },
//     status: { fresh, state, waits, path, bets, replans, loss } }
// `status` is the organization's own status file as it stands; `plain` holds
// the words behind the ids in it. Nothing is ever written from here.

const bag = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);

export const STATUS_PATH = 'status.json';

export const STATUS_CODEC = {
  emptyState: () => ({ copied: null, plain: { bets: {}, goals: {} }, status: null }),
  deserialize(text) {
    try {
      const raw = JSON.parse(text);
      if (!raw || typeof raw !== 'object') return null;
      const plain = bag(raw.plain);
      return {
        copied: raw.copied && typeof raw.copied === 'object' ? raw.copied : null,
        plain: { bets: bag(plain.bets), goals: bag(plain.goals) },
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
const STALE_H = 2; // the pass runs every hour; two hours with no news is a fault
const SLOW_H = 2; // a run still going after this long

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
};

function health(file, now) {
  const st = bag(file.status);
  const fresh = bag(st.fresh);
  const state = bag(st.state);
  const hl = bag(state.health);
  const live = arr(state.live);
  const ready = arr(hl.ready_waiting);
  const refused = arr(hl.refused_rows);
  const built = israelMs(fresh.built_at);
  const facts = [];
  const out = (level, word, line) => ({ level, word, line, facts });

  if (!file.status) {
    return out('grey', 'No status yet',
      'The organization’s status hasn’t reached the app. It arrives with the organization’s hourly run.');
  }
  if (fresh.built_at) facts.push(['Status written', when(fresh.built_at, now)]);
  if (hl.last_start) facts.push(['Last run started', when(hl.last_start, now)]);
  facts.push(['Going now', live.length ? many(live.length, 'run') : 'nothing']);
  facts.push(['Ready and waiting', ready.length ? many(ready.length, 'goal') : 'nothing']);
  if (refused.length) {
    facts.push(['Work lists refused', `${refused.length}: ${refused.map((r) => bag(r).why || 'no reason kept').join('; ')}`]);
  }
  if (state.alarm) {
    const parts = String(state.alarm).split(' | ');
    facts.push(['Last alarm', parts.length >= 3 ? `${when(parts[0], now)}: ${parts.slice(2).join(' | ')}` : String(state.alarm)]);
  }
  if (fresh.next_pass) facts.push(['Next check', when(fresh.next_pass, now)]);
  const by = bag(file.copied).by;
  if (by && by !== 'the pass') facts.push(['Copied here by', `${by}, not by the hourly run`]);

  const running = String(state.running || '');
  if (running.startsWith('stopped')) {
    const m = /^stopped by (\S+) at (\S+)/.exec(running);
    return out('red', 'Stopped', m
      ? `Stopped by ${nameOf(m[1])}, ${when(m[2], now)}. Nothing new starts until a founder says go on.`
      : 'Stopped. Nothing new starts until a founder says go on.');
  }
  if (Number.isNaN(built) || now - built >= STALE_H * HOUR) {
    return out('red', 'No news', Number.isNaN(built)
      ? 'The status carries no time, so there is no telling how old it is.'
      : `No status has arrived since ${when(fresh.built_at, now)}. Either the hourly run isn’t running or its copy to the app failed.`);
  }
  if (fresh.by && fresh.by !== 'safe-app') {
    return out('red', 'Not from the safe', `This status was written by “${fresh.by}”, not by the organization’s own code. Don’t rely on it.`);
  }
  if (hl.stalled) {
    return out('red', 'Stalled',
      `No work has started since ${when(hl.since || hl.last_start, now) || 'the last check'}, though ${many(ready.length, 'goal is', 'goals are')} ready.`);
  }
  const oldest = Math.min(...live.map((r) => israelMs(bag(r).since)).filter((t) => !Number.isNaN(t)));
  if (live.length && now - oldest >= SLOW_H * HOUR) {
    return out('amber', 'Slow', `A run has been going for ${span((now - oldest) / 60000)}. A run normally ends well within two hours.`);
  }
  if ((+hl.idle_passes || 0) >= 1 && ready.length) {
    return out('amber', 'Slow', `The last check started nothing, though ${many(ready.length, 'goal is', 'goals are')} ready.`);
  }
  const next = fresh.next_pass ? ` Next check ${when(fresh.next_pass, now)}.` : '';
  if (live.length) {
    const newest = live.map((r) => String(bag(r).since || '')).sort().pop();
    return out('green', 'Working', `${many(live.length, 'run')} going, the newest since ${when(newest, now)}.${next}`);
  }
  return out('green', 'Working',
    `Nothing is running right now. The last run started ${when(hl.last_start, now) || 'at a time not recorded'}.${next}`);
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

export function dashModel(file, { now = Date.now(), who = '', decisions = 0, hot = 0 } = {}) {
  const f = file || STATUS_CODEC.emptyState();
  const st = bag(f.status);
  const plain = { bets: bag(bag(f.plain).bets), goals: bag(bag(f.plain).goals) };
  const state = bag(st.state);
  const waits = bag(st.waits);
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

  const mine = bag(waits[who]);
  const others = Object.keys(waits).filter((k) => k !== 'built' && k !== who && waits[k] && typeof waits[k] === 'object')
    .map((k) => ({ name: nameOf(k), count: +waits[k].count || 0, minutes: +waits[k].minutes || 0, oldest: when(waits[k].oldest, now) }));

  const loss = bag(st.loss);
  const corr = bag(bag(loss.right_way).corrections);
  const levels = bag(bag(loss.right_way).levels);
  const workings = [];
  const dings = Object.keys(corr).map((k) => `${nameOf(k)} ${+bag(corr[k]).dings || 0}`);
  if (dings.length) workings.push(['Corrections you gave', dings.join(', ')]);
  if (levels.task) workings.push(['Results that passed their check', `${+levels.task.did || 0} of ${+levels.task.of || 0}`]);
  if (levels.goal) workings.push(['Goals ended done', `${+levels.goal.did || 0} of ${+levels.goal.of || 0}`]);
  const cc = bag(state.checker_catch);
  if ('of' in cc) workings.push(['Checkers on planted faults', `caught ${+cc.caught || 0} of ${+cc.of || 0}; ${cc.counts ? 'counted' : 'too few to count yet'}`]);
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
    none: !f.status,
    health: health(f, now),
    you: who ? { decisions, hot, tasks: +mine.count || 0, minutes: +mine.minutes || 0, oldest: when(mine.oldest, now) } : null,
    stage: f.status ? stageOf(st, now) : null,
    bets: betsOf(st, plain, now),
    live,
    next,
    nextMore: Math.max(0, ready.length - next.length),
    done: { count: +place.count || 0, last: place.last ? String(place.last) : '' },
    replans: arr(bag(st.replans).entries).map((e) => ({ at: when(e.at, now), cause: String(e.cause || '') })),
    others,
    workings,
  };
}

// --- drawing it ------------------------------------------------------------------
// `h` is the Desk's own DOM helper: text only ever goes in as text.

const ICON = { red: '▲', amber: '◆', green: '●', grey: '○' };

export function renderDash(h, m, { openDecisions, openTasks }) {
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

  // 2. What waits for me.
  if (m.you) {
    const y = m.you;
    const rows = [];
    rows.push(h('div', { class: 'dash-row' }, [
      h('p', {}, y.decisions
        ? [h('b', { text: many(y.decisions, 'decision') }), ` ${y.decisions === 1 ? 'waits' : 'wait'} for you`,
          y.hot ? h('b', { class: 'desk-hot', text: `; ${y.hot} ${y.hot === 1 ? 'blocks' : 'block'} work now` }) : '', '.']
        : ['No decision waits for you.']),
      y.decisions ? h('button', { type: 'button', class: 'link', id: 'dash-decisions', text: 'Open Decisions', onclick: openDecisions }) : null,
    ]));
    if (!m.none) {
      rows.push(h('div', { class: 'dash-row' }, [
        h('p', {}, y.tasks
          ? [h('b', { text: many(y.tasks, 'task') }), ` from the organization ${y.tasks === 1 ? 'is' : 'are'} yours, about ${span(y.minutes)} in all`,
            y.oldest ? `; the oldest since ${y.oldest}` : '', '.']
          : ['The organization has no task waiting for you.']),
        y.tasks ? h('button', { type: 'button', class: 'link', id: 'dash-tasks', text: 'Open Tasks', onclick: openTasks }) : null,
      ]));
    }
    kids.push(band('For you'), h('section', { class: 'dash-box', id: 'dash-you' }, rows));
  }
  if (m.none) return h('div', { class: 'desk-body dash' }, kids);

  // 3. Where it is heading.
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

  // 4. What it is doing now, and next.
  const doing = [];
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

  // 6. The other founder.
  if (m.others.length) {
    kids.push(band(m.others.length === 1 ? m.others[0].name : 'The founders'), h('section', { class: 'dash-box', id: 'dash-other' }, m.others.map((o) => h('p', {
      text: o.count
        ? `${o.name}: ${o.count} waiting, about ${span(o.minutes)}${o.oldest ? `, the oldest since ${o.oldest}` : ''}.`
        : `${o.name}: nothing waiting.`,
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
