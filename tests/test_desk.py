"""The founders' desk: decisions that wait for a founder, and updates on what
Claude and the organization did. desk.json is only read; answers and what was
read go to desk-state.json."""

import json
from datetime import datetime, timedelta, timezone

from conftest import FakeGitHub, connected
from test_ui import press


def ago(hours):
    """A time with its offset, as the organization writes an update's `at`."""
    return (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="seconds")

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
        {"id": "u1", "at": ago(3), "weight": 1, "by": "Claude", "title": "Found the stall", "body": "a\n\nb"},
        {"id": "u2", "at": ago(2.5), "weight": 2, "by": "Claude", "title": "Dossiers", "where": "Project"},
        {"id": "u3", "at": ago(2), "weight": 3, "by": "Claude", "title": "Filed corrections"},
    ],
}


def fake():
    return FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                      files={"desk.json": json.dumps(DESK)})


def open_desk(pages, gh, person):
    pg = pages.open(storage=connected(person, api=gh.base))
    pg.wait_for_function("() => !!window.__desk && window.__desk.desk.loaded && window.__desk.state.loaded")
    pg.click("#list-decide")
    pg.wait_for_selector("#dlist .desk-card")
    return pg


def titles(pg, sel):
    return pg.eval_on_selector_all(sel, "els => els.map(e => e.querySelector('h3 .desk-title').textContent)")


def test_desk_sorts_by_what_blocks_and_hides_the_lists(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    assert pg.text_content("#desk-n") == "3"
    assert pg.get_attribute("#desk-n", "data-hot") == "true"
    assert pg.is_hidden("#list") and pg.is_hidden("#add") and pg.is_hidden("#tfilters")
    assert pg.get_attribute("#list-tasks", "aria-pressed") == "false"
    pg.wait_for_timeout(100)  # let the observer of the bar run
    assert pg.get_attribute("#list-decide", "aria-pressed") == "true"
    assert "3 choices wait for you, about 21 minutes" in pg.text_content(".desk-sum")
    assert "1 blocks work now" in pg.text_content(".desk-sum")
    assert titles(pg, ".desk-card") == [
        "Pause the driver", "React to the mockups", "Delete the old account",
        "Mark the markets", "Gal's chore", "Closed one"]
    bands = pg.eval_on_selector_all(".desk-band h2", "els => els.map(e => e.textContent)")
    assert bands == ["Blocks work now", "The rest"]
    # What isn't his to choose now folds away.
    folds = pg.eval_on_selector_all(".desk-fold > summary > span:first-child", "els => els.map(e => e.textContent)")
    assert folds == ["Being prepared for you", "Waiting for Gal", "Settled"]
    assert not pg.is_visible("[data-id=old]")
    # A card leads with what it changes; the rest is one tap away.
    assert pg.text_content("[data-id=pause] .desk-what") == "It misfired."
    assert not pg.is_visible("[data-id=pause] .desk-facts")
    assert "Easy to undo" not in pg.text_content("[data-id=pause]")
    assert "Hard to undo" in pg.text_content("[data-id=later]")
    # A sync of the task list re-renders app.js; the desk must stay in front.
    pg.evaluate("() => window.__tasks.render()")
    pg.wait_for_function("() => document.getElementById('list-tasks').getAttribute('aria-pressed') === 'false'")
    assert pg.is_hidden("#list")
    assert pg.get_attribute("#list-decide", "aria-pressed") == "true"
    # Back to the tasks, and the desk is gone.
    pg.click("#list-tasks")
    assert pg.is_hidden("#dlist") and pg.is_visible("#add")
    assert pg.get_attribute("#list-tasks", "aria-pressed") == "true"
    assert pg.get_attribute("#list-decide", "aria-pressed") == "false"


def test_a_desk_over_one_megabyte_shows_its_decisions_and_updates(pages):
    """d-261226-01: GitHub names a file over 1 MB and leaves its content out, and
    the app showed an empty desk for two days."""
    old = [{"id": f"old{i}", "at": ago(24 * 9), "weight": 3, "title": f"Old {i}", "body": "x" * 1000} for i in range(1100)]
    big = json.dumps({**DESK, "updates": DESK["updates"] + old})
    assert len(big) > 1024 * 1024
    gh = FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                    files={"desk.json": big})
    pg = open_desk(pages, gh, "gur")
    assert pg.text_content("#desk-n") == "3"
    assert pg.text_content("#up-n") == "3"


