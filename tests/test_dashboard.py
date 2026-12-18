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
                         {"task": "keeper", "goal": "-", "since": il(9), "start": "b" * 32},
                         {"task": "member", "goal": "-", "since": il(4), "start": "c" * 32},
                         {"task": "member", "goal": "-", "since": il(6), "start": "d" * 32}],
                "health": {"stalled": False, "idle_passes": 0, "last_start": il(9), "since": None,
                           "ready_waiting": ["g-2", "g-3", "g-4", "g-5"],
                           "refused_rows": [{"row": "r1", "why": "its kind is not a worker's"}]},
                "alarm": f"{il(300)} | witness | no run started in 2 passes",
                "done_in_his_place": {"built": True, "count": 1, "last": "moved a rung"},
                "checker_catch": {"kind": "on-a-question", "caught": 1, "of": 1, "counts": False},
                "week": {"gur": {"room": 39.4}},
                "keeper_queue": {"soft": 40, "founders": 2, "oldest": il(0, days=-3), "oldest_hours": 75, "per_hour": 2,
                                 "clear_hours": 20.0, "full": True, "full_since": il(400),
                                 "history": [[il(120)[:13], 30], [il(0)[:13], 42]]},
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
    # The loss: three scores against their targets, and the founders' own page behind them.
    pillars = texts(pg, "#dash-loss .dash-prow")
    assert pillars == ["The right thingShort of its target", "The right wayOn target", "Working smoothly with youNo score yet"]
    assert "1 of 3 short of target" in pg.text_content("#dash-loss").replace("\n", "") or "1 of 3 short of target" in pg.inner_text("body")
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
    assert live[1].startswith("The keeper since")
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
    assert pg.get_attribute("#dash-ef-rules", "href").endswith("/org/engine/work-or-overhead.md")
    # Before the pass counts it, or when its count failed: one line, and the rest of the tab as before.
    for ef, line in ((None, "not counted yet"), ({"error": "KeyError"}, "not counted this pass (KeyError)")):
        st2 = status_file()
        if ef is not None:
            st2["status"]["state"]["efficiency"] = ef
        pg2 = open_dashboard(pages, fake(st2))
        assert line in pg2.text_content("#dash-efficiency")
        assert pg2.query_selector("#dash-loss") is not None and pg2.query_selector("#dash-own") is not None


def test_dashboard_shows_the_keepers_queue(pages):
    # Gur, 14 Dec: "add a visual of the queue to the dashboard"
    gh = fake(status_file())
    pg = open_dashboard(pages, gh)
    q = pg.text_content("#dash-queue")
    assert "42 faults waiting" in q and "2 of them your own dings" in q and "the oldest has waited 3 days" in q
    assert "It takes 2 an hour, so about 20 hours to clear with none new." in q
    assert pg.eval_on_selector_all("#dash-queue .dash-qbars i", "els => els.length") == 24
    assert pg.eval_on_selector_all("#dash-queue .dash-qbars i.gap", "els => els.length") == 22  # hours with no pass
    assert "full since" in pg.inner_text("body")
    # No queue in the status (an engine before keeperq.py): no section, nothing broken.
    st = status_file()
    del st["status"]["state"]["keeper_queue"]
    pg2 = open_dashboard(pages, fake(st))
    assert pg2.query_selector("#dash-queue") is None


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


def test_dings_waiting_for_a_fix_oldest_first(pages):
    """Gal's ding d-261213-08 (goal g-261213-k-09): every founder ding whose fix is not on main, its age and what it
    waits on, from state.dings_waiting; one line when the pass hasn't counted it, and the rest of the tab as before."""
    st = status_file()
    st["status"]["state"]["dings_waiting"] = {
        "built": True, "late_after_hours": 6, "count": 2, "late": 1,
        "dings": [  # out of order on purpose: the tab shows the oldest first
            {"ding": "dings/gur/d-261213-02.md", "founder": "gur", "at": il(120), "hours": 2.0, "age": "2h",
             "late": False, "waits": "trial t-261213-297 (running)"},
            {"ding": "dings/gal/d-261210-01.md", "founder": "gal", "at": il(0, days=-3), "hours": 74.2, "age": "3d 2h",
             "late": True, "waits": "gal's hands (goal g-261210-k-01)"},
        ]}
    pg = open_dashboard(pages, fake(st))
    box = pg.text_content("#dash-dings")
    assert "2 dings waiting for a fix · 1 of them 6 hours or more" in box
    rows = texts(pg, "#dash-dings li")
    assert rows[0].startswith("Gal’s d-261210-01: 3d 2h, waits on gal's hands (goal g-261210-k-01)")
    assert rows[0].endswith("6 hours or more")
    assert rows[1] == "Gur’s d-261213-02: 2h, waits on trial t-261213-297 (running)"
    assert pg.eval_on_selector_all("#dash-dings li.late", "els => els.map(e => e.dataset.id)") == ["d-261210-01"]
    assert "1 late" in pg.inner_text(".dash")

    # Every fix in: none.
    st0 = status_file()
    st0["status"]["state"]["dings_waiting"] = {"built": True, "late_after_hours": 6, "count": 0, "late": 0, "dings": []}
    pg0 = open_dashboard(pages, fake(st0))
    assert pg0.text_content("#dash-dings").strip() == "None: every ding’s fix is in."
    assert pg0.query_selector("#dash-dings li") is None

    # Before trial t-261213-248 lands, built false, or an error: one line, and the rest of the tab as before.
    for dw, line in ((None, "not counted yet"), ({"built": False, "error": "OSError: no dings"}, "not counted this pass (OSError: no dings)"),
                     ({"error": "ImportError: dingage"}, "not counted this pass (ImportError: dingage)"), ({"built": False}, "not counted this pass.")):
        st2 = status_file()
        if dw is not None:
            st2["status"]["state"]["dings_waiting"] = dw
        pg2 = open_dashboard(pages, fake(st2))
        assert pg2.text_content("#dash-dings").strip() == f"Dings waiting for a fix: {line}" + ("" if line.endswith(".") else ".")
        for other in ("#dash-loss", "#dash-doing", "#dash-queue", "#dash-own", "#dash-efficiency"):
            assert pg2.query_selector(other) is not None, other
