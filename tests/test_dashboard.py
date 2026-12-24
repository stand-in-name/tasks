"""The Org page: how the organization stands. It only reads status.json,
which the organization's pass copies into the data repo on every pass."""

import copy
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from conftest import FakeGitHub, connected
from test_desk import DESK

IL = ZoneInfo("Asia/Jerusalem")


def il(minutes_ago=0, days=0):
    """A time as the organization writes it: the clock in Israel, no offset."""
    return (datetime.now(IL) - timedelta(minutes=minutes_ago) + timedelta(days=days)).strftime("%Y-%m-%dT%H:%M")


def day(days):
    return (datetime.now(IL) + timedelta(days=days)).strftime("%Y-%m-%d")


def status_file():
    start = datetime.now(IL) - timedelta(days=10)
    return {
        "copied": {"at": "2026-01-01T00:00:00Z", "by": "the pass"},
        "plain": {
            "bets": {"b-1": {"name": "Do bakers want a night oven?", "predicts": "By Friday, three of five bakers say yes."}},
            "goals": {"g-1": "find what a night shift costs a bakery", "g-2": "list the ovens sold today", "g-3": "ask two bakers",
                      "g-4": "read the trade press", "g-5": "price a prototype"},
            "alarm": {"at": il(300), "title": "No work started since 10:00", "body": "Nothing has started."},
        },
        "status": {
            "fresh": {"built_at": il(5), "by": "safe-app", "next_pass": il(-55)},
            "state": {
                "running": "running",
                "live": [{"task": "worker", "goal": "g-1", "since": il(12), "start": "a" * 32},
                         {"task": "fixing-a-fault", "goal": "-", "since": il(9), "start": "b" * 32},
                         {"task": "member", "goal": "-", "since": il(4), "start": "c" * 32},
                         {"task": "member", "goal": "-", "since": il(6), "start": "d" * 32}],
                "health": {"stalled": False, "idle_passes": 0, "last_start": il(9), "since": None,
                           "ready_waiting": ["g-2", "g-3", "g-4", "g-5"],
                           "refused_rows": [{"row": "r1", "why": "its kind is not a worker's"}]},
                "alarm": f"{il(300)} | witness | no run started in 2 passes",
                "done_in_his_place": {"built": True, "count": 1, "last": "moved a rung"},
                "checker_catch": {"kind": "on-a-question", "caught": 1, "of": 1, "counts": False},
                "week": {"gur": {"room": 39.4}},
            },
            "waits": {"built": True,
                      "gur": {"count": 2, "minutes": 95, "oldest": il(0, days=-1), "items": []},
                      "gal": {"count": 3, "minutes": 40, "oldest": il(200), "items": []}},
            "path": {"stages": [{
                "id": f"b-{start:%y%m%d}-01", "name": "2 · Commit", "for": "End with one winner", "done_when": "Both say yes",
                "due": day(30),
                "milestones": [{"id": "m1", "date": day(-2), "what": "The shortlist marked", "done": True},
                               {"id": "m2", "date": day(5), "what": "A dossier per market", "done": False},
                               {"id": "m3", "date": day(20), "what": "The commit", "done": False}]}]},
            "bets": {"open": [
                {"id": "b-1", "kind": "direction", "predicts": "By Friday, three of five bak", "due": day(9), "interim_due": day(3),
                 "odds": "55", "stake": "S0", "rung": "go", "results": []},
                {"id": "b-way", "kind": "way", "predicts": "the checker catches 4 of 5", "due": day(40), "odds": "50", "stake": "S0",
                 "rung": "go", "results": []}]},
            "replans": {"entries": [{"at": il(900), "cause": "its bets were refused for a missing field"}]},
            "loss": {"as_of": il(5), "window_days": 3, "founders_view": "https://github.com/acme/safe/blob/main/view.md",
                     "pillars": {
                         "right_thing": {"label": "The right thing", "score": 0.83, "target": 0.4, "data": "ok",
                                         "days": [{"day": day(-1), "score": 0.8}, {"day": day(0), "score": None}]},
                         "right_thing_effort": {"label": "Our effort goes there", "score": 0.6, "target": 0.35, "data": "ok", "days": []},
                         "right_way": {"label": "The right way", "score": 0.2, "target": 0.35, "data": "ok", "days": []},
                         "with_them": {"label": "Working smoothly with you", "score": None, "target": 0.35, "data": "none", "days": []}}},
        },
    }


def fake(status):
    files = {"desk.json": json.dumps(DESK)}
    if status is not None:
        files["status.json"] = json.dumps(status)
    return FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}), files=files)


def open_dashboard(pages, gh, person="gur"):
    pg = pages.open(storage=connected(person, api=gh.base))
    pg.wait_for_function("() => !!window.__desk && window.__desk.desk.loaded && window.__desk.state.loaded && window.__desk.status.loaded")
    pg.click("#list-decide")
    pg.click("#list-dash")
    pg.wait_for_selector(".dash-health")
    return pg


def texts(pg, sel):
    return pg.eval_on_selector_all(sel, "els => els.map(e => e.textContent)")