def test_an_answer_is_saved_under_the_founders_name(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.click("[data-id=pause] .desk-more summary")
    pg.fill("[data-id=pause] textarea", "until it works")
    pg.click("[data-id=pause] .desk-opt >> text=Pause it")
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    saved = gh.state("desk-state.json")
    assert saved["answers"]["gur"]["pause"]["choice"] == "Pause it"
    assert saved["answers"]["gur"]["pause"]["note"] == "until it works"
    assert gh.commits[-1] == "desk: gur answered pause: Pause it"
    pg.click("#desk-answered summary")
    assert "You answered: Pause it · until it works" in pg.text_content("[data-id=pause]")
    # Every tap says what became of it.
    assert "The organization acts on it next." in pg.text_content("[data-id=pause] .desk-acted")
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
    pg.click("#list-updates")
    assert titles(pg, ".desk-up") == ["Filed corrections", "Dossiers", "Found the stall"]
    pg.click("[data-id=u2] .desk-mark")
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    assert titles(pg, ".desk-up") == ["Filed corrections", "Found the stall"]
    first = gh.state("desk-state.json")["read"]["gur"]
    assert list(first) == ["u2"]
    # The time he read it, in UTC (the organization's quiet days count from it).
    at = datetime.fromisoformat(first["u2"].replace("Z", "+00:00"))
    assert first["u2"].endswith("Z") and abs(datetime.now(timezone.utc) - at) < timedelta(minutes=1)
    pg.click(".desk-filt >> text=Know this")
    assert titles(pg, ".desk-up") == ["Found the stall"]
    pg.click(".desk-filt >> text=Everything")
    pg.click("#desk-all-read")
    pg.wait_for_selector("text=You have read everything.")
    pg.click("#desk-show-read")
    assert len(titles(pg, ".desk-up.read")) == 3
    pg.click("[data-id=u1] .desk-mark")  # mark unread
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    now = gh.state("desk-state.json")["read"]
    assert list(now) == ["gur"] and set(now["gur"]) == {"u2", "u3"}
    assert now["gur"]["u2"] == first["u2"]
    # Gal has read nothing.
    gal = open_desk(pages, gh, "gal")
    gal.click("#list-updates")
    assert len(titles(gal, ".desk-up")) == 3


def test_a_read_keeps_its_first_time_through_a_replay(page):
    got = page.evaluate("""async () => {
      const { applyStateMutation: apply, sortUpdates } = await import('/desk.js');
      const T1 = '2026-12-26T10:00:00.000Z', T2 = '2026-12-27T10:00:00.000Z';
      const read = (ids, at) => ({ op: 'read', who: 'gur', ids, val: true, at });
      const had = { read: { gur: { old: 1, mine: T1 }, gal: { x: 1 } } };
      const s = apply(had, read(['old', 'mine', 'new'], T2));
      const queued = apply(had, { op: 'read', who: 'gur', ids: ['q'], val: true }); // waiting on a phone since an older build
      const again = apply(apply(s, { op: 'read', who: 'gur', ids: ['mine'], val: false }), read(['mine'], T2));
      const desk = { updates: ['old', 'mine', 'new', 'not'].map((id) => ({ id, at: T1 })) };
      return [s.read, queued.read.gur.q, again.read.gur.mine, sortUpdates(desk, s, 'gur').unread.map((u) => u.id)];
    }""")
    t1, t2 = "2026-12-26T10:00:00.000Z", "2026-12-27T10:00:00.000Z"
    assert got == [{"gur": {"old": 1, "mine": t1, "new": t2}, "gal": {"x": 1}}, 1, t2, ["not"]]


CANT = "The desk can’t be reached right now."


def test_a_later_refresh_that_fails_is_said_and_taken_back(pages):
    for path in ("desk.json", "desk-state.json"):
        gh = fake()
        gh.files["desk-state.json"] = [json.dumps({"version": 1, "answers": {}, "read": {}}), "s0"]
        pg = open_desk(pages, gh, "gur")
        assert CANT not in pg.text_content("#dlist")
        good = gh.files[path]
        gh.files[path] = ['{"cut off', "s1"]
        refresh = "() => Promise.all([window.__desk.desk.refresh(), window.__desk.state.refresh()]).then(() => null)"
        pg.evaluate(refresh)
        assert pg.text_content("#dlist").count(CANT) == 1, path
        assert len(titles(pg, ".desk-card")) == 6, "what was there stays"
        gh.files[path] = good  # the same copy as before: nothing new comes, and the line still goes
        pg.evaluate(refresh)
        assert CANT not in pg.text_content("#dlist"), path


def test_the_line_stays_still_while_only_the_save_fails(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.evaluate("""() => {
      const f = window.fetch;
      window.__refuse = true;
      window.fetch = (u, i) => (window.__refuse && i && i.method === 'PUT' ? Promise.resolve(new Response('{}', { status: 403 })) : f(u, i));
      window.__line = [];
      const has = () => document.querySelector('#dlist').textContent.includes('be reached right now');
      new MutationObserver(() => { if (window.__line.at(-1) !== has()) window.__line.push(has()); }).observe(document.querySelector('#dlist'), { childList: true });
      window.__desk.state.apply({ op: 'read', who: 'gur', ids: ['u1'], val: true, at: '2026-12-26T10:00:00.000Z' });
    }""")
    failed = "() => window.__desk.state.status !== 'idle' && window.__desk.state.status !== 'saving'"
    pg.wait_for_function(failed)
    for _ in range(3):  # the read comes through each time, the save doesn't
        pg.evaluate("() => window.__desk.state.refresh().then(() => null)")
        pg.wait_for_function(failed)
    assert pg.evaluate("() => window.__line") == [False, True], "said once, and it stays"
    pg.evaluate("() => { window.__refuse = false; return window.__desk.state.refresh().then(() => null); }")
    pg.wait_for_function("() => !window.__desk.state.pending.length && window.__desk.state.status === 'idle'")
    assert CANT not in pg.text_content("#dlist")


def test_desk_with_no_file_and_no_token(pages):
    pg = pages.open(storage={"tasks.me": "gur"})
    pg.wait_for_function("() => !!window.__desk")
    pg.click("#list-decide")
    assert "Not connected to GitHub yet" in pg.text_content("#dlist")
    assert "Nothing to decide yet." in pg.text_content("#dlist")
    assert pg.is_hidden("#desk-n")


# --- the four pages (10 Dec): the organization's items on the board ------------------

BOARD = {
    "version": 1, "topics": [{"id": "inbox", "title": "Inbox"}, {"id": "admin", "title": "Admin"}],
    "people": [{"id": "gur", "name": "Gur"}, {"id": "gal", "name": "Gal"}], "nextNum": 6,
    "tasks": [
        {"id": "t_own", "num": 1, "text": "Call the accountant", "topic": "inbox", "state": "normal", "owner": "gur", "created": "2026-12-01T00:00:00Z"},
        {"id": "t_hot", "num": 2, "text": "Do: paste the token", "topic": "admin", "state": "flagged", "owner": "gur", "created": "2026-12-01T00:00:00Z", "note": "steps: https://example.org/steps"},
        {"id": "t_do", "num": 3, "text": "Do: mark the markets", "topic": "admin", "state": "normal", "owner": "gur", "created": "2026-12-01T00:00:00Z"},
        {"id": "t_see", "num": 4, "text": "See: the market dossiers", "topic": "admin", "state": "normal", "owner": "gur", "created": "2026-12-01T00:00:00Z",
         "note": "Its result passed its check. https://github.com/acme/start-up/blob/main/r.md"},
        {"id": "t_gal", "num": 5, "text": "Do: Gal's step", "topic": "admin", "state": "normal", "owner": "gal", "created": "2026-12-01T00:00:00Z"},
    ],
}


def board_fake(updates=None):
    desk = dict(DESK, updates=updates if updates is not None else DESK["updates"])
    return FakeGitHub(text=json.dumps(BOARD), files={"desk.json": json.dumps(desk)})


def test_to_do_puts_the_organizations_steps_first_and_opens_on_mine(pages):
    gh = board_fake()
    storage = connected("gur", api=gh.base)
    del storage["tasks.who"]  # a phone that never chose: To do opens on Mine
    pg = pages.open(storage=storage)
    pg.wait_for_selector("#list .task")
    assert pg.get_attribute("#who-mine", "aria-pressed") == "true"
    heads = pg.eval_on_selector_all("#list .topic-head", "els => els.map(e => e.textContent.replace(/[▼0-9]/g, ''))")
    assert heads == ["Blocks work now", "The organization needs your hands", "Inbox"]
    assert pg.text_content(".steps-blocks .label") == "paste the token"  # "Do:" is said by the page
    assert pg.eval_on_selector_all("#list .task", "els => els.map(e => e.dataset.id)") == ["t_hot", "t_do", "t_own"]
    assert pg.text_content("#todo-n") == "2" and pg.get_attribute("#todo-n", "data-hot") == "true"
    # The results of his asks are things to know: on Updates, not here.
    assert pg.query_selector("[data-id=t_see]") is None
    # People is in ⚙ now.
    assert pg.is_hidden("#list-people")
    pg.click("#settings-btn")
    pg.click("#s-people")
    pg.wait_for_selector("#plist", state="attached")
    assert pg.is_visible("#padd")
    assert "This build:" in pg.text_content("#s-build")


def test_updates_holds_alarms_first_and_the_results_of_his_asks(pages):
    ups = DESK["updates"] + [
        {"id": "al", "at": ago(1), "weight": 1, "alarm": True, "by": "the pass", "title": "Nothing ran for 2 hours"},
        {"id": "old", "at": ago(24 * 5), "weight": 2, "by": "Claude", "title": "An old one"},
    ]
    gh = board_fake(ups)
    pg = open_desk(pages, gh, "gur")
    assert pg.text_content("#up-n") == "5" and pg.get_attribute("#up-n", "data-hot") == "true"
    pg.click("#list-updates")
    bands = pg.eval_on_selector_all(".desk-band h2", "els => els.map(e => e.textContent)")
    assert bands == ["Alarms", "Results of your asks"]
    assert titles(pg, ".desk-up.alarm") == ["Nothing ran for 2 hours"]
    assert pg.get_attribute("[data-task=t_see] .desk-open", "href") == "https://github.com/acme/start-up/blob/main/r.md"
    # Older than three days and unread: folded away, with one tap to clear them.
    assert not pg.is_visible("[data-id=old]")
    pg.click("#desk-older summary")
    pg.click("#desk-older-read")
    pg.wait_for_function("() => window.__desk.state.pending.length === 0 && window.__desk.state.status === 'idle'")
    assert gh.state("desk-state.json")["read"]["gur"].keys() == {"old"}
    # "Seen" takes the result off the board.
    pg.click("[data-task=t_see] .desk-mark")
    pg.wait_for_function("() => window.__tasks.sync.pending.length === 0 && window.__tasks.sync.status === 'idle'")
    assert [t["id"] for t in gh.state()["tasks"]] == ["t_own", "t_hot", "t_do", "t_gal"]
    assert pg.query_selector("[data-task=t_see]") is None


def test_each_device_records_the_build_it_runs_once(pages):
    gh = board_fake()
    pg = open_desk(pages, gh, "gur")
    pg.wait_for_function("() => window.__desk.builds.loaded && window.__desk.builds.pending.length === 0 && window.__desk.builds.status === 'idle'")
    build = pg.evaluate("() => import('./version.js').then((m) => m.BUILD)")
    devs = gh.state("builds.json")["builds"]["gur"]
    assert [d["build"] for d in devs.values()] == [build]
    assert gh.build_notes == [f"app: a device of gur runs build {build}"]
    # The same device again writes nothing more; a second device adds its own line.
    pg.reload()
    pg.wait_for_function("() => !!window.__desk && window.__desk.builds && window.__desk.builds.loaded")
    pg.wait_for_timeout(300)
    assert len(gh.build_notes) == 1
    other = open_desk(pages, gh, "gur")
    other.wait_for_function("() => window.__desk.builds.pending.length === 0 && window.__desk.builds.status === 'idle'")
    assert len(gh.state("builds.json")["builds"]["gur"]) == 2
    # It stays out of desk-state.json, which answers and the wake use.
    assert "builds" not in json.loads(gh.files.get("desk-state.json", ["{}"])[0] or "{}")


def test_each_decision_and_update_shows_its_date_and_time_in_israel_time(pages):
    # Gal, 11 Dec: the time and date on each Decide and Update title. The phone's
    # own zone is UTC here; the card shows Israel time (UTC+2 in December).
    desk = json.loads(json.dumps(DESK))
    desk["decisions"][1]["at"] = "2026-12-11T15:05:00Z"
    desk["updates"].append({"id": "u4", "at": "2026-12-11T21:30:00+00:00", "weight": 2, "by": "Claude", "title": "Late one"})
    gh = FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                    files={"desk.json": json.dumps(desk)})
    pg = open_desk(pages, gh, "gur")
    card = pg.locator('.desk-card[data-id="both"] h3')
    assert card.locator("time").text_content() == "Fri 11 Dec, 17:05"
    assert card.locator(".desk-title").text_content() == "React to the mockups"
    # A card with no time shows only its title.
    assert pg.locator('.desk-card[data-id="pause"] h3 time').count() == 0
    pg.click("#list-updates")
    assert pg.locator('.desk-up[data-id="u4"] h3 time').text_content() == "Fri 11 Dec, 23:30"
    assert pg.locator('.desk-up[data-id="u4"] h3 time').get_attribute("datetime") == "2026-12-11T21:30:00+00:00"


def test_a_long_update_shows_whole(pages):
    # Gal, 14 Dec: "If they're long, that means that there's a lot of information that needs
    # to be conveyed, and that's okay." Lead, points and the rest all show, with no fold.
    desk = json.loads(json.dumps(DESK))
    long_prose = "The page is ready and nothing is asked of you. " + " ".join(["More detail here."] * 50)
    pointed = ("Three ways to search are compared, and nothing is asked of you now.\n"
               "- Your way: one market first, then five to ten talks.\n- The plan's way: narrow eleven markets to one by 31 Jan.\n"
               "- The chain of talks: no set point where you pick.\n" + " ".join(["The case against each is here too."] * 20))
    desk["updates"] += [{"id": "lp", "at": "2026-12-11T10:00:00Z", "weight": 2, "by": "Claude", "title": "Long prose", "body": long_prose},
                        {"id": "pt", "at": "2026-12-11T10:01:00Z", "weight": 2, "by": "Claude", "title": "Pointed", "body": pointed}]
    gh = FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                    files={"desk.json": json.dumps(desk)})
    pg = open_desk(pages, gh, "gal")
    pg.click("#list-updates")
    lp = pg.locator('[data-id="lp"]')
    assert lp.locator("details.desk-more").count() == 0
    assert lp.locator(".desk-body-text > p.desk-text").first.text_content() == long_prose
    pt = pg.locator('[data-id="pt"]')
    assert pt.locator(".desk-body-text > ul.desk-points li").count() == 3
    assert pt.locator("details.desk-more").count() == 0
    assert pt.locator(".desk-body-text > p.desk-text").last.is_visible()
    assert pg.locator('[data-id="u1"] details.desk-more').count() == 0


