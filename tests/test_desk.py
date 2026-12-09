"""The founders' desk: decisions that wait for a founder, and updates on what
Claude and the organization did. desk.json is only read; answers and what was
read go to desk-state.json."""

import json

from conftest import FakeGitHub, connected

DESK = {
    "version": 1,
    "decisions": [
        {"id": "pause", "weight": 1, "order": 0, "kind": "decide", "for": "gur", "minutes": 1, "undo": "easy",
         "title": "Pause the driver", "why": "It misfired.", "ifNothing": "It misfires again.", "lean": "Pause.",
         "options": ["Pause it", "Leave it running"], "context": "line one\nline two", "where": "safe"},
        {"id": "both", "weight": 2, "order": 1, "kind": "decide", "for": "both", "minutes": 10,
         "title": "React to the mockups", "options": ["Build it", "Not this"]},
        {"id": "gal-only", "weight": 2, "order": 2, "kind": "do", "for": "gal", "minutes": 5, "title": "Gal's chore"},
        {"id": "later", "weight": 3, "order": 1, "kind": "do", "for": "gur", "minutes": 10, "undo": "hard",
         "title": "Delete the old account", "options": ["Done", "Later"]},
        {"id": "soon", "weight": 2, "order": 9, "kind": "decide", "for": "both", "ready": False,
         "title": "Mark the markets", "waits": "A review page is being built."},
        {"id": "old", "weight": 1, "status": "closed", "title": "Closed one", "outcome": "Paused at 10:33."},
    ],
    "updates": [
        {"id": "u1", "at": "2026-12-09T09:51:00+02:00", "weight": 1, "by": "Claude", "title": "Found the stall", "body": "a\n\nb"},
        {"id": "u2", "at": "2026-12-09T10:15:00+02:00", "weight": 2, "by": "Claude", "title": "Dossiers", "where": "Project"},
        {"id": "u3", "at": "2026-12-09T10:17:00+02:00", "weight": 3, "by": "Claude", "title": "Filed corrections"},
    ],
}


def fake():
    return FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                      files={"desk.json": json.dumps(DESK)})


def open_desk(pages, gh, person):
    pg = pages.open(storage=connected(person, api=gh.base))
    pg.wait_for_function("() => !!window.__desk && window.__desk.desk.loaded && window.__desk.state.loaded")
    pg.click("#list-desk")
    pg.wait_for_selector("#dlist .desk-card")
    return pg


def titles(pg, sel):
    return pg.eval_on_selector_all(sel, "els => els.map(e => e.querySelector('h3').textContent)")


def test_desk_sorts_by_what_blocks_and_hides_the_lists(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    assert pg.text_content("#desk-n") == "3"
    assert pg.get_attribute("#desk-n", "data-hot") == "true"
    assert pg.is_hidden("#list") and pg.is_hidden("#add") and pg.is_hidden("#tfilters")
    assert pg.get_attribute("#list-tasks", "aria-pressed") == "false"
    pg.wait_for_timeout(100)  # let the observer of the bar run
    assert pg.get_attribute("#list-desk", "aria-pressed") == "true"
    assert "3 things wait for you, about 21 minutes" in pg.text_content(".desk-sum")
    assert "1 blocks work now" in pg.text_content(".desk-sum")
    assert titles(pg, ".desk-card") == [
        "Pause the driver", "React to the mockups", "Delete the old account",
        "Mark the markets", "Gal's chore", "Closed one"]
    bands = pg.eval_on_selector_all(".desk-band h2", "els => els.map(e => e.textContent)")
    assert bands == ["Blocks work now", "This week", "When you have time", "Coming", "Waiting for Gal", "Settled"]
    # A sync of the task list re-renders app.js; the desk must stay in front.
    pg.evaluate("() => window.__tasks.render()")
    pg.wait_for_function("() => document.getElementById('list-tasks').getAttribute('aria-pressed') === 'false'")
    assert pg.is_hidden("#list")
    assert pg.get_attribute("#list-desk", "aria-pressed") == "true"
    # Back to the tasks, and the desk is gone.
    pg.click("#list-tasks")
    assert pg.is_hidden("#dlist") and pg.is_visible("#add")
    assert pg.get_attribute("#list-tasks", "aria-pressed") == "true"
    assert pg.get_attribute("#list-desk", "aria-pressed") == "false"


def test_an_answer_is_saved_under_the_founders_name(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.fill("[data-id=pause] textarea", "until it works")
    pg.click("[data-id=pause] .desk-opt >> text=Pause it")
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    saved = gh.state("desk-state.json")
    assert saved["answers"]["gur"]["pause"]["choice"] == "Pause it"
    assert saved["answers"]["gur"]["pause"]["note"] == "until it works"
    assert gh.commits[-1] == "desk: gur answered pause: Pause it"
    assert "You answered: Pause it · until it works" in pg.text_content("[data-id=pause]")
    assert pg.text_content("#desk-n") == "2"
    assert json.loads(gh.files["desk.json"][0]) == DESK  # never written from the app
    # The other founder sees it on the shared one, and his own answer adds to it.
    pg.click("[data-id=both] .desk-opt >> text=Build it")
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    gal = open_desk(pages, gh, "gal")
    assert "Gur answered: Build it" in gal.text_content("[data-id=both]")
    assert titles(gal, ".desk-card")[0] == "React to the mockups"  # Gur's own chores are not Gal's to answer
    gal.click("[data-id=both] .desk-opt >> text=Not this")
    gal.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    saved = gh.state("desk-state.json")
    assert saved["answers"]["gal"]["both"]["choice"] == "Not this"
    assert saved["answers"]["gur"]["both"]["choice"] == "Build it"
    # Changing an answer brings the buttons back.
    pg.click("[data-id=pause] .desk-change")
    pg.click("[data-id=pause] .desk-opt >> text=Leave it running")
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    assert gh.state("desk-state.json")["answers"]["gur"]["pause"]["choice"] == "Leave it running"


def test_updates_are_marked_read_per_founder(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.click(".desk-tabs >> text=Updates")
    assert titles(pg, ".desk-up") == ["Filed corrections", "Dossiers", "Found the stall"]
    pg.click("[data-id=u2] .desk-mark")
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    assert titles(pg, ".desk-up") == ["Filed corrections", "Found the stall"]
    assert gh.state("desk-state.json")["read"] == {"gur": {"u2": 1}}
    pg.click(".desk-filt >> text=Know this")
    assert titles(pg, ".desk-up") == ["Found the stall"]
    pg.click(".desk-filt >> text=Everything")
    pg.click("#desk-all-read")
    pg.wait_for_selector("text=You have read everything.")
    pg.click("#desk-show-read")
    assert len(titles(pg, ".desk-up.read")) == 3
    pg.click("[data-id=u1] .desk-mark")  # mark unread
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    assert gh.state("desk-state.json")["read"] == {"gur": {"u2": 1, "u3": 1}}
    # Gal has read nothing.
    gal = open_desk(pages, gh, "gal")
    gal.click(".desk-tabs >> text=Updates")
    assert len(titles(gal, ".desk-up")) == 3


def test_desk_with_no_file_and_no_token(pages):
    pg = pages.open(storage={"tasks.me": "gur"})
    pg.wait_for_function("() => !!window.__desk")
    pg.click("#list-desk")
    assert "Not connected to GitHub yet" in pg.text_content("#dlist")
    assert "Nothing on the desk yet." in pg.text_content("#dlist")
    assert pg.is_hidden("#desk-n")