def test_dashboard_says_how_it_stands_in_plain_words(pages):
    gh = fake(status_file())
    pg = open_dashboard(pages, gh)
    assert pg.get_attribute("#list-dash", "aria-pressed") == "true"
    assert pg.get_attribute(".dash-health", "data-level") == "green"
    assert "dash-mark green" in pg.get_attribute("#dash-n", "class")
    health = pg.text_content(".dash-health summary")
    assert "Working" in health and "4 pieces of work are running side by side" in health
    pg.click(".dash-health summary")
    facts = pg.text_content(".dash-health dl")
    assert "Ready and waiting4 goals" in facts and "Its kind is not a worker's" in facts and "No work started since 10:00." in facts
    assert "witness" not in facts and ";" not in facts and "UTC" not in facts
    assert "Next check by" in facts
    # The loss: four scores against their targets, and the founders' own page behind them.
    pillars = texts(pg, "#dash-loss .dash-prow")
    assert pillars == ["The right thingShort of its target", "Our effort goes thereShort of its target", "The right wayOn target", "Working smoothly with youNo score yet"]
    assert "2 of 4 short of target" in pg.text_content("#dash-loss").replace("\n", "") or "2 of 4 short of target" in pg.inner_text("body")
    assert pg.get_attribute("#dash-loss-view", "href") == "https://github.com/acme/safe/blob/main/view.md"
    assert pg.query_selector("#dash-you") is None  # the counts are on the pages' own buttons
    # The stage as a line of milestones, the direction bets as their questions.
    assert "Stage 2 · Commit" in pg.text_content("#dash-heading h3")
    assert "Day 11 of 40" in pg.text_content(".dash-ends")
    stops = texts(pg, ".dash-stops li")
    assert len(stops) == 3 and "The shortlist marked ✓" in stops[0] and stops[1].endswith("next")
    assert pg.eval_on_selector_all(".dash-stop", "els => els.length") == 3
    assert texts(pg, ".dash-bet h4") == ["Do bakers want a night oven?"]  # the way bet stays in the workings
    chips = pg.text_content(".dash-bet .desk-chips")
    assert "No result yet" in chips and "First check" in chips and "Settles by" in chips
    assert "By Friday, three of five bakers say yes." in pg.text_content(".dash-bet details")
    # Doing now and next, in the goals' own words, never their ids.
    live = texts(pg, "#dash-live li")
    assert live[0].startswith("A worker since") and live[0].endswith("Find what a night shift costs a bakery")
    assert live[1].startswith("The update loop since")
    assert len(live) == 3 and live[2].startswith("A member × 2 since") and live[2].endswith("Filing what a founder said")
    assert texts(pg, "#dash-next li") == ["List the ovens sold today", "Ask two bakers", "Read the trade press", "and 1 more"]
    assert "g-1" not in pg.text_content("#dash-doing")
    assert "Done in your place this week: 1 · changed its own plan: 1" in pg.text_content("#dash-own")
    assert "Gal: 2 choices to make, 0 steps for his hands." in pg.text_content("#dash-other")
    assert "Bet b-way" in pg.text_content("#dash-workings") and not pg.is_visible("#dash-workings dl")
    # Nothing is written from the page; the only commit is the phone saying which build it runs.
    assert gh.commits == []
    # Gal sees Gur as the other founder.
    gal = open_dashboard(pages, gh, "gal")
    assert "Gur: 3 choices to make, 0 steps for his hands; 1 blocks work." in gal.text_content("#dash-other")


def test_health_turns_red_or_amber_and_says_why(pages):
    def level(change, person="gur"):
        st = status_file()
        change(st["status"], st)
        pg = open_dashboard(pages, fake(st), person)
        return pg.get_attribute(".dash-health", "data-level"), pg.text_content(".dash-health summary"), pg

    def stalled(s, _):
        s["state"]["health"].update(stalled=True, since=il(190), idle_passes=3)
        s["state"]["live"] = []
    lv, line, pg = level(stalled)
    assert lv == "red" and "Stalled" in line and "No work has started since" in line and "4 goals are ready" in line
    assert "dash-mark red" in pg.get_attribute("#dash-n", "class")
    assert "Nothing is running right now." in pg.text_content("#dash-doing")

    def stale(s, _):
        s["fresh"]["built_at"] = il(150)
    lv, line, _ = level(stale)
    assert lv == "red" and "No news" in line and "No check has finished since" in line

    def stopped(s, _):
        s["state"]["running"] = f"stopped by gal at {il(30)}"
    lv, line, _ = level(stopped)
    assert lv == "red" and "Stopped by Gal" in line and "go on" in line

    def other_writer(s, _):
        s["fresh"]["by"] = "agent-worker"
    lv, line, _ = level(other_writer)
    assert lv == "red" and "Not from the safe" in line

    def long_run(s, _):
        s["state"]["live"][0]["since"] = il(200)
    lv, line, _ = level(long_run)
    assert lv == "amber" and "Slow" in line and "running for 3 h 2" in line

    def idle(s, _):
        s["state"]["health"]["idle_passes"] = 1
        s["state"]["live"] = []
    lv, line, _ = level(idle)
    assert lv == "amber" and "started nothing" in line

    def by_hand(_, f):
        f["copied"]["by"] = "a chat"
    lv, line, pg = level(by_hand)
    assert lv == "green"
    pg.click(".dash-health summary")
    assert "a chat, not by the organization" in pg.text_content(".dash-health dl")


