// ---- part: health graphs ----
// Goal: Gur sees whether the organization is healthy, and which way each thing he asks about is moving, without asking a
//   Claude (Gur, 23 Dec 2026, his yes to the picture and the pie: L-261223-hg01; design in the start-up repo,
//   results/g-261223-gur-04/member-design.md).
// Principles:
//   1. Each graph is one question he asks, with its answer in words, real amounts and dated days; the numbers behind it
//      open on a tap. Why: Gur, 10 Dec ("show the actual amount of the thing"; "the time axis has no markings").
//      Pin: tests/test_dashboard.py (test_the_graphs_answer_in_words)
//   2. What wasn't counted is left empty or said, never drawn as 0. Why: silence read as health.
//      Pin: tests/test_dashboard.py (test_what_was_not_counted_is_never_zero)
//   3. A chosen pause is drawn and named as one, and the words then speak of when it stopped. Why: a page over an
//      organization that two founders paused looked broken (23 Dec).
//      Pin: tests/test_dashboard.py (test_off_is_said_and_not_a_failure)
//   4. Usage is counted in steps and called a stand-in for tokens. Why: nothing measures tokens, and a run takes seconds
//      or an hour (Gur, 23 Dec). Pin: tests/test_dashboard.py (test_the_graphs_answer_in_words)
//   5. A colour stays with its thing whatever the order or the day. Why: the eye learns it once.
//      Pin: tests/test_dashboard.py (test_the_pie_keeps_its_colours)
// Choices: none (the five questions and the pie are the design's; use will show which to drop or add, Gur, 23 Dec)
// Readers: dash.js (the model and the drawing); desk.css (gr-*); sw.js (kept on the phone)
// ----
// The numbers are start-up's engine/trends.py's, in `status.trends`. Its times are the clock in Israel, with no offset, so
// everything here is worked out on that clock ("wall" milliseconds), never on the phone's.

