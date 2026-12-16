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
    env = dict(os.environ, HOME=profile, TAURI_WEBVIEW_AUTOMATION="true", XDG_DATA_HOME=profile, XDG_CONFIG_HOME=profile, XDG_CACHE_HOME=profile)
    root = Path(profile) / "orbit"
    root.mkdir()
    git_env = dict({k:v for k,v in env.items() if not k.startswith("GIT_")}, HOME=profile, GIT_CONFIG_NOSYSTEM="1",
                   GIT_AUTHOR_NAME="Ivan", GIT_COMMITTER_NAME="Ivan", GIT_AUTHOR_EMAIL="test@example.invalid", GIT_COMMITTER_EMAIL="test@example.invalid")
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root, env=git_env)

    git("init", "--quiet", "-b", "feature/cache")
    git("config", "user.name", "Test")
    git("config", "user.email", "test@example.invalid")
    git("config", "commit.gpgsign", "false")
    git("config", "core.hooksPath", str(Path(profile) / "no-hooks"))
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
""" + "".join(f"// line {i}\n" for i in range(40))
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

    def request(method, path, body=None, timeout=20):
        data = json.dumps(body).encode() if body is not None else None
        req = Request(f"http://127.0.0.1:{port}{path}", data,
                      {"Content-Type": "application/json"}, method=method)
        try:
            with urlopen(req, timeout=timeout) as res:
                return json.load(res)["value"]
        except URLError as error:
            if hasattr(error, "read"):
                raise RuntimeError(error.read().decode()) from error
            raise

    def run(script):
        return request("POST", session + "/execute/sync", {"script": script, "args": []})

    def select(label, value):
        selector = json.dumps(f'select[aria-label="{label}"]')
        option = json.dumps(value)
        wait(f"document.querySelector({selector})?.matches(':enabled') && "
             f"Array.from(document.querySelector({selector}).options).some(o=>o.value==={option} && !o.disabled)")
        run(f"const el=document.querySelector({selector}); el.value={option}; "
            "el.dispatchEvent(new Event('change',{bubbles:true}))")

    def wait_commit_ready():
        # The success link appears before the refreshed HEAD and amend message.
        wait("document.querySelector('.commit-success') !== null && document.querySelector('.commit-confirm') === null")
        wait("document.querySelector('.real-commit .commit-title input:enabled') !== null")

    def close_branches():
        wait("document.querySelector('.branch-tools .branch-compare') !== null && "
             "Array.from(document.querySelectorAll('.branch-tools button')).some(e=>e.textContent==='Закрыть' && !e.disabled)")
        run("Array.from(document.querySelectorAll('.branch-tools button')).find(e=>e.textContent==='Закрыть').click()")
        wait("document.querySelector('.branch-tools') === null")

    def switch_original():
        run("document.querySelector('.branch-tools-open').click()")
        select("Действие с веткой", "switch")
        select("Локальная ветка", "refs/heads/feature/cache")
        run("document.querySelector('.branch-apply').click()")

    def keys(value):
        request("POST", session + "/actions", {"actions": [
            {"id": "commit-kbd", "type": "key", "actions": [action
             for char in value for action in (
                 {"type": "keyDown", "value": char},
                 {"type": "keyUp", "value": char})]}]})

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
        print("Creating WebKit session", flush=True)
        result = request("POST", "/session", {"capabilities": caps}, timeout=90)
        print("WebKit session created", flush=True)
        session = "/session/" + result["sessionId"]
        wait("document.querySelector('footer')?.innerText.includes('Git ')")
        # Avoid compositor-dependent animation timing in WebKit automation.
        run("const style=document.createElement('style'); style.textContent='.slider { transition: none !important; }'; document.head.append(style)")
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
        run("Array.from(document.querySelectorAll('.group button')).find(el=>el.innerText.includes('Untracked Files')).click()")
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
        print("Testing Commit and Amend", flush=True)
        # Select a complete new file using the keyboard. Existing staged and
        # unstaged changes in other paths must survive both Commit and Amend.
        run("document.querySelector('.project-tab .activate-tab').click()")
        wait("document.querySelector('.real-commit textarea') !== null")
        wait("document.querySelector('.real-commit textarea').disabled === false")
        run("document.querySelector('input[aria-label=\"Включить new file.txt\"]').focus()")
        keys(" ")
        wait("document.querySelector('input[aria-label=\"Включить new file.txt\"]').checked")
        assert git("rev-parse", "HEAD") == head
        assert (root / ".git/index").read_bytes() == index
        run("document.querySelector('.real-commit textarea').focus()")
        keys("Include explicit new file")
        wait("!document.querySelector('.commit-action').disabled")
        run("document.querySelector('.commit-action').focus()")
        keys("\ue007")
        wait("document.querySelector('.commit-confirm[open]') !== null")
        wait("document.querySelector('.commit-confirm .commit-patch').innerText.includes('untracked preview')")
        assert "cache.rs" not in run("return document.querySelector('.commit-confirm .commit-patch').innerText")
        assert (root / ".git/index").read_bytes() == index
        # Escape cancels the preview without modifying the repository.
        keys("\ue00c")
        wait("document.querySelector('.commit-confirm') === null")
        assert git("rev-parse", "HEAD") == head
        assert (root / ".git/index").read_bytes() == index
        run("document.querySelector('.commit-action').focus()")
        keys("\ue007")
        wait("document.querySelector('.commit-confirm[open]') !== null")
        run("document.querySelector('.commit-confirm .primary').focus()")
        keys("\ue007")
        wait("document.querySelector('.commit-success') !== null")
        committed = git("rev-parse", "HEAD")
        assert committed != head
        assert git("show", "HEAD:new file.txt") == b"untracked preview"
        assert git("show", "HEAD:src/cache.rs").decode() == content(80)
        assert git("show", ":src/cache.rs").decode() == content(128)
        assert source.read_text() == content(1024)
        assert git("diff", "--cached", "--name-only").splitlines() == [b"src/cache.rs"]
        assert git("diff", "--name-only").splitlines() == [b"README.md", b"src/cache.rs"]
        committed_tree = git("rev-parse", "HEAD^{tree}")
        committed_parents = git("show", "-s", "--format=%P", "HEAD")
        committed_author = git("show", "-s", "--format=%an%x00%ae%x00%at", "HEAD")
        staged_before_amend = git("ls-files", "--stage", "-z")
        wait("!document.querySelector('input[aria-label=\"Включить new file.txt\"]')")
        wait_commit_ready()
        run("document.querySelector('.real-commit .commit-title input').focus()")
        keys(" ")
        wait("document.querySelector('.real-commit .commit-title input').checked")
        wait("document.querySelector('.real-commit textarea').value.trim() === 'Include explicit new file'")
        run("document.querySelector('.real-commit textarea').focus(); document.querySelector('.real-commit textarea').select()")
        keys("Rename explicit new file commit")
        wait("!document.querySelector('.commit-action').disabled")
        run("document.querySelector('.commit-action').focus()")
        keys("\ue007")
        wait("document.querySelector('.commit-confirm[open]') !== null")
        run("document.querySelector('.commit-confirm .primary').focus()")
        keys("\ue007")
        wait_commit_ready()
        assert git("rev-parse", "HEAD") != committed
        assert git("rev-parse", "HEAD^{tree}") == committed_tree
        assert git("show", "-s", "--format=%P", "HEAD") == committed_parents
        assert git("show", "-s", "--format=%s", "HEAD").strip() == b"Rename explicit new file commit"
        assert git("show", "-s", "--format=%an%x00%ae%x00%at", "HEAD") == committed_author
        assert git("ls-files", "--stage", "-z") == staged_before_amend
        assert source.read_text() == content(1024)
        print("Testing branches and partial commit", flush=True)
        origin_oid = git("rev-parse", "HEAD").decode().strip()
        bare = Path(profile) / "fixture.git"
        git("init", "--bare", "-q", str(bare))
        git("remote", "add", "origin", str(bare))
        git("update-ref", "refs/remotes/origin/tracking-test", origin_oid)
        git("branch", "merged-test", origin_oid)
        run("document.querySelector('.open-log').click()")
        run("document.querySelector('button[aria-label=\"Обновить историю\"]').click()")
        wait("document.querySelector('.log-row')?.innerText.includes('Rename explicit new file commit')")
        run("document.querySelector('.log-row').click()")
        run("document.querySelector('.branch-tools-open').click()")
        select("Действие с веткой", "create")
        run("document.querySelector('input[aria-label=\"Имя ветки\"]').focus()")
        keys("local-alpha")
        run("document.querySelector('.branch-apply').focus()")
        keys("\ue007")
        wait("document.querySelector('.branch-tools') === null")
        wait("document.querySelector('.branch')?.innerText.includes('local-alpha')")
        assert git("branch", "--show-current").strip() == b"local-alpha"
        assert git("rev-parse", "HEAD").decode().strip() == origin_oid
        assert git("ls-files", "--stage", "-z") == staged_before_amend
        assert source.read_text() == content(1024)
        run("document.querySelector('.project-tab .activate-tab').click()")
        # Select only B. A is staged, B and C exist only on disk.
        def selected(size):
            return content(size).replace("// line 10\n", "// chosen B\n")
        working = selected(128).replace("// line 30\n", "// remaining C\n")
        source.write_text(working)
        run("Array.from(document.querySelectorAll('.file-row')).find(el=>el.innerText.includes('cache.rs')).click()")
        run("document.querySelector('.repo-nav button').click()")
        wait("document.querySelectorAll('.patch-hunk input').length === 2")
        run("document.querySelector('.patch-hunk input').focus()")
        keys(" ")
        wait("document.querySelector('.patch-hunk input').checked")
        assert git("ls-files", "--stage", "-z") == staged_before_amend
        run("document.querySelector('.real-commit textarea').focus()")
        keys("Include only B")
        wait("!document.querySelector('.commit-action').disabled")
        run("document.querySelector('.commit-action').click()")
        wait("document.querySelector('.commit-patch')?.innerText.includes('chosen B')")
        assert "remaining C" not in run("return document.querySelector('.commit-patch').innerText")
        run("document.querySelector('.commit-confirm .primary').click()")
        wait_commit_ready()
        assert git("show", "HEAD:src/cache.rs").decode() == selected(80)
        assert git("show", ":src/cache.rs").decode() == selected(128)
        assert source.read_text() == working
        run("document.querySelector('.commit-success').click()")
        wait("document.querySelector('.log-details pre')?.innerText.includes('Include only B')")
        partial_oid = git("rev-parse", "HEAD").decode().strip()
        run("document.querySelector('.branch-tools-open').click()")
        select("База сравнения", "refs/heads/feature/cache")
        select("Вершина сравнения", "refs/heads/local-alpha")
        run("document.querySelector('.branch-compare').click()")
        wait("document.querySelector('.branch-comparison')?.innerText.includes('" + origin_oid + "')")
        wait("document.querySelector('.branch-comparison .source')?.innerText.includes('chosen B')")
        assert "remaining C" not in run("return document.querySelector('.branch-comparison .source').innerText")
        close_branches()
        before_refusal = git("ls-files", "--stage", "-z")
        switch_original()
        wait("document.querySelector('.branch-tools [role=alert]') !== null")
        assert git("rev-parse", "HEAD").decode().strip() == partial_oid
        assert git("ls-files", "--stage", "-z") == before_refusal
        assert source.read_text() == working
        close_branches()
        # Explicitly commit the remaining cache edits, retaining independent
        # README and nested worktree edits throughout the return journey.
        run("document.querySelector('.project-tab .activate-tab').click()")
        wait("!document.querySelector('.repo-nav button').disabled")
        run("document.querySelector('.repo-nav button').click()")
        wait("!document.querySelector('.repo-nav button').disabled")
        run("document.querySelector('input[aria-label=\"Включить src/cache.rs\"]').focus()")
        keys(" ")
        run("document.querySelector('.real-commit textarea').focus()")
        keys("Preserve remaining cache work")
        wait("!document.querySelector('.commit-action').disabled")
        run("document.querySelector('.commit-action').click()")
        wait("document.querySelector('.commit-confirm[open]') !== null")
        run("document.querySelector('.commit-confirm .primary').click()")
        wait_commit_ready()
        assert git("show", "HEAD:src/cache.rs").decode() == working
        assert (root / "README.md").read_text() == "# Orbit cache"
        run("document.querySelector('.commit-success').click()")
        wait("document.querySelector('.log-details pre')?.innerText.includes('Preserve remaining cache work')")
        switch_original()
        wait("document.querySelector('.branch-tools') === null")
        wait("document.querySelector('.branch')?.innerText.includes('feature/cache')")
        assert git("rev-parse", "HEAD").decode().strip() == origin_oid
        assert source.read_text() == content(80)
        assert git("diff", "--cached", "--name-only") == b""
        assert git("diff", "--name-only").splitlines() == [b"README.md"]
        assert (root / "README.md").read_text() == "# Orbit cache"
        assert (nested / "nested.txt").read_text() == "nested edit"
        assert git("show", "local-alpha:src/cache.rs").decode() == working
        print("Testing branch search, upstream, rename and safe deletion", flush=True)
        run("document.querySelector('.log-branches > input').focus()")
        keys("tracking-test")
        wait("document.querySelector('button[title=\"refs/remotes/origin/tracking-test\"]')?.offsetHeight > 0")
        assert run("return document.querySelector('button[title=\"refs/heads/local-alpha\"]') === null")
        def branch_action(kind, name):
            run("document.querySelector('.branch-tools-open').click()")
            select("Действие с веткой", kind)
            select("Локальная ветка", "refs/heads/" + name)

        def apply_branch():
            wait("document.querySelector('.branch-apply:enabled') !== null")
            run("document.querySelector('.branch-apply').click()")
            wait("document.querySelector('.branch-tools') === null")

        branch_action("track", "merged-test")
        select("Upstream", "refs/remotes/origin/tracking-test")
        apply_branch()
        assert git("rev-parse", "--symbolic-full-name", "merged-test@{upstream}").strip() == b"refs/remotes/origin/tracking-test"
        branch_action("rename", "merged-test")
        run("document.querySelector('input[aria-label=\"Имя ветки\"]').focus()")
        keys("merged-renamed")
        apply_branch()
        assert git("rev-parse", "refs/heads/merged-renamed").decode().strip() == origin_oid
        wait("document.querySelector('.branch-tools-open') !== null")
        branch_action("delete", "merged-renamed")
        apply_branch()
        assert not git("branch", "--list", "merged-renamed")
        assert git("rev-parse", "HEAD").decode().strip() == origin_oid
        assert (root / "README.md").read_text() == "# Orbit cache"
        run("document.querySelector('.project-tab .activate-tab').click()")
        print("Testing working-file editor and concurrent save", flush=True)
        wait("document.querySelector('.file-row') !== null")
        run("Array.from(document.querySelectorAll('.file-row')).find(el=>el.innerText.includes('README.md')).click()")
        wait("document.querySelector('.edit-working:enabled') !== null")
        run("document.querySelector('.edit-working').click()")
        wait("document.querySelector('.file-editor .cm-content') !== null")
        def replace_editor(value):
            run("document.querySelector('.file-editor .cm-content').focus()")
            request("POST", session + "/actions", {"actions": [
                {"id": "editor-select", "type": "key", "actions": [
                    {"type": "keyDown", "value": "\ue009"},
                    {"type": "keyDown", "value": "a"},
                    {"type": "keyUp", "value": "a"},
                    {"type": "keyUp", "value": "\ue009"}]}]})
            keys(value)
            wait("document.querySelector('.editor-save:enabled') !== null")

        readme = root / "README.md"
        index_before_edit = git("ls-files", "--stage", "-z")
        replace_editor("# Edited with Versit")
        run("document.querySelector('.editor-save').click()")
        wait("document.querySelector('.editor-save').disabled && !document.querySelector('.editor-heading').innerText.includes('•')")
        assert readme.read_bytes() == b"# Edited with Versit"
        assert git("ls-files", "--stage", "-z") == index_before_edit
        replace_editor("# Unsaved local buffer")
        readme.write_text("# Changed in another editor")
        run("document.querySelector('.editor-save').click()")
        wait("document.querySelector('.editor-conflict') !== null")
        assert readme.read_bytes() == b"# Changed in another editor"
        assert "Unsaved local buffer" in run("return document.querySelector('.editor-buffer .cm-content').innerText")
        run("Array.from(document.querySelectorAll('.file-editor button')).find(e=>e.textContent==='Сравнить с диском').click()")
        wait("document.querySelector('.editor-disk pre')?.innerText.includes('Changed in another editor')")
        run("Array.from(document.querySelectorAll('.editor-disk button')).find(e=>e.textContent==='Перечитать и заменить буфер').click()")
        wait("document.querySelector('.editor-conflict') === null && document.querySelector('.editor-buffer .cm-content').innerText.includes('Changed in another editor')")
        run("document.querySelector('.editor-heading button').click()")
        wait("document.querySelector('.file-editor') === null")
        assert readme.read_bytes() == b"# Changed in another editor"

        print("Testing stash preview, apply and confirmed drop", flush=True)
        new_stash_file = root / "stash new file.txt"
        new_stash_file.write_text("explicit stash file")
        run("document.querySelector('.open-stash').click()")
        wait("document.querySelector('.stash-message:enabled') !== null")
        assert run("return !document.querySelector('.stash-untracked').checked")
        run("document.querySelector('.stash-message').focus()")
        keys("Preserve editor work")
        run("document.querySelector('.stash-untracked').click()")
        wait("document.querySelector('.stash-push:enabled') !== null")
        run("document.querySelector('.stash-push').click()")
        wait("document.querySelector('.stash-entry') !== null")
        stash_oid = git("rev-parse", "refs/stash").decode().strip()
        assert readme.read_bytes() == b"# Orbit"
        assert not new_stash_file.exists()
        assert (nested / "nested.txt").read_text() == "nested edit"
        run("document.querySelector('.stash-entry').click()")
        wait("document.querySelector('.stash-apply:enabled') !== null")
        wait("document.querySelector('.stash-content .source')?.innerText.includes('Changed in another editor')")
        wait("document.querySelector('.stash-content .source')?.innerText.includes('explicit stash file')")
        wait("document.querySelector('.stash-entry')?.innerText.includes('Preserve editor work')")
        run("document.querySelector('.stash-apply').click()")
        wait("document.querySelector('.stash-apply:enabled') !== null")
        assert readme.read_bytes() == b"# Changed in another editor"
        assert new_stash_file.read_bytes() == b"explicit stash file"
        assert git("rev-parse", "refs/stash").decode().strip() == stash_oid
        run("document.querySelector('.stash-drop').click()")
        wait("document.querySelector('.stash-confirm') !== null")
        assert stash_oid in run("return document.querySelector('.stash-confirmation').innerText")
        run("document.querySelector('.stash-cancel').click()")
        wait("document.querySelector('.stash-confirm') === null")
        assert git("rev-parse", "refs/stash").decode().strip() == stash_oid
        run("document.querySelector('.stash-drop').click()")
        wait("document.querySelector('.stash-confirm:enabled') !== null")
        run("document.querySelector('.stash-confirm').click()")
        wait("document.querySelector('.stash-entry') === null && !!document.querySelector('.stash-close:enabled')")
        assert git("stash", "list") == b""
        assert readme.read_bytes() == b"# Changed in another editor"
        assert new_stash_file.read_bytes() == b"explicit stash file"
        assert git("ls-files", "--stage", "-z") == index_before_edit
        run("document.querySelector('.stash-close').click()")
        wait("document.querySelector('.stash-message') === null")
        run("document.querySelector('.close-repo').click()")
        wait("document.querySelector('.recent button') !== null")
        run("document.querySelector('.recent button').click()")
        wait("document.querySelector('dialog[open]') !== null")
        run("document.querySelector('dialog button').click()")
        wait("document.querySelector('.welcome') !== null && !document.querySelector('dialog')")
        request("POST", session + "/refresh", {})
        wait("document.querySelector('input[aria-label=Тёмная]')?.checked")
        print(run("return document.querySelector('footer').innerText"))

        print("Testing merge, reopening saved resolution and committing real index", flush=True)
        def other_git(*args):
            return subprocess.check_output(["git", *args], cwd=other, env=git_env)
        result_file = other / "nested.txt"
        other_git("config", "user.name", "Test")
        other_git("config", "user.email", "test@example.invalid")
        other_git("config", "commit.gpgsign", "false")
        other_git("switch", "-qc", "incoming")
        result_file.write_text("incoming line\n")
        other_git("commit", "-qam", "incoming")
        incoming = other_git("rev-parse","HEAD").strip()
        other_git("switch","-q","develop")
        result_file.write_text("local line\n")
        other_git("commit","-qam","local")
        original = other_git("rev-parse","HEAD").strip()

        def restart_other():
            nonlocal session
            request("DELETE", session)
            session = None
            caps["alwaysMatch"]["webkitgtk:browserOptions"]["args"] = [str(other)]
            result = request("POST", "/session", {"capabilities": caps}, timeout=90)
            session = "/session/" + result["sessionId"]
            wait("document.querySelector('dialog[open] .primary') !== null")
            run("document.querySelector('dialog .primary').click()")
            wait("document.querySelector('.open-merge:enabled') !== null")
            run("document.querySelector('.open-merge').click()")

        restart_other()
        wait("document.querySelector('.merge-source option[value=\"refs/heads/incoming\"]') !== null")
        run("const el=document.querySelector('.merge-source');el.value='refs/heads/incoming';el.dispatchEvent(new Event('change',{bubbles:true}))")
        wait("document.querySelector('.merge-preview:enabled') !== null")
        run("document.querySelector('.merge-preview').click()")
        wait("document.querySelector('.merge-start:enabled') !== null")
        assert incoming.decode() in run("return document.querySelector('.merge-preview-details').innerText")
        run("document.querySelector('.merge-start').click()")
        wait("document.querySelector('.merge-resolve:enabled') !== null")
        assert other_git("rev-parse", "MERGE_HEAD").strip() == incoming
        assert not run("return !!document.querySelector('.merge-continue')")
        run("document.querySelector('.merge-abort').click()")
        wait("document.querySelector('.merge-confirm') !== null")
        warning = run("return document.querySelector('.merge-dialog [role=alertdialog]').innerText")
        assert "потеряны" in warning and "nested.txt" in warning
        run("document.querySelector('.merge-dialog [role=alertdialog] button').click()")
        wait("!document.querySelector('.merge-confirm')")
        run("document.querySelector('.merge-resolve').click()")
        wait("document.querySelector('.accept-theirs:enabled') !== null")
        run("document.querySelector('.accept-theirs').focus()")
        keys("\ue007")
        wait("document.querySelector('.editor-save:enabled') !== null")
        assert run("return document.querySelector('.stage-conflict').disabled")
        run("document.querySelector('.editor-save').click()")
        wait("document.querySelector('.stage-conflict:enabled') !== null")
        assert result_file.read_bytes() == b"incoming line\n"
        assert other_git("ls-files", "-u")
        run("document.querySelector('.editor-heading button').click()")
        wait("!document.querySelector('.file-editor')")
        restart_other()
        wait("document.querySelector('.merge-resolve:enabled') !== null")
        run("document.querySelector('.merge-resolve').click()")
        wait("document.querySelector('.stage-conflict:enabled') !== null")
        assert "incoming line" in run("return document.querySelector('.editor-buffer .cm-content').innerText")
        run("document.querySelector('.stage-conflict').click()")
        wait("document.querySelector('.merge-continue:enabled') !== null && !document.querySelector('.file-editor')")
        assert not other_git("ls-files", "-u")
        assert other_git("show", ":nested.txt") == b"incoming line\n"
        assert other_git("rev-parse","HEAD").strip() == original
        run("document.querySelector('.merge-continue').click()")
        wait("document.querySelector('.merge-confirm:enabled') !== null")
        run("document.querySelector('.merge-confirm').click()")
        wait("document.querySelector('.merge-source:enabled') !== null")
        assert other_git("show","-s","--format=%P","HEAD").split() == [original,incoming]
        assert not other_git("status","--porcelain")
        assert not (other/".git/MERGE_HEAD").exists()

        print("Testing externally applied stash without merge actions", flush=True)
        result_file.write_text("stashed change\n")
        other_git("stash", "push", "-m", "preserve")
        stash_hash = other_git("rev-parse","refs/stash")
        result_file.write_text("current change\n")
        other_git("commit","-qam","change after stash")
        applied = subprocess.run(["git","stash","apply"], cwd=other, env=git_env, capture_output=True)
        assert applied.returncode != 0 and other_git("ls-files","-u")
        run("document.querySelector('.merge-refresh').click()")
        wait("document.querySelector('.open-merge')?.dataset.operation==='unmerged' && !!document.querySelector('.merge-resolve')")
        assert not run("return !!document.querySelector('.merge-continue,.merge-abort')")
        assert other_git("rev-parse","refs/stash") == stash_hash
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