def test_health_follows_the_pass_marks(pages):
    """Gal's ding d-261212-11: the card stayed green an hour while every pass froze. The router marks each pass's
    start and end in the copy; the card reads them, and a status past 45 minutes is late."""
    def level(pass_mark, built_ago=5):
        st = status_file()
        st["status"]["fresh"]["built_at"] = il(built_ago)
        if pass_mark is not None:
            st["pass"] = pass_mark
        pg = open_dashboard(pages, fake(st))
        pg.click(".dash-health summary")
        return pg.get_attribute(".dash-health", "data-level"), pg.text_content(".dash-health summary"), pg

    lv, line, pg = level({"started": il(3), "ended": None, "finished": None}, built_ago=40)
    assert lv == "green" and "checking its work now, since" in line
    assert "Checking now" in pg.text_content(".dash-health dl")
    assert "As of" in pg.text_content("#dash-doing")  # what runs is from the last finished check

    lv, line, _ = level({"started": il(20), "ended": None, "finished": None}, built_ago=40)
    assert lv == "red" and "Stuck" in line and "never finished" in line

    lv, line, _ = level({"started": il(30), "ended": il(25), "finished": False}, built_ago=40)
    assert lv == "amber" and "stopped before it finished" in line

    lv, line, _ = level({"started": il(52), "ended": il(50), "finished": True}, built_ago=50)
    assert lv == "amber" and "Late" in line and "due about every half hour" in line

    lv, line, _ = level({"started": il(90), "ended": il(85), "finished": False}, built_ago=100)
    assert lv == "red" and "No news" in line and "starting but not finishing" in line

    lv, line, _ = level({"started": il(2), "ended": None, "finished": None}, built_ago=100)
    assert lv == "amber" and "Catching up" in line

    lv, line, pg = level({"started": il(6), "ended": il(5), "finished": True})
    assert lv == "green" and "As of" not in pg.text_content("#dash-doing")
    for bad in (";", "UTC", "drv-"):
        assert bad not in pg.text_content(".dash-health")


def test_dashboard_with_no_status_yet(pages):
    gh = fake(None)
    pg = open_dashboard(pages, gh)
    assert pg.get_attribute(".dash-health", "data-level") == "grey"
    assert "hasn’t reached the app" in pg.text_content(".dash-health")
    assert pg.query_selector("#dash-heading") is None and pg.query_selector("#dash-doing") is None
    assert pg.query_selector("#dash-loss") is None
    # The page is remembered, and a broken file is treated as no status.
    gh2 = FakeGitHub(text=gh.text, files={"desk.json": json.dumps(DESK), "status.json": "{ not json"})
    pg2 = open_dashboard(pages, gh2)
    assert pg2.get_attribute(".dash-health", "data-level") == "grey"
    assert pg2.evaluate("() => localStorage.getItem('desk.tab')") == "dashboard"
    # To do takes him back to the board.
    pg2.click("#list-tasks")
    assert pg2.is_hidden("#dlist") and pg2.is_visible("#add")
    assert pg2.get_attribute("#list-tasks", "aria-pressed") == "true"
    assert pg2.get_attribute("#list-dash", "aria-pressed") == "false"


def test_work_against_overhead_for_today_and_yesterday(pages):
    """g-261212-k-02: the share of steps on work against overhead, an estimate, and a line when it isn't counted."""
    st = status_file()
    by = lambda w, s, c, m, r: {"work": {"runs": 1, "steps": w}, "self-repair": {"runs": 1, "steps": s},
                                "checking": {"runs": 1, "steps": c}, "messaging": {"runs": 1, "steps": m},
                                "rewriting": {"runs": 0, "steps": r}, "unclassed": {"runs": 0, "steps": 0}}
    st["status"]["state"]["efficiency"] = {
        "today": {"day": day(0), "runs": 67, "steps": 186, "by_class": by(12, 135, 15, 24, 0), "unclassed": 0},
        "yesterday": {"day": day(-1), "runs": 438, "steps": 200, "by_class": by(20, 150, 10, 20, 0), "unclassed": 2},
        "overhead_is": ["self-repair", "checking", "messaging", "rewriting"], "estimate": True}
    pg = open_dashboard(pages, fake(st))
    rows = texts(pg, "#dash-efficiency .dash-ef")
    assert rows[0].startswith("Today: Work 6%, overhead 94% (self-repair 73%, checking 8%, messaging 13%, rewriting 0%)")
    assert "186 steps in 67 runs" in rows[0] and "unclassed" not in rows[0]
    assert rows[1].startswith("Yesterday: Work 10%, overhead 90%") and "2 unclassed" in rows[1]
    assert "An estimate: steps, not tokens." in pg.text_content("#dash-efficiency")
    assert pg.get_attribute("#dash-ef-rules", "href").endswith("/start-up/blob/main/engine/work-or-overhead.md")
    # Before the pass counts it, or when its count failed: one line, and the rest of the tab as before.
    for ef, line in ((None, "not counted yet"), ({"error": "KeyError"}, "not counted this pass (KeyError)")):
        st2 = status_file()
        if ef is not None:
            st2["status"]["state"]["efficiency"] = ef
        pg2 = open_dashboard(pages, fake(st2))
        assert line in pg2.text_content("#dash-efficiency")
        assert pg2.query_selector("#dash-loss") is not None and pg2.query_selector("#dash-own") is not None