def test_an_update_of_up_to_120_words_shows_whole(pages):
    # Gal, 14 Dec: "I think the updates you write me in the app are cutted". A body the
    # messenger writes (up to about 110 words) shows whole, with no fold.
    desk = json.loads(json.dumps(DESK))
    body = "The organization finished three things since 07:59, and nothing is asked of you. " + " ".join(["It says what changed."] * 22)
    assert len(body.split()) <= 120
    desk["updates"] += [{"id": "mid", "at": "2026-12-11T10:00:00Z", "weight": 2, "by": "Claude", "title": "Mid", "body": body}]
    gh = FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                    files={"desk.json": json.dumps(desk)})
    pg = open_desk(pages, gh, "gal")
    pg.click("#list-updates")
    mid = pg.locator('[data-id="mid"]')
    assert mid.locator("details.desk-more").count() == 0
    assert mid.locator(".desk-body-text p.desk-text").first.text_content() == body


def test_an_open_more_stays_open_across_the_poll(pages):
    # Gal's ding, 12 Dec: a minute after he opened "More" to read, the poll's
    # rebuild closed it under him. Opened and closed folds, and where he was
    # reading, outlast a rebuild.
    # (Updates no longer fold since 14 Dec; a decision's fold still does.)
    desk = json.loads(json.dumps(DESK))
    gh = FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                    files={"desk.json": json.dumps(desk)})
    pg = open_desk(pages, gh, "gal")
    # A fold opened by default and closed by him stays closed too.
    pg.click("#list-decide")
    fold = pg.locator('[data-id=both] details.desk-more')
    fold.locator("summary").click()
    fold.locator("summary").click()
    pg.evaluate("window.__desk.render()")
    assert pg.locator('[data-id=both] details.desk-more').evaluate("d => d.open") is False
    fold.locator("summary").click()
    pg.evaluate("window.__desk.render()")
    assert pg.locator('[data-id=both] details.desk-more').evaluate("d => d.open") is True


