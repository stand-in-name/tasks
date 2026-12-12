"""Notifications: turning a device on and off from the Desk, what is written
to the data repo for the clerk, and opening the Desk from a notification.
The browser's own push service is replaced by a stand-in; real delivery can
only be tried on a real phone."""

import base64
import json
import subprocess
import textwrap
from pathlib import Path

from conftest import FakeGitHub, connected

ROOT = Path(__file__).resolve().parent.parent
KEY = base64.urlsafe_b64encode(b"\x04" + bytes(range(64))).decode().rstrip("=")
KEY2 = base64.urlsafe_b64encode(b"\x04" + bytes(range(1, 65))).decode().rstrip("=")

DESK = {
    "version": 1,
    "decisions": [
        {"id": "web", "weight": 1, "order": 0, "kind": "decide", "for": "both", "minutes": 2,
         "title": "Let research runs reach the web", "options": ["Yes", "No"],
         "context": "Read https://stand-in-name.github.io/tasks/push-key.html, then decide.",
         "where": "https://github.com/stand-in-name/start-up/blob/main/org/x.md."},
    ],
    "updates": [
        {"id": "u1", "at": "2026-12-09T09:51:00+02:00", "weight": 1, "by": "Claude", "title": "Found the stall",
         "body": "See https://example.org/a?b=1 (and more)."},
    ],
}

# The browser's side of push, replaced: permission and the device's address
# live in localStorage, so they survive a reload like the real ones do.
STUB = """
(() => {
  const L = localStorage;
  Object.defineProperty(Notification, 'permission', { configurable: true, get: () => L.getItem('__perm') || 'default' });
  Notification.requestPermission = async () => { L.setItem('__perm', L.getItem('__grant') || 'granted'); return L.getItem('__perm'); };
  const made = (endpoint) => ({ endpoint, toJSON: () => ({ endpoint, keys: { p256dh: 'P', auth: 'A' } }),
    unsubscribe: async () => { L.removeItem('__sub'); return true; } });
  PushManager.prototype.subscribe = async function (opts) {
    const n = +(L.getItem('__n') || 0) + 1;
    L.setItem('__n', n);
    L.setItem('__keylen', new Uint8Array(opts.applicationServerKey).length);
    L.setItem('__visible', String(opts.userVisibleOnly));
    L.setItem('__sub', `https://fcm.googleapis.com/fcm/send/dev-${n}`);
    return made(L.getItem('__sub'));
  };
  PushManager.prototype.getSubscription = async function () { return L.getItem('__sub') ? made(L.getItem('__sub')) : null; };
})()
"""


def fake(key=KEY):
    files = {"desk.json": json.dumps(DESK)}
    if key:
        files["push/key.json"] = json.dumps({"version": 1, "publicKey": key})
    return FakeGitHub(text=json.dumps({"version": 1, "topics": [], "people": [], "nextNum": 1, "tasks": []}), files=files)


def open_desk(pages, gh, person, extra=None, stub=STUB):
    storage = connected(person, api=gh.base)
    storage.update(extra or {})
    pg = pages.open(storage=storage, before_load=lambda p: p.add_init_script(stub))
    pg.wait_for_function("() => !!window.__desk && window.__desk.desk.loaded && window.__desk.state.loaded")
    pg.click("#list-decide")
    pg.wait_for_selector("#dlist .desk-card")
    return pg