def test_dashboard_has_no_keepers_queue(pages):
    # The keeper was retired on 19 Dec and its queue cut from the engine on 20 Dec: an old status's queue shows nothing.
    st = status_file()
    st["status"]["state"]["keeper_queue"] = {"soft": 40, "founders": 2}
    pg = open_dashboard(pages, fake(st))
    assert pg.query_selector("#dash-queue") is None


def test_a_quiet_org_shows_on_every_page(pages):
    """Gur, 16 Dec (g-261216-gur-05): the clerk's quiet alarm rang 12 hours late because GitHub's schedule ran 7 times
    in 5 days. The app's own clock says it on the page he opens, not only on the Org page."""
    st = status_file()
    st["status"]["fresh"]["built_at"] = il(150)
    pg = open_dashboard(pages, fake(st))
    assert pg.query_selector(".desk-quiet") is None  # the Org page says it in its own card
    pg.click("#list-decide")
    pg.wait_for_selector(".desk-quiet")
    assert "No news" in pg.text_content(".desk-quiet") and "No check has finished since" in pg.text_content(".desk-quiet")

    fresh = status_file()
    pg = open_dashboard(pages, fake(fresh))
    pg.click("#list-decide")
    pg.wait_for_selector("#dlist")
    assert pg.query_selector(".desk-quiet") is None


def searching(main_goal, gal=(), gur=()):
    s = status_file()
    s["status"]["state"]["health"]["main_goal"] = main_goal
    s["status"]["waits"]["gal"]["main_goal"] = list(gal)
    s["status"]["waits"]["gur"]["main_goal"] = list(gur)
    return s


def moving(**kw):
    return dict({"built": True, "goals": ["g-1"], "last_step": il(9), "excused": False, "idle": False, "idle_hours": 0}, **kw)


def test_the_search_shows_what_waits_on_whom_and_what_is_prepared(pages):
    """Gal, 19 Dec: "it needs to be totally transparent to us that it's waiting, and to prepare everything it needs"."""
    gal = {"goal": "g-1", "founder": "gal", "waits_on": "card:pick", "since": il(200), "prepared": "results/g-1/a/w1.md; results/g-1/b.md (the pack)",
           "next_without_him": "the ovens are priced"}
    gur = {"goal": "g-9", "founder": "gur", "waits_on": "g-3", "since": day(-2), "prepared": "a list of <b>names</b>", "next_without_him": "none"}
    pg = open_dashboard(pages, fake(searching(moving(), gal=[gal], gur=[gur])))
    rows = texts(pg, "#dash-search li")
    assert len(rows) == 2
    assert rows[0].startswith("Waits on you since") and "on your To do page" in rows[0]  # gur's own first
    assert "Goal g-9" in rows[0] and "Prepared: a list of <b>names</b>" in rows[0] and "Meanwhile" not in rows[0]
    assert rows[1].startswith("Waits on Gal since") and "on the Decide page" in rows[1]
    assert "Find what a night shift costs a bakery" in rows[1] and "Meanwhile: the ovens are priced" in rows[1]
    assert "b.md (the pack)" in rows[1]  # its words are kept beside its links
    assert pg.eval_on_selector_all("#dash-search a", "els => els.map(e => e.href)") == [
        "https://github.com/stand-in-name/start-up/blob/main/results/g-1/a/w1.md",
        "https://github.com/stand-in-name/start-up/blob/main/results/g-1/b.md"]


def test_the_search_says_when_it_last_moved_and_when_it_stands_still(pages):
    pg = open_dashboard(pages, fake(searching(moving())))
    said = pg.text_content("#dash-search")
    assert "Last piece of work on the search: " in said and "No wait with its material ready is listed." in said
    assert pg.query_selector("#dash-search .dash-still") is None
    pg = open_dashboard(pages, fake(searching(moving(idle=True, idle_hours=5, last_step=il(0, days=-3)))))
    assert pg.text_content("#dash-search .dash-still").startswith(f"Nothing has started on the search since {int(day(-3)[8:])} ")
    pg = open_dashboard(pages, fake(searching(moving(excused=True), gal=[{"goal": "g-1", "waits_on": "card:pick", "prepared": "results/g-1/b.md"}])))
    assert "1 thing waits on Gal" in pg.inner_text("body").replace("\n", " ")
    assert "Every open part of the search waits on Gal." in pg.text_content("#dash-search")


