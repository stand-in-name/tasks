"""Test fixtures: a static server over the repo root, and the two engines your
phones run: Chromium as a Pixel 7a and WebKit as an iPhone 14, both with touch.
Every browser test runs on both."""

import base64
import functools
import hashlib
import http.server
import json
import socketserver
import threading
import uuid
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent

PIXEL_7A = dict(
    viewport={"width": 412, "height": 915},
    device_scale_factor=2.625,
    is_mobile=True,
    has_touch=True,
    user_agent=(
        "Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36"
    ),
)


FAKES = {}  # id -> FakeGitHub, mounted at /fake/<id>/ on the test server


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: D102
        pass

    def _fake(self):
        parts = self.path.split("?", 1)[0].split("/")
        return FAKES.get(parts[2]) if len(parts) > 2 and parts[1] == "fake" else None

    def do_GET(self):
        fake = self._fake()
        return fake.serve(self) if fake else super().do_GET()

    def do_PUT(self):
        fake = self._fake()
        return fake.serve(self) if fake else self.send_error(405)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def guess_type(self, path):
        # Module scripts and the manifest need correct types; the stdlib
        # handler does not know .webmanifest.
        if str(path).endswith(".webmanifest"):
            return "application/manifest+json"
        if str(path).endswith(".js"):
            return "text/javascript"
        return super().guess_type(path)


@pytest.fixture(scope="session")
def server():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{port}"
    httpd.shutdown()
    httpd.server_close()


_browsers = {}


@pytest.fixture(scope="session")
def playwright_instance():
    with sync_playwright() as p:
        yield p
        for b in _browsers.values():
            b.close()


@pytest.fixture(scope="session", params=["chromium", "webkit"])
def engine(request, playwright_instance):
    name = request.param
    if name not in _browsers:
        _browsers[name] = getattr(playwright_instance, name).launch()
    yield name, _browsers[name], device_for(playwright_instance, name)


def device_for(p, name):
    if name == "webkit":
        d = dict(p.devices["iPhone 14"])
        d.pop("default_browser_type", None)
        return d
    return PIXEL_7A


class Pages:
    """Opens app pages, each in its own browser context (its own phone)."""

    def __init__(self, engine, server):
        self.name, self.browser, self.device = engine
        self.server = server
        self.contexts = []
        self.errors = []

    def open(self, storage=None, before_load=None):
        ctx = self.browser.new_context(**self.device)
        self.contexts.append(ctx)
        if storage:
            ctx.add_init_script(
                "(() => { if (sessionStorage.getItem('__seeded')) return;"
                " sessionStorage.setItem('__seeded', '1');"
                f" const s = {json.dumps(storage)};"
                " for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); })()"
            )
        pg = ctx.new_page()
        # Fail fast: a hung selector should surface as one quick failure, not
        # stall the whole suite behind Playwright's 30s default.
        pg.set_default_timeout(5000)
        pg.on("pageerror", lambda e: self.errors.append(f"{self.name}: {e}"))

        def on_console(m):
            # Offline and expired-token tests deliberately fail requests; the
            # browser logs those. Uncaught exceptions still come via pageerror.
            if m.type == "error" and "Failed to load resource" not in m.text:
                self.errors.append(f"{self.name}: {m.text}")

        pg.on("console", on_console)
        if before_load:
            before_load(pg)
        pg.goto(f"{self.server}/index.html")
        pg.wait_for_function("() => !!window.__tasks")
        return pg

    def close(self):
        for c in self.contexts:
            c.close()


@pytest.fixture
def pages(engine, server):
    p = Pages(engine, server)
    yield p
    p.close()
    # An uncaught exception anywhere in a flow is a failure even if the
    # assertions happened to pass.
    assert not p.errors, f"console/page errors: {p.errors}"


@pytest.fixture
def page(pages):
    """One phone, connected to nothing: the app runs on its local store."""
    return pages.open(storage={"tasks.me": "gur", "tasks.who": "all"})


@pytest.fixture
def engine_name(engine):
    return engine[0]


# --- a stand-in for GitHub's Contents API --------------------------------------