def test_turning_a_device_on_tells_the_clerk_where_it_is(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    assert "whenever the organization needs you" in pg.text_content(".desk-push.top")
    # The box sits above the cards, not under them.
    assert pg.evaluate("() => document.querySelector('.desk-push').compareDocumentPosition(document.querySelector('.desk-card')) & 4")
    pg.click("#push-on")
    pg.wait_for_selector(".desk-push.quiet[data-status=on]")
    dev = pg.evaluate("() => localStorage.getItem('desk.device')")
    assert len(dev) == 10
    assert gh.state("push/subs.json") == {"version": 1, "subs": {"gur": {dev: {
        "endpoint": "https://fcm.googleapis.com/fcm/send/dev-1", "keys": {"p256dh": "P", "auth": "A"},
        "at": gh.state("push/subs.json")["subs"]["gur"][dev]["at"], "on": "Android phone"}}}}
    assert gh.state(f"desk-in/hello-gur-{dev}.json") == {"op": "hello", "who": "gur", "device": dev}
    assert pg.evaluate("() => [localStorage.getItem('__keylen'), localStorage.getItem('__visible')]") == ["65", "true"]
    assert "test notification should reach this device" in pg.text_content(".desk-push")
    assert gh.commits[-2:] == ["desk: a device of gur takes notifications", "desk: gur turned notifications on"]
    assert json.loads(gh.files["desk.json"][0]) == DESK
    # Still on after the app is closed and opened; nothing more is written.
    n = len(gh.commits)
    pg.reload()
    pg.wait_for_selector(".desk-push.quiet[data-status=on]")
    pg.wait_for_timeout(400)
    assert len(gh.commits) == n
    # A test on request: the note is written again, over the one still waiting.
    pg.click("#push-test")
    pg.wait_for_function(f"() => document.querySelector('.desk-push-note') && !document.querySelector('#push-test').disabled")
    assert gh.commits[-1] == "desk: gur asks for a test notification"
    # Gal's device is his own entry.
    gal = open_desk(pages, gh, "gal")
    gal.click("#push-on")
    gal.wait_for_selector(".desk-push.quiet[data-status=on]")
    subs = gh.state("push/subs.json")["subs"]
    assert set(subs) == {"gur", "gal"} and len(subs["gur"]) == 1 and len(subs["gal"]) == 1
    # Off again: the device is taken out, and the offer is back.
    pg.click("#push-off")
    pg.wait_for_selector(".desk-push.top[data-status=off]")
    subs = gh.state("push/subs.json")["subs"]
    assert subs["gur"] == {} and len(subs["gal"]) == 1
    assert pg.evaluate("() => localStorage.getItem('__sub')") is None


def test_before_the_key_exists_the_device_asks_for_it_and_waits(pages):
    gh = fake(key=None)
    pg = open_desk(pages, gh, "gal", extra={"desk.pushPoll": "150", "desk.pushWait": "1200"})
    pg.click("#push-on")
    pg.wait_for_selector("text=Looking for the notifications key")
    assert pg.is_disabled("#push-on")
    pg.wait_for_selector("text=isn’t set up yet")
    dev = pg.evaluate("() => localStorage.getItem('desk.device')")
    assert gh.state(f"desk-in/wake-gal-{dev}.json") == {"op": "wake"}
    assert "push/subs.json" not in gh.files
    assert pg.get_attribute(".desk-push", "data-status") == "off"
    # Gur saves the key; the clerk's next run writes the public half, mid-wait.
    pg.evaluate("() => localStorage.setItem('desk.pushWait', '8000')")
    pg.click("#push-on")
    pg.wait_for_selector("text=Looking for the notifications key")
    with gh.lock:
        body = json.dumps({"version": 1, "publicKey": KEY})
        gh.files["push/key.json"] = [body, gh._sha(body)]
    pg.wait_for_selector(".desk-push.quiet[data-status=on]")
    assert list(gh.state("push/subs.json")["subs"]) == ["gal"]
    assert gh.state(f"desk-in/hello-gal-{dev}.json")["op"] == "hello"


def test_a_refusal_and_not_on_this_device(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur", extra={"__grant": "denied"})
    pg.click("#push-on")
    pg.wait_for_selector(".desk-push.quiet[data-status=blocked]")
    assert "blocked for this app" in pg.text_content(".desk-push")
    assert "push/subs.json" not in gh.files and not any(p.startswith("desk-in/") for p in gh.files)
    # A founder who doesn't want them here gets one quiet line instead of the box.
    other = open_desk(pages, gh, "gal")
    other.click("#push-hide")
    assert other.query_selector(".desk-push.top") is None
    assert "Notifications are off on this device." in other.text_content(".desk-push.quiet")
    assert other.evaluate("() => !!(document.querySelector('.desk-card').compareDocumentPosition(document.querySelector('.desk-push')) & 4)")
    other.click("#push-on")
    other.wait_for_selector(".desk-push.quiet[data-status=on]")


def test_a_device_signs_up_again_when_the_key_or_its_address_changes(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.click("#push-on")
    pg.wait_for_selector(".desk-push.quiet[data-status=on]")
    dev = pg.evaluate("() => localStorage.getItem('desk.device')")
    # The key is replaced in the repo.
    with gh.lock:
        body = json.dumps({"version": 1, "publicKey": KEY2})
        gh.files["push/key.json"] = [body, gh._sha(body)]
    # The stand-in for GitHub is served from the app's own address, so the app's
    # service worker would answer this read from its cache. The real API is
    # another address, which the service worker never touches. Empty the cache.
    pg.evaluate("() => caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k))))")
    pg.reload()
    pg.wait_for_function("() => (localStorage.getItem('desk.push') || '').includes('dev-2')")
    assert gh.state("push/subs.json")["subs"]["gur"][dev]["endpoint"].endswith("dev-2")
    assert json.loads(pg.evaluate("() => localStorage.getItem('desk.push')"))["key"] == KEY2
    # The browser drops the device's address.
    pg.evaluate("() => localStorage.removeItem('__sub')")
    pg.evaluate("() => caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k))))")
    pg.reload()
    pg.wait_for_function("() => (localStorage.getItem('desk.push') || '').includes('dev-3')")
    assert gh.state("push/subs.json")["subs"]["gur"][dev]["endpoint"].endswith("dev-3")
    assert len(gh.state("push/subs.json")["subs"]["gur"]) == 1


def test_a_browser_that_cannot_and_an_iphone_not_yet_on_the_home_screen(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur", stub="delete window.PushManager;")
    assert pg.get_attribute(".desk-push.quiet", "data-status") == "none"
    assert "can’t show notifications" in pg.text_content(".desk-push")
    iphone = "delete window.PushManager; Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Safari/604.1' });"
    pg = open_desk(pages, gh, "gal", stub=iphone)
    assert pg.get_attribute(".desk-push.top", "data-status") == "install"
    assert "add this app to the Home Screen" in pg.text_content(".desk-push")
    pg.click("#push-hide")
    assert "need this app on the Home Screen" in pg.text_content(".desk-push.quiet")


def test_a_notification_opens_the_desk_on_its_tab(pages, server):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.click("#list-tasks")
    # The app was closed: the notification opens it with ?desk=updates.
    pg.goto(f"{server}/index.html?desk=updates")
    pg.wait_for_selector("#dlist .desk-up")
    assert pg.get_attribute("#lists [aria-pressed=true]", "aria-pressed") == "true"
    assert "Updates" in pg.text_content("#lists [aria-pressed=true]")
    assert "desk=" not in pg.url
    # The app was open on the tasks: the service worker tells it which tab.
    pg.click("#list-tasks")
    assert pg.is_hidden("#dlist")
    pg.evaluate("() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { desk: 'decisions' } }))")
    pg.wait_for_selector("#dlist .desk-card")
    assert "Decide" in pg.text_content("#lists [aria-pressed=true]")
    pg.evaluate("() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { desk: 'nonsense' } }))")
    assert "Decide" in pg.text_content("#lists [aria-pressed=true]")


def test_links_in_a_card_can_be_tapped(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur")
    pg.click("[data-id=web] summary")
    links = pg.eval_on_selector_all("[data-id=web] a", "els => els.map(e => [e.getAttribute('href'), e.textContent, e.target, e.rel])")
    assert links == [
        ["https://stand-in-name.github.io/tasks/push-key.html", "stand-in-name.github.io/tasks/push-key.html", "_blank", "noopener noreferrer"],
        ["https://github.com/stand-in-name/start-up/blob/main/org/x.md", "github.com/stand-in-name/start-up/blob/main/org/x.md", "_blank", "noopener noreferrer"],
    ]
    assert pg.text_content("[data-id=web] .desk-more p").startswith("Read stand-in-name.github.io/tasks/push-key.html, then decide.")
    pg.click("#list-updates")
    assert pg.text_content("[data-id=u1] .desk-text") == "See example.org/a?b=1 (and more)."
    assert pg.get_attribute("[data-id=u1] a", "href") == "https://example.org/a?b=1"


def test_the_key_page_makes_a_key_in_the_browser(pages, server):
    pg = pages.open(storage={"tasks.me": "gur"})
    seen = []
    pg.on("request", lambda r: seen.append(r.url))
    pg.goto(f"{server}/push-key.html")
    assert pg.is_hidden("#steps")
    seen.clear()
    pg.click("#make")
    pg.wait_for_selector("#steps")
    key = pg.text_content("#key")
    assert len(key) == 43 and all(c.isalnum() or c in "-_" for c in key)
    assert len(base64.urlsafe_b64decode(key + "=")) == 32
    assert pg.get_attribute("#secret-link", "href") == "https://github.com/stand-in-name/tasks-data/settings/secrets/actions/new"
    assert pg.text_content("#name") == "PUSH_PRIVATE_KEY"
    pg.click("#make")
    pg.wait_for_function(f"() => document.getElementById('key').textContent !== {json.dumps(key)}")
    assert seen == []  # making a key talks to nobody


SW_HARNESS = """
const fs = require('fs');
const vm = require('vm');
const handlers = {};
const shown = [];
const posted = [];
const opened = [];
let clients = [];
const self_ = {
  location: { origin: 'https://x.github.io' },
  registration: { scope: 'https://x.github.io/tasks/', showNotification: async (title, opts) => { shown.push([title, opts]); } },
  clients: { matchAll: async () => clients, openWindow: async (u) => { opened.push(u); }, claim: async () => {} },
  addEventListener: (name, fn) => { handlers[name] = fn; },
  skipWaiting: async () => {},
};
const logged = [];
const caches = { open: async (name) => ({ put: async (key, res) => { logged.push([name, key, JSON.parse(await res.text())]); } }) };
vm.runInNewContext(fs.readFileSync(process.argv[2], 'utf8'), { self: self_, caches, URL, fetch: () => {}, Promise, Response });
const fire = async (name, ev) => { let p; handlers[name]({ ...ev, waitUntil: (x) => { p = x; } }); await p; };
(async () => {
  await fire('push', { data: { json: () => ({ title: 'Let runs reach the web', body: 'Blocks work now.', tab: 'decisions', tag: 'd:web' }) } });
  await fire('push', { data: { json: () => { throw new Error('not json'); }, text: () => 'plain words' } });
  await fire('push', { data: null });
  await fire('push', { data: { json: () => ({ title: 'Alarm: stall', tab: 'updates', url: 'https://evil.example/' }) } });
  // tapped with the app closed
  await fire('notificationclick', { notification: { close() {}, data: { tab: 'updates' } } });
  // tapped with the app open
  clients = [{ url: 'https://elsewhere.example/', focus: async () => {} }, { url: 'https://x.github.io/tasks/', focus: async () => { posted.push('focused'); }, postMessage: (m) => posted.push(m) }];
  await fire('notificationclick', { notification: { close() {}, data: { tab: 'weird' } } });
  console.log(JSON.stringify({ shown, opened, posted, logged }));
})();
"""


def test_the_service_worker_shows_every_message_and_opens_the_desk(tmp_path):
    harness = tmp_path / "harness.js"
    harness.write_text(textwrap.dedent(SW_HARNESS), encoding="utf-8")
    out = subprocess.run(["node", str(harness), str(ROOT / "sw.js")], capture_output=True, text=True, check=True).stdout
    r = json.loads(out)
    titles = [(t, o["body"], o.get("tag"), o["data"]) for t, o in r["shown"]]
    assert titles == [
        ("Let runs reach the web", "Blocks work now.", "d:web", {"tab": "decisions"}),
        ("Tandem", "plain words", None, {"tab": "decisions"}),
        ("Tandem", "", None, {"tab": "decisions"}),
        ("Alarm: stall", "", None, {"tab": "updates"}),
    ]
    assert r["shown"][0][1]["renotify"] is True and r["shown"][1][1]["renotify"] is False
    # Every push that arrives is logged for the app, so it can tell what reached the phone.
    assert [(n, k, x["tag"], x["shown"]) for n, k, x in r["logged"]] == [
        ("push-log", "./__push-log", "d:web", True), ("push-log", "./__push-log", "", True),
        ("push-log", "./__push-log", "", True), ("push-log", "./__push-log", "", True)]
    assert r["opened"] == ["./?desk=updates"]
    assert r["posted"] == [{"desk": "decisions"}, "focused"]


# --- the phone's shade (Gur, 11 Dec 2026: four answered decisions stayed) -------

SHADE = """
(() => {
  window.__closed = [];
  const old = Date.now() - 3600e3;
  const note = (tag, timestamp) => ({ tag, timestamp, close() { window.__closed.push(tag); } });
  window.__notes = [note('d:web', old), note('d:gone', old), note('d:new', Date.now()), note('u:u1', old), note('desk-hello', old)];
  const sw = navigator.serviceWorker;
  if (sw) sw.getRegistration = async () => ({ getNotifications: async () => window.__notes.filter((n) => !window.__closed.includes(n.tag)) });
})()
"""


def test_the_app_closes_notifications_of_what_is_settled(pages):
    gh = fake()
    pg = open_desk(pages, gh, "gur", stub=STUB + ";" + SHADE)
    if not pg.evaluate("() => !!navigator.serviceWorker"):
        return  # an engine without service workers has no shade to tidy
    # A decision gone from the desk long ago is closed; one that came a moment
    # ago and the copy hasn't caught up with stays; an open one stays.
    pg.wait_for_function("() => window.__closed.includes('d:gone')")
    assert sorted(pg.evaluate("() => window.__closed")) == ["d:gone"]
    # Answering closes its notification at once.
    pg.click("#dlist .desk-card .desk-opt >> nth=0")
    pg.wait_for_function("() => window.__closed.includes('d:web')")
    # Reading the update closes its notification; the test note is never touched.
    pg.click("#list-updates")
    pg.click("#dlist .desk-up .desk-mark >> nth=0")
    pg.wait_for_function("() => window.__closed.includes('u:u1')")
    assert "desk-hello" not in pg.evaluate("() => window.__closed")
    assert "d:new" not in pg.evaluate("() => window.__closed")


def test_stale_tags_follow_what_the_app_shows(page):
    r = page.evaluate("""async () => {
      const { staleTags } = await import('/desk.js');
      const now = Date.now(), old = now - 3600e3;
      const desk = { decisions: [
        { id: 'open', weight: 1, for: 'both', title: 'x' },
        { id: 'closed', status: 'closed', for: 'both', title: 'x' },
        { id: 'galonly', for: 'gal', title: 'x' },
        { id: 'notready', ready: false, title: 'x' },
      ], updates: [{ id: 'u', weight: 1, at: 'x' }, { id: 'small', weight: 3, at: 'x' }] };
      const state = { answers: { gal: { open: {} } }, read: {} };
      const board = { tasks: [{ id: 't1', text: 'Do: a', state: 'flagged' }, { id: 't2', text: 'Do: b', state: 'waiting' }, { id: 't3', text: 'Do: c', owner: 'gal' }] };
      const n = (tag, t = old) => ({ tag, timestamp: t });
      const tags = ['d:open', 'd:closed', 'd:galonly', 'd:notready', 'd:missing', 'u:u', 'u:small', 't:t1', 't:t2', 't:t3', 'desk-many', 'desk-hello'].map((t) => n(t));
      return {
        gur: staleTags([...tags, n('d:fresh', now)], desk, state, board, 'gur', now),
        nobody: staleTags(tags, desk, state, board, '', now),
        empty: staleTags([n('desk-many')], { decisions: [], updates: [] }, {}, { tasks: [] }, 'gur', now),
      };
    }""")
    assert r["gur"] == ["d:closed", "d:galonly", "d:notready", "d:missing", "u:small", "t:t2", "t:t3"]
    assert r["nobody"] == []
    assert r["empty"] == ["desk-many"]


def test_updates_for_the_other_founder_are_not_shown(page):
    # Gal's ding d-261212-01: he read Gur's copy of a result ("you and Gal choose").
    r = page.evaluate("""async () => {
      const { sortUpdates } = await import('/desk.js');
      const desk = { decisions: [], updates: [
        { id: 'gur', for: 'gur', at: '2026-12-11T10:27' },
        { id: 'gal', for: 'gal', at: '2026-12-11T10:26' },
        { id: 'both', for: 'both', at: '2026-12-11T10:25' },
        { id: 'any', at: '2026-12-11T10:24' },
      ] };
      const ids = (w) => sortUpdates(desk, { read: {} }, w).all.map((u) => u.id);
      return { gal: ids('gal'), gur: ids('gur'), nobody: ids('') };
    }""")
    assert r["gal"] == ["gal", "both", "any"]
    assert r["gur"] == ["gur", "both", "any"]
    assert r["nobody"] == ["gur", "gal", "both", "any"]