def test_no_search_section_when_the_count_is_missing_or_failed(pages):
    """An older status, or a count that failed, never reads as "nothing waits"."""
    for s in (status_file(), searching({"built": False, "error": "x"})):
        pg = open_dashboard(pages, fake(s))
        assert pg.query_selector("#dash-search") is None


def weeks(**way):
    s = status_file()
    s["status"]["way"] = way
    return s


IN_SHORT = ("You commit on Sun 31 Jan. This week turns on\nthe ovens (`g-1`).\n\n**This week, Gur:** mark the list.\n"
            "**This week, Gal:** price the oven.\n\n- <b>Dana</b> first\n- then Roy")


def test_the_weeks_show_the_top_of_the_last_page_and_open_it(pages):
    """Both, 13 Dec (L-261213-wayh, L-261213-wayg): the way page is seen on the Org page."""
    pg = open_dashboard(pages, fake(weeks(built=True, page="results/g-7/r-1/w1.md", at=day(0) + " 00:01", in_short=IN_SHORT + " " + "x" * 400)))
    assert texts(pg, "#dash-weeks p") == [
        "You commit on Sun 31 Jan. This week turns on the ovens (g-1).", "This week, Gur: mark the list.",
        "This week, Gal: price the oven.", "<b>Dana</b> first", "then Roy " + "x" * 400, "Open the whole page"]
    assert texts(pg, "#dash-weeks b") == ["This week, Gur:", "This week, Gal:"]
    assert len(pg.query_selector_all("#dash-weeks .dash-point")) == 2
    assert pg.get_attribute("#dash-weeks a", "href") == "https://github.com/stand-in-name/start-up/blob/main/results/g-7/r-1/w1.md"
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert "as of 00:01" in pg.inner_text("body") and pg.query_selector("#dash-weeks .dash-still") is None


def test_a_page_of_weeks_older_than_its_sunday_says_so(pages):
    pg = open_dashboard(pages, fake(weeks(built=True, page="results/g-7/r-1/w1.md", at=day(-9) + "T08:00+02:00", in_short="All is set.")))
    assert "No newer page has passed its check" in pg.text_content("#dash-weeks .dash-still")


def test_no_weeks_section_before_a_page_has_passed(pages):
    for s in (status_file(), weeks(built=False, why="no checked page yet"), weeks(built=True, page="x", at="", in_short=""), weeks(built=True, in_short=["x"])):
        pg = open_dashboard(pages, fake(s))
        assert pg.query_selector("#dash-weeks") is None and pg.query_selector("#dash-heading") is not None


def test_when_a_page_of_weeks_is_last_weeks_and_when_the_section_goes(pages):
    """Sunday's page is due with them by 08:00; from noon an older one is said to be old, in Israel's time."""
    pg = open_dashboard(pages, fake(status_file()))
    said = pg.evaluate("""async () => {
      const { dashModel } = await import('./dash.js');
      const at = (page, now) => {
        const w = dashModel({ status: { way: { built: true, page: 'a/b.md', at: page, in_short: 'You\\nGur: a\\n**Gal:** b\\n1. c' } } }, { now: Date.parse(now) }).weeks;
        return w && [w.old, w.lines.length];
      };
      return [at('2026-12-24T18:00+02:00', '2026-12-27T11:59+02:00'), at('2026-12-24T18:00+02:00', '2026-12-27T12:00+02:00'),
        at('2026-12-27 06:30', '2027-01-03T11:00+02:00'), at('2026-12-27 06:30', '2027-01-03T12:30+02:00'),
        at('2027-01-31 06:30', '2027-01-31T23:59+02:00'), at('2027-01-31 06:30', '2027-02-01T00:00+02:00')];
    }""")
    assert said == [[False, 3], [True, 3], [False, 3], [True, 3], [False, 3], None]


# --- the health graphs (graphs.js; Gur, 23 Dec 2026, L-261223-hg01) ---


def trends(now=None):
    """As start-up's engine/trends.py writes it: seven days, the last one today."""
    row = lambda i: {"came_in": 10 + i, "closed": 12, "runs": 100, "steps": 200, "venture_steps": 8, "changes": {"T2": 3},
                     "rungs": {"1": 50, "2": 30, "3": 15, "0": 5}, "fixes": 4, "fixes_back": 1 if i == 6 else 0,
                     "fixes_by_rung": {"1": [4, 1 if i == 6 else 0]},
                     "steps_by_kind": {"checker": 120, "worker": 40, "test-arm": 20, "test-judge": 10, "landing": 6, "librarian": 4}}
    hours = {il(60 * k)[:13]: 40 + k for k in range(0, 40)}  # one closed an hour: 40 open now
    goals = {"from": day(-6), "steps": 1000, "top": [
        {"goal": "g-9", "words": "learn what " + "a night oven " * 12 + "costs", "track": "venture", "steps": 60, "runs": 6, "by": {"worker": 20, "checker": 30, "odd": 10}},
        {"goal": "g-8", "words": "tidy up", "track": "organization", "steps": 40, "runs": 4, "by": {"worker": 10, "checker": 30}}],
        "others": {"goals": 30, "steps": 400}, "methods": {"checker": [600, 200], "worker:on-a-question": [100, 10], "worker:writing-methods": [80, 20], "writing-methods": [60, 10], "test-judge": [50, 10], "librarian": [20, 5],
                    "worker:-": [5, 1], "keeper": "x"},
        "no_goal": {"fixes": {"steps": 300}, "handed": {"steps": 60}, "methods": {"steps": 100}, "upkeep": {"steps": 40, "by": {"keeper": 25, "checker": 15}}}}
    return {"built": True, "goals": {**goals, "to": day(0)}, "at": il(4), "days": {day(-i): row(i) for i in range(7)}, "open_by_hour": hours,
            "runs_3h": {il(60 * k)[:13]: {"1": 5, "2": 3, "3": 1} for k in range(0, 40, 3)},
            "closed_total": 80, "landed": {}, "fixed_no_record": 9, "pauses": []}