# --- a step's sheet (Gur, 13 Dec): read-only, its links as buttons, an answer box ----------

def test_a_step_opens_read_only_with_its_links_as_buttons_and_keeps_its_answer(pages):
    board = json.loads(json.dumps(BOARD))
    hot = next(t for t in board["tasks"] if t["id"] == "t_hot")
    hot["note"] = ("Work waits on it, because only you can paste it.\n"
                   "Open the page, copy the token and paste it in Settings, see https://example.org/help for help.\n"
                   "The steps: https://example.org/steps\n"
                   "Mark it done here when done. To answer more than done, write 'answer: ...' first.")
    hot["links"] = [{"label": "Open pull request 70", "url": "https://github.com/acme/start-up/pull/70"},
                    {"label": "bad", "url": "javascript:alert(1)"}]
    gh = FakeGitHub(text=json.dumps(board), files={"desk.json": json.dumps(DESK)})
    pg = pages.open(storage=connected("gur", api=gh.base))
    pg.wait_for_selector("#list .task")
    pg.click("[data-id=t_hot] .task-text")
    pg.wait_for_function("() => document.getElementById('step').open")
    assert not pg.is_visible("#d-note")  # nothing of the organization's words to edit
    assert pg.text_content("#st-title") == "paste the token"
    assert pg.text_content("#st-what") == "Work waits on it, because only you can paste it."
    paras = pg.eval_on_selector_all("#st-note p", "els => els.map(e => e.textContent)")
    assert paras == ["Open the page, copy the token and paste it in Settings, see for help."]
    links = pg.eval_on_selector_all("#st-links a", "els => els.map(e => [e.textContent, e.getAttribute('href'), e.target])")
    assert links == [["Open pull request 70", "https://github.com/acme/start-up/pull/70", "_blank"],
                     ["Open example.org", "https://example.org/help", "_blank"],
                     ["The steps", "https://example.org/steps", "_blank"]]
    pg.fill("#st-answer", "later, after lunch")
    press(pg, "step", "#st-done")
    assert pg.query_selector("[data-id=t_hot]") is None
    pg.wait_for_function("() => window.__tasks.sync.state.answers && window.__tasks.sync.state.answers.length === 1")
    a = pg.evaluate("() => window.__tasks.sync.state.answers[0]")
    assert (a["id"], a["num"], a["answer"]) == ("t_hot", 2, "later, after lunch")
    pg.wait_for_function("() => !window.__tasks.sync.pending || window.__tasks.sync.pending.length === 0")
    import time
    for _ in range(50):
        saved = gh.state()
        if saved.get("answers"):
            break
        time.sleep(0.1)
    assert saved["answers"][0]["answer"] == "later, after lunch"
    assert all(t["id"] != "t_hot" for t in saved["tasks"])