const bag = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const DAYS = 7;
const GAP = 3 * HOUR; // with no count for longer than this, the line breaks
const OLD = 2 * HOUR; // a check is due about every half hour
const GROWN_H = 6; // Gur, 14 Dec: a queue that has been filling this long is worth his eye
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const STAMP = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d)(?::(\d\d))?)?/;
export const wallMs = (s) => {
  const m = STAMP.exec(String(s || ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : NaN;
};
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayLabel = (d) => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]}`;
const n0 = (n) => Number(n).toLocaleString('en-US');
const pct = (n, of) => (of ? Math.round((100 * n) / of) : 0);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

// The kinds of agent, in the order of their colours. A kind with no row here is in "All others", by its own name on the tap.
const AGENTS = [
  ['Checkers', ['checker', 'bet-checker']],
  ['Workers', ['worker']],
  ['Fault fixers', ['fixing-a-fault', 'keeper']],
  ['Testers', ['test-arm', 'test-judge', 'trial']],
  ['Landers', ['landing']],
  ['Messengers', ['messenger']],
];
const KIND = {
  checker: 'Checker', 'bet-checker': 'Bet checker', worker: 'Worker', 'fixing-a-fault': 'Fault fixer', keeper: 'Keeper (until 19 Dec)',
  'test-arm': 'Blind test', 'test-judge': 'Blind judge', trial: 'Trial (until 19 Dec)', landing: 'Lander', messenger: 'Messenger',
};
const kindName = (k) => (Object.hasOwn(KIND, k) && KIND[k]) || (k.charAt(0).toUpperCase() + k.slice(1)).replace(/-/g, ' ');

// Off, as a founder chose it: true while no check has started after it.
export function offOf(file) {
  const off = bag(bag(bag(bag(file).status).trends).off);
  const since = wallMs(off.since);
  if (Number.isNaN(since) || wallMs(bag(bag(file).pass).started) > since) return null;
  return { since: String(off.since), why: String(off.why || '').trim() };
}

// nowWall: this moment on the clock in Israel. Null when no pass has counted yet.
export function graphsModel(trends, { nowWall, off = null, builtAt = '' } = {}) {
  const t = bag(trends);
  const days = bag(t.days);
  if (!t.at || !Object.keys(days).length) return null;
  const today = dayOf(nowWall);
  const from = wallMs(today) - (DAYS - 1) * DAY;
  const list = Array.from({ length: DAYS }, (_, i) => dayOf(from + i * DAY));
  const at = wallMs(t.at);
  if (Number.isNaN(at)) return null;
  const lastDay = dayOf(at);
  const named = lastDay === today ? 'today' : dayLabel(lastDay);
  const offAt = off ? wallMs(off.since) : NaN;
  const row = (d) => (days[d] ? bag(days[d]) : null);
  const num = (v) => (v == null || !Number.isFinite(+v) ? null : +v);
  const rows = list.map((d) => ({ d, label: dayLabel(d), r: row(d), off: !row(d) && !Number.isNaN(offAt) && wallMs(d) > offAt }));
  const last = bag(days[lastDay]);
  // With no count for over two hours and nobody having paused it, nothing here is "now" (principle 2).
  const old = !off && nowWall - at > OLD;

  // 1. the queue
  const points = Object.entries(bag(t.open_by_hour)).map(([k, v]) => ({ x: wallMs(k), v: +v })).filter((p) => !Number.isNaN(p.x) && Number.isFinite(p.v)).sort((a, b) => a.x - b.x);
  const end = points[points.length - 1] || null;
  const before = end && points.filter((p) => p.x <= end.x - 24 * HOUR && p.x > end.x - 30 * HOUR).pop();
  const six = end && points.filter((p) => p.x >= end.x - (GROWN_H + 1) * HOUR);
  // A queue that has grown for six hours: counted all through them, never under where it began, and higher now.
  const grown = !off && !old && !!end && six[0].x <= end.x - GROWN_H * HOUR && six.every((p, i) => p.v >= six[0].v && (!i || p.x - six[i - 1].x <= GAP)) && end.v > six[0].v;
  const move = !before ? '' : end.v < before.v ? `down from ${n0(before.v)} a day before` : end.v > before.v ? `up from ${n0(before.v)} a day before` : 'the same as a day before';
  const queue = {
    points: points.filter((p) => p.x >= from), end,
    answer: !end ? 'Not counted yet' : `${n0(end.v)} open ${off ? 'when it stopped' : old ? 'at the last count' : 'now'}${move ? `, ${move}` : ''}`,
    table: rows.map(({ d, label }) => {
      const of = points.filter((p) => dayOf(p.x) === d).map((p) => p.v);
      return [label, of.length ? n0(Math.max(...of)) : '', of.length ? n0(of[of.length - 1]) : ''];
    }),
  };

  // 2. in against closed
  const came = num(last.came_in);
  const shut = num(last.closed);
  const flow = {
    bars: rows.map((x) => ({ ...x, a: x.r ? num(x.r.came_in) : null, b: x.r ? num(x.r.closed) : null })),
    answer: came == null || shut == null ? `Not known for ${named}`
      : `${named === 'today' ? 'Today' : `On ${named}`} ${shut > came ? 'yes' : shut < came ? 'no' : 'as fast'}: ${n0(came)} came in, ${n0(shut)} ${shut === 1 ? 'was' : 'were'} closed`,
    since: last.closed_from ? `The closed ones of ${dayLabel(lastDay)} are all since ${dayLabel(String(last.closed_from))}: nobody counted in between.` : '',
  };

  // 3. the runs, and their rung
  const bins = Object.entries(bag(t.runs_3h)).map(([k, v]) => ({ x: wallMs(k), v: ['1', '2', '3', '0'].map((g) => +bag(v)[g] || 0) })).filter((b) => b.x >= from && b.v.every(Number.isFinite));
  const rung = ['1', '2', '3'].map((g) => +bag(last.rungs)[g] || 0);
  const ran = +last.runs || 0;
  const split = ran ? `${pct(rung[0], ran)}% on rung 1, ${pct(rung[1], ran)}% on 2, ${pct(rung[2], ran)}% on 3` : '';
  const recent = sum(bins.filter((b) => b.x > at - 6 * HOUR).map((b) => sum(b.v)));
  const runs = {
    bins,
    answer: off ? `No, it is off. ${ran ? `Its last day: ${n0(ran)} runs, ${split}` : ''}`.trim()
      : `${old ? 'Not known since the last count' : recent ? 'Yes' : 'Nothing started in the last hours'}. ${ran ? `${n0(ran)} runs ${named === 'today' ? 'today' : `on ${named}`}: ${split}` : `No runs ${named === 'today' ? 'today' : `on ${named}`} yet`}`,
    table: rows.map(({ label, r }) => [label, ...(r ? [r.runs, ...['1', '2', '3', '0'].map((g) => bag(r.rungs)[g] || 0)].map(n0) : ['', '', '', '', ''])]),
    changes: rows.map(({ label, r }) => [label, ...['T0', 'T1', 'T2', 'T3', 'T4'].map((g) => (r ? n0(bag(r.changes)[g] || 0) : ''))]),
  };

  // 4. the venture's share
  const share = (r) => (r && +r.steps ? (100 * (+r.venture_steps || 0)) / +r.steps : null);
  const now4 = share(last);
  const venture = {
    bars: rows.map((x) => ({ ...x, a: share(x.r) })),
    share: now4,
    answer: now4 == null ? `No work ${named === 'today' ? 'today' : `on ${named}`} yet` : `${Math.round(now4)}% of the work ${named === 'today' ? 'today' : `on ${named}`}`,
    table: rows.map(({ label, r }) => [label, r ? n0(r.steps || 0) : '', r ? n0(r.venture_steps || 0) : '', share(r) == null ? '' : `${Math.round(share(r))}%`]),
  };

  // 5. the fixes
  const fixed = sum(rows.map((x) => +bag(x.r).fixes || 0));
  const back = sum(rows.map((x) => +bag(x.r).fixes_back || 0));
  const byRung = ['1', '2', '3'].map((g) => rows.reduce((a, x) => { const v = bag(bag(x.r).fixes_by_rung)[g] || [0, 0]; return [a[0] + v[0], a[1] + v[1]]; }, [0, 0]));
  const fixes = {
    bars: rows.map((x) => ({ ...x, a: x.r ? +x.r.fixes || 0 : null, b: x.r ? +x.r.fixes_back || 0 : 0 })),
    answer: fixed ? `${n0(back)} of the ${n0(fixed)} that went in these ${DAYS} days came back` : `None went in these ${DAYS} days${off ? ', while it was off' : ''}`,
    noRecord: +t.fixed_no_record || 0,
    table: rows.map(({ label, r }) => [label, r ? n0(r.fixes || 0) : '', r ? n0(r.fixes_back || 0) : '']),
    byRung: byRung.map(([a, b], i) => [`Rung ${i + 1}`, n0(a), n0(b)]),
  };

  // 6. usage by agent type
  const kinds = Object.create(null); // a kind may carry any name
  for (const { r } of rows) for (const [k, v] of Object.entries(bag(bag(r).steps_by_kind))) kinds[k] = (kinds[k] || 0) + (+v || 0);
  const total = sum(Object.values(kinds));
  const placed = new Set(AGENTS.flatMap(([, ks]) => ks));
  const slices = [...AGENTS.map(([name, ks], i) => ({ name, cls: `k${i + 1}`, v: sum(ks.map((k) => kinds[k] || 0)) })),
    { name: 'All others', cls: 'k0', v: sum(Object.entries(kinds).filter(([k]) => !placed.has(k)).map(([, v]) => v)) }]
    .filter((s) => s.v).map((s) => ({ ...s, pct: (100 * s.v) / total }));
  const top = [...slices].filter((s) => s.cls !== 'k0').sort((a, b) => b.v - a.v)[0];
  const usage = {
    slices, total,
    answer: top ? `${top.name}, with ${Math.round(top.pct)}% of the steps of these ${DAYS} days` : off ? `None ran in these ${DAYS} days: it was off` : 'No steps counted yet',
    table: Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => [kindName(k), n0(v), `${pct(v, total) || '<1'}%`]),
  };

  const reached = now4 == null ? '' : ` ${Math.round(now4)}% of ${named === 'today' ? 'today’s work' : `the work of ${named}`} reached the venture.`;
  const trend = !before ? '' : end.v < before.v ? 'shrinking' : end.v > before.v ? 'growing' : 'holding still';
  const sentence = !end ? '' : off ? `When it stopped, ${n0(end.v)} faults were open${move ? `, ${move}` : ''}.${reached}`
    : old ? `At the last count, ${n0(end.v)} faults were open${move ? `, ${move}` : ''}.`
      : `The fault queue is ${grown ? `growing, for ${GROWN_H} hours now` : trend || 'counted'}: ${n0(end.v)} open${move ? `, ${move}` : ''}.${reached}`;

  const pauses = [...(Array.isArray(t.pauses) ? t.pauses : []).map((p) => ({ a: wallMs(bag(p).from), b: wallMs(bag(p).to), text: 'paused' })),
    ...(off ? [{ a: offAt, b: from + DAYS * DAY, text: 'off' }] : [])].filter((p) => p.b > from && !Number.isNaN(p.a));
  const built = wallMs(builtAt);
  return {
    from, list, pauses, off, queue, flow, runs, venture, fixes, usage, sentence, grown,
    at: String(t.at), // said when the graphs are older than the page, or a count failed
    stale: !!t.error || old || (!Number.isNaN(built) && built - at > HOUR),
  };
}

// --- drawing -----------------------------------------------------------------------
const W = 346;
const H = 138;
const L = 32;
const R = 26;
const T = 14;
const B = 20;
const PW = W - L - R;
const PH = H - T - B;
const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs, kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, typeof v === 'number' ? String(Math.round(v * 10) / 10) : v);
  for (const c of kids || []) if (c != null) e.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};
const svg = (label, kids, box = `0 0 ${W} ${H}`) => s('svg', { viewBox: box, role: 'img', 'aria-label': label }, kids);
const word = (x, y, text, cls = '', anchor = 'middle') => s('text', { x, y, class: cls || null, 'text-anchor': anchor }, [text]);

// A round top for the axis, and its middle.
function scale(max, least) {
  const m = Math.max(max, least);
  const p = 10 ** Math.floor(Math.log10(m));
  const top = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((k) => k >= m);
  return { top: top * (max > top * 0.92 ? 1.12 : 1), ticks: [0, top / 2, top] };
}
const yOf = (v, sc) => T + PH * (1 - v / sc.top);
const grid = (sc, unit = '') => sc.ticks.flatMap((k) => [
  s('line', { x1: L, x2: L + PW, y1: yOf(k, sc), y2: yOf(k, sc), class: 'gr-grid' }),
  word(L - 5, yOf(k, sc) + 3.5, `${n0(k)}${unit}`, '', 'end'),
]);
function column(x, w, v, sc, cls, base = 0, round = true) {
  const h = (PH * v) / sc.top;
  if (!(h > 0)) return null;
  const y = yOf(base, sc) - h;
  const r = round ? Math.min(3, h, w / 2) : 0;
  const f = (q) => Math.round(q * 10) / 10;
  return s('path', { class: cls, d: `M${f(x)} ${f(y + h)}V${f(y + r)}Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)}H${f(x + w - r)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)}V${f(y + h)}Z` });
}
const slot = PW / DAYS;
const dayAxis = (rows) => rows.map(({ label, off }, i) => [
  word(L + slot * (i + 0.5), H - 5, i === 0 || label.startsWith('1 ') ? label : label.split(' ')[0]),
  off ? word(L + slot * (i + 0.5), T + PH - 5, 'off', 'gr-off') : null,
]).flat();
const timeX = (m) => (x) => L + (PW * (x - m.from)) / (DAYS * DAY);
const bands = (m) => m.pauses.map((p) => {
  const X = timeX(m);
  const a = Math.max(L, X(p.a));
  const b = Math.min(L + PW, X(p.b));
  const inside = b - a > 34;
  return [s('rect', { x: a, y: T, width: Math.max(1, b - a), height: PH, class: 'gr-band' }),
    word(inside ? (a + b) / 2 : a > W / 2 ? b : a, T - 3, p.text, 'gr-off', inside ? 'middle' : a > W / 2 ? 'end' : 'start')];
}).flat();

function queueSvg(m) {
  const { points, end } = m.queue;
  const sc = scale(Math.max(0, ...points.map((p) => p.v)), 10);
  const X = timeX(m);
  const kids = [...bands(m), ...grid(sc), ...dayAxis(m.flow.bars.map((b) => ({ label: b.label })))];
  const parts = [];
  for (const p of points) {
    const run = parts[parts.length - 1];
    if (run && p.x - run[run.length - 1].x <= GAP) run.push(p); else parts.push([p]);
  }
  for (const run of parts) {
    const line = run.map((p) => `${X(p.x).toFixed(1)} ${yOf(p.v, sc).toFixed(1)}`).join('L');
    kids.push(s('path', { class: 'gr-area', d: `M${X(run[0].x).toFixed(1)} ${yOf(0, sc)}L${line}L${X(run[run.length - 1].x).toFixed(1)} ${yOf(0, sc)}Z` }),
      s('path', { class: 'gr-line', d: `M${line}` }));
  }
  if (points.length) {
    const peak = points.reduce((a, b) => (b.v > a.v ? b : a));
    if (end.x - peak.x > 6 * HOUR) kids.push(word(X(peak.x), yOf(peak.v, sc) - 5, n0(peak.v), 'gr-v'));
    if (end.x >= m.from) kids.push(s('circle', { cx: X(end.x), cy: yOf(end.v, sc), r: 4.5, class: 'gr-dot' }), word(X(end.x) + 8, yOf(end.v, sc) + 4, n0(end.v), 'gr-v', 'start'));
  }
  return svg(`Open faults by the hour. ${m.queue.answer}`, kids);
}

function flowSvg(m) {
  const { bars } = m.flow;
  const sc = scale(Math.max(0, ...bars.flatMap((b) => [b.a || 0, b.b || 0])), 10);
  const kids = [...grid(sc), ...dayAxis(bars)];
  bars.forEach((b, i) => {
    const x = L + slot * (i + 0.5);
    kids.push(column(x - 17, 16, b.a || 0, sc, 'gr-b'), column(x + 1, 16, b.b || 0, sc, 'gr-a'));
    if (b.a != null) kids.push(word(x - 9, yOf(b.a, sc) - 4, n0(b.a), 'gr-v'));
    if (b.r) kids.push(b.b == null ? word(x + 9, yOf(0, sc) - 4, '?', 'gr-off') : word(x + 9, yOf(b.b, sc) - 4, n0(b.b), 'gr-v'));
  });
  return svg(`Faults that came in and faults closed, by day. ${m.flow.answer}`, kids);
}

function runsSvg(m) {
  const sc = scale(Math.max(0, ...m.runs.bins.map((b) => sum(b.v))), 10);
  const X = timeX(m);
  const w = PW / (DAYS * 8);
  const kids = [...bands(m), ...grid(sc), ...dayAxis(m.flow.bars.map((b) => ({ label: b.label })))];
  for (const b of m.runs.bins) {
    let y = 0;
    // from light (1) to heavy (3), the unrecorded ones last
    b.v.forEach((v, i) => { kids.push(column(X(b.x) + 0.6, w - 1.4, v, sc, `gr-r${(i + 1) % 4}`, y, false)); y += v; });
  }
  return svg(`Runs started in each 3 hours, by effort rung. ${m.runs.answer}`, kids);
}

function ventureSvg(m) {
  const sc = scale(Math.max(0, ...m.venture.bars.map((b) => b.a || 0)), 20);
  const kids = [...grid(sc, '%'), ...dayAxis(m.venture.bars)];
  m.venture.bars.forEach((b, i) => {
    const x = L + slot * (i + 0.5);
    if (b.a != null) kids.push(column(x - 9, 18, b.a, sc, 'gr-a'), word(x, yOf(b.a, sc) - 4, b.a > 0 && b.a < 0.5 ? '<1%' : `${Math.round(b.a)}%`, 'gr-v'));
  });
  return svg(`Share of steps spent on the venture, by day. ${m.venture.answer}`, kids);
}

function fixesSvg(m) {
  const sc = scale(Math.max(0, ...m.fixes.bars.map((b) => b.a || 0)), 10);
  const kids = [...grid(sc), ...dayAxis(m.fixes.bars)];
  m.fixes.bars.forEach((b, i) => {
    const x = L + slot * (i + 0.5);
    if (b.a == null) return;
    const gap = b.b ? (1.5 * sc.top) / PH : 0;
    kids.push(column(x - 11, 22, b.a - b.b, sc, 'gr-a', 0, !b.b), column(x - 11, 22, Math.max(0, b.b - gap), sc, 'gr-b', b.a - b.b + gap));
    if (b.a) kids.push(word(x, yOf(b.a, sc) - 4, b.b ? `${b.b} of ${b.a}` : n0(b.a), 'gr-v'));
  });
  return svg(`Fixes that went in by day, and those whose cause came back. ${m.fixes.answer}`, kids);
}

function pieSvg(m) {
  const r = 58;
  let a = -Math.PI / 2;
  const at = (q) => `${(r * Math.cos(q)).toFixed(2)} ${(r * Math.sin(q)).toFixed(2)}`;
  const kids = m.usage.slices.map((x) => {
    const b = a + (2 * Math.PI * x.v) / m.usage.total;
    const e = x.pct > 99.9 ? s('circle', { r, class: `gr-${x.cls}` })
      : s('path', { class: `gr-${x.cls} gr-slice`, d: `M0 0L${at(a)}A${r} ${r} 0 ${b - a > Math.PI ? 1 : 0} 1 ${at(b)}Z` });
    a = b;
    return e;
  });
  return svg(`Steps by agent type. ${m.usage.answer}`, kids, '-60 -60 120 120');
}

export function renderGraphs(h, m, { queueNow = null, under = {} } = {}) {
  const table = (head, body, id) => h('table', { class: 'gr-table', 'data-table': id }, [
    h('thead', {}, [h('tr', {}, head.map((x) => h('th', { text: x })))]),
    h('tbody', {}, body.map((r) => h('tr', {}, r.map((x, i) => h(i ? 'td' : 'th', { text: x === '' ? 'not counted' : x, class: x === '' ? 'muted' : null }))))),
  ]);
  const legend = (items) => h('p', { class: 'gr-legend' }, items.map(([cls, text]) => h('span', {}, [h('i', { class: `gr-key gr-${cls}` }), text])));
  const card = (id, title, answer, picture, note, more, key) => h('article', { class: 'gr-card', id: `gr-${id}`, 'data-id': `gr-${id}` }, [
    h('h3', { text: title }), h('p', { class: 'gr-answer', text: answer }), key || null, picture,
    note ? h('p', { class: 'dash-sub', text: note }) : null,
    h('details', { class: 'desk-more' }, [h('summary', { text: more[0] }), ...more.slice(1)]),
  ]);
  const q = bag(queueNow);
  const split = Number.isFinite(+q.waiting) && q.waiting != null
    ? h('p', { class: 'dash-sub', text: `Of those open, no fix has started on ${n0(q.waiting_no_fix || 0)}, and one was tried on ${n0(q.waiting_fix_tried || 0)}.${q.oldest_waiting ? ` The oldest came in on ${dayLabel(String(q.oldest_waiting))}.` : ''}` }) : null;
  const days = 'The numbers by day';
  return h('section', { class: 'gr-grid-box', id: 'dash-graphs' }, [
    card('queue', 'Is the fault queue shrinking?', m.queue.answer, queueSvg(m), 'Faults found and not yet closed.',
      [days, split, table(['Day', 'Highest', 'At its end'], m.queue.table, 'queue')]),
    card('flow', 'Are faults fixed faster than they come?', m.flow.answer, flowSvg(m), `${m.flow.since || 'Closed includes those that needed no change.'}${m.flow.bars.some((b) => b.r && b.b == null) ? ' A “?” is a day whose closings weren’t counted.' : ''}`,
      [days, table(['Day', 'Came in', 'Closed'], m.flow.bars.map((b) => [b.label, b.a == null ? '' : n0(b.a), b.b == null ? '' : n0(b.b)]), 'flow')],
      legend([['b', 'came in'], ['a', 'closed']])),
    card('runs', 'Is it running, and on which rung?', m.runs.answer, runsSvg(m), 'Runs started in each 3 hours, by effort rung: 1 is the lightest.',
      [days, table(['Day', 'Runs', 'Rung 1', '2', '3', 'Not recorded'], m.runs.table, 'runs'),
        h('p', { class: 'dash-sub', text: 'Changes that landed, by how hard each was tested (T0 the least, T4 the most):' }),
        table(['Day', 'T0', 'T1', 'T2', 'T3', 'T4'], m.runs.changes, 'changes')],
      legend([['r1', 'rung 1'], ['r2', 'rung 2'], ['r3', 'rung 3'], ['r0', 'not recorded']])),
    card('venture', 'How much reaches the venture?', m.venture.answer, ventureSvg(m), 'Its share of all the steps the runs took. An estimate: tokens aren’t measured.',
      [days, table(['Day', 'Steps', 'On the venture', 'Share'], m.venture.table, 'venture'), ...(under.venture || [])]),
    card('fixes', 'Do the fixes hold?', m.fixes.answer, fixesSvg(m),
      `By the day they went in.${m.fixes.noRecord ? ` ${n0(m.fixes.noRecord)} more were closed as fixed with no record to check.` : ''}`,
      [days, table(['Day', 'Went in', 'Came back'], m.fixes.table, 'fixes'), table(['Effort', 'Went in', 'Came back'], m.fixes.byRung, 'fixes-rung'),
        h('p', { class: 'dash-sub', text: 'A fix came back when a later fault was put down to the same cause. One worded otherwise is missed, so there may be more.' })],
      legend([['a', 'held so far'], ['b', 'came back']])),
    card('usage', 'Which agents use the most?', m.usage.answer, m.usage.total ? h('div', { class: 'gr-pie' }, [pieSvg(m),
      h('ul', {}, m.usage.slices.map((x) => h('li', {}, [h('i', { class: `gr-key gr-${x.cls}` }), `${x.name} `, h('b', { text: `${x.pct < 1 ? '<1' : Math.round(x.pct)}%` })])))]) : null,
    'Steps the runs took, standing in for tokens, which nothing measures.',
    ['Every type', table(['Agent', 'Steps', 'Share'], m.usage.table, 'usage')]),
  ]);
}
