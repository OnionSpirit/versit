"""Smoke test the bundled Linux WebView in an isolated application profile."""
import base64
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen
from urllib.error import URLError


def test_window(profile):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, TAURI_WEBVIEW_AUTOMATION="true", XDG_DATA_HOME=profile, XDG_CONFIG_HOME=profile, XDG_CACHE_HOME=profile)
    root = Path(profile) / "orbit"
    root.mkdir()
    git_env = dict({k:v for k,v in env.items() if not k.startswith("GIT_")}, HOME=profile, GIT_CONFIG_NOSYSTEM="1",
                   GIT_AUTHOR_NAME="Ivan", GIT_COMMITTER_NAME="Ivan", GIT_AUTHOR_EMAIL="test@example.invalid", GIT_COMMITTER_EMAIL="test@example.invalid")
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root, env=git_env)

    git("init", "--quiet", "-b", "feature/cache")
    (root / "src").mkdir()
    source = root / "src/cache.rs"
    def content(size):
        return f"""use std::time::Duration;

const CAPACITY: usize = {size};

impl Cache {{
    pub fn new() -> Self {{
        Self {{
            capacity: CAPACITY,
            ttl: Duration::from_secs(300),
        }}
    }}
}}
"""
    source.write_text(content(64))
    (root / "README.md").write_text("# Orbit")
    git("add", ".")
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base")
    git("switch", "-qc", "feature/expiry")
    source.write_text(content(80))
    git("commit", "-qam", "Add expiry support")
    git("switch", "-q", "feature/cache")
    (root / "LICENSE").write_text("Example")
    git("add", "LICENSE")
    git("commit", "-qm", "Include license")
    git("merge", "-q", "--no-ff", "-m", "Merge expiry changes", "feature/expiry")
    git("tag", "v0.1")
    nested = root / "vendor" / "parser"
    nested.mkdir(parents=True)
    other = Path(profile) / "second"
    other.mkdir()
    for path in (nested, other):
        def setup(*args):
            subprocess.check_call(["git", *args], cwd=path, env=git_env)
        setup("init", "-q", "-b", "develop")
        (path / "nested.txt").write_text("nested base")
        setup("add", ".")
        setup("commit", "-qm", "Nested commit")
        (path / "nested.txt").write_text("nested edit")
    settings = Path(profile) / "dev.versit.desktop"
    settings.mkdir()
    (settings / "recent-v1.json").write_text(json.dumps([str(other)]))
    source.write_text(content(128))
    git("add", "src/cache.rs")
    source.write_text(content(256))
    (root / "README.md").write_text("# Orbit cache")
    (root / "new file.txt").write_text("untracked preview")
    index = (root / ".git/index").read_bytes()
    head = git("rev-parse", "HEAD")
    driver = subprocess.Popen(["WebKitWebDriver", f"--port={port}"], env=env)
    session = None

    def request(method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = Request(f"http://127.0.0.1:{port}{path}", data,
                      {"Content-Type": "application/json"}, method=method)
        try:
            with urlopen(req, timeout=20) as res:
                return json.load(res)["value"]
        except URLError as error:
            if hasattr(error, "read"):
                raise RuntimeError(error.read().decode()) from error
            raise

    def run(script):
        return request("POST", session + "/execute/sync", {"script": script, "args": []})

    def wait(condition):
        for _ in range(180):
            if run("return " + condition):
                return
            time.sleep(.05)
        raise AssertionError((condition, run("return document.body.innerText")))

    try:
        for _ in range(50):
            try:
                request("GET", "/status")
                break
            except URLError:
                time.sleep(.05)
        binary = str(Path("target/debug/versit").resolve())
        caps = {"alwaysMatch": {"webkitgtk:browserOptions": {"binary": binary, "args": [str(root)]}}}
        result = request("POST", "/session", {"capabilities": caps})
        session = "/session/" + result["sessionId"]
        wait("document.querySelector('footer')?.innerText.includes('Git ')")
        wait("document.querySelector('input[aria-label=Системная]').checked")
        wait("document.querySelector('dialog[open]') !== null")
        wait("document.querySelector('dialog')?.innerText.includes('vendor/parser')")
        run("document.querySelector('dialog .primary').click()")
        wait("document.querySelectorAll('.repo-name').length === 2")
        run("document.querySelectorAll('.root-group')[1].querySelector('.file-row').click()")
        wait("document.querySelector('.source')?.innerText.includes('nested edit')")
        wait("document.querySelector('.branch')?.innerText.includes('feature/cache')")
        run("Array.from(document.querySelectorAll('.file-row')).find(el=>el.innerText.includes('cache.rs')).click()")
        wait("document.querySelector('.source')?.innerText.includes('256;')")
        wait("document.querySelector('.source')?.innerText.includes('128;')")
        run("document.querySelector('input[aria-label=Системная]').focus()")
        for key, mode in [("\ue012", "light"), ("\ue012", "dark")]:
            request("POST", session + "/actions", {"actions": [
                {"id": "kbd", "type": "key", "actions": [
                    {"type": "keyDown", "value": key}, {"type": "keyUp", "value": key}]}]})
            wait(f"document.documentElement.dataset.theme === '{mode}' && localStorage.getItem('versit.theme') === '{mode}'")
            color = "rgb(239, 241, 245)" if mode == "light" else "rgb(30, 30, 46)"
            wait(f"getComputedStyle(document.body).backgroundColor === '{color}'")
            wait("Math.abs(document.querySelector('.slider').getBoundingClientRect().x - document.querySelector('.theme input:checked').getBoundingClientRect().x) < 1")
            if os.environ.get("VERSIT_SCREENSHOTS"):
                time.sleep(.15)  # let the compositor present the completed transition
                screenshot = request("GET", session + "/screenshot")
                Path(os.environ["VERSIT_SCREENSHOTS"], mode + ".png").write_bytes(base64.b64decode(screenshot))
        run("document.querySelector('.layers button:last-child').click()")
        wait("document.querySelector('.source')?.innerText.includes('80;')")
        wait("!document.querySelector('.source').innerText.includes('256;')")
        run("document.querySelector('.layers button:first-child').click()")
        source.write_text(content(512))
        run("document.querySelector('.repo-nav button').click()")
        wait("document.querySelector('.source')?.innerText.includes('512;')")
        source.write_text(content(1024))
        wait("document.querySelector('.source')?.innerText.includes('1024;')")
        run("document.querySelectorAll('.group button')[1].click()")
        run("Array.from(document.querySelectorAll('.file-row')).find(el=>el.innerText.includes('new file.txt')).click()")
        wait("document.querySelector('.source')?.innerText.includes('untracked preview')")
        assert git("rev-parse", "HEAD") == head
        assert (root / ".git/index").read_bytes() == index
        assert source.read_text() == content(1024)
        # Open another project without discarding the first project's selection.
        run("document.querySelector('.recent-menu button').click()")
        run("Array.from(document.querySelectorAll('.recent-list button')).find(el=>el.innerText.endsWith('/second')).click()")
        wait("document.querySelector('dialog[open]') !== null")
        run("document.querySelector('dialog .primary').click()")
        wait("document.querySelectorAll('.project-tab').length === 2")
        wait("document.querySelector('.branch')?.innerText.includes('develop')")
        run("document.querySelector('.project-tab.active .close-repo').click()")
        wait("document.querySelectorAll('.project-tab').length === 1")
        wait("document.querySelector('.source')?.innerText.includes('untracked preview')")
        assert run("return document.querySelector('.theme').textContent.trim()") == ""
        assert run("return document.querySelectorAll('.window-buttons button').length") == 3
        run("document.querySelector('.open-log').click()")
        wait("document.querySelectorAll('.log-row').length === 4")
        wait("document.querySelectorAll('.log-branches .root-heading').length === 2")
        wait("document.querySelectorAll('.commit-heading select option').length === 2")
        wait("document.querySelector('.log-preview .source')?.innerText.includes('80;')")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            time.sleep(.2)
            Path(os.environ["VERSIT_SCREENSHOTS"], "log.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.show-version').click()")
        wait("document.querySelector('.historical-file pre')?.innerText.includes('impl Cache')")
        run("document.querySelector('.show-version').click()")
        run("document.querySelector('.log-row:last-child').click()")
        wait("document.querySelector('.log-details pre')?.innerText.includes('base')")
        run("document.querySelector('.pin-compare').click()")
        run("document.querySelector('.log-row:first-child').click()")
        wait("document.querySelectorAll('.commit-files > div').length === 2")
        run("document.querySelector('.pin-compare').click()")
        wait("document.querySelectorAll('.commit-files > div').length === 1")
        run("document.querySelector('button[title=\"refs/heads/feature/expiry\"]').click()")
        wait("document.querySelectorAll('.log-row').length === 2")
        run("document.querySelectorAll('.root-heading')[1].click()")
        wait("document.querySelector('.log-subject')?.innerText.includes('Nested commit')")
        run("document.querySelectorAll('.root-heading')[0].click()")
        wait("document.querySelectorAll('.log-row').length === 4")
        wait("document.querySelector('.commit-files')?.innerText.includes('src/cache.rs')")
        run("document.querySelector('.commit-files button:last-child').click()")
        wait("document.querySelectorAll('.project-tab').length === 3")
        wait("document.querySelector('input[aria-label=\"Путь файла\"]')?.value === 'src/cache.rs'")
        wait("document.querySelector('.log-row') !== null")
        run("document.querySelector('.project-tab.active .detach').click()")
        wait("document.querySelector('.project-tab.away') !== null")
        time.sleep(.7)
        handles = request("GET", session + "/window/handles")
        print("WebView handles", handles, flush=True)
        if len(handles) == 2:
            main = request("GET", session + "/window")
            child = next(h for h in handles if h != main)
            run("document.querySelector('.away .activate-tab').click()")
            request("POST", session + "/window", {"handle": child})
            wait("document.querySelector('.floating-shell .log-row') !== null")
            run("document.querySelector('.log-row:last-child').click()")
            wait("document.querySelector('.log-details pre')?.innerText.includes('base')")
            run("document.querySelector('.dock').click()")
            request("POST", session + "/window", {"handle": main})
            wait("!document.querySelector('.project-tab.away')")
            wait("document.querySelector('.log-details pre')?.innerText.includes('base')")
        else:
            run("window.__TAURI_INTERNALS__.invoke('floating_tabs').then(t=>window.floated=t)")
            wait("window.floated?.length===1")
            run("window.__TAURI_INTERNALS__.invoke('dock_project',{projectId:window.floated[0].projectId})")
            wait("!document.querySelector('.project-tab.away')")
        run("document.querySelector('.close-repo').click()")
        wait("document.querySelector('.recent button') !== null")
        run("document.querySelector('.recent button').click()")
        wait("document.querySelector('dialog[open]') !== null")
        run("document.querySelector('dialog button').click()")
        wait("document.querySelector('.welcome') !== null && !document.querySelector('dialog')")
        request("POST", session + "/refresh", {})
        wait("document.querySelector('input[aria-label=Тёмная]')?.checked")
        print(run("return document.querySelector('footer').innerText"))
    finally:
        try:
            if session:
                request("DELETE", session)
        finally:
            driver.terminate()
            driver.wait(timeout=5)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as profile:
        test_window(profile)
