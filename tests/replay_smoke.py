"""Real, isolated history operations and conflict recovery in WebKit."""
from pathlib import Path
import base64
import json
import os


def check_replay(run, wait, keys, control_key, local, profile, restart_project, screenshot):
    repo = Path(profile) / "replay"
    local(profile, "init", "-q", "-b", "main", str(repo))

    def git(*args):
        return local(repo, *args)

    def capture(name):
        if name.startswith("quick-") or name in ("cherry-pick", "drop", "revert", "edit-message"):
            assert run("""const tile=document.querySelector('dialog.confirmation-tile:modal');
                const style=getComputedStyle(tile,'::backdrop');
                const token=document.createElement('span');
                token.style.backgroundColor='var(--confirmation-backdrop)';
                tile.append(token);
                const expected=getComputedStyle(token).backgroundColor;
                token.remove();
                return style.backgroundColor===expected && expected!=='rgba(0, 0, 0, 0)' &&
                    style.backdropFilter.includes('blur')""")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"], name + ".png").write_bytes(base64.b64decode(screenshot()))

    def commit(file, message):
        (repo / file).write_text(file + "\n")
        git("add", file)
        git("commit", "-qm", message)

    git("config", "user.name", "Test")
    git("config", "user.email", "test@example.invalid")
    git("config", "commit.gpgsign", "false")
    commit("base", "Start project")
    git("switch", "-qc", "topic")
    commit("parser", "Parse configuration")
    commit("format", "Format configuration")
    topic = git("rev-parse", "HEAD")
    git("switch", "-q", "main")
    commit("docs", "Add documentation")
    base = git("rev-parse", "HEAD")
    git("switch", "-qc", "extra")
    commit("policies", "Document policies")
    extra = git("rev-parse", "HEAD")
    git("switch", "-q", "topic")
    print("Testing interactive rebase from the repository rail", flush=True)
    restart_project(repo, "rebase")
    target = '.integration-branches[aria-label="Rebase onto"] [data-ref="refs/heads/main"]'
    wait(f"document.querySelector('{target}') !== null")
    run(f"document.querySelector('{target}').click()")
    run("document.querySelector('.interactive-toggle').focus()")
    keys("\ue007")
    wait("!!document.querySelector('.interactive-toggle[aria-pressed=true]')")
    capture("rebase")
    run("document.querySelector('.rebase-preview:enabled').click()")
    wait("document.querySelectorAll('.replay-plan li').length===2")
    run("document.querySelector('.plan-step [aria-label^=\"Move down\"]').click()")
    wait("document.querySelector('.replay-plan li').innerText.includes('Format configuration')")
    run("const action=document.querySelector('.plan-step select');action.value='reword';action.dispatchEvent(new Event('change',{bubbles:true}))")
    wait("!!document.querySelector('.replay-plan textarea')")
    run("document.querySelector('.replay-plan textarea').focus()")
    control_key("a")
    keys("Format settings")
    wait("document.querySelector('.replay-plan textarea').value==='Format settings'")
    assert git("rev-parse", "HEAD") == topic
    capture("interactive-rebase")
    run("document.querySelector('.rebase-start:enabled').click()")
    wait("!!document.querySelector('.integration-branch') && !document.querySelector('.integration-workspace[aria-busy=true]')")
    assert git("rev-parse", "HEAD~2") == base, run("return document.body.innerText")
    assert git("log", "-2", "--format=%s").splitlines() == [b"Parse configuration", b"Format settings"]
    assert git("branch", "--show-current").strip() == b"topic"
    assert not git("status", "--porcelain")
    print("Testing Cherry Pick to another branch in Git Log", flush=True)
    run("document.querySelector('.open-branch[aria-label=Branches]').click()")
    wait("document.querySelectorAll('.git-log .log-row').length===5")
    run("const rows=[...document.querySelectorAll('.git-log .log-row')];rows.find(r=>r.textContent.includes('Parse configuration')).click();rows.find(r=>r.textContent.includes('Format settings')).dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))")
    wait("!!document.querySelector('.log-details .cherry-pick:enabled')")
    run("document.querySelector('.log-details .cherry-pick').click()")
    wait("!!document.querySelector('.cherry-dialog [data-ref=\"refs/heads/main\"]')")
    run("document.querySelector('.cherry-dialog [data-ref=\"refs/heads/main\"]').click()")
    wait("!!document.querySelector('.cherry-apply:enabled')")
    assert "2 commits" in run("return document.querySelector('.cherry-controls').innerText")
    assert git("branch", "--show-current").strip() == b"topic"
    assert git("rev-parse", "main") == base
    capture("cherry-pick")
    run("document.querySelector('.cherry-apply').focus()")
    keys("\ue007")
    wait("!document.querySelector('.cherry-dialog')")
    assert git("branch", "--show-current").strip() == b"main"
    assert git("rev-parse", "HEAD~2") == base
    assert git("rev-parse", "HEAD^{tree}") == git("rev-parse", "topic^{tree}")
    assert git("log", "-2", "--format=%s").splitlines() == [b"Parse configuration", b"Format settings"]
    assert not git("status", "--porcelain")
    print("Testing quick direction confirmations from Branch and Repos", flush=True)
    for action, trigger, direction in (("merge", ".open-branch", "Merge extra into main?"),
                                       ("rebase", ".branch-picker", "Rebase main onto extra?")):
        wait(f"!!document.querySelector('{trigger}:enabled')")
        run(f"document.querySelector('{trigger}').click()")
        if action == "rebase":
            wait("!!document.querySelector('.branch-menu-root')")
            run("document.querySelector('.branch-menu-root').click()")
        row_action = '.branch-menu-item[aria-label=extra]' if action == "rebase" else '.log-branches .branch-dropdown[aria-label="Actions for extra"]'
        wait(f"!!document.querySelector('{row_action}')")
        run(f"document.querySelector('{row_action}').click()")
        wait(f"!!document.querySelector('.branch-operations [data-action={action}]:enabled')")
        run(f"document.querySelector('.branch-operations [data-action={action}]').click()")
        wait("!!document.querySelector('.integration-dialog[open] .primary:enabled')")
        assert run("return document.querySelector('.quick-direction').innerText") == direction
        assert git("rev-parse", "main~2") == base
        capture("quick-" + action)
        if action == "merge":
            keys("\ue00c")
        else:
            run("document.querySelector('.integration-dialog .primary').click()")
        wait("!document.querySelector('.integration-dialog')")
    assert git("rev-parse", "main~2") == extra
    assert git("rev-parse", "topic~2") == base
    run("document.querySelector('.open-synchronization').click()")
    for action in ("rebase", "merge"):
        wait(f"!!document.querySelector('.batch-{action}:enabled')")
        run(f"document.querySelector('.batch-{action}').click()")
        wait(f"!!document.querySelector('.sync-integration .{action}-preview')")
        assert run("return document.querySelectorAll('.sync-integration select[aria-label=Repository]').length===1 && !document.querySelector('.global-sync input[type=checkbox]')")

    print("Testing standard rebase from Sync with another local branch", flush=True)
    run("document.querySelector('.batch-rebase').click()")
    source = '.sync-integration .integration-branches[aria-label="Branch to rebase"] [data-ref="refs/heads/topic"]'
    target = '.sync-integration .integration-branches[aria-label="Rebase onto"] [data-ref="refs/heads/extra"]'
    wait(f"document.querySelector('{source}') !== null")
    run(f"document.querySelector('{source}').click(); document.querySelector('{target}').click()")
    wait("!!document.querySelector('.sync-integration .rebase-preview:enabled')")
    run("document.querySelector('.sync-integration .rebase-preview').click()")
    wait("!!document.querySelector('.sync-integration .rebase-start:enabled')")
    assert git("branch", "--show-current").strip() == b"main"
    assert git("rev-parse", "topic~2") == base
    capture("sync-rebase")
    run("document.querySelector('.sync-integration .rebase-start').click()")
    wait("!!document.querySelector('.sync-integration .integration-branch') && !document.querySelector('.sync-integration [aria-busy=true]')")
    assert git("branch", "--show-current").strip() == b"topic", run("return document.body.innerText")
    assert git("rev-parse", "topic~2") == extra
    assert not git("status", "--porcelain")


    print("Testing Revert and non-adjacent Drop with local edits", flush=True)
    restart_project(repo, "branch")
    wait("!!document.querySelector('.log-row')")
    def choose_commit(revision, extend=False):
        # A cherry-pick on another branch has the same subject. Equal commit
        # dates can put it ahead of the intended revision in the log.
        oid = git("rev-parse", revision).strip().decode()
        selected = f"""[...document.querySelectorAll('.git-log .log-row')].find(row=>row.getAttribute('aria-description')?.startsWith({json.dumps(oid + ' · ')}))"""
        wait(selected + " !== undefined")
        run(selected + ".dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:" + str(extend).lower() + "}))")

    choose_commit("HEAD")
    wait("!!document.querySelector('.revert-commit:enabled')")
    previous = git("rev-parse", "HEAD")
    run("document.querySelector('.revert-commit').click()")
    wait("!!document.querySelector('.cherry-dialog[data-action=revert] .primary:enabled')")
    assert git("rev-parse", "HEAD") == previous
    capture("revert")
    run("document.querySelector('.cherry-dialog .primary').focus()")
    keys("\ue007")
    wait("!document.querySelector('.cherry-dialog') && !!document.querySelector('.revert-commit:enabled')")
    assert git("rev-parse", "HEAD^") == previous
    assert git("rev-parse", "HEAD^{tree}") == git("rev-parse", "HEAD~2^{tree}")
    assert not git("status", "--porcelain")
    (repo / "base").write_text("local edits before Drop\n")
    restart_project(repo, "branch")
    wait("!!document.querySelector('.log-row')")
    choose_commit("HEAD")
    choose_commit("HEAD~2", True)
    wait("!!document.querySelector('.drop-commits:enabled') && !document.querySelector('.revert-commit,.edit-commit-message')")
    previous = git("rev-parse", "HEAD")
    run("document.querySelector('.drop-commits').click()")
    wait("!!document.querySelector('.cherry-dialog[data-action=drop] .primary:enabled') && !!document.querySelector('.drop-stash')")
    assert git("rev-parse", "HEAD") == previous and not git("stash", "list")
    capture("drop")
    run("document.querySelector('.cherry-dialog .primary').focus()")
    keys("\ue007")
    wait("!document.querySelector('.cherry-dialog') && !!document.querySelector('.drop-commits:enabled')")
    assert git("rev-parse", "HEAD^") == extra
    assert git("log", "-1", "--format=%s").strip() == b"Parse configuration"
    assert (repo / "parser").exists() and not (repo / "format").exists()
    assert (repo / "base").read_text() == "local edits before Drop\n"
    assert not git("stash", "list") and not git("diff", "--cached", "--name-only")

    print("Testing Edit Message preserves the commit tree and parent", flush=True)
    (repo / "base").write_bytes(git("show", "HEAD:base"))
    restart_project(repo, "branch")
    wait("!!document.querySelector('.log-row')")
    choose_commit("HEAD")
    wait("!!document.querySelector('.edit-commit-message:enabled')")
    previous = git("rev-parse", "HEAD")
    previous_tree = git("rev-parse", "HEAD^{tree}")
    previous_parent = git("rev-parse", "HEAD^")
    original_message = git("show", "-s", "--format=%B", "HEAD").decode().rstrip("\n")
    run("document.querySelector('.edit-commit-message').click()")
    wait("!!document.querySelector('.cherry-dialog[data-action=reword] textarea:enabled')")
    assert run("return document.querySelector('.cherry-dialog textarea').value.trim()") == original_message
    assert git("rev-parse", "HEAD") == previous
    run("document.querySelector('.cherry-dialog textarea').focus()")
    control_key("a")
    keys("Clarify parser configuration")
    capture("edit-message")
    run("document.querySelector('.cherry-dialog .primary').focus()")
    keys("\ue007")
    wait("!document.querySelector('.cherry-dialog') && !!document.querySelector('.edit-commit-message:enabled')")
    assert git("rev-parse", "HEAD") != previous
    assert git("rev-parse", "HEAD^{tree}") == previous_tree
    assert git("rev-parse", "HEAD^") == previous_parent
    assert git("log", "-1", "--format=%s").strip() == b"Clarify parser configuration"
    assert not git("status", "--porcelain")


