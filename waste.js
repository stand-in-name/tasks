// ---- part: use since the switch-on ----
// Goal: Gur sees by himself how much of what the organization uses since it was switched on goes on something other than
//   what was waiting (Gur, 23 Dec 2026, L-261223-ld34: "the real test would be how much usage will the org waste while
//   running after we set it on"; design in the start-up repo, results/g-261223-gur-30/member-design.md).
// Principles:
//   1. The answer comes first and in words, beside Gal's 29 hours; the rest opens on a tap. Why: Gur, 10 Dec ("show the
//      actual amount of the thing"). Pin: tests/test_dashboard.py (test_use_since_the_switch_on)
//   2. No verdict before the hours it is read over have passed, and a count that failed says so with its time. Why: open
//      work read as no waste, and a stopped count that looked current (its pre-mortem, reasons 5 and 9).
//      Pin: tests/test_dashboard.py (test_use_says_when_it_is_too_early_or_broken)
// Choices: none (the lines are the design's, set before the start)
// Readers: dash.js (the model and the drawing); sw.js (kept on the phone)
// ----
// The numbers are start-up's engine/waste.py's, in `status.waste`.

const bag = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const num = (v) => (Number.isFinite(+v) ? +v : 0);
const usd = (v) => `$${Math.round(num(v)).toLocaleString('en-US')}`;
const pct = (v, of) => (of ? `${Math.round((100 * num(v)) / of)}%` : '0%');
// Never rounded onto the lines of 1 and 2 that the verdict is read by: 2.04 is over 2 and says so.
const times = (v) => (/\.0$/.test(num(v).toFixed(1)) && num(v) % 1 ? num(v).toFixed(2) : num(v).toFixed(1));
const TABLE = [
  ['Yours and Gal’s', 'founders, waiting', 'founders, new'],
  ['The venture’s', 'venture, waiting', 'venture, new'],
  ['Its own, on itself', 'own, waiting', 'own, new'],
];
const LEVEL = { 1: 'on low', 2: 'on normal', 3: 'on high' };
const KIND = { fix: 'repairs to itself', 'method review': 'reviews of its methods', test: 'tests of its methods', goal: 'tasks it set itself' };

/** What the band shows, or null when nothing is counted and nothing went wrong. */
export function wasteModel(waste, off) {
  const w = bag(waste);
  const only = (answer, error) => ({ at: '', answer, says: '', table: null, lines: [], error });
  if (!w.built) {
    if (w.error) return only('The count of its use could not begin. The next check tries again.', '');
    return off ? only('Counted from the moment it is switched on again.', '') : null;
  }
  const read = Boolean(w.verdict);
  const c = bag(read ? w.first : w.now);
  const gal = bag(w.gal);
  const rows = bag(c.rows);
  const share = (k) => pct(bag(rows[k]).usd, c.used);
  const ran = Math.round(num(w.ran));
  const stretch = read ? 'In its first 29 hours of running' : ran < 2 ? 'In its first hour or so' : `In ${ran} hours of running`;
  const used = `${stretch} it used about`;
  const answer = c.times == null ? `${used} ${usd(c.used)}. Nothing was waiting at the start to hold it against.`
    : w.verdict === 'none' ? `${used} ${usd(c.used)}. Too much of it can’t be placed to say more.`
    : `${used} ${usd(c.against)} on what was waiting and on work it gave itself. What was waiting is worth about ${usd(c.worth)}, so that is ${times(c.times)} times. In Gal’s 29 hours it was ${times(gal.times)}.`;
  const kinds = Object.entries(bag(c.own_new_by_kind)).filter(([, v]) => num(v) > 0).map(([k, v]) => `${KIND[k] || k} ${usd(v)}`);
  const rungs = Object.entries(bag(c.runs_by_rung)).map(([r, n]) => `${num(n).toLocaleString('en-US')} ${LEVEL[r] || 'with no level named'} (${num(bag(c.steps_by_rung)[r]).toLocaleString('en-US')} steps)`);
  return {
    at: String(w.at || ''),
    answer,
    says: read ? String(w.says || '') : 'Too early for a verdict: it is read after 35 hours of running.',
    // The ladders put some faults aside, and what no review takes comes back as work after three to seven days (g-261223-gur-28, line 11).
    caveat: c.times == null || w.verdict === 'none' ? '' : 'The first days can look cheaper than they are: some faults are put aside, and can come back as work three to seven days later.',
    table: {
      rows: TABLE.map(([name, a, b]) => [name, share(a), share(b)]),
      rest: [['Messages, planning, reading', share('keeping')], ['Checks of bets', share('bets')], ['Can’t be placed', share('not placed')]],
    },
    lines: [
      `All of it${read ? ' in those 29 hours, which the table is of too' : ''}: ${usd(c.used)}, in ${num(c.runs).toLocaleString('en-US')} runs.`,
      c.nothing == null ? '' : `Ended in nothing: ${(100 * num(c.nothing)).toFixed(1)}% of the work that can be sorted, ${(100 * num(gal.nothing)).toFixed(1)}% in Gal’s hours.`,
      `Work it gave itself since: ${share('own, new')}, ${pct(gal.own_new, 1)} in Gal’s hours.${kinds.length ? ` Most of it: ${kinds.slice(0, 3).join(', ')}.` : ''}`,
      rungs.length ? `Runs by level of effort: ${rungs.join(', ')}.` : '',
      'The dollars are reckoned from the number of runs, not the real bill.',
      'Left out of the comparison: new work from you, Gal and the venture; work that could do nothing yet at the start; and messages, planning and reading, up to $10 an hour.',
    ].filter(Boolean),
    error: String(w.error || ''),
  };
}

/** Its box, under the band's title. `h` is the Desk's DOM helper: text only ever goes in as text. */
export function renderWaste(h, m) {
  const cell = (tag, text) => h(tag, { text });
  const table = m.table && h('table', { class: 'gr-table' }, [
    h('thead', {}, [h('tr', {}, [cell('th', 'Whose work'), cell('th', 'Waiting at the start'), cell('th', 'Come since')])]),
    h('tbody', {}, [
      ...m.table.rows.map((r) => h('tr', {}, [cell('th', r[0]), cell('td', r[1]), cell('td', r[2])])),
      ...m.table.rest.map((r) => h('tr', {}, [cell('th', r[0]), h('td', { colspan: '2', text: r[1] })])),
    ]),
  ]);
  return h('section', { class: 'dash-box gr-card', id: 'dash-waste' }, [
    h('p', { class: 'gr-answer', text: m.answer }),
    m.says ? h('p', { class: 'dash-sub', id: 'dash-waste-says', text: m.says }) : null,
    m.caveat ? h('p', { class: 'dash-sub', id: 'dash-waste-caveat', text: m.caveat }) : null,
    m.error ? h('p', { class: 'dash-sub', id: 'dash-waste-error', text: 'The last count failed, so this may be old.' }) : null,
    table,
    m.lines.length ? h('details', {}, [h('summary', { text: 'More' }), ...m.lines.map((l) => h('p', { class: 'dash-sub', text: l }))]) : null,
  ]);
}
