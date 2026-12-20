"""A sheet or view with text longer than the screen is read from its first word
(Gur, 17 Dec, ding d-261217-02: "it had a lot of text in it and it wasnt
scrolalble so when i opened it it reached the top of the screen and i couldnt
read from the start"; goal g-261217-k-03). Every sheet is bounded by the
visible screen, scrolls inside, and opens at its top."""

import json
from datetime import datetime, timedelta, timezone

from conftest import FakeGitHub, connected

FIRST = "The first line of a long note, where the ask is."


def long_note(chars=3000):
    """A note of `chars` characters in many lines, as the organization writes them."""
    lines = [FIRST]
    n = 1
    while len("\n".join(lines)) < chars:
        lines.append(f"Line {n} of the long note: more of why it is you, how long it takes and by when.")
        n += 1
    lines.append("See https://example.org/steps for the steps.")  # a link: showModal focuses it
    return "\n".join(lines)


def board(note):
    return {
        "version": 1, "topics": [{"id": "inbox", "title": "Inbox"}, {"id": "admin", "title": "Admin"}],
        "people": [{"id": "gur", "name": "Gur"}, {"id": "gal", "name": "Gal"}], "nextNum": 3,
        "tasks": [
            {"id": "t_long", "num": 1, "text": "Do: give the hourly fix session an API trigger", "topic": "admin",
             "state": "flagged", "owner": "gur", "created": "2026-12-17T06:57:39Z", "note": note,
             "links": [{"label": "Open the page", "url": "https://example.org/page"}]},
            {"id": "t_own", "num": 2, "text": "Call the accountant " + "and more " * 60, "topic": "inbox",
             "state": "normal", "owner": "gur", "created": "2026-12-01T00:00:00Z", "note": note},
        ],
    }


# The sheet's box, what is at the centre of an element, and the inner scroll.
GEOMETRY = """([sheet, first]) => {
  const d = document.getElementById(sheet), f = document.querySelector(first);
  const vv = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  const r = d.getBoundingClientRect(), fr = f.getBoundingClientRect();
  const hit = document.elementFromPoint(fr.left + Math.min(10, fr.width / 2), fr.top + Math.min(8, fr.height / 2));
  const scroller = [d, ...d.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 1
    && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY));
  return { top: r.top, bottom: r.bottom, vv, firstTop: fr.top, firstBottom: fr.bottom,
           firstHit: !!hit && (f === hit || f.contains(hit) || hit.contains(f)),
           scroller: scroller ? scroller.id || scroller.tagName : null,
           scrollTop: scroller ? scroller.scrollTop : d.scrollTop,
           room: scroller ? scroller.scrollHeight - scroller.clientHeight : 0 };
}"""


def check_bounded_and_at_top(pg, sheet, first):
    g = pg.evaluate(GEOMETRY, [sheet, first])
    # Bounded by the visible screen, so the moving toolbar hides none of it.
    assert g["top"] >= 0 and g["bottom"] <= g["vv"] + 0.5, g
    # Its first line is in view, at the top, and nothing covers it.
    assert 0 <= g["firstTop"] < g["vv"] and g["firstHit"], g
    # The rest is one scroll away, inside the sheet, which opened at its top.
    assert g["scroller"] is not None and g["room"] > 0, g
    assert g["scrollTop"] == 0, g
    return g


def scrolls_to_its_end(pg, sheet, last, engine):
    if engine == "chromium":  # a real wheel; mobile WebKit has none in Playwright
        box = pg.locator(f"#{sheet}").bounding_box()
        pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        for _ in range(40):
            pg.mouse.wheel(0, 400)
        pg.wait_for_timeout(200)
    else:
        pg.locator(last).scroll_into_view_if_needed()
    r = pg.evaluate("""(s) => { const e = document.querySelector(s).getBoundingClientRect();
      const vv = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      return { top: e.top, bottom: e.bottom, vv }; }""", last)
    assert r["top"] >= 0 and r["bottom"] <= r["vv"] + 0.5, r


def test_a_step_with_a_3000_character_note_opens_at_its_first_line_and_scrolls(pages):
    note = long_note()
    assert len(note) >= 3000
    gh = FakeGitHub(text=json.dumps(board(note)), files={"desk.json": json.dumps({"version": 1, "decisions": [], "updates": []})})
    pg = pages.open(storage=connected("gur", api=gh.base))
    pg.wait_for_selector("#list .task")
    pg.click("[data-id=t_long] .task-text")
    pg.wait_for_function("() => document.getElementById('step').open")
    pg.wait_for_timeout(100)
    assert pg.text_content("#st-what") == FIRST
    check_bounded_and_at_top(pg, "step", "#st-title")
    check_bounded_and_at_top(pg, "step", "#st-what")
    scrolls_to_its_end(pg, "step", "#st-done", pages.name)
    # Opened again after a scroll, it starts from the top again.
    pg.click("#step button[value=cancel]")
    pg.wait_for_function("() => !document.getElementById('step').open")
    pg.click("[data-id=t_long] .task-text")
    pg.wait_for_function("() => document.getElementById('step').open")
    pg.wait_for_timeout(100)
    check_bounded_and_at_top(pg, "step", "#st-title")


def test_a_founders_own_task_with_a_long_text_and_note_fits_and_scrolls(pages):
    note = long_note()
    gh = FakeGitHub(text=json.dumps(board(note)), files={"desk.json": json.dumps({"version": 1, "decisions": [], "updates": []})})
    pg = pages.open(storage=connected("gur", api=gh.base))
    pg.wait_for_selector("#list .task")
    pg.click("[data-id=t_own] .task-text")
    pg.wait_for_function("() => document.getElementById('detail').open")
    pg.wait_for_timeout(100)
    # Its text box grows with a long text; the sheet still fits and scrolls.
    pg.evaluate("() => { const t = document.getElementById('d-text'); t.rows = 30; }")
    pg.evaluate("() => { const d = document.getElementById('detail'); d.scrollTop = 0; }")
    check_bounded_and_at_top(pg, "detail", "#detail h2")
    scrolls_to_its_end(pg, "detail", "#d-save", pages.name)


def test_a_long_card_on_the_desk_reads_from_its_first_word_and_the_page_scrolls(pages):
    body = FIRST + "\n" + long_note()
    desk = {"version": 1, "decisions": [
        {"id": "big", "weight": 1, "order": 0, "kind": "decide", "for": "gur", "minutes": 2, "title": "A long choice",
         "why": body, "options": ["Yes", "No"]}],
        "updates": [{"id": "lu", "at": (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"), "weight": 1, "by": "Claude", "title": "A long update", "body": body}]}
    gh = FakeGitHub(text=json.dumps(board("short")), files={"desk.json": json.dumps(desk)})
    pg = pages.open(storage=connected("gur", api=gh.base))
    pg.wait_for_function("() => !!window.__desk && window.__desk.desk.loaded && window.__desk.state.loaded")
    for tab, card in (("#list-decide", "[data-id=big]"), ("#list-updates", "[data-id=lu]")):
        pg.click(tab)
        pg.wait_for_selector(f"{card} h3")
        g = pg.evaluate("""(c) => { const e = document.querySelector(c + ' h3').getBoundingClientRect();
          const s = document.scrollingElement;
          return { top: e.top, vv: window.visualViewport ? window.visualViewport.height : window.innerHeight,
                   room: s.scrollHeight - s.clientHeight, y: window.scrollY,
                   lock: getComputedStyle(document.body).overflowY + getComputedStyle(document.documentElement).overflowY }; }""", card)
        assert 0 <= g["top"] < g["vv"] and g["room"] > 0 and "hidden" not in g["lock"], g