def test_a_step_can_still_be_edited_and_a_founders_own_task_keeps_its_sheet(pages):
    gh = board_fake()
    pg = pages.open(storage=connected("gur", api=gh.base))
    pg.wait_for_selector("#list .task")
    pg.click("[data-id=t_do] .task-text")
    pg.wait_for_function("() => document.getElementById('step').open")
    pg.click("#st-edit")
    pg.wait_for_function("() => document.getElementById('detail').open")
    assert pg.input_value("#d-text") == "Do: mark the markets"
    pg.click("#detail button[value=cancel]")
    pg.click("[data-id=t_own] .task-text")
    pg.wait_for_function("() => document.getElementById('detail').open")
    assert not pg.evaluate("() => document.getElementById('step').open")


def test_enter_in_the_answer_box_means_done_and_undo_takes_the_answer_back(pages):
    gh = board_fake()
    pg = pages.open(storage=connected("gur", api=gh.base))
    pg.wait_for_selector("#list .task")
    pg.click("[data-id=t_do] .task-text")
    pg.wait_for_function("() => document.getElementById('step').open")
    pg.fill("#st-answer", "not me")
    pg.press("#st-answer", "Enter")
    pg.wait_for_selector("[data-id=t_do]", state="detached")
    assert not pg.evaluate("() => document.getElementById('detail').open")
    assert pg.evaluate("() => window.__tasks.sync.state.answers.map(a => a.answer)") == ["not me"]
    pg.click("#undo")
    pg.wait_for_selector("[data-id=t_do]")
    assert pg.evaluate("() => (window.__tasks.sync.state.answers || []).length") == 0
    # Escape on the next one never finishes it with the old Done.
    pg.click("[data-id=t_do] .task-text")
    pg.wait_for_function("() => document.getElementById('step').open")
    pg.keyboard.press("Escape")
    pg.wait_for_function("() => !document.getElementById('step').open")
    pg.wait_for_timeout(200)
    assert pg.query_selector("[data-id=t_do]") is not None