def with_trends(change=None):
    st = status_file()
    st["status"]["trends"] = trends()
    st["status"]["now"] = {"faults": {"waiting": 40, "waiting_no_fix": 30, "waiting_fix_tried": 10, "oldest_waiting": il(0, days=-3)},
                           "goals": [{"goal": f"g-{i}", "title": f"goal number {i}", "track": "venture" if i == 1 else "organization"} for i in range(1, 8)]}
    if change:
        change(st)
    return st


def test_the_graphs_answer_in_words(pages):
    pg = open_dashboard(pages, fake(with_trends()))
    answers = texts(pg, ".gr-answer")
    assert answers[0] == "40 open now, down from 64 a day before"
    assert answers[1] == "Today yes: 10 came in, 12 were closed"
    assert answers[2] == "Yes. 100 runs today: 50% on rung 1, 30% on 2, 15% on 3"
    assert answers[3] == "4% of the work today"
    assert answers[4] == "1 of the 28 that went in these 7 days came back"
    assert answers[5] .startswith("Checkers, with 66% of the steps, ")
    assert "The fault queue is shrinking: 40 open" in pg.text_content(".dash-health summary")
    assert "4% of today’s work reached the venture." in pg.text_content(".dash-health summary")
    assert "standing in for tokens" in pg.text_content("#gr-usage") and "9 more were closed as fixed with no record" in pg.text_content("#gr-fixes")
    # The numbers behind each one, on a tap.
    assert not pg.is_visible("#gr-flow table")
    pg.click("#gr-flow summary")
    assert pg.is_visible("#gr-flow table") and len(texts(pg, "#gr-flow tbody tr")) == 7
    assert "no fix has started on 30, and one was tried on 10" in pg.text_content("#gr-queue")
    # Gal's work against overhead is a tap under the venture's graph, once.
    assert pg.eval_on_selector_all("#dash-efficiency", "els => els.length") == 1
    assert pg.query_selector("#gr-venture #dash-efficiency") is not None
    # The goals being worked, five and the rest on a tap.
    assert texts(pg, "#dash-goals li")[0] == "Find what a night shift costs a bakeryventure" and len(texts(pg, "#dash-goals li")) == 5
    assert pg.text_content("#dash-goals-more summary") == "and 2 more"
    assert pg.evaluate("() => document.documentElement.scrollWidth <= innerWidth")


def used(**more):
    c = {"used": 2945, "worth": 633, "against": 1751, "times": 2.77, "runs": 2214, "nothing": 0.075,
         "rows": {"founders, waiting": {"usd": 741}, "founders, new": {"usd": 582}, "venture, waiting": {"usd": 37}, "venture, new": {"usd": 75},
                  "own, waiting": {"usd": 302}, "own, new": {"usd": 897}, "keeping": {"usd": 286}, "bets": {"usd": 20}, "not placed": {"usd": 4}},
         "own_new_by_kind": {"fix": 568, "method review": 195}, "runs_by_rung": {"1": 1070, "2": 908}, "steps_by_rung": {"1": 3843, "2": 5265}}
    return {"built": True, "at": il(0), "ran": 12.4, "now": c, "first": c, "gal": {"times": 2.8, "nothing": 0.075, "own_new": 0.3}, **more}


def with_waste(w):
    return with_trends(lambda st: st["status"].update(waste=w))


def test_use_since_the_switch_on(pages):
    pg = open_dashboard(pages, fake(with_waste(used(ran=40, verdict="no better", says="The way it chooses what to run is still the trouble."))))
    card = pg.text_content("#dash-waste")
    assert texts(pg, "#dash-waste .gr-answer")[0].startswith("In its first 29 hours of running it used about $1,751 on what was waiting")
    assert "worth about $633, so that is 2.8 times. In Gal’s 29 hours it was 2.8." in card and "still the trouble" in card
    assert pg.eval_on_selector_all("#dash-waste tbody tr:nth-child(3) td", "els => els.map(e => e.textContent)") == ["10%", "30%"]
    assert not pg.is_visible("#dash-waste details p")
    pg.click("#dash-waste summary")
    assert "messages, planning and reading, up to $10 an hour" in card and "All of it in those 29 hours" in card
    assert "repairs to itself $568" in card and "7.5% of the work" in card and pg.is_visible("#dash-waste details p")
    assert pg.evaluate("() => document.documentElement.scrollWidth <= innerWidth")