def check_rebase_conflict(run, wait, local, profile, restart_project, window, enter_resolver, close_resolver, screenshot, switch_window):
    """Exercise automatic resolver startup and continue from the resolver itself."""
    print("Testing interrupted rebase with two files and a separate resolver", flush=True)
    repo = Path(profile) / "conflicting topic"
    local(profile, "init", "-q", "-b", "main", str(repo))

    def git(*args):
        return local(repo, *args)

    def commit(message):
        for name in ("config.txt", "docs/index.md"):
            path = repo / name
            path.parent.mkdir(exist_ok=True)
            path.write_text("unchanged\n" + message + "\n")
        git("add", "config.txt", "docs/index.md")
        git("commit", "-qm", message)

    git("config", "user.name", "Test")
    git("config", "user.email", "test@example.invalid")
    git("config", "commit.gpgsign", "false")
    commit("Start project")
    git("branch", "topic")
    commit("Change defaults")
    new_base = git("rev-parse", "HEAD")
    git("switch", "-q", "topic")
    commit("Support user settings")
    original = git("rev-parse", "HEAD")
    restart_project(repo, "rebase")
    main = window()
    target = '.integration-branches[aria-label="Rebase onto"] [data-ref="refs/heads/main"]'
    wait(f"!!document.querySelector('{target}')")
    run(f"document.querySelector('{target}').click()")
    run("document.querySelector('.rebase-preview:enabled').click()")
    wait("!!document.querySelector('.rebase-start:enabled')")
    run("document.querySelector('.rebase-start').click()")
    resolver = enter_resolver(main)
    wait("!!document.querySelector('.accept-theirs:enabled')")
    print("Testing conflict tab, focus and confirmed abort from the main window", flush=True)
    switch_window(main)
    wait("!!document.querySelector('.tabs-bar .conflict-tabs-trigger')")
    run("document.querySelector('.conflict-tabs-trigger').click()")
    wait("!!document.querySelector('.conflict-tabs-entry [aria-label^=Abort]:enabled')")
    assert run("""const button=document.querySelector('.conflict-tabs-trigger'), menu=document.querySelector('.conflict-tabs-menu');
        return !button.textContent && !button.closest('.conflict-tabs').querySelector('.close-tab') &&
        button.getBoundingClientRect().left < document.querySelector('.project-tab').getBoundingClientRect().left &&
        menu.getBoundingClientRect().top < button.getBoundingClientRect().top && menu.querySelectorAll('[role=menuitem]').length===2""")
    if os.environ.get("VERSIT_SCREENSHOTS"):
        Path(os.environ["VERSIT_SCREENSHOTS"], "conflicts-menu.png").write_bytes(base64.b64decode(screenshot()))
    run("document.querySelector('.conflict-tabs-entry [aria-label^=Focus]').click()")
    wait("!document.querySelector('.conflict-tabs-menu')")
    switch_window(resolver)
    wait("!!document.querySelector('.accept-theirs:enabled')")
    switch_window(main)
    run("document.querySelector('.conflict-tabs-trigger').click()")
    wait("!!document.querySelector('.conflict-tabs-entry [aria-label^=Abort]:enabled')")
    run("document.querySelector('.conflict-tabs-entry [aria-label^=Abort]').click()")
    wait("!document.querySelector('.conflict-tabs-menu')")
    switch_window(resolver)
    wait("!!document.querySelector('.conflict-confirm[open] .primary:enabled')")
    assert git("rev-parse", "REBASE_HEAD") == original
    run("document.querySelector('.conflict-confirm .primary').click()")
    wait("document.querySelector('.conflict-empty')?.innerText.includes('Operation completed')")
    close_resolver(main)
    wait("!document.querySelector('.conflict-tabs-trigger')")
    assert git("rev-parse", "HEAD") == original and not git("status", "--porcelain")
    restart_project(repo, "rebase")
    main = window()
    wait(f"!!document.querySelector('{target}')")
    run(f"document.querySelector('{target}').click()")
    run("document.querySelector('.rebase-preview:enabled').click()")
    wait("!!document.querySelector('.rebase-start:enabled')")
    run("document.querySelector('.rebase-start').click()")
    enter_resolver(main)
    wait("!!document.querySelector('.accept-theirs:enabled') && document.querySelectorAll('.conflict-sidebar .changes-file').length===2")
    wait("document.querySelectorAll('.conflict-result .conflict-marker').length===3 && !!document.querySelector('.conflict-result .conflict-left') && !!document.querySelector('.conflict-result .conflict-right')")
    assert git("rev-parse", "REBASE_HEAD") == original
    assert git("rev-parse", "HEAD") == new_base
    assert run("return document.querySelector('.conflict-source-ours').innerText.includes('Rebase base') && document.querySelector('.conflict-source-theirs').innerText.includes('Replayed commit')")
    wait("document.querySelector('.conflict-commits').innerText.includes('Support user settings')")
    if os.environ.get("VERSIT_SCREENSHOTS"):
        Path(os.environ["VERSIT_SCREENSHOTS"], "rebase-conflict.png").write_bytes(base64.b64decode(screenshot()))
    for count in (2, 1):
        wait(f"document.querySelectorAll('.conflict-sidebar .changes-file').length==={count} && !!document.querySelector('.accept-theirs:enabled')")
        run("document.querySelector('.accept-theirs').click()")
        wait("!!document.querySelector('.editor-save:enabled')")
        assert not run("return !!document.querySelector('.conflict-result .conflict-marker')")
        run("document.querySelector('.editor-save').click()")
        wait("!!document.querySelector('.stage-conflict:enabled')")
        assert git("ls-files", "-u")
        run("document.querySelector('.stage-conflict').click()")
    wait("!document.querySelector('.editor-buffer') && document.querySelector('.conflict-empty').innerText.includes('All files resolved')")
    assert not git("ls-files", "-u")
    assert git("rev-parse", "HEAD") == new_base
    wait("!![...document.querySelectorAll('.conflict-operation-actions button:enabled')].find(b=>b.textContent.includes('Continue'))")
    run("[...document.querySelectorAll('.conflict-operation-actions button')].find(b=>b.textContent.includes('Continue')).click()")
    wait("!!document.querySelector('.conflict-confirm[open] .primary:enabled')")
    run("document.querySelector('.conflict-confirm .primary').click()")
    wait("document.querySelector('.conflict-empty')?.innerText.includes('Operation completed')")
    close_resolver(main)
    assert git("rev-parse", "HEAD^") == new_base
    assert git("rev-parse", "HEAD^{tree}") == git("rev-parse", original.strip().decode() + "^{tree}")
    assert git("branch", "--show-current").strip() == b"topic"
    assert not git("status", "--porcelain")