def test_a_steps_sheet_sets_its_title_apart_with_time_deadline_and_why(pages):
    board = json.loads(json.dumps(BOARD))
    hot = next(t for t in board["tasks"] if t["id"] == "t_hot")
    hot["note"] = ("About 10 minutes, by 14 Dec. Work waits on it.\n"
                   "What it is: the organization gets a GitHub account of its own.\n"
                   "Only you can do it: accounts need a person's phone.\n"
                   "Follow the five steps.\nPress the button below to open it.")
    hot["links"] = [{"label": "Open the steps page", "url": "https://example.org/steps"}]
    gh = FakeGitHub(text=json.dumps(board), files={"desk.json": json.dumps(DESK)})
    pg = pages.open(storage=connected("gur", api=gh.base))
    pg.wait_for_selector("#list .task")
    pg.click("[data-id=t_hot] .task-text")
    pg.wait_for_function("() => document.getElementById('step').open")
    assert pg.text_content("#st-kind") == "Blocks work now"
    assert pg.eval_on_selector_all("#st-meta span", "els => els.map(e => e.textContent)") == ["About 10 min", "By 14 Dec"]
    assert pg.text_content("#st-why") == "Accounts need a person's phone."
    assert pg.text_content("#st-what") == "The organization gets a GitHub account of its own."
    order = pg.eval_on_selector_all(".step-part:not([hidden]) h3", "els => els.map(e => e.textContent)")
    assert order == ["What it is", "Why you", "More"]
    assert pg.eval_on_selector_all("#st-note p", "els => els.map(e => e.textContent)") == ["Follow the five steps."]
    pg.click("#step button[value=cancel]")
    pg.click("[data-id=t_do] .task-text")  # a step with no note: no empty parts, Done is the main button
    pg.wait_for_function("() => document.getElementById('step').open")
    assert pg.text_content("#st-kind") == "For your hands"
    assert pg.is_hidden("#st-why-part") and pg.is_hidden("#st-more-part") and pg.is_hidden("#st-meta") and pg.is_hidden("#st-what-part")
    assert pg.get_attribute("#step", "data-links") == "false"


