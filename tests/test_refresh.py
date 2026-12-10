"""Pull to refresh (Gur, 10 Dec 2026): a pull down from the top of the app
fetches the lists again without leaving it, and loads a newer build if GitHub
Pages serves one."""

import json

from conftest import FakeGitHub, connected
from test_desk import DESK, open_desk

PULL = """(dy) => {
  const t = (y) => new Touch({ identifier: 1, target: document.body, clientX: 100, clientY: y });
  const fire = (type, y) => document.dispatchEvent(new TouchEvent(type, {
    touches: type === 'touchend' ? [] : [t(y)], changedTouches: [t(y)], bubbles: true }));
  fire('touchstart', 100);
  for (let y = 100; y <= 100 + dy; y += 20) fire('touchmove', y);
  fire('touchend', 100 + dy);
}"""


def fake():
    return FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                      files={"desk.json": json.dumps(DESK)})


def put(gh, path, data):
    text = json.dumps(data)
    gh.files[path] = [text, FakeGitHub._sha(text)]


def test_a_pull_from_the_top_fetches_the_lists_again(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    assert pg.is_hidden("[data-id=fresh]")
    desk = json.loads(gh.files["desk.json"][0])
    desk["decisions"].append({"id": "fresh", "weight": 1, "kind": "decide", "for": "gur",
                              "title": "A brand new card", "change": "New.", "options": ["Yes", "No"]})
    put(gh, "desk.json", desk)
    put(gh, "tasks.json", {"version": 1, "topics": [], "people": [], "nextNum": 2, "tasks": [
        {"id": "t1", "num": 1, "text": "Do: a fresh step", "topic": "inbox", "state": "normal", "owner": "gur",
         "note": "", "created": "2026-12-10T20:00:00Z"}]})
    # A short pull does nothing.
    pg.evaluate(PULL, 60)
    pg.wait_for_timeout(300)
    assert pg.is_hidden("[data-id=fresh]")
    pg.evaluate(PULL, 240)
    pg.wait_for_selector("[data-id=fresh]")
    pg.wait_for_function("() => document.getElementById('todo-n').textContent === '1'")
    pg.wait_for_function("() => document.getElementById('snackbar-text').textContent === 'Up to date'")
    assert pg.evaluate("() => location.search") == ""


def test_a_pull_loads_a_newer_build(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.route("**/version.json*", lambda r: r.fulfill(status=200, content_type="application/json",
                                                     body='{"build": "2099-01-01.1"}'))
    pg.evaluate("() => { window.__notReloaded = true; }")
    with pg.expect_navigation():
        pg.evaluate(PULL, 240)
    assert pg.evaluate("() => window.__notReloaded") is None


def test_no_pull_under_an_open_sheet(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.click("#settings-btn")
    pg.evaluate(PULL, 240)
    pg.wait_for_timeout(300)
    assert pg.get_attribute("#pull", "class") == "pull"