def test_use_says_when_it_is_too_early_or_broken(pages):
    pg = open_dashboard(pages, fake(with_waste(used(error="2026-12-24T09:00 KeyError: 'x'"))))
    card = pg.text_content("#dash-waste")
    assert "In 12 hours of running" in card and "Too early for a verdict" in card and "The last count failed" in card
    assert "KeyError" not in card
    assert "come back as work three to seven days later" in pg.text_content("#dash-waste-caveat")
    for w, said in ((used(ran=40, verdict="none", says="No verdict: 9% of the use couldn't be placed."), "Too much of it can’t be placed"),
                    ({"built": False, "error": "x"}, "could not begin")):
        pg = open_dashboard(pages, fake(with_waste(w)))
        card = pg.text_content("#dash-waste")
        assert said in card and "2.8" not in card
    none = used()
    none["now"]["times"], none["now"]["worth"] = None, 0
    assert "Nothing was waiting at the start" in open_dashboard(pages, fake(with_waste(none))).text_content("#dash-waste .gr-answer")
    pg = open_dashboard(pages, fake(with_trends()))
    assert pg.query_selector("#dash-waste") is None  # nothing counted, nothing shown


def test_what_the_goals_used(pages):
    pg = open_dashboard(pages, fake(with_trends()))
    card = pg.text_content("#gr-goals")
    assert "the top one took 60 steps, 6% of all" in card and "checking took 60% of the steps" in card and "Work on no goal took 50% of all steps" in card
    rows = texts(pg, "#gr-goals li")
    assert "…venture60" in rows[0] and rows[1].endswith("40") and "venture" not in rows[1]
    # The same colour is the same agent, in the pie and in every bar; an unknown type is grey, never dropped.
    assert pg.eval_on_selector_all("#gr-goals li:first-child i", "els => els.map(e => e.className)") == ["gr-k1", "gr-k2", "gr-k0"]
    rest = texts(pg, "[data-table=goals-rest] tbody tr")
    assert rest[1] == "The other 30 goals40040%" and rest[2] == "On no goal: mending faults, with the tests of each fix30030%"
    # By method, a worker's under the one it was given: which work the hardest, in all and for one run.
    m = pg.text_content("#gr-methods .gr-answer")
    assert m == "Checking, with 66% of all steps. The most for one run: Finding an answer, 10.0 steps"
    rows = texts(pg, "[data-table=methods] tbody tr")
    assert len(rows) == 7 and "No method named" in rows[5] and rows[6].startswith("All915")
    assert rows[1] == "Writing methods14080304.7"  # its own agents' and the workers' tasks by it: one method, one row
    assert pg.eval_on_selector_all("#gr-methods li:nth-child(2) i", "els => els.map(e => e.className)") == ["gr-k2", "gr-k8"]
    assert rest[-1] == "All1,000100%"
    assert "keeper (no longer runs) 25 and checkers 15" in rest[5]
    assert "Blind judge" in pg.text_content("[data-table=usage]")
    assert pg.evaluate("() => document.documentElement.scrollWidth <= innerWidth")

    def before(st):  # a status from before the count by goal: the other graphs stand
        del st["status"]["trends"]["goals"]
    old = open_dashboard(pages, fake(with_trends(before)))
    assert old.query_selector("#gr-goals") is None and old.query_selector("#gr-usage") is not None


def test_the_pie_keeps_its_colours(pages):
    def swap(st):
        st["status"]["trends"]["goals"]["methods"] = {"worker:fix": [100, 9], "worker:design": [20, 2], "checker": [40, 9], "somebody-new": [5, 1]}
    a = open_dashboard(pages, fake(with_trends()))
    b = open_dashboard(pages, fake(with_trends(swap)))
    key = lambda pg: dict(zip([t.rsplit(" ", 1)[0] for t in texts(pg, ".gr-pie li")],
                              pg.eval_on_selector_all(".gr-pie .gr-key", "els => els.map(e => e.className)")))
    assert key(a)["Checkers"] == key(b)["Checkers"] and key(a)["Workers"] == key(b)["Workers"]
    assert "Somebody new" in b.text_content("#gr-usage table") and "All others" in key(b)


def test_what_was_not_counted_is_never_zero(pages):
    def gone(st):
        t = st["status"]["trends"]
        del t["days"][day(-3)]
        t["days"][day(-4)]["closed"] = None
    pg = open_dashboard(pages, fake(with_trends(gone)))
    rows = pg.eval_on_selector_all("#gr-flow tbody tr", "els => els.map(e => [...e.children].map(c => c.textContent))")
    assert rows[3][1:] == ["not counted", "not counted"] and rows[2][1:] == ["14", "not counted"]
    # No history yet: the page as it was, with no graphs.
    old = open_dashboard(pages, fake(status_file()))
    assert old.query_selector("#dash-graphs") is None and old.query_selector("#dash-efficiency") is not None
    # A count that failed says how old the graphs are.
    def failed(st):
        st["status"]["trends"].update(at=il(200), error="trends: KeyError")
    assert "as of" in open_dashboard(pages, fake(with_trends(failed))).inner_text(".dash")