def test_a_cards_page_is_one_button_on_its_face_and_no_address_shows_twice(pages):
    # Gal, 14 Dec: "you put the same link twice, and it happens a lot of times"; the page
    # the card asks about is a button on its face, the sources stay under More, each once.
    page = "https://claude.ai/artifact/abc"
    src = "https://github.com/x/y/blob/main/route.md"
    desk = json.loads(json.dumps(DESK))
    desk["decisions"] += [
        {"id": "pg", "title": "Choose the route", "weight": 1, "for": "both", "kind": "decide", "ready": True,
         "change": "Choose a thesis.", "why": "Why it matters.", "context": f"Sources:\n- The route: {src}",
         "where": page, "options": ["Go", "Change it"]},
        {"id": "dup", "title": "Read the route", "weight": 1, "for": "both", "kind": "decide", "ready": True,
         "change": "A plan.", "why": "Why.", "context": f"The route: {src}", "where": src, "options": ["Go"]}]
    desk["updates"] += [{"id": "ud", "at": "2026-12-11T10:00:00Z", "weight": 2, "by": "Claude", "title": "Done",
                         "body": f"It is ready: {src}", "where": src}]
    gh = FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                    files={"desk.json": json.dumps(desk)})
    pg = open_desk(pages, gh, "gal")
    card = pg.locator('[data-id="pg"]')
    btn = card.locator("a.desk-open")
    assert btn.count() == 1 and btn.get_attribute("href") == page and btn.is_visible()
    assert card.locator(f'a[href="{page}"]').count() == 1
    assert card.locator(f'a[href="{src}"]').count() == 1  # the source stays, under More
    assert "Where:" not in card.text_content()
    dup = pg.locator('[data-id="dup"]')
    assert dup.locator(f'a[href="{src}"]').count() == 1
    pg.click("#list-updates")
    ud = pg.locator('[data-id="ud"]')
    assert ud.locator(f'a[href="{src}"]').count() == 1