class FakeGitHub:
    """One repo with any number of files (tasks.json, people.json), shared by
    every phone pointed at it. It is served by the test server itself, same
    origin as the app, so it behaves the same in both engines. Rejects a write
    whose sha is stale, exactly like the real API, and can be told to serve the
    copy it replaced for a while (GitHub does that right after a write)."""

    def __init__(self, text=None, token="test-token", files=None):
        self.id = uuid.uuid4().hex
        self.base = f"/fake/{self.id}"
        self.token = token
        self.files = {}  # path -> [text, sha]
        if text is not None:
            self.files["tasks.json"] = [text, self._sha(text)]
        for path, body in (files or {}).items():
            self.files[path] = [body, self._sha(body)]
        self.commits = []
        self.build_notes = []
        self.prev = {}  # path -> (sha, text) of the copy last written over
        self.stale_gets = 0  # applies to tasks.json
        self.lock = threading.Lock()
        FAKES[self.id] = self

    @staticmethod
    def _sha(text):
        return hashlib.sha1(text.encode("utf-8")).hexdigest()

    @property
    def text(self):
        return self.files.get("tasks.json", [None])[0]

    @property
    def sha(self):
        return self.files.get("tasks.json", [None, None])[1]

    def state(self, path="tasks.json"):
        with self.lock:
            return json.loads(self.files[path][0])

    @staticmethod
    def _send(h, status, body):
        data = json.dumps(body).encode("utf-8")
        h.send_response(status)
        h.send_header("Content-Type", "application/json")
        h.send_header("Content-Length", str(len(data)))
        h.end_headers()
        h.wfile.write(data)

    def serve(self, h):
        with self.lock:
            if h.headers.get("Authorization") != f"Bearer {self.token}":
                return self._send(h, 401, {"message": "Bad credentials"})
            url = h.path.split("?", 1)[0]
            if "/git/blobs/" in url:
                want = url.rsplit("/", 1)[1]
                text = next((t for t, s in self.files.values() if s == want), None)
                if text is None:
                    return self._send(h, 404, {"message": "Not Found"})
                return self._send(h, 200, {"sha": want, "encoding": "base64", "content": base64.b64encode(text.encode("utf-8")).decode("ascii")})
            path = url.split("/contents/", 1)[1] if "/contents/" in url else "tasks.json"
            text, sha = self.files.get(path, [None, None])
            if h.command == "GET":
                if path == "tasks.json" and self.stale_gets and path in self.prev:
                    self.stale_gets -= 1
                    sha, text = self.prev[path]
                if text is None:
                    return self._send(h, 404, {"message": "Not Found"})
                size = len(text.encode("utf-8"))
                if size > 1024 * 1024:  # as GitHub does: the file is named, its content left out
                    return self._send(h, 200, {"sha": sha, "size": size, "encoding": "none", "content": ""})
                return self._send(h, 200, {"sha": sha, "content": base64.b64encode(text.encode("utf-8")).decode("ascii")})
            body = json.loads(h.rfile.read(int(h.headers["Content-Length"])))
            if (body.get("sha") or None) != sha:
                return self._send(h, 409, {"message": "conflict"})
            self.prev[path] = (sha, text)
            new = base64.b64decode(body["content"]).decode("utf-8")
            self.files[path] = [new, self._sha(new + str(len(self.commits) + len(self.build_notes)))]
            # A device saying which build it runs (builds.json) is kept apart, so
            # the flows' own commits read as before; test_desk checks the notes.
            (self.build_notes if path == "builds.json" else self.commits).append(body["message"])
            return self._send(h, 200, {"content": {"sha": self.files[path][1]}})


def connected(person, owner="stand-in-name", repo="tasks-data", token="test-token", api=None):
    """localStorage for a phone that is set up and connected."""
    # "All": most flows check the whole board; the default, Mine, has its own test.
    s = {"tasks.me": person, "tasks.owner": owner, "tasks.repo": repo, "tasks.token": token, "tasks.who": "all"}
    if api:
        s["tasks.api"] = api
    return s


def report(results):
    """Turn a JS results array into a readable pass/fail table + assertion."""
    lines, failed = [], []
    for r in results:
        mark = "PASS" if r["ok"] else "FAIL"
        lines.append(f"  [{mark}] {r['name']}" + ("" if r["ok"] else f"\n         {r.get('detail', '')}"))
        if not r["ok"]:
            failed.append(r["name"])
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    print("\n".join(lines))
    assert not failed, f"{len(failed)} failed: {failed}"