def test_numbers_that_do_not_read_never_take_the_page_down(pages):
    for key, bad in (("at", "soon"), ("open_by_hour", {"x": 3, il(5)[:13]: "many"}), ("runs_3h", {"x": 1}), ("days", {day(0): {"steps_by_kind": {"constructor": 3}}}),
                     ("days", {day(0): 7}), ("pauses", [None, {"from": "x"}]), ("off", {"why": "no time"}), ("goals", {"steps": 5, "top": [None, {"steps": "x"}, {"steps": 3, "by": 4}]}), ("goals", 7), ("goals", {"steps": 5, "methods": {"a": 1, "b": [1], "constructor": [2, 1]}}), ("open_by_hour", [])):
        def change(st, key=key, bad=bad):
            st["status"]["trends"][key] = bad
        pg = open_dashboard(pages, fake(with_trends(change)))
        assert pg.query_selector("#dash-doing") is not None, key
        assert "NaN" not in pg.inner_text(".dash") and "native code" not in pg.inner_text(".dash"), key
    def none(st):
        st["status"]["trends"] = {"built": False, "error": "trends: JSONDecodeError"}
    pg = open_dashboard(pages, fake(with_trends(none)))
    assert "could not count" in pg.text_content("#dash-graphs-problem") and pg.query_selector("#dash-efficiency") is not None


def test_graphs_nobody_renewed_claim_nothing_about_now(pages):
    def dead(st):
        t = st["status"]["trends"]
        st["status"]["fresh"]["built_at"] = t["at"] = il(600)
        t["open_by_hour"] = {k: v for i, (k, v) in enumerate(t["open_by_hour"].items()) if i >= 10}
    pg = open_dashboard(pages, fake(with_trends(dead)))
    answers = texts(pg, ".gr-answer")
    assert answers[0].startswith("50 open at the last count") and answers[2].startswith("Not known since the last count.")
    assert "as of" in pg.inner_text(".dash").lower()


def test_a_queue_that_grows_for_six_hours_turns_the_card_amber(pages):
    def grow(st):
        st["status"]["trends"]["open_by_hour"] = {il(60 * k)[:13]: 90 - k for k in range(0, 40)}
    pg = open_dashboard(pages, fake(with_trends(grow)))
    assert pg.get_attribute(".dash-health", "data-level") == "amber"
    assert "growing, for 6 hours now: 90 open, up from 66" in pg.text_content(".dash-health summary")

    def gap(st):  # the same growth with hours nobody counted in it says nothing about six hours
        h = {il(60 * k)[:13]: 90 - k for k in range(0, 40)}
        st["status"]["trends"]["open_by_hour"] = {k: v for i, (k, v) in enumerate(h.items()) if not 1 <= i <= 5}
    assert open_dashboard(pages, fake(with_trends(gap))).get_attribute(".dash-health", "data-level") == "green"


def test_off_is_said_and_not_a_failure(pages):
    def off(started):
        def change(st):
            st["status"]["fresh"]["built_at"] = il(300)
            st["status"]["trends"].update(at=il(300), off={"since": il(295), "why": "Gal stopped it, and it starts on Gur's word."})
            st["pass"] = {"started": il(started), "ended": il(started - 3), "finished": False}
        return change
    pg = open_dashboard(pages, fake(with_trends(off(302))))
    card = pg.text_content(".dash-health summary")
    assert pg.get_attribute(".dash-health", "data-level") == "grey" and "Off" in card and "on Gur's word" in card
    assert "When it stopped, 40 faults were open" in card
    assert texts(pg, ".gr-answer")[0].startswith("40 open when it stopped") and texts(pg, ".gr-answer")[2].startswith("No, it is off.")
    assert "off" in texts(pg, "#gr-queue .gr-off")
    assert "Nothing starts while it is off." in pg.text_content("#dash-doing")
    # A check that starts after it ends it by itself, and the page speaks of that check again.
    back = open_dashboard(pages, fake(with_trends(off(20))))
    assert "Off" not in back.text_content(".dash-word") and back.get_attribute(".dash-health", "data-level") != "grey"


def test_late_complaints_show_with_their_age(pages):
    def late(st):
        st["status"]["state"]["dings_waiting"] = {"dings": [
            {"founder": "gal", "at": il(600), "title": "the desk is slow", "holder": "a fix under way", "late": True},
            {"founder": "gur", "at": il(60), "title": "too new", "holder": "x", "late": False}]}
    pg = open_dashboard(pages, fake(with_trends(late)))
    assert "1 complaint from you two not mended within 6 hours" in pg.text_content("#dash-late summary")
    assert "The desk is slow" in pg.text_content("#dash-late") and "Too new" not in pg.text_content("#dash-late")