def test_what_a_card_asks_him_to_judge_is_a_button_on_its_face(pages):
    # Gal, 14 Dec: "I still can't see the artifact in the app. I don't have a link to it."
    # A card's or update's `links`, or without them its `where` (an address or a repo path),
    # are buttons under its first line; the rest of the sources stay under More, once.
    repo = "https://github.com/stand-in-name/start-up/blob/main/"
    a, b = "https://claude.ai/artifact/abc", "https://example.org/plan"
    base = {"weight": 1, "for": "both", "kind": "decide", "change": "Choose.", "options": ["Go"]}
    desk = json.loads(json.dumps(DESK))
    desk["decisions"] += [
        {**base, "id": "two", "title": "Two links", "links": [{"label": "Open the plan", "url": a}, {"url": b}],
         "where": "goals/g-1.md", "why": f"See {b}."},
        {**base, "id": "path", "title": "A path", "where": "results/g-1/r-2/w1.md", "context": f"It is {repo}results/g-1/r-2/w1.md."},
        {**base, "id": "old-path", "title": "An old path", "where": "org/goals/x.md"},
        {**base, "id": "words", "title": "Words", "where": "Safe: code/health.py; commit 1"},
        {**base, "id": "bad", "title": "Bad", "links": [{"label": "x", "url": "javascript:alert(1)"}, None, "y"], "where": "../../x/y.md"},
        {**base, "id": "longer", "title": "Longer", "change": f"Choose by {a}def.", "where": a},
        {**base, "id": "dead", "title": "Old address", "where": repo + "org/goals/x.md", "context": repo + "org/goals/x.md"},
        {**base, "id": "odd", "title": "Odd", "where": 5, "context": {"a": 1}, "why": 7, "links": "x"}]
    desk["updates"] += [{"id": "up", "at": ago(1), "weight": 2, "by": "Claude", "title": "Done", "body": "It is ready.", "where": "goals/g-1.md"}]
    gh = FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}),
                    files={"desk.json": json.dumps(desk)})
    pg = open_desk(pages, gh, "gal")

    def face(i):
        row = pg.locator(f'[data-id="{i}"] .desk-links a')
        assert all(row.nth(n).is_visible() and row.nth(n).bounding_box()["height"] >= 44 for n in range(row.count()))
        return [(row.nth(n).text_content(), row.nth(n).get_attribute("href")) for n in range(row.count())]

    assert face("two") == [("Open the plan", a), ("Open the page", b)]
    two = pg.locator('[data-id="two"]')
    assert two.locator(f'a[href="{b}"]').count() == 1 and "See “Open the page” above." in two.text_content()
    assert two.locator(f'details a[href="{repo}goals/g-1.md"]').count() == 1  # the source, under More
    assert face("path") == [("Open the page", repo + "results/g-1/r-2/w1.md")]
    assert pg.locator('[data-id="path"] a').count() == 1
    assert face("old-path") == [("Open the page", repo + "goals/x.md")]
    assert face("words") == [] and "Where: Safe: code/health.py" in pg.text_content('[data-id="words"]')
    assert face("bad") == [] and pg.locator('[data-id="bad"] a').count() == 0
    assert face("longer") == [("Open the page", a)]
    assert face("dead") == [("Open the page", repo + "goals/x.md")]  # org/ became the repo on 19 Dec
    assert pg.locator('[data-id="dead"] a').count() == 1 and "above" not in pg.text_content('[data-id="dead"]')
    assert face("odd") == []  # and the desk still shows
    pg.click("#list-updates")
    assert face("up") == [("Open the page", repo + "goals/g-1.md")]
    assert pg.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
