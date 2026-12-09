"""The Desk's Dashboard tab: how the organization stands. It only reads
status.json, which the organization's hourly pass copies into the data repo."""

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
            "loss": {"right_way": {"corrections": {"gur": {"dings": 4}, "gal": {"dings": 6}},
                                   "levels": {"task": {"did": 1, "of": 9}, "goal": {"did": 1, "of": 2}}}},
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
    pg.click("#list-desk")
    pg.click("#desk-tab-dashboard")
    pg.wait_for_selector(".dash-health")
    return pg


def texts(pg, sel):
    return pg.eval_on_selector_all(sel, "els => els.map(e => e.textContent)")


def test_dashboard_says_how_it_stands_in_plain_words(pages):
    gh = fake(status_file())
    pg = open_dashboard(pages, gh)
    assert pg.get_attribute("#desk-tab-dashboard", "aria-pressed") == "true"
    assert pg.get_attribute(".dash-health", "data-level") == "green"
    assert "dash-mark green" in pg.get_attribute("#desk-tab-dashboard b", "class")
    health = pg.text_content(".dash-health summary")
    assert "Working" in health and "4 runs going" in health and "Next check" in health
    pg.click(".dash-health summary")
    facts = pg.text_content(".dash-health dl")
    assert "Ready and waiting4 goals" in facts and "its kind is not a worker's" in facts and "no run started in 2 passes" in facts
    # What waits for him: his decisions on the Desk and his tasks from the organization.
    you = pg.text_content("#dash-you")
    assert "3 decisions wait for you; 1 blocks work now." in you
    assert "2 tasks from the organization are yours, about 1 h 35 min in all; the oldest since yesterday" in you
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
    assert "Gal: 3 waiting, about 40 minutes" in pg.text_content("#dash-other")
    assert "Bet b-way" in pg.text_content("#dash-workings") and not pg.is_visible("#dash-workings dl")
    assert gh.commits == []  # nothing is written from the tab
    # Gal sees his own counts, and Gur as the other founder.
    gal = open_dashboard(pages, gh, "gal")
    assert "3 tasks from the organization are yours" in gal.text_content("#dash-you")
    assert "Gur: 2 waiting" in gal.text_content("#dash-other")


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
    assert "dash-mark red" in pg.get_attribute("#desk-tab-dashboard b", "class")
    assert "Nothing is running right now." in pg.text_content("#dash-doing")

    def stale(s, _):
        s["fresh"]["built_at"] = il(150)
    lv, line, _ = level(stale)
    assert lv == "red" and "No news" in line and "No status has arrived since" in line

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
    assert lv == "amber" and "Slow" in line and "going for 3 h 2" in line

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
    assert "a chat, not by the hourly run" in pg.text_content(".dash-health dl")


def test_dashboard_with_no_status_yet_and_the_way_to_tasks(pages):
    gh = fake(None)
    pg = open_dashboard(pages, gh)
    assert pg.get_attribute(".dash-health", "data-level") == "grey"
    assert "hasn’t reached the app" in pg.text_content(".dash-health")
    assert "3 decisions wait for you" in pg.text_content("#dash-you")
    assert pg.query_selector("#dash-heading") is None and pg.query_selector("#dash-doing") is None
    pg.click("#dash-decisions")
    assert pg.get_attribute("#desk-tab-decisions", "aria-pressed") == "true"
    pg.wait_for_selector(".desk-card")
    # The tab is remembered, and a broken file is treated as no status.
    gh2 = FakeGitHub(text=gh.text, files={"desk.json": json.dumps(DESK), "status.json": "{ not json"})
    pg2 = open_dashboard(pages, gh2)
    assert pg2.get_attribute(".dash-health", "data-level") == "grey"
    assert pg2.evaluate("() => localStorage.getItem('desk.tab')") == "dashboard"
    # From the Dashboard straight to his own tasks.
    pg3 = open_dashboard(pages, fake(status_file()))
    pg3.click("#dash-tasks")
    assert pg3.is_hidden("#dlist") and pg3.is_visible("#add")
    assert pg3.get_attribute("#list-tasks", "aria-pressed") == "true"
    assert pg3.get_attribute("#who-mine", "aria-pressed") == "true"
