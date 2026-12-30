"""Smoke test the bundled Linux WebView in an isolated application profile."""
import base64
import errno
import json
import os
from pathlib import Path
import socket
import signal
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
    viewport = os.environ.get("VERSIT_TEST_VIEWPORT")
    root = Path(profile) / ("orbit-" + "long-name-" * 10 if viewport else "orbit")
    root.mkdir()
    git_env = dict({k:v for k,v in env.items() if not k.startswith("GIT_")}, HOME=profile, GIT_CONFIG_NOSYSTEM="1",
                   GIT_AUTHOR_NAME="Ivan", GIT_COMMITTER_NAME="Ivan", GIT_AUTHOR_EMAIL="test@example.invalid", GIT_COMMITTER_EMAIL="test@example.invalid")
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root, env=git_env)

    def graph_time(second):
        # Interleave two real histories around the merge, independent of how
        # quickly this machine creates the fixtures or orders repository IDs.
        if viewport or os.environ.get("VERSIT_FIXED_GRAPH"):
            stamp = f"2026-01-15T12:00:{second:02d}+00:00"
            git_env.update(GIT_AUTHOR_DATE=stamp, GIT_COMMITTER_DATE=stamp)

    git("init", "--quiet", "-b", "feature/cache")
    git("config", "user.name", "Test")
    git("config", "user.email", "test@example.invalid")
    git("config", "commit.gpgsign", "false")
    git("config", "core.hooksPath", str(Path(profile) / "no-hooks"))
    if viewport:
        # Both history views must overflow even on a tall display.
        for i in range(36):
            graph_time(i)
            git("commit", "--allow-empty", "-qm", f"Update cache policy {i + 1}")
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
""" + "".join(f"// line {i}\n" for i in range(13000)) + ("// old tail\n" if size == 64 else "// new tail\n")
    source.write_text(content(64))
    (root / "README.md").write_text("# Orbit")
    git("add", ".")
    graph_time(37)
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base")
    git("switch", "-qc", "feature/expiry")
    source.write_text(content(80))
    graph_time(39)
    git("commit", "-qam", "Add expiry support")
    git("switch", "-q", "feature/cache")
    (root / "LICENSE").write_text("Example")
    git("add", "LICENSE")
    graph_time(40)
    git("commit", "-qm", "Include license")
    graph_time(42)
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
        graph_time(28)
        setup("commit", "-qm", "Nested commit")
        if viewport and path == nested:
            for second, title in [(36, "Handle empty input"), (38, "Parse timestamps"), (41, "Update parser tests")]:
                graph_time(second)
                setup("commit", "--allow-empty", "-qm", title)
        (path / "nested.txt").write_text("nested edit")
    apps = Path(profile) / "applications"
    apps.mkdir()
    editor_probe = Path(profile) / "editor-probe.py"
    # Publish the probe result only after the external editor finished writing it.
    editor_probe.write_text("""import sys, pathlib
pending = pathlib.Path(__file__).with_suffix('.pending')
pending.write_text(sys.argv[1])
pending.replace(pending.with_suffix('.path'))
""")
    (apps / "versit-test.desktop").write_text(
        f'[Desktop Entry]\nType=Application\nName=Versit Test Editor\nExec=/usr/bin/python3 "{editor_probe}" %f\nCategories=TextEditor;\n')
    settings = Path(profile) / "dev.versit.desktop"
    settings.mkdir()
    if os.environ.get("VERSIT_FIXED_GRAPH"):
        # In a fresh profile Versit creates opaque IDs from the PID and clock.
        # Seed the same repository identities for repeatable graph colors.
        metadata = [{"path": list(os.fsencode(root)), "repositories": [
            {"repoId": "fixture-" + str(i), "path": str(path),
             "isRoot": i == 0, "tracked": True, "available": True}
            for i, path in enumerate((root, nested))
        ]}]
        (settings / "project-metadata-v1.json").write_text(json.dumps(metadata))
    (settings / "recent-v1.json").write_text(json.dumps([str(other)]))
    source.write_text(content(128))
    git("add", "src/cache.rs")
    source.write_text(content(256))
    (root / "README.md").write_text("# Orbit cache")
    (root / "new file.txt").write_text("untracked preview")
    if viewport:
        git("branch", "-m", "feature/" + "cache-policy-" * 9)
        git("update-ref", "refs/remotes/origin/expiry", "HEAD")
    index = (root / ".git/index").read_bytes()
    head = git("rev-parse", "HEAD")
    driver = subprocess.Popen(["WebKitWebDriver", f"--port={port}"], env=env)
    session = None

    def request(method, path, body=None, timeout=20):
        if path.endswith("/screenshot") and os.environ.get("VERSIT_FIXED_GRAPH"):
            # A DOM assertion may resolve before WebKit has composited that
            # frame. Let the short press/expand transitions finish as well.
            time.sleep(.25)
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

    def open_settings():
        wait("!!document.querySelector('.settings-trigger')")
        run("document.querySelector('.settings-trigger').focus()")
        keys("\ue007")
        wait("!!document.querySelector('dialog.settings-tile[open] .theme input:checked')")
        assert run("""const tile=document.querySelector('.settings-tile'),rect=tile.getBoundingClientRect();
            return Math.abs(rect.left+rect.right-innerWidth)<=2 && Math.abs(rect.top+rect.bottom-innerHeight)<=2 &&
                getComputedStyle(tile,'::backdrop').backdropFilter.includes('blur') &&
                tile.querySelector('h3').innerText.trim()==='Appearance' &&
                tile.querySelectorAll('.theme-descriptions small').length===3 &&
                !document.querySelector('.live-header .theme')""")

    def close_settings():
        run("document.querySelector('.settings-tile .tile-close').click()")
        wait("!document.querySelector('.settings-tile') && document.activeElement?.matches('.settings-trigger')")

    def set_theme(label):
        open_settings()
        run(f"document.querySelector('.settings-tile input[aria-label={label}]').click()")
        wait(f"document.documentElement.dataset.theme === '{label.lower()}'")
        run("window.activeFill=getComputedStyle(document.querySelector('.theme .slider')).backgroundColor")
        close_settings()

    def check_common_frame():
        assert run("""const body=document.querySelector('.tab-body'), bar=document.querySelector('.tabs-bar');
            const join=document.querySelector('.common-action[aria-pressed=true] > .attached-join');
            return join && Math.abs(join.getBoundingClientRect().bottom-body.getBoundingClientRect().top-1)<0.6 &&
                getComputedStyle(body).boxShadow.includes(getComputedStyle(document.querySelector('.brand svg')).color) &&
                !bar.querySelector('.footer-tab-outline') &&
                bar.getBoundingClientRect().top-body.getBoundingClientRect().bottom===3""")

    def wait_root_branch(project, branch):
        wait(f"""document.querySelector('.project-menu-trigger > span')?.textContent==={json.dumps(project)} &&
            document.querySelector('.branch-picker')?.innerText.trim()==='Repos' &&
            [...document.querySelectorAll('.project-tab[data-root]')].some(tab=>
                tab.querySelector('.tab-title')?.textContent==={json.dumps(project)} &&
                tab.querySelector('.tab-branch')?.textContent==={json.dumps(branch)})""")

    def header_positions():
        return run("""const header=document.querySelector('.live-header');
            return [...header.querySelectorAll('.brand, .project-menu-trigger, .branch-picker, .header-divider, .common-action, .settings-trigger, .window-buttons button')]
                .map(el=>{
                    const rect=el.getBoundingClientRect();
                    const icon=el.querySelector(':scope > svg')?.getBoundingClientRect();
                    const text=el.querySelector(':scope > span:not([hidden],.attached-join,.header-actions-measure)')?.getBoundingClientRect();
                    return [el.className,(rect.left+rect.right)/2,icon?.x??null,text?.x??null,text?.width??null];
                })""")

    def check_header_dividers():
        gaps = run("""const header=document.querySelector('.live-header');
            const start=document.querySelector('.window-workspace').getBoundingClientRect().top;
            const brand=header.querySelector('.brand'), controls=header.querySelector('.window-buttons');
            const pseudo=(host,side)=>{
                const rect=host.getBoundingClientRect(), style=getComputedStyle(host,side);
                const height=parseFloat(style.height);
                const top=rect.top+(style.position==='absolute'?parseFloat(style.top):(rect.height-height)/2);
                return [top,start-top-height];
            };
            const gaps=[pseudo(brand,'::after'),pseudo(controls,'::before')];
            for(const line of header.querySelectorAll('.header-divider')){
                const r=line.getBoundingClientRect();
                gaps.push([r.top,start-r.bottom]);
            }
            return gaps""")
        assert all(abs(gap - 11) < 0.5 for pair in gaps for gap in pair), gaps

    def check_header_spacing():
        wait("""[...document.querySelectorAll('.live-header :is(.project-menu-trigger,.branch-picker,.common-action) > svg')]
            .every(icon=>!icon.getAnimations().some(animation=>animation.transitionProperty==='translate'))""")
        check_header_dividers()
        assert run("""const header=document.querySelector('.live-header');
            const repos=header.querySelector('.branch-picker');
            const buttons=[...header.querySelectorAll('.project-menu-trigger,.branch-picker,.common-action')];
            const gear=header.querySelector('.settings-trigger'), controls=header.querySelector('.window-buttons');
            const gearBox=gear.getBoundingClientRect();
            const gap=parseFloat(getComputedStyle(header).columnGap);
            const center=el=>{const r=el.getBoundingClientRect();return (r.top+r.bottom)/2};
            const axis=center(header.querySelector('.brand svg'));
            return repos.innerText.trim()==='Repos' && !!repos.querySelector('.lucide-folders') &&
                Math.abs(axis-center(header.querySelector('.quit svg')))<0.6 && gap>=8 &&
                gearBox.width===34 && gearBox.height===34 && Math.abs(center(gear.querySelector('svg'))-axis)<0.6 &&
                Math.abs(controls.getBoundingClientRect().left-gearBox.right-gap)<0.6 &&
                !gear.textContent && gear.dataset.hint==='Settings' && gear.getAttribute('aria-label')==='Settings' &&
                buttons.length===7 && buttons.every(b=>{
                    const style=getComputedStyle(b);
                    const text=b.querySelector(':scope > span');
                    const selected=b.matches('[aria-pressed=true],[aria-expanded=true]');
                    const padding='14px', contentAxis=axis+(selected?8:0);
                    if(style.columnGap!=='8px' || style.paddingLeft!==padding || style.paddingRight!==padding) return false;
                    const rect=b.getBoundingClientRect();
                    const svg=b.querySelector(':scope > svg');
                    if(Math.abs(contentAxis-center(svg))>0.6 || rect.height!==(selected?36:34)) return false;
                    if(selected) {
                        const start=document.querySelector('.tab-body').getBoundingClientRect().top;
                        if(rect.top-header.getBoundingClientRect().top!==16 || rect.bottom!==start) return false;
                    } else if(Math.abs(axis-center(b))>0.5) return false;
                    if(b.dataset.headerLabels==='compact') return rect.width===46;
                    const icon=svg.getBoundingClientRect();
                    const label=text.getBoundingClientRect();
                    return Math.abs(contentAxis-center(text))<0.6 && icon.left-rect.left>=parseFloat(padding)-1 &&
                        label.left-icon.right>=7 && rect.right-label.right>=parseFloat(padding)-1;
                })""")

    def check_button_press(selector, depth, *, text_only=False):
        hover_action(selector, top_edge=text_only)
        def pointer(action):
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"},
                 "actions": [{"type": action, "button": 0}]}]})

        def positions():
            return run(f"""const b=document.querySelector('{selector}');
                return [b, ...b.querySelectorAll(':scope > svg, :scope > span:not([hidden],[aria-hidden])')]
                    .map(el=>el.getBoundingClientRect().top)""")
        before = positions()
        travel = depth if run("return matchMedia('(prefers-reduced-motion: no-preference)').matches") else 0
        pointer("pointerDown")
        try:
            wait(f"document.querySelector('{selector}').matches(':active')")
            if travel == 8:
                # Main header tabs ease down as well as up.
                assert run(f"""const icon=document.querySelector('{selector} > svg');
                    return parseFloat(getComputedStyle(icon).transitionDuration)>0""")
                wait(f"document.querySelector('{selector} > svg').getBoundingClientRect().top==={before[1]+travel}")
            pressed = positions()
            if text_only:
                assert pressed == [before[0]+travel], (selector,before,pressed)
            else:
                assert len(before)>1 and pressed == [before[0], *(y+travel for y in before[1:])], (selector,before,pressed)
        finally:
            pointer("pointerUp")

    def check_header_press():
        resting = header_positions()
        for selector in (".header-log", ".header-changes"):
            check_button_press(selector, 8)
            wait(f"document.querySelector('{selector}').getAttribute('aria-pressed')==='true'")
            check_header_spacing()
            check_common_frame()
            assert header_positions() == resting, (resting, header_positions())
        check_button_press(".settings-trigger", 2)
        wait("document.querySelector('.settings-tile[open]') && !document.querySelector('.settings-trigger svg').getAnimations().length")
        check_header_spacing()
        keys("\ue00c")
        wait("!document.querySelector('.settings-tile')")
        hover_action(".branch-picker")

    def check_dropdown(trigger, popup, edge, up=False):
        assert run(f"""const b=document.querySelector('{trigger}'), p=document.querySelector('{popup}');
            const r=b.getBoundingClientRect(), box=p.getBoundingClientRect(), j=p.querySelector(':scope > .attached-join');
            const up={json.dumps(up)}, right={json.dumps(edge=="right")};
            const join=j.getBoundingClientRect(), style=getComputedStyle(b), panel=getComputedStyle(p);
            return b.getAttribute('aria-expanded')==='true' && j && style.backgroundColor===panel.backgroundColor &&
                p.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)) &&
                panel.overflow==='visible' && panel.borderTopWidth==='1px' &&
                Math.abs(join.left-r.left)<1 && Math.abs(join.width-r.width)<1 &&
                Math.abs(up ? box.bottom-r.top-1 : box.top-r.bottom+1)<1 &&
                Math.abs(right ? box.right-r.right : box.left-r.left)<1 &&
                style[up?'borderTopLeftRadius':'borderBottomLeftRadius']==='0px' &&
                panel['border'+(up?'Bottom':'Top')+(right?'Right':'Left')+'Radius']==='0px' &&
                getComputedStyle(j,right?'::after':'::before').width==='1px' &&
                getComputedStyle(j,right?'::before':'::after').backgroundImage.includes('radial-gradient')"""), popup

    def check_current_branch(selector):
        assert run(f"""const panel=document.querySelector('{selector}');
            const current=panel.querySelector('.menu-row[aria-current=true]');
            const name=current.querySelector('.branch-label');
            return !!current.querySelector('.lucide-check') && getComputedStyle(current).opacity==='1' &&
                getComputedStyle(name).color===getComputedStyle(document.querySelector('.tab-branch')).color &&
                getComputedStyle(name).fontWeight==='600' && getComputedStyle(name).textDecorationLine==='none' &&
                !panel.querySelector('.branch-source-results button:not([aria-current]) .lucide-check') &&
                getComputedStyle(name).borderInlineStartWidth===(panel.closest('.branch-menu')||panel.querySelector('.branch-menu-item')?'0px':'1px') &&
                [...current.closest('.branch-menu-row').querySelectorAll(':scope > button')].every(b=>getComputedStyle(b).backgroundColor==='rgba(0, 0, 0, 0)')"""), selector

    def check_log_columns(selector):
        common = selector == ".global-timeline"
        count = 3
        scope = ".global-graph" if common else ".git-log"
        handle = scope + " .log-column-heading .log-column-handle"
        trigger = scope + " .log-view-trigger"
        row = selector + " .log-row"
        wait(f"document.querySelectorAll('{handle}').length==={count-1} && !!document.querySelector('{row}')")
        run(f"document.querySelector('{trigger}').focus()")
        keys("\ue007")
        wait("document.activeElement.matches('.log-view-popup .menu-row')")
        check_dropdown(trigger, ".log-view-popup", "right")
        check_layout("view-common" if common else "view-local", [trigger, ".log-view-list"])
        labels = ["Commit message", "Revision", "Author", "Date"]
        def menu_rows():
            return run("""return [...document.querySelectorAll('.log-view-popup .menu-row')].map(el=>
                [el.textContent,el.getBoundingClientRect().top])""")
        before = menu_rows()
        assert [item[0] for item in before]==labels
        assert not run(f"return !!document.querySelector('{row} code')")
        keys("\ue015" * labels.index("Revision"))
        wait("document.activeElement.textContent==='Revision' && document.activeElement.getAttribute('aria-checked')==='false'")
        keys(" ")
        wait(f"!!document.querySelector('{row} code') && document.querySelectorAll('{handle}').length==={count}")
        assert menu_rows()==before and run("return document.activeElement.getAttribute('aria-checked')==='true'")
        keys(" ")
        wait(f"!document.querySelector('{row} code') && document.querySelectorAll('{handle}').length==={count-1}")
        keys("\ue00c")
        wait(f"!document.querySelector('.log-view-popup') && document.activeElement.matches('{trigger}')")
        hover_action(trigger)
        wait(f"""(()=>{{
            const h=document.querySelector('{handle}'), head=h.parentElement, button=document.querySelector('{row}');
            const rect=head.getBoundingClientRect(), rowBox=button.getBoundingClientRect();
            const tracks=getComputedStyle(button).gridTemplateColumns.split(' ').map(parseFloat);
            return !head.querySelector('button,.log-column-name svg') &&
                Math.abs(rect.bottom-document.querySelector('{selector}').getBoundingClientRect().top)<1 &&
                Math.abs(rect.left-rowBox.left-tracks[0])<1 &&
                Math.abs(rect.right-rowBox.right)<1 &&
                getComputedStyle(head).fontSize===getComputedStyle(button).fontSize &&
                [...head.querySelectorAll('.log-column-handle')].every((handle,i)=>{{
                    const bounds=handle.getBoundingClientRect();
                    const edge=rowBox.left+tracks.slice(0,i+2).reduce((a,b)=>a+b);
                    return Math.abs(bounds.left+bounds.width/2-edge)<1;
                }});
        }})()""")
        names = scope + " .log-column-name"
        grid = scope + " .log-columns"
        assert run(f"""const dots=[...document.querySelectorAll('{row} > svg circle')];
            const xs=[...new Set(dots.map(dot=>dot.getBoundingClientRect().left))].sort((a,b)=>a-b);
            const step=dots[0].closest('.log-row').getBoundingClientRect().height/2;
            return xs.length==={3 if common else 2} && xs.every((x,i)=>i===0 || Math.abs(x-xs[i-1]-step)<0.1) &&
                dots.every(dot=>dot.getBoundingClientRect().width===8)"""), selector
        def check_titles():
            wait(f"!document.querySelector('{scope} .log-column-heading').getAnimations({{subtree:true}}).length")
            measurements = run(f"""const labels=[...document.querySelectorAll('{names}')];
                const fields=[...document.querySelector('{row}').querySelectorAll('.scroll-viewport')];
                return labels.map((el,i)=>{{
                    const rect=el.getBoundingClientRect(), title=el.querySelector('.log-column-title').getBoundingClientRect();
                    const text=document.createRange(); text.selectNodeContents(el.querySelector('.log-column-title'));
                    const x=text.getBoundingClientRect().left;
                    return [el.textContent,el.dataset.columnName,title.width,rect.width,x-rect.left,x-fields[i].getBoundingClientRect().left];
                }})""")
            for text, name, natural, width, inset, shift in measurements:
                assert text==name and natural<=width+0.5 and abs(inset-6)<1 and abs(shift)<1, (selector, measurements)
        check_titles()
        idle = run(f"""const head=document.querySelector('{scope} .log-heading-island');
            return [getComputedStyle(head).backgroundColor, getComputedStyle(head).boxShadow,
                [...head.querySelectorAll('.log-column-name')].every(el=>getComputedStyle(el,'::after').content==='none')]""")
        assert idle[1:]==["none", True], idle
        def check_hover(active, *, split=False):
            assert run(f"""const labels=[...document.querySelectorAll('{names}')], label=labels.at({active});
                const top=getComputedStyle(label,'::before'), guide=getComputedStyle(label,'::after');
                const clear='rgba(0, 0, 0, 0)';
                const head=label.closest('.log-heading-island'), list=document.querySelector('{selector}');
                const surface=head.getBoundingClientRect(), records=list.getBoundingClientRect();
                const gap=records.top-surface.bottom;
                const bottom=label.getBoundingClientRect().top+parseFloat(guide.top)+parseFloat(guide.height);
                const separated={json.dumps(split)};
                const edge=label===labels.at(-1)
                    ? top.borderRightWidth==='0px' && top.borderTopRightRadius==='0px' && top.maskImage.includes('to right')
                    : top.borderRightWidth===top.borderTopWidth && top.borderRightColor===guide.borderRightColor &&
                        top.maskImage.includes('to left') && top.maskImage.includes('33.333%') && top.maskImage.includes('93%');
                return edge && gap===(separated ? 4 : 0) &&
                    surface.left===records.left && surface.right===records.right &&
                    (getComputedStyle(head).backgroundColor!=={json.dumps(idle[0])})===separated &&
                    (top.maskImage.includes('66.667%') && guide.maskImage.includes('34px'))===separated &&
                    labels.every(el=>getComputedStyle(el).backgroundColor===clear) &&
                    labels.every(el=>el===label || (getComputedStyle(el,'::after').content==='none' && getComputedStyle(el,'::before').content==='none')) &&
                    top.borderTopWidth==='2px' && top.borderLeftWidth==='0px' &&
                    guide.borderRightWidth===top.borderRightWidth && guide.borderLeftWidth==='0px' &&
                    Math.abs(bottom-document.querySelector('{selector}').getBoundingClientRect().bottom)<1 &&
                    top.backgroundColor!==clear && guide.backgroundColor===top.backgroundColor &&
                    guide.maskImage.startsWith(top.maskImage.split(', linear-gradient(')[0] + ',') &&
                    guide.maskImage.includes('to top') && guide.maskComposite.includes('intersect') &&
                    guide.pointerEvents==='none'"""), (selector,active)
        def check_last_column():
            check_titles()
            run(f"const grid=document.querySelector('{grid}');grid.scrollLeft=grid.scrollWidth")
            hover_action(names + ":last-child")
            check_hover(-1)
        hover_action(names)
        check_hover(0)
        hover_action(handle)
        check_hover(0)
        # With history above the viewport only the header shrinks. The blur,
        # row geometry and the heading all stay anchored as the seam opens.
        def list_bounds():
            return run(f"""const list=document.querySelector('{selector}'), box=list.getBoundingClientRect();
                return [box.top,box.bottom,list.clientHeight,document.querySelector('{names}').getBoundingClientRect().top]""")
        joined = list_bounds()
        run(f"document.querySelector('{selector}').scrollTop=204")
        wait(f"!!document.querySelector('{selector}[data-scroll-above][data-scroll-below] [data-scroll-jump=top]:not([hidden])')")
        assert list_bounds()==joined
        check_five_rows(selector, ".log-row")
        hover_action(names)
        check_hover(0, split=True)
        check_layout("split-common" if common else "split-local", [scope])
        assert run(f"""const list=document.querySelector('{selector}'), header=document.querySelector('{names}').parentElement;
            const style=getComputedStyle(header.parentElement), blur=getComputedStyle(list,'::before');
            return style.backgroundColor===getComputedStyle(list).backgroundColor &&
                style.borderRadius===getComputedStyle(list).borderRadius &&
                parseInt(getComputedStyle(header).zIndex)>parseInt(blur.zIndex) && blur.backdropFilter.includes('blur')""")
        run(f"document.querySelector('{selector} [data-scroll-jump=top]').focus({{preventScroll:true}})")
        keys("\ue007")
        wait(f"document.querySelector('{selector}').scrollTop===0 && !document.querySelector('{selector}[data-scroll-above]')")
        assert list_bounds()==joined
        hover_action(names)
        check_hover(0)
        run(f"document.querySelector('{names}:nth-of-type(2)').scrollIntoView({{block:'nearest',inline:'nearest'}})")
        hover_action(names + ":nth-of-type(2)")
        check_hover(1)
        check_layout("guides-common" if common else "guides-local", [scope])
        overflow = run(f"const grid=document.querySelector('{grid}');return grid.scrollWidth-grid.clientWidth")
        if overflow>1:
            run(f"document.querySelector('{grid}').scrollLeft={overflow}")
            wait(f"document.querySelector('{grid}').scrollLeft>0")
            assert run(f"""const label=[...document.querySelectorAll('{names}')].at(-1).getBoundingClientRect();
                const row=document.querySelector('{row}').getBoundingClientRect(), box=document.querySelector('{grid}').getBoundingClientRect();
                return label.right<=box.right && Math.abs(label.right-row.right)<1""")
        check_last_column()
        check_layout("last-common" if common else "last-local", [scope])
        run(f"document.querySelector('{grid}').scrollLeft=0")
        def widths():
            return run(f"""const row=document.querySelector('{row}');
                return getComputedStyle(row).gridTemplateColumns.split(' ').map(parseFloat)""")
        wait(f"document.querySelector('{handle}').getAttribute('aria-valuenow')>0")
        initial = widths()
        assert len(initial)==count+1 and min(initial)>0, (selector,initial)
        assert run(f"""const list=document.querySelector('{selector}');
            return list.scrollWidth<=list.clientWidth+1 && !list.querySelector('.log-row[data-hint],.log-row [data-hint],.log-row[title]') &&
                [...list.querySelectorAll('.log-row')].every(b=>b.getBoundingClientRect().height===34 &&
                    b.querySelectorAll('.scroll-viewport').length==={count})""")
        chosen = run(f"return document.querySelector('{row}[aria-pressed=true]')?.getAttribute('aria-description')")
        point = run(f"""const h=document.querySelector('{handle}').getBoundingClientRect();
            const list=document.querySelector('{selector}').getBoundingClientRect();
            return {{x:Math.round(h.x+h.width/2),y:Math.round(list.y+list.height/2)}}""")
        request("POST", session + "/actions", {"actions": [
            {"id":"mouse","type":"pointer","parameters":{"pointerType":"mouse"},"actions":[
                {"type":"pointerMove","origin":"viewport",**point}]}]})
        wait(f"document.querySelector('{handle}').matches(':hover')")
        check_hover(0)
        check_layout("divider-common" if common else "divider-local", [scope])
        request("POST", session + "/actions", {"actions": [
            {"id":"mouse","type":"pointer","parameters":{"pointerType":"mouse"},"actions":[
                {"type":"pointerDown","button":0},
                {"type":"pointerMove","origin":"viewport","duration":160,"x":point["x"]-18,"y":point["y"]},
                {"type":"pointerUp","button":0}]}]})
        resized = widths()
        if overflow>1:
            assert resized==initial, (selector,initial,resized)
        else:
            assert resized[0]==initial[0] and resized[1]<initial[1] and resized[2]>initial[2] and resized[-1]==initial[-1], (selector,initial,resized)
        check_titles()
        assert run(f"return document.querySelector('{row}[aria-pressed=true]')?.getAttribute('aria-description')")==chosen
        points = run(f"""const viewport=document.querySelector('{grid}').getBoundingClientRect();
            return [...document.querySelectorAll('{names}')].map(node=>{{
            const r=node.getBoundingClientRect();
            return {{x:Math.round(Math.min(viewport.right-3,r.x+r.width/2)),y:Math.round(r.y+r.height/2)}};
        }})""")
        visible = [name for name in labels if name!="Revision"]
        def order():
            return run(f"return [...document.querySelectorAll('{names}')].map(node=>node.dataset.columnName)")
        def cells():
            return run(f"return [...document.querySelector('{row}').querySelectorAll('.scroll-main > .scroll-track')].map(node=>node.textContent)")
        contents = cells()
        assert order()==visible
        request("POST", session + "/actions", {"actions": [
            {"id":"mouse","type":"pointer","parameters":{"pointerType":"mouse"},"actions":[
                {"type":"pointerMove","origin":"viewport",**points[0]},
                {"type":"pointerDown","button":0},
                *[{"type":"pointerMove","origin":"viewport","duration":120,**point} for point in points[1:]],
                {"type":"pause","duration":350 if overflow>1 else 0},
                {"type":"pointerUp","button":0}]}]})
        wait(f"!document.querySelector('{scope} [data-column-dragging]')")
        assert order()==visible[1:]+visible[:1], (selector,order())
        assert cells()==contents[1:]+contents[:1], (selector,cells())
        assert widths()==[resized[0],*resized[2:],resized[1]], (selector,resized,widths())
        check_last_column()
        run(f"document.querySelectorAll('{names}')[{count-1}].focus()")
        request("POST", session + "/actions", {"actions": [
            {"id":"commit-kbd","type":"key","actions":[
                {"type":"keyDown","value":"\ue008"},
                *[{"type":kind,"value":"\ue012"} for _ in range(count-1) for kind in ("keyDown","keyUp")],
                {"type":"keyUp","value":"\ue008"}]}]})
        assert order()==visible and cells()==contents and widths()==resized, (selector,order(),widths())
        assert run(f"return document.activeElement===document.querySelector('{names}')")
        run(f"document.querySelector('{handle}').focus()")
        keys("\ue011")
        wait(f"document.querySelector('{handle}').ariaValueNow===document.querySelector('{handle}').ariaValueMin")
        check_titles()
        run(f"document.querySelector('{grid}').scrollLeft=0")
        clipped = row + ' > .scroll-viewport:nth-child(2)[data-overflow=true]'
        wait(f"!!document.querySelector('{clipped}')")
        hover_action(clipped)
        if not run("return matchMedia('(prefers-reduced-motion: reduce)').matches"):
            wait(f"document.querySelector('{clipped} .scroll-track').getAnimations().length>0")
            def marquee_at(progress):
                return run(f"""const clip=document.querySelector('{clipped}'), track=clip.querySelector('.scroll-track');
                    for(const animation of clip.getAnimations({{subtree:true}})){{
                        animation.pause();
                        animation.currentTime=animation.effect.getTiming().duration*{progress};
                    }}
                    const css=getComputedStyle(clip), sides=[...clip.querySelectorAll('.scroll-edge')];
                    const view=clip.getBoundingClientRect(), text=track.getBoundingClientRect();
                    return [Number(css.getPropertyValue('--scroll-edge-left')),Number(css.getPropertyValue('--scroll-edge-right')),
                        sides.length===2 && getComputedStyle(clip.querySelector('.scroll-main')).clipPath!=='none' &&
                        sides.every(el=>el.inert && getComputedStyle(el).backdropFilter==='none' &&
                            Math.abs(new DOMMatrix(getComputedStyle(el.firstElementChild).transform).a-.7)<.001),
                        text.left<view.left && Math.abs(text.right-view.right)<2 && !document.querySelector('.versit-tooltip')]""")
            assert marquee_at(0)[:3]==[0,1,True]
            assert marquee_at(.5)[:3]==[1,1,True]
            assert marquee_at(1)==[1,0,True,True]
        run(f"document.querySelector('{handle}').dispatchEvent(new MouseEvent('dblclick',{{bubbles:true}}))")
        assert widths()==initial, (selector,initial,widths())
        run(f"document.querySelector('{handle}').blur()")
        hover_action(trigger)
        wait(f"[...document.querySelectorAll('{names}')].every(el=>getComputedStyle(el,'::after').content==='none')")
        def toggle_date():
            run(f"document.querySelector('{trigger}').focus()")
            keys("\ue013")
            wait("document.activeElement.matches('.log-view-popup .menu-row') && document.activeElement.textContent==='Date'")
            keys(" \ue00c")
            wait(f"!document.querySelector('.log-view-popup') && document.activeElement.matches('{trigger}')")
        toggle_date()
        assert order()==visible[:-1]
        check_last_column()
        toggle_date()
        assert order()==visible
        run(f"document.querySelector('{grid}').scrollLeft=0")
        hover_action(trigger)
        if common:
            dot = ".global-timeline .graph-commit-dot[data-repository^=orbit-]"
            wait(f"!!document.querySelector('{dot}')")
            assert run("""const dots=document.querySelectorAll('.global-timeline .graph-commit-dot');
                return new Set([...dots].map(dot=>getComputedStyle(dot).fill)).size===2""")
            assert not run("return !!document.querySelector('.log-repository-name,.log-repository-measure')")
            before = list_bounds(), widths()
            hover_action(dot)
            wait("!!document.querySelector('.graph-repository-reveal') && !document.querySelector('.graph-repository-reveal').getAnimations({subtree:true}).length")
            assert run(f"""const dot=document.querySelector('{dot}'), tip=document.querySelector('.graph-repository-reveal');
                const box=tip.getBoundingClientRect(), text=tip.querySelector('.hint-text');
                const marker=tip.querySelector('.graph-repository-dot').getBoundingClientRect(), source=dot.getBoundingClientRect();
                return text.textContent===dot.dataset.repository && text.scrollWidth<=text.clientWidth+1 &&
                    text.scrollHeight<=text.clientHeight+1 && box.left>=0 && box.right<=innerWidth &&
                    getComputedStyle(tip).borderRadius==='16px' && Math.abs(marker.left-source.left)<1""")
            assert before==(list_bounds(), widths())
            check_layout("repository-dot", [scope])
            keys("\ue00c")
            wait("!document.querySelector('.graph-repository-reveal')")
            hover_action(trigger)
            visibility_trigger = '.log-repo-trigger[aria-label=Visibility]'
            wait("document.querySelectorAll('.log-repo-trigger').length===1")
            assert run("""const buttons=[...document.querySelectorAll('.log-repo-trigger,.global-graph .log-filter-trigger,.global-graph .log-view-trigger')];
                const rects=buttons.map(b=>b.getBoundingClientRect());
                return !!document.querySelector('.log-repo-trigger > .lucide-eye') && rects.every((r,i)=>r.width>0 && (!i || (rects[i-1].right<=r.left && rects[i-1].bottom>r.top)))""")
            for checked in (False, True):
                run(f"document.querySelector('{visibility_trigger}').focus()")
                keys("\ue007")
                wait("document.activeElement?.matches('.log-repo-menu [role=menuitemcheckbox]')")
                check_dropdown(visibility_trigger, ".log-repo-menu", "left")
                assert run("""return [...document.querySelectorAll('.log-repo-list [role=menuitemcheckbox]')].map(el=>el.getAttribute('aria-label')).join()===[...document.querySelectorAll('.log-repo-items button')].map(el=>el.getAttribute('aria-label')).join()""")
                keys("\ue010")
                wait("document.activeElement?.getAttribute('aria-label')==='parser'")
                position = run("return document.activeElement.getBoundingClientRect().top")
                keys(" ")
                wait(f"document.activeElement?.getAttribute('aria-checked')==='{str(checked).lower()}'")
                assert run("return document.activeElement.getBoundingClientRect().top")==position
                assert run("return !!document.activeElement.querySelector('.lucide-eye-off')")!=checked
                check_layout("visibility-menu-restored" if checked else "visibility-menu-hidden", [".log-repo-list"])
                keys("\ue00c")
                wait(f"!document.querySelector('.log-repo-menu') && document.activeElement.matches('{visibility_trigger}')")

    def check_transfer_islands():
        assert run("""const tile=document.querySelector('.repository-panel:not([hidden]) .transfer-dialog:not([hidden])');
            const layout=getComputedStyle(tile.querySelector('.transfer-layout'));
            const islands=tile.querySelectorAll('.transfer-left,.transfer-target,.outgoing-tree');
            return islands.length>=2 && layout.padding==='0px' && layout.backgroundColor==='rgba(0, 0, 0, 0)' &&
                [...islands].every(el=>getComputedStyle(el).backgroundColor===getComputedStyle(document.querySelector('.tab-body')).backgroundColor &&
                    getComputedStyle(el).backgroundColor!==getComputedStyle(tile).backgroundColor)""")

    def open_local_branches():
        # A transfer result can precede the final snapshot refresh. Check and
        # click in one task so a second refresh cannot disable the rail between them.
        wait("""(() => {
            const button = document.querySelector('.repository-panel:not([hidden]) .open-branch:enabled');
            if (!button) return false;
            button.click();
            return true;
        })()""")

    def check_local_panel(mode):
        surface = ".local-commit-panel" if mode == "commit" else f".sync-{mode}-tile"
        wait(f"document.querySelector('.repository-panel:not([hidden]) {surface}:not([hidden])') && document.querySelector('.repository-panel:not([hidden]) .open-branch:enabled')")
        assert run(f"""const panel=document.querySelector('.repository-panel:not([hidden]) {surface}:not([hidden])');
            const content=panel.closest('.repository-content'), rail=panel.closest('.repository-panel').querySelector('.repository-rail');
            const box=panel.getBoundingClientRect(), parent=content.getBoundingClientRect();
            return panel.tagName==='SECTION' && !document.querySelector('dialog[open]') &&
                !panel.querySelector('.tile-close,[aria-label=Minimize]') &&
                rail.querySelector('.open-{mode}').getAttribute('aria-pressed')==='true' &&
                getComputedStyle(panel).borderTopWidth==='0px' &&
                Math.abs(box.left-parent.left)<1 && Math.abs(box.right-parent.right)<1 &&
                Math.abs(box.top-parent.top)<1 && Math.abs(box.bottom-parent.bottom)<1 &&
                document.activeElement===panel.querySelector('.operation-heading h2')"""), mode

    def check_commit_range(selector):
        run(f"""const rows=document.querySelectorAll('{selector} .log-row');
            rows[0].click();
            rows[2].dispatchEvent(new MouseEvent('click',{{bubbles:true,shiftKey:true}}))""")
        wait(f"""document.querySelectorAll('{selector} .log-row[aria-pressed=true]').length===3""")
        assert run(f"""const rows=[...document.querySelectorAll('{selector} .log-row[aria-pressed=true]')];
            return rows.every((row,i)=>{{
                const style=getComputedStyle(row);
                const top=i===0?'10px':'0px',bottom=i===2?'10px':'0px';
                return style.borderTopLeftRadius===top && style.borderTopRightRadius===top &&
                    style.borderBottomLeftRadius===bottom && style.borderBottomRightRadius===bottom &&
                    (!i || row.getBoundingClientRect().top===rows[i-1].getBoundingClientRect().bottom);
            }})""")
        run(f"document.querySelector('{selector} .log-row').click()")
        wait(f"document.querySelectorAll('{selector} .log-row[aria-pressed=true]').length===1")

    def check_five_rows(selector, row):
        sizes = run(f"""const list=document.querySelector('{selector}');
            const style=getComputedStyle(list), item=list.querySelector('{row}');
            const padding=parseFloat(style.paddingTop)+parseFloat(style.paddingBottom);
            const blur=parseFloat(style.getPropertyValue('--scroll-edge')) || 0;
            const edges=Number(list.hasAttribute('data-scroll-above'))+Number(list.hasAttribute('data-scroll-below'));
            return [list.clientHeight-padding, list.clientHeight-edges*blur, item.offsetHeight]""")
        available, clear, height = sizes
        assert height > 0 and min(available, clear) >= 5 * height - 1, (selector, sizes)

    def check_island_limits(grid, limits, axis="columns"):
        handles = f"{grid} > .island-resizers > .island-resizer.{axis}"
        tracks = f"getComputedStyle(document.querySelector('{grid}')).gridTemplate{axis.title()}"
        wait(f"document.querySelectorAll('{handles}').length === {len(limits) - 1}")
        # A newly mapped WebKit window can still be resizing. Take the reset
        # baseline only after the actual grid has stopped changing size.
        initial = run("return " + tracks)
        stable = 0
        for _ in range(40):
            time.sleep(.05)
            measured = run("return " + tracks)
            stable = stable + 1 if initial == measured else 0
            initial = measured
            if stable >= 3:
                break
        assert stable >= 3, (grid, initial)
        for i in range(len(limits) - 1):
            handle = f"document.querySelectorAll('{handles}')[{i}]"
            run(f"{handle}.focus()")
            for key, index in [("\ue011", i), ("\ue010", i+1)]:
                keys(key)
                wait(f"Math.abs(parseFloat({tracks}.split(' ')[{index}]) - {limits[index]}) < 1")
                sizes = run(f"return {tracks}.split(' ').map(parseFloat)")
                assert len(sizes) == len(limits) and all(size >= floor - 1 for size, floor in zip(sizes, limits)), (grid, sizes)
            run(f"{handle}.dispatchEvent(new MouseEvent('dblclick', {{bubbles:true}}))")
            wait(f"{tracks} === {json.dumps(initial)}")

    def check_window_corners():
        assert run("""const surface=document.querySelector('.window-workspace');
            const rect=surface.getBoundingClientRect(), style=getComputedStyle(surface);
            const header=document.querySelector('.live-header');
            return rect.left===3 && rect.right===innerWidth-3 && rect.bottom===innerHeight-3 &&
                rect.top===header.getBoundingClientRect().bottom &&
                getComputedStyle(document.querySelector('#root')).backgroundImage===getComputedStyle(header).backgroundImage &&
                ['TopLeft','TopRight','BottomLeft','BottomRight'].every(c=>style['border'+c+'Radius']==='10px')""")

    def select(label, value):
        selector = json.dumps(f'select[aria-label="{label}"]:not([hidden] *, dialog:not([open]) *)')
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
             "Array.from(document.querySelectorAll('.branch-tools button')).some(e=>e.textContent==='Close' && !e.disabled)")
        run("Array.from(document.querySelectorAll('.branch-tools button')).find(e=>e.textContent==='Close').click()")
        wait("document.querySelector('.branch-tools') === null")

    def close_project():
        wait("document.querySelector('.project-menu-trigger:enabled') !== null")
        run("document.querySelector('.project-menu-trigger').click()")
        action = ".project-menu-actions button[data-project-path=close]:enabled"
        wait(f"document.querySelector('{action}') !== null")
        assert run(f"return document.querySelector('{action} .menu-text')?.textContent") == "Close Project"
        run(f"document.querySelector('{action}').click()")

    def switch_original():
        run("document.querySelector('.branch-tools-open').click()")
        select("Branch action", "switch")
        select("Local branch", "refs/heads/feature/cache")
        run("document.querySelector('.branch-apply').click()")

    # WebDriver pointer locations use CSS pixels, even on a HiDPI display.
    def hover_action(selector, *, top_edge=False):
        point=run(f"""const b=document.querySelector('{selector}').getBoundingClientRect();
            return {{x:Math.round(b.x+b.width/2),y:Math.round(b.y+{ '1' if top_edge else 'b.height/2' })}}""")
        request("POST", session + "/actions", {"actions": [
            {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                {"type": "pointerMove", "origin": "viewport", **point}]}]})
        wait(f"document.querySelector('{selector}').matches(':hover')")

    def keys(value):
        request("POST", session + "/actions", {"actions": [
            {"id": "commit-kbd", "type": "key", "actions": [action
             for char in value for action in (
                 {"type": "keyDown", "value": char},
                 {"type": "keyUp", "value": char})]}]})

    def control_key(key):
        request("POST", session + "/actions", {"actions": [
            {"id":"editor-control", "type":"key", "actions":[
                {"type":"keyDown","value":"\ue009"}, {"type":"keyDown","value":key},
                {"type":"keyUp","value":key}, {"type":"keyUp","value":"\ue009"}]}]})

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
        binary = str(Path(os.environ.get("VERSIT_TEST_BINARY", "target/debug/versit")).resolve())
        caps = {"alwaysMatch": {"webkitgtk:browserOptions": {"binary": binary, "args": [str(root)]}}}
        print("Creating WebKit session", flush=True)
        result = request("POST", "/session", {"capabilities": caps}, timeout=90)
        print("WebKit session created", flush=True)
        session = "/session/" + result["sessionId"]
        wait("document.querySelector('.live-header') !== null")
        if not viewport:
            wait("document.hasFocus()")
        # Avoid compositor-dependent animation timing in WebKit automation.
        run("const style=document.createElement('style'); style.textContent='.slider { transition: none !important; }'; document.head.append(style)")
        wait("!!document.documentElement.dataset.theme && !document.querySelector('.live-header .theme')")
        wait("document.querySelector('dialog[open]') !== null")
        wait("document.querySelector('dialog')?.innerText.includes('vendor/parser')")
        run("document.querySelector('.trust-dialog .remember-trust input').click()")
        run("document.querySelector('.trust-dialog .primary').click()")
        wait("document.querySelectorAll('.repo-name').length === 2")
        wait("document.querySelectorAll('.project-tab[data-kind=log]:not(.detached)').length === 2")
        assert run("return !document.querySelector('.new-tab,footer,.lists-toolbar') && document.querySelectorAll('.project-tab .tab-title')[1].innerText.trim()==='parser'")
        if not viewport and run("return innerWidth >= 1180"):
            # Short project and branch names leave room for the default header.
            time.sleep(.2)
            assert run("return document.querySelectorAll('.common-action[data-header-labels=visible]').length===5"), run("""
                return [...document.querySelector('.live-header').children].map(el=>[el.className,
                    el.offsetWidth,el.querySelector('.header-actions-measure')?.offsetWidth])""")
        if not viewport:
            check_header_spacing()
        if viewport:
            width, height = map(int, viewport.split("x"))
            run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'F11'}))")
            wait(f"Math.abs(innerWidth*devicePixelRatio-{width})<=1 && Math.abs(innerHeight*devicePixelRatio-{height})<=1")
            width, height, scale = run("return [innerWidth,innerHeight,devicePixelRatio]")
            print("Virtual display", width, height, scale, flush=True)

            def check_layout(name, selectors):
                if os.environ.get("VERSIT_SCREENSHOTS"):
                    Path(os.environ["VERSIT_SCREENSHOTS"], f"{name}-{viewport}-{scale}x.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
                unexpected = run("""return [...document.querySelectorAll('body *')].filter(el=>el.offsetWidth &&
                    [...el.childNodes].some(n=>n.nodeType===3 && n.textContent.trim()) &&
                    !(el.closest('.brand') ? ['20px'] : el.closest('.tree-action-buttons:has(.cherry-pick)') ? ['14px','16px'] : el.closest('.show-diff,.versit-tooltip') ? ['16px'] : ['12px','14px']).includes(getComputedStyle(el).fontSize)
                ).map(el=>[el.tagName,el.className,getComputedStyle(el).fontSize]).slice(0,5)""")
                assert not unexpected, (name, unexpected)
                for selector in selectors:
                    bounds = run(f"const el=document.querySelector({json.dumps(selector)});const b=el.getBoundingClientRect(),content=el.querySelector('.hint-text,:scope > .log-filter-content,:scope > .tabs-menu-scroll')??el;return [b.x,b.y,b.right,b.bottom,content.clientWidth,content.scrollWidth]")
                    x, y, right, bottom, client, scroll = bounds
                    assert x >= -1 and y >= -1 and right <= width+1 and bottom <= height+1 and client > 0 and scroll <= client+1, (name, selector, bounds)

            def check_tooltip(selector, neighbors, *, expands=False):
                run(f"""window.beforeHint=[...document.querySelectorAll('{neighbors or ".live-header button"}')].map(el=>el.getBoundingClientRect().x);
                    document.querySelector('{selector}').focus()""")
                wait(f"document.querySelectorAll('.versit-tooltip').length === 1 && document.querySelector('{selector}').getAttribute('aria-describedby')?.includes(document.querySelector('.versit-tooltip').id) && !document.querySelector('.versit-tooltip').getAnimations({{subtree:true}}).length")
                assert run(f"""
                    const tip = document.querySelector('.versit-tooltip');
                    const r = tip.getBoundingClientRect(), style = getComputedStyle(tip);
                    const source=document.querySelector('{selector}');
                    return [...document.querySelectorAll('{neighbors or ".live-header button"}')].every((el,i)=>el.getBoundingClientRect().x===window.beforeHint[i]) &&
                        r.width > 0 && r.height > 0 &&
                        r.left >= 0 && r.top >= 0 && r.right <= innerWidth+1 && r.bottom <= innerHeight+1 &&
                        style.fontSize==='16px' && style.backdropFilter==='none' &&
                        ({json.dumps(expands)} ?
                           style.pointerEvents==='auto' && source.contains(tip) && !!source.dataset.extension :
                           style.pointerEvents==='none' && tip.classList.contains('is-callout') &&
                           getComputedStyle(tip,'::after').transform!=='none') &&
                        document.activeElement===source && tip.textContent.trim().length > 0;
                """), selector

            def check_quiet_hover(selector):
                hover_action(selector)
                assert run(f"""const b=document.querySelector('{selector}'), style=getComputedStyle(b);
                    window.hoverFill=style.backgroundColor;
                    return !b.querySelector('.versit-tooltip') && b.offsetWidth===b.offsetHeight &&
                        style.borderRadius==='10px' && style.backgroundColor!=='rgba(0, 0, 0, 0)'"""), selector
                wait(f"!!document.querySelector('{selector} .hint-panel') && !document.querySelector('{selector} .hint-panel').getAnimations().length")
                assert run(f"""const b=document.querySelector('{selector}');
                    const style=getComputedStyle(b), right=b.dataset.extension==='right';
                    return style[right?'borderTopRightRadius':'borderTopLeftRadius']==='0px' &&
                        style[right?'borderTopLeftRadius':'borderTopRightRadius']==='10px' &&
                        window.hoverFill===getComputedStyle(b.querySelector('.hint-panel'),'::before').backgroundColor"""),selector

            assert run("return CSS.supports('corner-shape','superellipse(1.6)') || document.documentElement.hasAttribute('data-continuous')")
            label = os.environ.get("VERSIT_TEST_THEME", "Light" if scale > 1 else "Dark")
            set_theme(label)
            wait(f"document.documentElement.dataset.theme === '{label.lower()}'")
            assert run("""const brand=document.querySelector('.live-header .brand');
                const divider=getComputedStyle(brand,'::after');
                return getComputedStyle(brand,'::before').backgroundImage==='none' && getComputedStyle(brand.parentElement).backgroundImage.includes('linear-gradient') &&
                    divider.width==='1px' && divider.backgroundColor!=='rgba(0, 0, 0, 0)' &&
                    parseFloat(divider.height)>20""")
            assert run("""const root=getComputedStyle(document.querySelector('#root'));
                const header=getComputedStyle(document.querySelector('.live-header'));
                const footer=getComputedStyle(document.querySelector('.tabs-bar'));
                return root.paddingLeft==='3px' && root.paddingRight===root.paddingBottom && root.backgroundImage===header.backgroundImage &&
                    footer.backgroundImage===header.backgroundImage &&
                    [...document.querySelectorAll('.project-tab[data-kind=log]')].every(tab=>{
                        const tag=tab.querySelector('.tab-branch'), title=tab.querySelector('.tab-title');
                        const divider=tab.querySelector('.repository-branch-icon'), detach=tab.querySelector('.detach');
                        const rect=tab.getBoundingClientRect(), left=title.getBoundingClientRect().left, right=tag.getBoundingClientRect().right;
                        return tag?.textContent && tag.previousElementSibling===divider && divider.previousElementSibling===title &&
                            getComputedStyle(tag).fontSize==='12px' && divider.matches('svg.lucide-git-branch') && divider.getBoundingClientRect().width===16 &&
                            Math.abs(left+right-rect.left-rect.right)<2 &&
                            (tab.hasAttribute('data-root') ? !detach : detach.getBoundingClientRect().right<=left);
                    }) && !!document.querySelector('.project-tab[data-root]')""")
            def check_frame():
                wait("""(()=>{const bar=document.querySelector('.tabs-bar'), rect=bar.getBoundingClientRect();
                    const body=getComputedStyle(document.querySelector('.tab-body'));
                    const tab=bar.querySelector('.project-tab.active');
                    const accent=getComputedStyle(document.querySelector('.brand svg')).color;
                    const gap=rect.top-document.querySelector('.tab-body').getBoundingClientRect().bottom;
                    const frame=parseFloat(getComputedStyle(bar).getPropertyValue('--window-frame'));
                    if(Math.abs(gap-(tab ? 0 : frame))>0.5) return false;
                    if(!body.boxShadow.includes(accent) || !!bar.parentElement.querySelector('.common-action > .attached-join')===!!tab || body.borderTopLeftRadius!=='10px') return false;
                    const strip=getComputedStyle(bar.querySelector('.tab-strip'));
                    if(!bar.hasAttribute('data-dock-left') && (strip.borderTopLeftRadius!=='10px' || strip.borderBottomLeftRadius!=='10px')) return false;
                    if(!bar.hasAttribute('data-dock-right') && !bar.querySelector('.tabs-bar-controls') &&
                        (strip.borderTopRightRadius!=='10px' || strip.borderBottomRightRadius!=='10px')) return false;
                    if(!tab) return !bar.hasAttribute('data-dock-left') && !bar.hasAttribute('data-dock-right');
                    const t=tab.getBoundingClientRect(), line=tab.querySelector('.footer-tab-outline');
                    const left=t.left-rect.left<=20,right=rect.right-t.right<=20;
                    return getComputedStyle(line).stroke===accent &&
                        (body.borderBottomLeftRadius==='0px')===left && (body.borderBottomRightRadius==='0px')===right &&
                        (line.getAttribute('d').match(/A10/g)||[]).length===Number(left)+Number(right)})()""")
            check_frame()
            check_common_frame()
            assert run("""const header=document.querySelector('.live-header');
                const active=header.querySelector('.header-changes[aria-pressed=true]');
                return active && !header.matches('.attached-strip') && !header.querySelector('.attached-tab') &&
                    getComputedStyle(active).color===getComputedStyle(header.querySelector('.brand svg')).color &&
                    getComputedStyle(active,'::before').backgroundColor===getComputedStyle(document.querySelector('.tab-body')).backgroundColor &&
                    getComputedStyle(header,'::after').content==='none'""")
            for selector in (".project-menu-trigger",".branch-picker",".window-buttons button:first-child",".window-buttons button:nth-child(2)",".quit"):
                hover_action(selector)
                run(f"document.querySelector('{selector}').focus()")
                time.sleep(.75)
                assert run(f"""const b=document.querySelector('{selector}');
                    return document.activeElement===b && !b.closest('[data-hint]') && !b.querySelector('[data-hint]') &&
                        !document.querySelector('.versit-tooltip') && !!b.getAttribute('aria-label')"""),selector
            assert run("""const actions=[...document.querySelectorAll('.common-action')];
                const controls=document.querySelector('.window-buttons');
                return actions.map(el=>el.getAttribute('aria-label')).join()==='Changes,Git Log,Sync,Stash,Patch' &&
                    !!document.querySelector('.branch-picker ~ .header-divider + .header-changes') &&
                    !!document.querySelector('.header-patch + .settings-trigger + .window-buttons') &&
                    getComputedStyle(controls,'::before').width==='1px' && innerWidth-controls.getBoundingClientRect().right<24 &&
                    !document.querySelector('.common-action .lucide-chevron-down, .settings-trigger .lucide-chevron-down') &&
                    [...document.querySelectorAll('.commit-buttons button,button.repo-name,.real-commit textarea')].every(b=>getComputedStyle(b).borderRadius==='10px') &&
                    [...document.querySelectorAll('button.repo-name')].every(b=>{
                        const badge=getComputedStyle(b.querySelector('.ref-badge'));
                        return !!b.querySelector('strong + .repository-branch-icon + .ref-badge') && badge.borderRadius==='16px' && badge.color===getComputedStyle(document.querySelector('.tab-branch')).color;
                    })""")
            check_header_spacing()
            check_header_press()
            run("document.querySelector('.header-changes').focus()")
            for selector in (".header-log", ".open-synchronization", ".header-stash", ".header-patch", ".settings-trigger"):
                keys("\ue004")
                wait(f"document.activeElement.matches('{selector}')")
            wait("document.querySelector('.versit-tooltip.is-callout')?.textContent==='Settings'")
            keys("\ue004")
            wait("document.activeElement.matches('.window-buttons button:first-child') && !document.querySelector('.versit-tooltip')")
            if width >= 1200:
                check_layout("wide-header",[".live-header",".quit"])
                labels = run("""return [...document.querySelectorAll('.common-action')].map(b=>{
                    const label=b.querySelector('.header-action-label');
                    return [b.hasAttribute('data-hint'), label.offsetWidth, getComputedStyle(label).borderLeftWidth,
                        b.innerText.trim(),b.getAttribute('aria-label'),b.getBoundingClientRect().right,
                        label.getBoundingClientRect().right];
                })""")
                assert all(not hint and w>0 and border=='0px' and text==name and right>text_right
                    for hint,w,border,text,name,right,text_right in labels), labels
                assert run("""const buttons=[...document.querySelectorAll('.project-menu-trigger, .branch-picker, .common-action')];
                    return buttons.length===7 && buttons.every(b=>{
                        const label=b.querySelector(':scope > span'),style=getComputedStyle(label);
                        return !!b.querySelector(':scope > .lucide-chevron-down')===b.matches('.project-menu-trigger,.branch-picker') && style.fontSize==='14px' &&
                            style.fontWeight==='400' && style.lineHeight==='20px';
                    })""")
                hover_action(".header-changes")
                time.sleep(.8)
                assert run("return !document.querySelector('.versit-tooltip')")
            else:
                for selector in (".header-log",".header-stash",".open-synchronization",".header-changes"):
                    check_tooltip(selector, "")
                    assert run("return document.querySelector('.quit').getBoundingClientRect().right<=innerWidth && document.querySelector('.live-header').scrollWidth<=innerWidth+1"), selector
                check_layout("header-hint", [".live-header",".versit-tooltip",".quit"])
                keys("\ue00c")
                run("document.activeElement.blur()")
                hover_action(".header-log")
                wait("!!document.querySelector('.versit-tooltip.is-callout[data-side=bottom]')")
                assert run("return !document.querySelector('.live-header [data-extension]')")
                check_common_frame()
                check_layout("common-hover",[".versit-tooltip"])
                keys("\ue00c")
            check_layout("changes", [".live-header", ".project-menu-trigger", ".branch-picker", ".quit", ".changes-panel", ".changes-rail"])
            check_island_limits(".changes-panel > .live", [280, 300])
            check_five_rows(".changes-panel .tree", ".file-row")
            assert run("return !document.querySelector('.tabs-menu-trigger')")
            # Constrain the actual strip to exercise overflow at either scale.
            run("document.querySelector('.tabs-bar').style.width='420px'")
            wait("document.querySelector('.tabs-menu-trigger') !== null")
            assert run("return document.querySelector('.tabs-menu-trigger').getBoundingClientRect().left >= document.querySelector('.tab-strip').getBoundingClientRect().right")
            run("document.querySelector('.tabs-menu-trigger').focus()")
            keys("\ue007")
            wait("document.activeElement?.matches('.tabs-menu .menu-row')")
            assert run("return !document.querySelector('.tabs-menu-trigger[aria-describedby]')")
            check_layout("tabs-menu", [".tabs-menu"])
            check_dropdown(".tabs-menu-trigger", ".tabs-menu", "right", up=True)
            assert run("return [...document.querySelectorAll('.tabs-menu small')].every(el=>el.scrollWidth<=el.clientWidth+1)")
            keys("\ue00c")
            run("document.querySelector('.tabs-bar').style.width=''")
            wait("!document.querySelector('.tabs-menu-trigger')")
            open_settings()
            check_layout("settings", [".settings-tile", ".theme", ".theme-descriptions"])
            check_tooltip(".theme input:checked", ".theme label")
            check_layout("callout", [".versit-tooltip"])
            run("window.savedSettings=document.querySelector('.settings-tile');document.querySelector('.settings-tile button[aria-label=Minimize]').click()")
            wait("!document.querySelector('.settings-tile[open]') && document.activeElement?.matches('.settings-trigger')")
            open_settings()
            assert run("return window.savedSettings===document.querySelector('.settings-tile')")
            keys("\ue00c")
            wait("!document.querySelector('.settings-tile')")
            resting_header = header_positions()
            for trigger, popup in [(".project-menu-trigger", ".project-menu-list"), (".branch-picker", ".branch-menu")]:
                assert header_positions()==resting_header, (trigger, resting_header, header_positions())
                if popup == ".branch-menu":
                    hover_action(trigger)
                    assert run("return getComputedStyle(document.querySelector('.branch-picker')).borderRadius==='10px'")
                run(f"document.querySelector('{trigger}').focus()")
                keys("\ue007")
                wait(f"document.querySelector('{popup} .menu-row') !== null")
                check_dropdown(trigger, popup, "left")
                check_header_spacing()
                assert header_positions()==resting_header, (trigger, resting_header, header_positions())
                assert run(f"""const b=document.querySelector('{trigger}'), tab=document.querySelector('.common-action[aria-pressed=true]');
                    const box=document.querySelector('{popup}').getBoundingClientRect(), r=b.getBoundingClientRect();
                    const t=tab.getBoundingClientRect(), start=document.querySelector('.tab-body').getBoundingClientRect().top;
                    return box.width===320 && r.top===t.top && r.bottom===start && r.height===t.height &&
                        getComputedStyle(b).paddingLeft===getComputedStyle(tab).paddingLeft &&
                        getComputedStyle(b).paddingRight===getComputedStyle(tab).paddingRight"""), popup
                if popup == ".branch-menu":
                    assert run("""const s=getComputedStyle(document.querySelector('.branch-picker'));
                        return s.borderBottomLeftRadius==='0px' && s.borderBottomRightRadius==='0px' &&
                            s.borderTopLeftRadius==='10px' && s.borderTopRightRadius==='10px'""")
                    run("document.querySelectorAll('.branch-menu-root')[1].focus()")
                    keys("\ue014")
                    wait("document.querySelector('.side-submenu .branch-menu-item') !== null")
                    wait("document.activeElement.matches('.side-submenu input') && document.activeElement.placeholder==='Filter branches…'")
                    check_current_branch(".side-submenu")
                    check_layout("branches", [popup, ".side-submenu", ".branch-menu-root", ".branch-menu-item", ".tracked-repositories"])
                    assert run("""const popup=document.querySelector('.branch-menu');
                        const join=popup.querySelector('.attached-join');
                        return popup.hasAttribute('data-flush-left') && getComputedStyle(popup).borderTopLeftRadius==='0px' &&
                            getComputedStyle(join,'::before').width==='1px' &&
                            getComputedStyle(join,'::after').backgroundImage.includes('radial-gradient')""")
                    assert run("""const pill=document.querySelector('.side-submenu .branch-source-pill');
                        const b=pill.getBoundingClientRect(), x=pill.querySelector('button[data-source=local] > span').getBoundingClientRect().right;
                        const hit=(dx,y)=>document.elementFromPoint(x+dx,y)?.closest('button')?.dataset.source;
                        const lines=pill.querySelectorAll('.branch-source-divider path');
                        return [...pill.querySelectorAll('button')].map(b=>b.dataset.source).join()==='recent,favorites,local,remote' &&
                            [b.top+12,b.bottom-12].every(y=>hit(-2,y)==='local' && hit(2,y)==='remote') && getComputedStyle(pill).fontSize==='12px' &&
                            lines.length===3 && [...lines].every(path=>{
                                const at=d=>path.getPointAtLength(d).matrixTransform(path.getCTM()).y;
                                const end=path.getTotalLength();
                                return Math.abs(at(0)-0.5)<0.05 && Math.abs(at(end)-(pill.clientHeight-0.5))<0.05 &&
                                    at(3)<1.25 && pill.clientHeight-at(end-3)<1.25;
                            })""")
                    assert run("""const row=document.querySelector('.stop-tracking').parentElement;
                        return !row.querySelector('.submenu-summary') && row.querySelector('strong').textContent==='parser' &&
                            document.querySelector('.branch-menu').offsetWidth>=300 &&
                            [...row.querySelectorAll('.branch-menu-root, .branch-menu-root > *')].every(el=>getComputedStyle(el).borderInlineStartWidth==='0px')""")
                    alignment = run("""const rect = s => document.querySelector(s).getBoundingClientRect();
                        return [rect('.stop-tracking').right - rect('.branch-menu-root').left,
                            Math.abs(rect('.branch-picker').left - rect('.branch-menu').left),
                            getComputedStyle(document.querySelector('.tracked-repositories')).borderRadius,
                            getComputedStyle(document.querySelector('.branch-menu-search')).borderRadius,
                            rect('.branch-menu').top - rect('.branch-picker').bottom]""")
                    assert alignment[0] <= 1 and alignment[1] <= 1 and alignment[2] == alignment[3] and abs(alignment[4]) <= 1.5, alignment
                    assert run("""const rect=s=>document.querySelector(s).getBoundingClientRect();
                        const menu=rect('.branch-menu'),search=rect('.branch-menu-search'),tracked=rect('.tracked-repositories');
                        return search.top-menu.top>=14 && tracked.top-search.bottom>=12 &&
                            [search,tracked].every(el=>el.left-menu.left>=14 && menu.right-el.right>=14)""")
                else:
                    # Stress the scroll viewport without persisting extra project history.
                    run("""const list=document.querySelector('.project-menu-recent');
                        const row=list.querySelector('button');
                        for(let i=0;i<7;i++) {
                            const clone=row.cloneNode(true);
                            clone.querySelector('strong').textContent='project-'+i;
                            clone.removeAttribute('aria-current');
                            clone.querySelector('.menu-state').replaceChildren();
                            list.appendChild(clone);
                        }
                        list.scrollTop=list.scrollHeight""")
                    wait("document.querySelector('.project-menu-recent[data-scroll-above]') !== null")
                    assert run("""const list=document.querySelector('.project-menu-recent');
                        const actions=document.querySelector('.project-menu-actions');
                        const rect=actions.getBoundingClientRect();
                        return list.clientHeight===5*list.querySelector('.menu-row').offsetHeight &&
                            list.scrollHeight>list.clientHeight && rect.top>list.getBoundingClientRect().bottom &&
                            rect.bottom<=document.querySelector('.project-menu-list').getBoundingClientRect().bottom &&
                            actions.firstElementChild.dataset.projectPath==='open' && actions.lastElementChild.dataset.projectPath==='close'""")
                    check_layout(popup[1:], [popup])
                assert run(f"""const rows = document.querySelectorAll('{popup} .menu-row');
                    return [...rows].every(row => Math.abs(row.getBoundingClientRect().height -
                        parseFloat(getComputedStyle(row).getPropertyValue('--menu-item-height'))) < 1 &&
                        row.scrollWidth <= row.clientWidth + 1)"""), popup
                if popup == ".branch-menu":
                    keys("missing")
                    wait("!!document.querySelector('.side-submenu .branch-source-empty')")
                    keys("\ue012")
                    wait("document.activeElement.matches('.side-submenu input') && document.activeElement.selectionStart===6")
                    keys("\ue00c")
                    wait("!document.querySelector('.side-submenu') && document.activeElement.matches('.branch-menu-root')")
                    run("document.querySelector('.branch-menu-search input').focus()")
                    keys("parser")
                    wait("document.querySelectorAll('.branch-menu-root').length===1 && document.querySelector('.branch-menu-root strong').textContent==='parser'")
                keys("\ue00c")
                wait(f"!document.querySelector('{popup}')")
            run("document.querySelector('.branch-picker').click()")
            wait("!!document.querySelector('.branch-menu-root')")
            run("document.querySelector('.branch-menu-root').click()")
            wait("!!document.querySelector('.side-submenu .branch-menu-item')")
            run("document.body.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:1,clientY:innerHeight-1}))")
            wait("!document.querySelector('.branch-menu')")
            time.sleep(.75)
            assert run("return !document.querySelector('.branch-picker[aria-describedby]') && !document.querySelector('.versit-tooltip')")
            run("document.querySelector('.header-log').click()")
            badge = ".project-branches .log-viewed-branch .ref-badge"
            wait(f"document.querySelector('{badge} .scroll-viewport')?.dataset.overflow==='true'")
            # A collapsed card includes the Displayed row and the gap to the next repository.
            run("""const list=document.querySelector('.project-branches');
                const card=list.querySelector('.log-repository:last-child');
                const count=Math.ceil(list.clientHeight/card.offsetHeight)+8;
                for(let i=0;i<count;i++){
                    const copy=card.cloneNode(true);
                    copy.dataset.edgeProbe='';
                    list.appendChild(copy);
                }
                list.scrollTop=182""")
            wait("!!document.querySelector('.project-branches[data-scroll-above][data-scroll-below]')")
            assert run("""const list=document.querySelector('.project-branches'), rect=list.getBoundingClientRect();
                const edge=parseFloat(getComputedStyle(list).getPropertyValue('--scroll-edge'));
                return [...list.querySelectorAll('.log-repository')].filter(card=>{
                    const r=card.getBoundingClientRect();
                    return r.top>=rect.top+edge-1 && r.bottom<=rect.bottom-edge+1;
                }).length>=5""")
            run("""const list=document.querySelector('.project-branches');
                list.scrollTop=0;
                list.querySelectorAll('[data-edge-probe]').forEach(node=>node.remove())""")
            wait("!document.querySelector('.project-branches[data-scroll-below]')")
            assert run("""const badges=document.querySelectorAll('.project-branches .log-viewed-branch .ref-badge');
                window.displayedBadge=badges[0];
                window.badgeStart=badges[0].getBoundingClientRect();
                return badges.length===2 && badges[1].querySelector('.scroll-viewport').dataset.overflow==='false' &&
                    getComputedStyle(badges[0]).color===getComputedStyle(document.querySelector('.brand svg')).color""")
            reduced_motion = run("return matchMedia('(prefers-reduced-motion: reduce)').matches")
            hover_action(badge)
            if reduced_motion:
                assert run("""const viewport=displayedBadge.querySelector('.scroll-viewport');
                    viewport.scrollLeft=viewport.scrollWidth;
                    const end=viewport.scrollLeft;
                    viewport.scrollLeft=0;
                    return end>0 && !displayedBadge.getAnimations({subtree:true}).length""")
            if not reduced_motion:
                wait("displayedBadge.querySelector('.scroll-track').getAnimations().length===1")
                assert run("""const line=displayedBadge.querySelector('.scroll-track');
                    for (const anim of displayedBadge.getAnimations({subtree:true})) {
                        anim.pause(); anim.currentTime=anim.effect.getTiming().duration;
                    }
                    const viewport=line.parentElement.getBoundingClientRect(), box=displayedBadge.getBoundingClientRect();
                    const text=document.createRange(); text.selectNodeContents(line);
                    const bounds=text.getBoundingClientRect();
                    return bounds.left<viewport.left && Math.abs(bounds.right-viewport.right)<2 &&
                        badgeStart.left===box.left && badgeStart.width===box.width &&
                        !displayedBadge.closest('.log-repository').querySelector('.root-heading .scroll-track').getAnimations().length""")
                check_layout("displayed-end", [".project-branches", badge])
            hover_action(".project-branches .log-repository:last-child .log-viewed-branch .ref-badge")
            wait("!document.querySelector('.project-branches').getAnimations({subtree:true}).length")
            assert run("return getComputedStyle(displayedBadge.querySelector('.scroll-track')).transform==='none'")
            check_log_columns(".global-timeline")
            check_layout("common-columns", [".global-graph"])
            run("document.querySelector('.project-tab[data-kind=log] .activate-tab').click()")
            wait("document.querySelector('.log-row') !== null")
            check_frame()
            assert run("""const rail=document.querySelector('.repository-rail');
                const icon=kind=>rail.querySelector('.open-'+kind+' svg');
                const color=kind=>getComputedStyle(icon(kind)).color;
                window.repositoryColors=Object.fromEntries(['push','update','commit','fetch','pull'].map(kind=>[kind,color(kind)]));
                return icon('pull').classList.contains('lucide-arrow-down-left') &&
                    icon('push').classList.contains('lucide-arrow-up-right') &&
                    color('pull')===getComputedStyle(document.querySelector('.brand svg')).color &&
                    color('fetch')===(document.documentElement.dataset.theme==='dark'?'rgb(137, 220, 235)':'rgb(4, 165, 229)') &&
                    color('commit')===(document.documentElement.dataset.theme==='dark'?'rgb(249, 226, 175)':'rgb(223, 142, 29)') &&
                    new Set(['branch','pull','push','update','commit','fetch'].map(color)).size===6""")
            check_quiet_hover(".repository-panel:not([hidden]) .open-fetch")
            check_layout("fetch-expanded",[".versit-tooltip"])
            run("window.fetchSize=document.querySelector('.repository-panel:not([hidden]) .open-fetch').offsetWidth")
            assert run("""const buttons=[...document.querySelectorAll('.side-operations button')];
                const probe=document.createElement('span');
                document.body.append(probe);
                const valid=buttons.filter(b=>!b.matches(".repository-panel:not([hidden]) .open-stash")).every(button=>{
                    const color=getComputedStyle(button.querySelector('svg')).color;
                    probe.style.backgroundColor='color-mix(in srgb,'+color+' 24%,var(--base))';
                    const expected=getComputedStyle(probe).backgroundColor;
                    probe.style.backgroundColor=getComputedStyle(button).getPropertyValue('--hint-fill');
                    return getComputedStyle(probe).backgroundColor===expected;
                });
                probe.remove();
                return valid && buttons.length===9 && buttons.map(b=>b.dataset.operationKind).join()==='branches,push,update,commit,rebase,merge,fetch,pull,' && document.querySelectorAll('.repository-rail-group').length===1""")
            check_quiet_hover(".repository-panel:not([hidden]) .open-branch")
            assert run("""const button=document.querySelector('.repository-panel:not([hidden]) .open-branch');
                const rail=button.closest('.repository-rail-group'), corners=getComputedStyle(rail);
                const probe=document.createElement('span');
                probe.style.backgroundColor='color-mix(in srgb,'+getComputedStyle(button.querySelector('svg')).color+' 24%,var(--base))';
                button.append(probe);
                const fill=getComputedStyle(probe).backgroundColor;
                probe.remove();
                if (button.querySelector('.hint-text')?.textContent!=='Branches' ||
                    getComputedStyle(button.querySelector('.hint-panel'),'::before').backgroundColor!==fill ||
                    getComputedStyle(button).backgroundColor!==fill) return false;
                return corners.borderTopRightRadius==='0px' && corners.borderBottomRightRadius==='10px' &&
                    corners.borderTopLeftRadius==='10px' && corners.borderBottomLeftRadius==='10px' &&
                    Math.abs(rail.getBoundingClientRect().top-button.querySelector('.is-extension').getBoundingClientRect().top)<1""")
            check_layout("branches-hint",[".versit-tooltip"])
            # Check busy paint without contacting any remote.
            assert run("""const b=document.querySelector('.repository-panel:not([hidden]) .open-fetch');
                b.disabled=true; b.setAttribute('aria-busy','true');
                const style=getComputedStyle(b);
                const probe=document.createElement('span');
                probe.style.backgroundImage='repeating-linear-gradient(120deg,var(--surface) 0 7px,color-mix(in srgb,var(--accent) 40%,var(--base)) 7px 14px)';
                b.append(probe);
                const same=style.backgroundImage===getComputedStyle(probe).backgroundImage && b.offsetWidth===window.fetchSize && b.offsetHeight===window.fetchSize &&
                    style.borderRadius==='10px' && style.backgroundImage.includes('repeating-linear-gradient');
                probe.remove(); b.disabled=false; b.setAttribute('aria-busy','false'); return same""")
            run("document.querySelector('.repository-panel:not([hidden]) .open-branch').focus()")
            keys("\ue007")
            wait("!!document.querySelector('.repository-panel:not([hidden]) .open-branch[aria-pressed=true]:enabled') && !!document.querySelector('.log-branches .branch-filter') && !!document.querySelector('.git-log .log-row')")
            check_current_branch(".log-branches")
            assert run("return !document.querySelector('.repository-branches-menu,.side-navigation') && !!document.querySelector('.log-branches .branch-source-pill')")
            assert run("""const row=document.querySelector('.log-branches .branch-menu-row');
                const buttons=[...row.querySelectorAll(':scope > button,:scope > .tooltip-source > button')];
                return buttons.some(b=>b.matches('.branch-filter')) &&
                    buttons.findIndex(b=>b.matches('.branch-row-action'))<buttons.findIndex(b=>b.matches('.branch-dropdown'))""")
            check_layout("repository-branches", [".log-branches"])
            point = run("const r=document.querySelector('.log-branches .branch-dropdown:enabled').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}")
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerMove", "origin": "viewport", **point},
                    {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}]}]})
            wait("!!document.querySelector('.branch-operations [data-action=create]:enabled')")
            check_layout("branch-actions", [".branch-operations"])
            run("document.querySelector('.branch-operations [data-action=create]').click()")
            wait("!!document.querySelector('.create-branch-tile[open]')")
            run("document.querySelector('.create-branch-tile button[type=button]').click()")
            wait("!document.querySelector('.create-branch-tile')")
            wait("document.querySelector('.log-branches .branch-filter') !== null")
            assert run("return !document.querySelector('.open-remotes')")
            wait("document.querySelector('.git-log .island-resizer.columns') !== null")
            wait("!!document.querySelector('.git-log .log-table .log-row')")
            check_five_rows(".git-log .log-table", ".log-row")
            check_log_columns(".git-log .log-table")
            check_island_limits(".git-log", [210, 300] if width <= 1050 else [210, 300, 250])
            if width <= 1050:
                check_island_limits(".git-log", [248, 166], "rows")
                assert run("""const handle=document.querySelector('.git-log .island-resizer.rows');
                    const branches=document.querySelector('.git-log .log-branches');
                    return handle.getBoundingClientRect().left >= branches.getBoundingClientRect().right""")
            run("window.beforeResize=document.querySelector('.log-branches').offsetWidth;document.querySelector('.git-log .island-resizer.columns').focus()")
            keys("\ue014")
            wait("document.querySelector('.log-branches').offsetWidth>window.beforeResize+10")
            assert run("""const handle=document.querySelector('.git-log .island-resizer.columns');
                const image=getComputedStyle(handle).backgroundImage;
                return handle.matches(':focus-visible') && image.includes('linear-gradient') &&
                    image.includes('20%') && image.includes('80%')""")
            run("document.querySelector('.git-log .island-resizer.columns').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
            wait("document.querySelector('.log-branches').offsetWidth===window.beforeResize")
            assert run("return getComputedStyle(document.querySelector('.git-log')).backgroundColor==='rgba(0, 0, 0, 0)'")
            hover_action(".git-log .island-resizer.columns")
            check_layout("vertical-resizer", [".git-log .island-resizer.columns"])
            point = run("""const handle=document.querySelector('.git-log .island-resizer.columns');
                const r=handle.getBoundingClientRect(), x=r.left+r.width/2;
                if(!getComputedStyle(handle).backgroundImage.includes('linear-gradient') ||
                   ![r.top+2,r.bottom-2].every(y=>document.elementFromPoint(x,y)===handle)) return null;
                return {x:Math.round(x),y:Math.round(r.top+2)}""")
            assert point, "Faded ends must remain draggable"
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerMove", "origin": "viewport", **point},
                    {"type": "pointerDown", "button": 0},
                    {"type": "pointerMove", "origin": "viewport", "duration": 200, "x": point["x"]+50, "y": point["y"]},
                    {"type": "pointerUp", "button": 0}]}]})
            wait("document.querySelector('.log-branches').offsetWidth>window.beforeResize+20")
            run("document.querySelector('.git-log .island-resizer.columns').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
            wait("document.querySelector('.log-branches').offsetWidth===window.beforeResize")
            assert run("""const group=document.querySelector('.log-branches .branch-repository');
                const style=getComputedStyle(group);
                const icon=group.querySelector('.root-heading .repository-branch-icon');
                const probe=document.createElement('span');
                probe.style.color='var(--frame)';
                group.append(probe);
                const frame=getComputedStyle(probe).color;
                probe.remove();
                return icon.matches('.lucide-git-branch') && icon.getBoundingClientRect().width===16 &&
                    [...document.querySelectorAll('.project-tab .repository-branch-icon')].every(node=>
                        getComputedStyle(icon).color===getComputedStyle(node).color) &&
                    getComputedStyle(icon).color===frame &&
                    getComputedStyle(icon).color!==getComputedStyle(document.querySelector('.repository-panel:not([hidden]) .open-branch svg')).color &&
                    group.querySelector('.root-heading .ref-badge') &&
                    group.querySelector('.scroll-track').contains(group.querySelector('.root-heading .ref-badge')) &&
                    group.querySelector('.branch-source-list') && /^HEAD [a-f0-9]{8}$/.test(document.querySelector('.log-head').innerText) &&
                    style.borderTopWidth==='0px' && style.backgroundColor==='rgba(0, 0, 0, 0)'""")
            heading = ".log-branches .root-heading"
            wait("document.querySelector('.root-heading .scroll-viewport')?.dataset.overflow==='true'")
            hover_action(heading)
            if not run("return matchMedia('(prefers-reduced-motion: reduce)').matches"):
                wait("document.querySelector('.root-heading .scroll-track').getAnimations().length===1")
                assert run("""const line=document.querySelector('.root-heading .scroll-track');
                    const anim=line.getAnimations()[0];
                    anim.pause(); anim.currentTime=anim.effect.getTiming().duration;
                    const viewport=line.parentElement.getBoundingClientRect();
                    const badge=line.querySelector('.ref-badge').getBoundingClientRect();
                    return line.getBoundingClientRect().left < viewport.left && Math.abs(badge.right-viewport.right)<2""")
                hover_action(".log-branches .log-branch-search")
                wait("!document.querySelector('.root-heading .scroll-track').getAnimations().length")
            def drag_active_to(index):
                wait("[...document.querySelectorAll('.project-tab')].every(el=>!el.getAnimations().length)")
                points = run(f"""const nodes = document.querySelectorAll('.project-tab');
                    const active = document.querySelector('.project-tab.active');
                    window.draggedId = active.dataset.tabId;
                    return [active,nodes[{index}]].map(node=>{{
                        const b=node.querySelector('.activate-tab').getBoundingClientRect();
                        return {{x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}};
                    }})""")
                request("POST", session + "/actions", {"actions": [
                    {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                        {"type": "pointerMove", "origin": "viewport", **points[0]},
                        {"type": "pointerDown", "button": 0},
                        {"type": "pointerMove", "origin": "viewport", "duration": 250, **points[1]}]}]})
                wait("!!document.querySelector('.project-tab.active.sliding')")
                check_frame()
                request("POST", session + "/actions", {"actions": [
                    {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                        {"type": "pointerUp", "button": 0}]}]})
                wait(f"document.querySelectorAll('.project-tab')[{index}].dataset.tabId===window.draggedId && !document.querySelector('.sliding')")
                assert run("return document.querySelector('.project-tab.active').dataset.tabId===window.draggedId")
                check_frame()
            # Keep the second (inactive) tab over the bottom outline of the first.
            point=run("""const rect=document.querySelector('.project-tab:not(.active)').getBoundingClientRect();
                return {x:Math.round(rect.left+rect.width/2),
                    y:Math.round(rect.top+rect.height/2)}""")
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerMove", "origin": "viewport", **point},
                    {"type": "pointerDown", "button": 0},
                    {"type": "pointerMove", "origin": "viewport", "duration": 200,
                        "x": point["x"]-85, "y": point["y"]}]}]})
            wait("!!document.querySelector('.project-tab.sliding:not(.active)')")
            check_layout("inactive-overlap", [".sliding .activate-tab"])
            assert run("""const active=document.querySelector('.project-tab.active').getBoundingClientRect();
                const fill=document.querySelector('.sliding .footer-tab-fill').getBoundingClientRect();
                return fill.left<active.right-40 && fill.bottom>=active.bottom""")
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"},
                    "actions": [{"type": "pointerUp", "button": 0}]}]})
            wait("!document.querySelector('.project-tab.sliding')")
            # Fit both tabs and their shared vertical boundary exactly.
            run("""const bar=document.querySelector('.tabs-bar'), strip=bar.querySelector('.tab-strip');
                document.querySelector('.tab-body').style.width=bar.style.width=[...strip.children].reduce((w,el)=>w+el.offsetWidth,parseFloat(getComputedStyle(strip).paddingRight))+'px'""")
            for index in (1, 0):
                drag_active_to(index)
                wait("[...document.querySelectorAll('.project-tab')].every(el=>!el.getAnimations().length)")
                check_layout(f"footer-{index}", [".project-tab.active .activate-tab"])
                assert run("""const bar=document.querySelector('.tabs-bar'), edge=bar.getBoundingClientRect();
                    const [first,second]=bar.querySelectorAll('.project-tab');
                    const a=first.getBoundingClientRect(), b=second.getBoundingClientRect();
                    const owner=(dx,y)=>document.elementFromPoint(a.right+dx,y)?.closest('.project-tab');
                    return !bar.querySelector('.tabs-menu-trigger') && a.left===edge.left && a.right===b.left &&
                        a.top===edge.top && b.bottom===edge.bottom &&
                        [a.top+12,a.bottom-12].every(y=>owner(-2,y)===first && owner(2,y)===second)""")
            run("document.querySelector('.tab-body').style.width=document.querySelector('.tabs-bar').style.width=''")
            check_frame()
            assert run("return !document.querySelector('.log-toolbar,.repository-rail [aria-label=\"Edit working file\"]')")
            assert run("""const list=getComputedStyle(document.querySelector('.log-table'));
                return list.borderRadius==='10px' && getComputedStyle(document.querySelector('.log-filter-heading')).borderBottomWidth==='0px' &&
                    list.backgroundColor===getComputedStyle(document.querySelector('.log-details .changes-tree-scroll')).backgroundColor &&
                    getComputedStyle(document.querySelector('.log-branches .log-branch-search')).borderRadius==='10px'""")
            wait("!!document.querySelector('.log-branches .branch-filter[aria-current=true]')")
            check_current_branch(".log-branches")
            assert run("return !document.querySelector('.log-branches .log-root-toggle')")
            check_layout("repository", [".git-log", ".repository-rail", ".repository-panel:not([hidden]) .open-pull", ".log-branches .branch-filter", ".root-heading"])
            assert run("""const panel=document.querySelector('.log-branches'), rect=selector=>panel.querySelector(selector).getBoundingClientRect();
                const heading=rect('.root-heading'), search=rect('.log-branch-search'), sources=rect('.branch-source-pill');
                return !panel.querySelector('h3') && heading.bottom<=search.top && search.bottom<=sources.top &&
                    Math.abs(search.left-sources.left)<1 && Math.abs(search.right-sources.right)<1 &&
                    rect('.branch-repository').width===panel.clientWidth""")
            run("""const path=document.querySelector('.log-branches .root-heading').getAttribute('aria-description');
                const ref=document.querySelector('.log-branches .branch-filter[aria-current=true]').dataset.hint;
                window.dispatchEvent(new CustomEvent('versit-branch-preferences', {detail:{[path]:{recent:[ref],favorites:[ref]}}}))""")
            tints = set()
            for source_kind in ("recent","favorites","remote","local"):
                selector = ".log-branches button[data-source=" + source_kind + "]"
                wait(f"document.querySelector('{selector}:enabled')!==null")
                run(f"document.querySelector('{selector}').focus()")
                keys("\ue007")
                wait(f"document.querySelector('{selector}').getAttribute('aria-pressed')==='true'")
                colors = run(f"""const panel=document.querySelector('.log-branches'), active=document.querySelector('{selector}');
                    return [panel,active,panel.querySelector('.branch-source-results')].map(el=>getComputedStyle(el).backgroundColor)
                        .concat([active,panel.querySelector('.root-heading')].map(el=>getComputedStyle(el).color))""")
                assert colors[0]==colors[1] and colors[2]=='rgba(0, 0, 0, 0)' and colors[3]==colors[4], (source_kind,colors)
                tints.add(colors[0])
                if source_kind == "remote":
                    check_layout("repository-remote", [".log-branches", ".log-branch-search", ".log-branches .branch-source-pill"])
            assert len(tints)==4, tints
            run("document.activeElement.blur()")
            time.sleep(.25)
            assert run("""const pill=document.querySelector('.log-branches .branch-source-pill');
                window.pillWidth=pill.offsetWidth;
                const buttons=[...pill.querySelectorAll('button')];
                return buttons.length===4 && !!pill.querySelector('button[data-source=local] .lucide-monitor') &&
                    buttons.every(button=>!!button.querySelector('svg') && !button.hasAttribute('data-hint') &&
                    !button.querySelector('.branch-source-caption').offsetWidth)""")
            hover_action(".log-branches .branch-source-pill button[data-source=favorites] > span")
            wait("!!document.querySelector('.log-branches .branch-source-pill button[data-revealed]')")
            time.sleep(.25)
            assert run("""const pill=document.querySelector('.log-branches .branch-source-pill');
                const button=pill.querySelector('button[data-revealed]'), text=button.querySelector('.branch-source-caption');
                return button.dataset.source==='favorites' && pill.offsetWidth===window.pillWidth &&
                    text.offsetWidth>60 && text.scrollWidth<=text.clientWidth+1 && button.querySelector('svg').getBoundingClientRect().width>=15 &&
                    !document.querySelector('.versit-tooltip')""")
            check_layout("branch-caption",[".log-branches .branch-source-pill"])
            hover_action(".log-filter-trigger")
            wait("!document.querySelector('.log-branches .branch-source-pill [data-revealed]')")
            wait("!!document.querySelector('.commit-info .commit-membership span')")
            wait("!!document.querySelector('.log-details .show-diff:enabled')")
            assert run("""const area=document.querySelector('.log-details');
                const b=area.querySelector('.show-diff'), scroll=area.querySelector('.changes-tree-scroll');
                const actions=area.querySelector('.changes-tree-actions');
                const a=actions.getBoundingClientRect(), t=scroll.getBoundingClientRect(), button=b.getBoundingClientRect();
                return getComputedStyle(actions,'::before').content==='none' &&
                    !getComputedStyle(b).backgroundImage.includes('repeating-linear-gradient') &&
                    Math.abs(button.left-a.left-parseFloat(getComputedStyle(actions).paddingLeft))<1 &&
                    button.bottom<=area.getBoundingClientRect().bottom &&
                    t.top-area.getBoundingClientRect().top<10 && (t.bottom<=a.top || t.right<=a.left) &&
                    !document.querySelector('.log-filter-popup, .log-center input[type=date]')""")
            assert run("""const actions=document.querySelector('.log-details .changes-tree-actions');
                const buttons=[...actions.querySelectorAll('.tree-action-buttons button')];
                const width=actions.clientWidth, icon=el=>getComputedStyle(el.querySelector('svg')).display;
                const label=el=>getComputedStyle(el.querySelector('span')).display;
                return buttons.map(b=>b.getAttribute('aria-label')).join()==='View diff,Cherry Pick,Drop,Reset,Edit Message' &&
                    buttons.every(b=>b.getBoundingClientRect().width>0 &&
                        b.getBoundingClientRect().right<=actions.getBoundingClientRect().right+1 &&
                        icon(b)!=='none' && (width<420 ? label(b)==='none' : label(b)!=='none'))""")
            # Use real rows to exercise the padded tree at both boundaries.
            run("""const tree=document.querySelector('.log-details .changes-tree-scroll');
                const row=tree.querySelector('.changes-file');
                for(let i=0;i<42;i++){
                    const copy=row.cloneNode(true);
                    copy.dataset.edgeProbe='';
                    tree.appendChild(copy);
                }
                tree.scrollTop=0""")
            wait("!!document.querySelector('.log-details .changes-tree-scroll[data-scroll-below]:not([data-scroll-above])')")
            run("""const tree=document.querySelector('.log-details .changes-tree-scroll');
                window.treeHeight=tree.scrollHeight;
                tree.scrollTop=(tree.scrollHeight-tree.clientHeight)/2""")
            wait("!!document.querySelector('.log-details .changes-tree-scroll[data-scroll-below][data-scroll-above]')")
            check_five_rows(".git-log .log-details .changes-tree-scroll", ".changes-file")
            assert run("""const list=document.querySelector('.log-details .changes-tree-scroll');
                const box=list.getBoundingClientRect(), edge=parseFloat(getComputedStyle(list).getPropertyValue('--scroll-edge'));
                const rows=[...list.querySelectorAll('.changes-file')].map(e=>e.getBoundingClientRect());
                const clear=rows.filter(r=>r.top>=box.top+edge-1 && r.bottom<=box.bottom-edge+1);
                const jump=list.querySelector('[data-scroll-jump=top]').getBoundingClientRect();
                return clear.length>=5 && (!list.hasAttribute('data-scroll-compact') || jump.right<=clear[0].left+1)""")
            assert run("""const tree=document.querySelector('.log-details .changes-tree-scroll');
                const box=getComputedStyle(tree), top=getComputedStyle(tree,'::before'),bottom=getComputedStyle(tree,'::after');
                return tree.scrollHeight===window.treeHeight &&
                    parseFloat(top.top)===-parseFloat(box.paddingTop) &&
                    parseFloat(bottom.bottom)===-parseFloat(box.paddingBottom) &&
                    [top,bottom].every(edge=>edge.backdropFilter.includes('blur') && edge.pointerEvents==='none' &&
                    edge.animationName==='none' &&
                    parseFloat(edge.marginLeft)===-parseFloat(box.paddingLeft) &&
                    Math.abs(parseFloat(edge.width)-tree.clientWidth)<=1)"""), run("""const t=document.querySelector('.log-details .changes-tree-scroll'), b=t.getBoundingClientRect();
                    return [t.scrollHeight,window.treeHeight,t.clientWidth,t.clientHeight,...['::before','::after'].map(p=>{const s=getComputedStyle(t,p); return [s.animationName,s.backdropFilter,s.width,s.marginLeft,s.top,s.bottom]}),...[...t.querySelectorAll('[data-scroll-jump]')].map(e=>[e.getBoundingClientRect().top-b.top,e.getBoundingClientRect().bottom-b.bottom])]""")
            time.sleep(.2)
            check_layout("tree-blur",[".log-details .changes-tree-scroll"])
            tree=".log-details .changes-tree-scroll"
            down=tree+" [data-scroll-jump=bottom]"
            assert run(f"""const b=document.querySelector('{down}'),list=document.querySelector('{tree}');
                window.dimChevron=getComputedStyle(b).color;
                return !b.getAnimations().length && Math.abs(b.getBoundingClientRect().bottom-list.getBoundingClientRect().bottom)<1.5""")
            run(f"""const tree=document.querySelector('{tree}');
                window.scrollStart=tree.scrollTop;window.intermediate=false;
                tree.addEventListener('scroll',()=>{{if(tree.scrollTop>window.scrollStart && tree.scrollTop<tree.scrollHeight-tree.clientHeight-2)window.intermediate=true}})""")
            hover_action(down)
            assert run(f"return window.dimChevron!==getComputedStyle(document.querySelector('{down}')).color")
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}]}]})
            wait("!!document.querySelector('.log-details .changes-tree-scroll[data-scroll-above]:not([data-scroll-below])')")
            assert run("return window.intermediate || matchMedia('(prefers-reduced-motion: reduce)').matches")
            run(f"document.querySelector('{tree} [data-scroll-jump=top]').focus()")
            keys("\ue007")
            wait("!!document.querySelector('.log-details .changes-tree-scroll[data-scroll-below]:not([data-scroll-above])')")
            wait("document.activeElement?.dataset.scrollJump==='bottom'")
            run("document.querySelectorAll('[data-edge-probe]').forEach(node=>node.remove())")
            # Exercise the same edges on a flex list with padding and row gaps.
            run("""const list=document.createElement('div');
                list.dataset.scrollList='';list.id='edge-probe';
                list.style.cssText='display:flex;flex-direction:column;gap:6px;padding:4px 8px 10px;width:180px;height:120px;overflow:auto;position:fixed;top:80px';
                for(let i=0;i<20;i++) {
                    const row=document.createElement('button'); row.textContent=String(i);row.style.flex='0 0 30px';
                    list.appendChild(row);
                }
                document.body.appendChild(list);
                window.probeHeight=list.scrollHeight;list.scrollTop=150""")
            wait("!!document.querySelector('#edge-probe[data-scroll-above][data-scroll-below]')")
            assert run("""const list=document.querySelector('#edge-probe');
                return list.scrollHeight===window.probeHeight && list.scrollWidth===list.clientWidth &&
                    getComputedStyle(list,'::after').bottom==='-10px' && getComputedStyle(list,'::before').top==='-4px'""")
            run("document.querySelector('#edge-probe').remove()")
            check_button_press(".log-filter-trigger", 2)
            wait("document.activeElement?.getAttribute('aria-label')==='Search commits'")
            check_layout("filters",[".log-filter-popup"])
            check_dropdown(".log-filter-trigger", ".log-filter-popup", "right")
            assert run("""return [...document.querySelectorAll('.log-filter-popup input,.log-filter-popup button')]
                .every(b=>getComputedStyle(b).borderRadius==='10px')""")
            run("document.querySelector('[data-date=since]').focus()")
            keys("\ue007")
            wait("!!document.activeElement.dataset.day")
            keys("\ue014")
            run("document.querySelector('.log-calendar-entry input').focus()")
            keys("29022024")
            wait("document.activeElement?.value==='29.02.2024' && !!document.querySelector('[data-day=\"2024-02-29\"][aria-pressed=true]')")
            check_layout("calendar",[".log-filter-popup",".log-calendar-days",".log-calendar-actions"])
            check_dropdown(".log-filter-trigger", ".log-filter-popup", "right")
            assert run("""const actions=document.querySelector('.log-calendar-actions'), buttons=[...actions.children];
                const footer=actions.getBoundingClientRect(), content=actions.closest('.log-filter-content').getBoundingClientRect();
                const [a,b]=buttons.map(el=>el.getBoundingClientRect());
                return [...document.querySelectorAll('.log-calendar-days button')].every(day=>
                    day.offsetHeight>=(innerHeight<=610?30:38) && getComputedStyle(day).borderRadius==='10px') &&
                    buttons.map(el=>el.textContent).join()==='Today,Clear date' && footer.bottom<=content.bottom+1 &&
                    Math.abs(a.width-b.width)<1 && Math.abs(a.left-footer.left)<1 && Math.abs(b.right-footer.right)<1 &&
                    buttons.every(el=>getComputedStyle(el).backgroundColor===getComputedStyle(document.querySelector('.brand svg')).color)""")
            assert run("""const rect=s=>document.querySelector(s).getBoundingClientRect();
                const back=rect('.log-calendar-back'),label=rect('.log-calendar-entry label > span');
                return Math.abs(back.top+back.bottom-label.top-label.bottom)<2 &&
                    back.bottom<=rect('.log-calendar-apply').top && back.left>label.left &&
                    Math.abs(back.right-rect('.log-calendar-apply').right)<1""")
            check_button_press('[data-day="2024-02-28"]', 2, text_only=True)
            wait("document.querySelector('.log-calendar-entry input')?.value==='28.02.2024' && !document.querySelector('.log-filter-count')")
            run("document.querySelector('.log-calendar-apply').focus()")
            keys("\ue007")
            wait("document.activeElement?.dataset.date==='since' && document.activeElement.innerText.includes('2024-02-28')")
            keys("\ue007")
            wait("!!document.activeElement.dataset.day")
            run("document.querySelector('[data-day=\"2024-02-27\"]').click()")
            wait("document.querySelector('.log-calendar-entry input')?.value==='27.02.2024'")
            run("document.querySelector('.log-calendar-back').focus()")
            keys("\ue007")
            wait("document.activeElement?.dataset.date==='since' && document.activeElement.innerText.includes('2024-02-28')")
            keys("\ue007")
            wait("!!document.activeElement.dataset.day")
            run("document.querySelector('.log-calendar-actions button:last-child').focus()")
            keys("\ue007")
            wait("document.activeElement?.dataset.date==='since' && document.activeElement.innerText.includes('Any date')")
            keys("\ue007")
            wait("!!document.activeElement.dataset.day && document.querySelector('.log-calendar-entry input').value===''")
            keys("\ue00c")
            wait("document.activeElement?.dataset.date==='since'")
            keys("\ue00c")
            wait("!document.querySelector('.log-filter-popup') && document.activeElement.matches('.log-filter-trigger')")
            # WebKitGTK pointer actions take physical pixels, DOM bounds use CSS pixels.
            location = run("const b=document.querySelector('.project-tab:not([data-root]) .detach').getBoundingClientRect(); return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}")
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerMove", "origin": "viewport", **location}]}]})
            wait("!!document.querySelector('.project-tab:not([data-root]):hover .detach:hover')")
            assert run("""const tab=document.querySelector('.project-tab:not([data-root])'), control=getComputedStyle(tab.querySelector('.detach'));
                return control.borderTopLeftRadius==='10px' && control.backgroundColor!=='rgba(0, 0, 0, 0)' &&
                    getComputedStyle(tab.querySelector('.activate-tab')).backgroundColor==='rgba(0, 0, 0, 0)'""")
            assert run("""const title=document.querySelector('.project-tab.active .tab-title');
                return title.scrollWidth>title.clientWidth && getComputedStyle(title).textOverflow==='ellipsis' &&
                    title.closest('button').getAttribute('aria-description').includes(title.textContent) && !document.querySelector('.project-tab [data-hint],.project-tab [title]')""")
            assert run("""const tab=document.querySelector('.project-tab.active');
                const clip=tab.querySelector('.scroll-viewport'), name=tab.querySelector('.tab-title'),
                    branch=tab.querySelector('.tab-branch'), icon=tab.querySelector('.repository-branch-icon');
                window.tabStart=tab.getBoundingClientRect();
                return clip.dataset.overflow==='true' && icon.getBoundingClientRect().width===16 &&
                    [name,branch].every(e=>e.scrollWidth>e.clientWidth &&
                      getComputedStyle(e).textOverflow==='ellipsis' && e.clientWidth>25 &&
                      e.getBoundingClientRect().right<=clip.getBoundingClientRect().right+1)""")
            check_layout("tab-hover", [".project-tab.active .activate-tab", ".project-tab:not([data-root]) .detach"])
            hover_action(".project-tab.active .activate-tab")
            if not reduced_motion:
                wait("document.querySelector('.project-tab.active .scroll-track').getAnimations().length===1")
                assert run("""const tab=document.querySelector('.project-tab.active'), line=tab.querySelector('.scroll-track');
                    const anim=line.getAnimations()[0]; anim.pause(); anim.currentTime=anim.effect.getTiming().duration;
                    const viewport=line.parentElement.getBoundingClientRect(), badge=line.querySelector('.tab-branch');
                    return line.getBoundingClientRect().left<viewport.left &&
                        Math.abs(badge.getBoundingClientRect().right-viewport.right)<2 &&
                        badge.scrollWidth<=badge.clientWidth+1 && tabStart.width===tab.getBoundingClientRect().width""")
                check_layout("tab-end", [".project-tab.active .activate-tab"])
            run("document.querySelector('.project-tab.active .activate-tab').focus()")
            time.sleep(.75)
            assert run("return !document.querySelector('.versit-tooltip')")
            history = '.commit-files .changes-file button[aria-label^="History "]'
            wait(f"!!document.querySelector('{history}')")
            point = run(f"""const b=document.querySelector('{history}').getBoundingClientRect();
                return {{x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}}""")
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerMove", "origin": "viewport", **point}]}]})
            wait("document.querySelector('.versit-tooltip')?.textContent==='File history'")
            wait("!document.querySelector('.versit-tooltip').getAnimations({subtree:true}).length")
            check_layout("file-history", [".versit-tooltip"])
            assert run(f"""const button=document.querySelector('{history}'), hint=document.querySelector('.versit-tooltip');
                return !button.dataset.extension && hint.classList.contains('is-callout') &&
                    getComputedStyle(hint).pointerEvents==='none' && getComputedStyle(hint,'::after').transform!=='none'""")
            location = run("const b=document.querySelector('.repository-panel:not([hidden]) .open-pull').getBoundingClientRect(); return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}")
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerMove", "origin": "viewport", **location}]}]})
            assert run("return document.querySelector('.versit-tooltip')?.textContent !== 'Pull'")
            wait("document.querySelector('.versit-tooltip')?.textContent.includes('Pull')")
            wait("!document.querySelector('.versit-tooltip').getAnimations({subtree:true}).length")
            assert run("""const button=document.querySelector('.repository-panel:not([hidden]) .open-pull'), hint=document.querySelector('.versit-tooltip');
                const panel=hint.querySelector('.hint-panel'), frame=getComputedStyle(panel), fill=getComputedStyle(panel,'::before');
                const corners=getComputedStyle(button.closest('.repository-rail-group'));
                return button.dataset.extension==='right' && getComputedStyle(button).backgroundColor===fill.backgroundColor &&
                    !hint.hasAttribute('data-flush-top') && !hint.hasAttribute('data-flush-bottom') &&
                    [corners.borderTopRightRadius,corners.borderBottomRightRadius,corners.borderTopLeftRadius,corners.borderBottomLeftRadius].every(radius=>radius==='10px'||(radius==='0px'&&corners.webkitMaskBoxImageSource!=='none')) &&
                    frame.backgroundColor===getComputedStyle(button.closest('.repository-rail-group')).backgroundColor &&
                    Math.abs(button.getBoundingClientRect().top+button.getBoundingClientRect().bottom-hint.getBoundingClientRect().top-hint.getBoundingClientRect().bottom)<2 &&
                    frame.paddingTop===getComputedStyle(button.closest('.repository-rail-group')).paddingBottom && fill.left==='0px' &&
                    frame.borderTopRightRadius==='10px' && fill.borderTopRightRadius==='10px' &&
                    getComputedStyle(button).borderTopLeftRadius==='10px' &&
                    Math.abs(button.getBoundingClientRect().right-hint.getBoundingClientRect().left)<1""")
            check_layout("tooltip", [".versit-tooltip"])
            # Click the visible label beyond the original button bounds.
            point=run("""const rect=document.querySelector('.repository-panel:not([hidden]) .open-pull .hint-text').getBoundingClientRect();
                return {x:Math.round(rect.x+rect.width/2),y:Math.round(rect.y+rect.height/2)}""")
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerMove", "origin": "viewport","duration":250,**point}]}]})
            assert run("return !!document.querySelector('.repository-panel:not([hidden]) .open-pull .is-extension:hover')")
            request("POST",session+"/actions",{"actions":[{"id":"mouse","type":"pointer","parameters":{"pointerType":"mouse"},"actions":[
                {"type":"pointerDown","button":0},{"type":"pointerUp","button":0}]}]})
            wait("!!document.querySelector('.repository-panel:not([hidden]) .sync-pull-tile:not([hidden])')")
            check_transfer_islands()
            check_layout("pull-panel", [".repository-panel:not([hidden]) .sync-pull-tile:not([hidden])", ".repository-panel:not([hidden]) .sync-pull-tile:not([hidden]) .transfer-layout"])
            check_local_panel("pull")
            run("document.querySelector('.repository-panel:not([hidden]) .open-branch:enabled').focus()")
            keys("\ue007")
            wait("!!document.querySelector('.repository-panel:not([hidden]) .git-log') && !document.querySelector('dialog[open]')")
            # Park the mouse away from the action rails before keyboard tests.
            request("POST", session + "/actions", {"actions": [
                {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                    {"type": "pointerMove", "origin": "viewport", "x": 20, "y": 20}]}]})
            run("document.querySelector('.repository-panel:not([hidden]) .open-pull').blur()")
            check_tooltip(".repository-panel:not([hidden]) .open-pull", ".repository-rail button", expands=True)
            assert run("return Math.abs(document.querySelector('.project-tab.active').getBoundingClientRect().top - document.querySelector('.tab-body').getBoundingClientRect().bottom) < 1")
            assert run("""const rect = s => document.querySelector(s).getBoundingClientRect();
                const style = s => getComputedStyle(document.querySelector(s));
                return document.querySelectorAll('.repository-rail-group').length===1 && !document.querySelector('.side-navigation') &&
                    Math.abs(rect('.repository-panel:not([hidden]) .open-stash').top-rect('.repository-panel:not([hidden]) .open-pull').bottom-parseFloat(style('.side-operations').rowGap))<1 &&
                    Math.abs(rect('.side-operations').bottom-rect('.repository-rail').bottom)<1 &&
                    ['.tabs-bar','.tab-strip','.repository-content','.repository-rail','.log-branches','.log-details'].every(
                       s => ['Top','Left','Right','Bottom'].every(edge => style(s)['border'+edge+'Width'] === '0px')) &&
                    style('.project-tab.active .footer-tab-outline').strokeWidth === '1px'""")
            for action, workspace in [("rebase", ".integration-workspace"), ("merge", ".integration-workspace"), ("stash", ".stash-dialog")]:
                wait(f"document.querySelector('.repository-panel:not([hidden]) .open-{action}:enabled') !== null")
                run(f"document.querySelector('.repository-panel:not([hidden]) .open-{action}').focus()")
                keys("\ue007")
                wait(f"document.querySelector('.repository-content > section{workspace}') !== null")
                assert run("return !document.querySelector('dialog[open],.git-log')")
                if action == "rebase":
                    wait("document.querySelector('.integration-branch') !== null")
                    assert run("return [...document.querySelectorAll('.integration-branches')].map(p=>p.querySelectorAll('.branch-source-pill button').length).join()==='3,4'")
                    run("document.querySelector('.interactive-toggle').click()")
                    wait("!!document.querySelector('.interactive-toggle[aria-pressed=true]')")
                check_layout(action, [workspace, ".repository-content", ".side-operations"])
            wait("document.querySelector('.stash-message:enabled') !== null")
            run("document.querySelector('.stash-message').focus()")
            keys("keep selection")
            wait("document.querySelector('.repository-panel:not([hidden]) .open-push:enabled') !== null")
            run("document.querySelector('.repository-panel:not([hidden]) .open-push').focus()")
            keys("\ue007")
            wait("document.querySelector('.repository-panel:not([hidden]) .sync-push-tile:not([hidden]) .sync-refresh:enabled') !== null")
            check_transfer_islands()
            check_layout("push-panel", [".repository-panel:not([hidden]) .sync-push-tile:not([hidden])", ".repository-panel:not([hidden]) .sync-push-tile:not([hidden]) .transfer-layout"])
            check_local_panel("push")
            check_tooltip(".repository-panel:not([hidden]) .sync-push-tile:not([hidden]) .sync-refresh", ".repository-panel:not([hidden]) .operation-heading button")
            run("document.querySelector('.repository-panel:not([hidden]) .open-stash:enabled').focus()")
            keys("\ue007")
            wait("!document.querySelector('dialog[open]') && document.querySelector('.repository-panel:not([hidden]) .stash-dialog:not([hidden]) .stash-message')?.value==='keep selection'")
            run("document.querySelector('.repository-panel:not([hidden]) .open-branch[aria-label=Branches]').focus()")
            keys("\ue007")
            wait("document.querySelector('.log-row') !== null")
            run("document.querySelector('.open-synchronization').focus()")
            keys("\ue007")
            wait("document.querySelector('.global-sync:not([hidden]) .sync-branch') !== null")
            wait("document.querySelector('.global-sync .sync-source:enabled') !== null")
            check_island_limits(".batch-body.transfer-layout", [260, 300])
            check_header_spacing()
            check_common_frame()
            assert header_positions()==resting_header, (resting_header,header_positions())
            assert run("""const probe=document.createElement('span');
                document.body.append(probe);
                const valid=Object.entries(window.repositoryColors).every(([kind,color])=>{
                    const button=document.querySelector('.global-sync:not([hidden]) .batch-'+kind);
                    probe.style.backgroundColor='color-mix(in srgb,'+color+' 24%,var(--base))';
                    const expected=getComputedStyle(probe).backgroundColor;
                    probe.style.backgroundColor=getComputedStyle(button).getPropertyValue('--hint-fill');
                    return getComputedStyle(button.querySelector('svg')).color===color &&
                        getComputedStyle(probe).backgroundColor===expected &&
                        (button.getAttribute('aria-pressed')!=='true' || getComputedStyle(button).backgroundColor===expected);
                });
                probe.remove();
                return valid""")
            assert run("""const target=document.querySelector('.global-sync .transfer-target');
                const rect=selector=>target.querySelector(selector).getBoundingClientRect();
                const remote=rect('.sync-remote'), local=rect('.sync-source'), upstream=rect('.sync-branch');
                const caption=target.querySelector('.sync-remote + span');
                const source=target.querySelector('.sync-source + span');
                const tree=target.parentElement.querySelector('.outgoing-tree');
                return remote.bottom<local.top && remote.left<local.right &&
                    tree.clientHeight>target.clientHeight && target.parentElement.scrollHeight<=target.parentElement.clientHeight+1 &&
                    caption.innerText==='Select remote' && caption.scrollWidth<=caption.clientWidth+1 &&
                    caption.scrollHeight<=remote.height && source.scrollHeight<=local.height &&
                    source.scrollWidth>source.clientWidth && getComputedStyle(source).textOverflow==='ellipsis' &&
                    source.innerText===target.querySelector('.sync-source').dataset.hint &&
                    (Math.abs(local.top-upstream.top)<1 || local.bottom<=upstream.top) &&
                    target.scrollWidth<=target.clientWidth+1""")
            assert run("""const sync=document.querySelector('.global-sync');
                const buttons=[...sync.querySelectorAll('.batch-actions button')];
                const rail=sync.querySelector('.sync-heading').getBoundingClientRect();
                return !sync.querySelector('.attached-tab,.attached-join') && buttons.length===7 &&
                    rail.right<=sync.querySelector('.batch-body').getBoundingClientRect().left &&
                    buttons.every((button,i)=>{
                        const r=button.getBoundingClientRect();
                        const icon=button.cloneNode(true);
                        icon.querySelector('.versit-tooltip')?.remove();
                        return button.getAttribute('aria-label') && !icon.textContent.trim() && icon.querySelector('svg') &&
                            r.left>=rail.left && r.right<=rail.right && (!i||r.top>buttons[i-1].getBoundingClientRect().bottom);
                    })""")
            run("document.querySelector('.batch-pull').focus()")
            check_tooltip(".batch-push", ".batch-actions button", expands=True)
            assert run("""const push=document.querySelector('.batch-actions .batch-push[data-extension]');
                return !!push && getComputedStyle(push).backgroundColor===getComputedStyle(push.querySelector('.hint-panel'),'::before').backgroundColor""")
            keys("\ue00c")
            wait("!document.querySelector('.versit-tooltip')")
            check_frame()
            check_layout("synchronization", [".global-sync", ".batch-actions", ".batch-main", ".batch-controls"])
            assert run("return !!document.querySelector('.open-synchronization[aria-pressed=true]:not(.attached-tab)') && !document.querySelector('dialog[open]')")
            run("document.querySelector('.batch-row input').click(); document.querySelector('.header-changes').click()")
            wait("document.querySelector('.global-sync[hidden]') !== null")
            run("document.querySelector('.open-synchronization').click()")
            wait("document.querySelector('.global-sync:not([hidden]) .batch-row input:checked:enabled') !== null")
            run("document.querySelector('.project-tab .activate-tab').click()")
            wait("!document.querySelector('.global-sync:not([hidden])') && !!document.querySelector('.repository-panel:not([hidden]) .open-commit')")
            run("document.querySelector('.repository-panel:not([hidden]) .open-commit').focus()")
            keys("\ue007")
            wait("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .commit-action') !== null")
            check_local_panel("commit")
            assert run("""const tile=document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden])');
                const title=tile.querySelector('.operation-heading h2');
                const name=title.querySelector('span');
                const panels=tile.querySelectorAll('.live > :is(aside,.real-diff,.empty)');
                const context=tile.querySelector('.changes-context');
                return !tile.querySelector('.changes-rail') && panels.length===2 &&
                    getComputedStyle(context).backgroundColor===getComputedStyle(panels[0]).backgroundColor &&
                    [...panels].every(el=>getComputedStyle(el).backgroundColor===getComputedStyle(document.querySelector('.tab-body')).backgroundColor &&
                        getComputedStyle(el).backgroundColor!==getComputedStyle(tile).backgroundColor && getComputedStyle(el).borderTopWidth==='0px') &&
                    Math.abs(panels[0].getBoundingClientRect().left-tile.querySelector('.changes-panel').getBoundingClientRect().left)<1 &&
                    title.innerText.includes('Commit Changes') && !!title.querySelector('.lucide-git-commit-horizontal') &&
                    name.dataset.hint.endsWith(name.textContent) && name.textContent.startsWith('orbit-') &&
                    getComputedStyle(title).outlineStyle==='none' && title.scrollWidth<=title.clientWidth+1 &&
                    !!tile.querySelector('.commit-target .repository-branch-icon + .ref-badge')""")
            wait("!document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .live').innerText.includes('Loading changes…')")
            check_layout("commit", [".repository-panel:not([hidden]) .local-commit-panel:not([hidden])", ".repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .changes-panel", ".repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .real-commit", ".repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .commit-buttons"])
            run("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) textarea:enabled').focus()")
            keys("Session only")
            run("document.querySelector('.repository-panel:not([hidden]) .open-branch:enabled').focus()")
            keys("\ue007")
            wait("!!document.querySelector('.repository-panel:not([hidden]) .git-log') && !document.querySelector('dialog[open]')")
            run("document.querySelectorAll('.project-tab[data-kind=log] .activate-tab')[1].focus()")
            keys("\ue007")
            wait("document.querySelector('.repository-panel:not([hidden])')?.getAttribute('aria-label').includes('vendor/parser')")
            check_frame()
            check_layout("footer-selected", [".project-tab.active .activate-tab"])
            run("document.querySelector('.repository-panel:not([hidden]) .open-commit').focus()")
            keys("\ue007")
            wait("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) textarea:enabled')?.value === ''")
            assert run("return !document.querySelector('dialog[open]') && document.querySelector('.repository-panel:not([hidden]) .open-commit').getAttribute('aria-pressed')==='true'")
            run("document.querySelector('.project-tab[data-kind=log] .activate-tab').click()")
            wait("document.querySelector('.repository-panel:not([hidden])')?.getAttribute('aria-label').includes('orbit-long')")
            run("document.querySelector('.repository-panel:not([hidden]) .open-commit').focus()")
            keys("\ue007")
            wait("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) textarea:enabled')?.value === 'Session only'")
            run("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) textarea:enabled').focus()")
            control_key("a")
            keys("\ue003")
            wait("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) textarea:enabled')?.value === ''")
            run("document.querySelector('.repository-panel:not([hidden]) .open-push:enabled').focus()")
            keys("\ue007")
            wait("!!document.querySelector('.repository-panel:not([hidden]) .sync-push-tile:not([hidden]) .sync-refresh:enabled')")
            run("document.querySelector('.repository-panel:not([hidden]) .open-commit:enabled').focus()")
            keys("\ue007")
            wait("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) textarea:enabled')?.value === ''")
            print("Viewport checks passed", viewport, flush=True)
            return
        from patch_smoke import check_patches
        check_patches(run, wait, keys, git, root)
        subprocess.check_call(["git", "branch", "nested-feature"], cwd=nested, env=git_env)
        location = run("const b=document.querySelector('.branch-picker').getBoundingClientRect(); return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}")
        request("POST", session + "/actions", {"actions": [
            {"id": "mouse", "type": "pointer", "parameters": {"pointerType": "mouse"}, "actions": [
                {"type": "pointerMove", "origin": "viewport", **location},
                {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}]}]})
        wait("document.querySelector('.branch-menu[open]') !== null")
        assert run("return document.querySelectorAll('.branch-menu-root').length===2 && !document.querySelector('.branch-menu-item')")
        run("document.querySelectorAll('.branch-menu-root')[1].focus()")
        keys("\ue014")
        wait("Array.from(document.querySelectorAll('.branch-menu-item')).some(el=>el.innerText.includes('nested-feature'))")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"], "branches.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        # Branch creation must use the chosen ref without switching the working copy.
        before_head = subprocess.check_output(["git", "branch", "--show-current"], cwd=nested, env=git_env)
        run("document.querySelector('.branch-menu-item[aria-label=\"nested-feature\"]').click()")
        wait("!!document.querySelector('.branch-operations [data-action=create]:enabled')")
        run("document.querySelector('.branch-operations [data-action=create]').click()")
        wait("document.querySelector('.create-branch-tile[open] input') !== null")
        run("document.querySelector('.create-branch-tile input').focus()")
        keys("from-menu")
        run("document.querySelector('.create-branch-tile .primary').click()")
        wait("!document.querySelector('.create-branch-tile')")
        if not run("return !!document.querySelector('.side-submenu')"):
            run("document.querySelectorAll('.branch-menu-root')[1].click()")
        wait("!document.querySelector('.create-branch-tile') && !!document.querySelector('.branch-menu-item[aria-label=\"from-menu\"]')")
        assert subprocess.check_output(["git", "branch", "--show-current"], cwd=nested, env=git_env) == before_head
        assert subprocess.check_output(["git", "rev-parse", "from-menu"], cwd=nested, env=git_env) == subprocess.check_output(["git", "rev-parse", "nested-feature"], cwd=nested, env=git_env)
        run("Array.from(document.querySelectorAll('.branch-menu-item')).find(el=>el.innerText.includes('nested-feature')).click()")
        wait("!!document.querySelector('.branch-operations [data-action=switch]:enabled')")
        run("document.querySelector('.branch-operations [data-action=switch]').click()")
        wait("Array.from(document.querySelectorAll('.project-tab .tab-branch')).some(el=>el.textContent.includes('nested-feature'))")
        assert subprocess.check_output(["git", "branch", "--show-current"], cwd=nested, env=git_env).strip() == b"nested-feature"
        assert git("branch", "--show-current").strip() == b"feature/cache"
        wait("document.querySelector('.branch-menu-search button:enabled') !== null")
        run("document.querySelector('button[aria-label=\"Close branch menu\"]').click()")
        wait("!document.querySelector('.branch-menu')")
        wait("document.activeElement.matches('.branch-picker')")
        subprocess.check_call(["git", "remote", "add", "origin", str(Path(profile) / "branch-fixture.git")], cwd=nested, env=git_env)
        subprocess.check_call(["git", "update-ref", "refs/remotes/origin/remote-topic", "HEAD"], cwd=nested, env=git_env)
        keys("\ue007")
        wait("document.querySelectorAll('.branch-menu-root').length === 2")
        run("document.querySelectorAll('.branch-menu-root')[1].focus()")
        keys("\ue014")
        wait("document.querySelector('.side-submenu button[data-source=remote]:enabled') !== null")
        run("document.querySelector('.side-submenu button[data-source=local]').click()")
        run("document.querySelector('[aria-label=\"Favorite branch from-menu\"]').click()")
        wait("!!document.querySelector('.side-submenu button[data-source=favorites]:enabled')")
        assert run("""const menu=document.querySelector('.side-submenu');
            const pill=menu.querySelector('.branch-source-pill'), results=menu.querySelector('.branch-source-results');
            return menu.querySelectorAll('.branch-source-pill').length===1 &&
                pill.getBoundingClientRect().bottom < results.getBoundingClientRect().top &&
                pill.querySelector('rect').getAttribute('rx')==='10' && results.innerText.includes('nested-feature')""")
        run("document.querySelector('.side-submenu button[data-source=favorites]').focus()")
        keys("\ue007")
        wait("document.querySelector('.side-submenu .branch-source-results').innerText.includes('from-menu')")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            time.sleep(.2)
            Path(os.environ["VERSIT_SCREENSHOTS"], "favorite-branches.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.side-submenu button[data-source=recent]').click()")
        wait("document.querySelector('.side-submenu .branch-source-results').innerText.includes('nested-feature')")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            # Wait for the compositor to present the reopened menu after checkout.
            time.sleep(.35)
            Path(os.environ["VERSIT_SCREENSHOTS"], "recent-branches.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.side-submenu button[data-source=remote]').click()")
        wait("Array.from(document.querySelectorAll('.branch-menu-item')).some(el=>el.innerText.includes('origin/remote-topic'))")
        run("Array.from(document.querySelectorAll('.branch-menu-item')).find(el=>el.innerText.includes('origin/remote-topic')).click()")
        wait("!!document.querySelector('.branch-operations [data-action=switch]:enabled')")
        run("document.querySelector('.branch-operations [data-action=switch]').click()")
        wait("document.querySelector('.remote-checkout input')?.value==='remote-topic'")
        run("document.querySelector('.remote-checkout button[type=submit]').click()")
        wait("Array.from(document.querySelectorAll('.project-tab .tab-branch')).some(el=>el.textContent.includes('remote-topic'))")
        assert subprocess.check_output(["git", "branch", "--show-current"], cwd=nested, env=git_env).strip() == b"remote-topic"
        assert subprocess.check_output(["git", "rev-parse", "--symbolic-full-name", "@{upstream}"], cwd=nested, env=git_env).strip() == b"refs/remotes/origin/remote-topic"
        assert git("branch", "--show-current").strip() == b"feature/cache"
        wait("document.querySelector('.branch-menu-search button:enabled') !== null")
        run("document.querySelector('button[aria-label=\"Close branch menu\"]').click()")
        wait("!document.querySelector('.branch-menu')")
        # Tracking is an application preference, not a Git operation. Stop and
        # Undo from the same menu must preserve the nested working tree/index.
        def nested_tracking_state():
            commands = [("rev-parse", "HEAD"), ("rev-parse", "--symbolic-full-name", "@{upstream}"),
                        ("ls-files", "--stage", "-z"), ("show-ref",), ("status", "--porcelain=v2", "-z")]
            return ([subprocess.check_output(["git", *args], cwd=nested, env=git_env)
                     for args in commands], (nested / "nested.txt").read_bytes())

        def check_global_repositories(count):
            for area, selector in [("stash", ".global-stash select option"),
                                   ("log", ".global-graph > header button[aria-pressed]"),
                                   ("changes", ".root-group")]:
                run(f"document.querySelector('.header-{area}').click()")
                wait(f"document.querySelectorAll('{selector}').length === {count}")
            run("document.querySelector('.open-synchronization').click()")
            wait(f"document.querySelectorAll('.global-sync:not([hidden]) .batch-row').length === {count}")
            run("document.querySelector('.header-changes').click()")
            wait("!document.querySelector('.global-sync:not([hidden])')")

        tracking_before = nested_tracking_state()
        nested_index = subprocess.check_output(["git", "ls-files", "--stage", "-z"], cwd=nested, env=git_env)
        run("document.querySelector('.branch-picker').click()")
        wait("document.querySelector('.stop-tracking:enabled') !== null")
        run("document.querySelector('.stop-tracking').click()")
        wait("document.querySelector('.stopped-repository') !== null && document.querySelectorAll('.root-group').length===1")
        assert run("return document.querySelectorAll('.project-tab[data-kind=log]:not(.detached)').length===1")
        assert subprocess.check_output(["git", "ls-files", "--stage", "-z"], cwd=nested, env=git_env) == nested_index
        assert (nested / "nested.txt").read_text() == "nested edit"
        run("document.querySelector('.stopped-repository button').click()")
        wait("!document.querySelector('.stopped-repository') && document.querySelectorAll('.project-tab[data-tab-id^=repo-]').length===2")
        wait("document.querySelector('.branch-menu-search button:enabled') !== null")
        run("document.querySelector('button[aria-label=\"Close branch menu\"]').click()")
        wait("!document.querySelector('.branch-menu')")
        assert nested_tracking_state() == tracking_before
        # The separate arrow in Repos foregrounds the existing tracked tab.
        tab_count = run("return document.querySelectorAll('.project-tab').length")
        run("document.querySelector('.branch-picker').click()")
        wait("!!document.querySelector('.branch-menu-roots[aria-busy=false] .tracked-repositories .open-repository-tab:enabled')")
        point = run(f"""const button=[...document.querySelectorAll('.tracked-repositories .branch-menu-root')]
            .find(b=>b.getAttribute('aria-label')==={json.dumps(str(nested))});
            const rect=button.parentElement.querySelector('.open-repository-tab').getBoundingClientRect();
            return {{x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)}}""")
        assert run(f"return !!document.elementFromPoint({point['x']},{point['y']}).closest('.open-repository-tab:enabled')")
        request("POST", session + "/actions", {"actions": [
            {"id":"mouse","type":"pointer","parameters":{"pointerType":"mouse"},"actions":[
                {"type":"pointerMove","origin":"viewport",**point},
                {"type":"pointerDown","button":0},{"type":"pointerUp","button":0}]}]})
        wait("!document.querySelector('.branch-menu') && document.querySelector('.project-tab.active .tab-title')?.textContent.includes('parser') && !!document.querySelector('.repository-panel:not([hidden]) .open-branch[aria-pressed=true]')")
        assert run("return document.querySelectorAll('.project-tab').length") == tab_count
        assert nested_tracking_state() == tracking_before
        run("document.querySelector('.header-changes').click()")
        wait("document.querySelectorAll('.root-group').length===2")
        # Closing a repository tab changes the central tracking preference.
        run("window.trackingTab=document.querySelector('.project-tab .close-tab').closest('.project-tab').dataset.tabId")
        run("document.querySelector('.project-tab .close-tab').focus()")
        keys("\ue007")
        wait("document.querySelectorAll('.project-tab[data-kind=log]:not(.detached)').length===1")
        check_global_repositories(1)
        run("document.querySelector('.branch-picker').click()")
        wait("!!document.querySelector('.known-repositories .list-chevron[aria-expanded=false]')")
        assert run("return !document.querySelector('.known-repositories .start-tracking')")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            time.sleep(.15)
            Path(os.environ["VERSIT_SCREENSHOTS"], "repos-collapsed.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.known-repositories .list-chevron').focus()")
        keys("\ue007")
        wait("document.querySelectorAll('.known-repositories .start-tracking:enabled').length===1")
        assert run("return document.querySelectorAll('.tracked-repositories .stop-tracking').length===0")
        assert run("return document.querySelector('.known-repositories h3').textContent==='Untracked'")
        assert run("""const outer=document.querySelector('.branch-menu').getBoundingClientRect();
            const untracked=document.querySelector('.known-repositories').getBoundingClientRect();
            return untracked.left-outer.left>=14 && outer.right-untracked.right>=14 && outer.bottom-untracked.bottom>=14""")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            time.sleep(.15)
            Path(os.environ["VERSIT_SCREENSHOTS"], "header-repos.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        # Untracked rows only expose the tracking toggle and repository name.
        assert run("""const section=document.querySelector('.known-repositories');
            const rows=[...section.querySelectorAll('.repository-tracking-row')];
            return rows.length===1 && !section.querySelector('.open-repository-tab,.branch-menu-root') &&
                rows.every(row=>row.querySelectorAll('button').length===1 &&
                    row.querySelector('button').matches('.start-tracking'))""")
        assert nested_tracking_state() == tracking_before
        run("document.querySelector('.known-repositories .start-tracking').focus()")
        keys("\ue007")
        wait("document.querySelectorAll('.project-tab[data-kind=log]:not(.detached)').length===2")
        assert run("return document.querySelector('.project-tab').dataset.tabId===window.trackingTab")
        wait("document.querySelector('.branch-menu-search button:enabled') !== null")
        run("document.querySelector('button[aria-label=\"Close branch menu\"]').click()")
        wait("!document.querySelector('.branch-menu')")
        assert nested_tracking_state() == tracking_before
        # Detached presentation must remain part of global Changes.
        tracking_main = request("GET", session + "/window/handles")[0]
        run("document.querySelector('.project-tab .detach').focus()")
        keys("\ue007")
        wait("document.querySelectorAll('.project-tab[data-kind=log]:not(.detached)').length===1")
        check_global_repositories(2)

        def wait_floating(count):
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                run("window.trackingFloating=null; window.__TAURI_INTERNALS__.invoke('floating_tabs').then(t=>window.trackingFloating=t)")
                wait("window.trackingFloating!==null")
                if run(f"return window.trackingFloating.length==={count}"):
                    return
                time.sleep(.05)
            raise AssertionError(("Floating repository count", count))

        wait_floating(1)
        assert run("return window.trackingFloating[0].id===window.trackingTab")
        assert nested_tracking_state() == tracking_before
        # Repos foregrounds the detached window and preserves its selected tool.
        handles = request("GET", session + "/window/handles")
        if len(handles) == 2:
            floating = next(h for h in handles if h != tracking_main)
            request("POST", session + "/window", {"handle": floating})
            wait("!!document.querySelector('.repository-panel:not([hidden]) .open-stash:enabled')")
            run("document.querySelector('.repository-panel:not([hidden]) .open-stash').click()")
            wait("!!document.querySelector('.repository-panel:not([hidden]) .open-stash[aria-pressed=true]')")
            request("POST", session + "/window", {"handle": tracking_main})
            run("document.querySelector('.branch-picker').click()")
            wait("!!document.querySelector('.stop-tracking:enabled')")
            run("""document.querySelector('.stop-tracking').closest('.repository-tracking-row')
                .querySelector('.open-repository-tab').focus()""")
            keys("\ue007")
            wait("!document.querySelector('.branch-menu')")
            request("POST", session + "/window", {"handle": floating})
            wait("!!document.querySelector('.repository-panel:not([hidden]) .open-stash[aria-pressed=true]') && !!document.querySelector('.repository-panel:not([hidden]) .stash-dialog:not([hidden])')")
            assert run("return !document.querySelector('.repository-panel:not([hidden]) .open-branch[aria-pressed=true]')")
            print("Checked detached repository focus preserves Stash",flush=True)
            request("POST", session + "/window", {"handle": tracking_main})
            wait_floating(1)
            assert nested_tracking_state() == tracking_before
        run("document.querySelector('.branch-picker').click()")
        wait("document.querySelector('.stop-tracking:enabled') !== null")
        run("document.querySelector('.stop-tracking').focus()")
        keys("\ue007")
        wait("document.querySelector('.stopped-repository') !== null && document.querySelectorAll('.root-group').length===1")
        wait_floating(0)
        assert nested_tracking_state() == tracking_before
        run("document.querySelector('.stopped-repository button').focus()")
        keys("\ue007")
        wait("!document.querySelector('.stopped-repository') && document.querySelectorAll('.root-group').length===2")
        wait_floating(1)
        assert run("return window.trackingFloating[0].id===window.trackingTab && document.querySelectorAll('.project-tab[data-kind=log]:not(.detached)').length===1")
        assert nested_tracking_state() == tracking_before
        wait("document.querySelector('.branch-menu-search button:enabled') !== null")
        run("document.querySelector('button[aria-label=\"Close branch menu\"]').click()")
        wait("!document.querySelector('.branch-menu')")
        run("window.__TAURI_INTERNALS__.invoke('dock_project',{projectId:window.trackingFloating[0].projectId})")
        wait_floating(0)
        wait("document.querySelectorAll('.project-tab[data-kind=log]:not(.detached)').length===2")
        assert nested_tracking_state() == tracking_before
        check_global_repositories(2)
        run("document.querySelectorAll('.root-group')[1].querySelector('.file-row').click()")
        wait("document.querySelector('.source')?.innerText.includes('nested edit')")
        wait_root_branch("orbit", "feature/cache")
        run("Array.from(document.querySelectorAll('.file-row')).find(el=>el.innerText.includes('cache.rs')).click()")
        wait("document.querySelector('.source')?.innerText.includes('256;')")
        wait("document.querySelector('.source')?.innerText.includes('128;')")
        original = request("GET", session + "/window")
        run("document.querySelector('.changes-panel [aria-label=\"Show Full File\"]').click()")
        wait("document.querySelector('.changes-panel .source')?.innerText.includes('// line 39')")
        wait("document.querySelector('.open-working-diff:enabled') !== null")
        run("document.querySelector('.open-working-diff').click()")
        for _ in range(50):
            handles = request("GET", session + "/window/handles")
            if len(handles) == 2:
                break
            time.sleep(.05)
        if len(handles) == 2:
            request("POST", session + "/window", {"handle":next(h for h in handles if h != original)})
            wait("document.querySelector('.diff-window .source')?.innerText.includes('256;')")
            assert run("return document.querySelector('.diff-window .live-header').dataset.tauriDragRegion==='deep'")
            print("Testing working diff focus", run("return [document.hasFocus(), document.visibilityState, document.activeElement.tagName]"), flush=True)
            wait("document.hasFocus()")
            assert run("return !document.querySelector('.diff-graph,.show-version') && document.querySelector('.live-header strong').hasAttribute('data-tauri-drag-region')")
            wait("document.querySelector('button[aria-label=\"Show Full File\"]')?.getAttribute('aria-pressed')==='true'")
            run("document.querySelector('.edit-working').click()")
            wait("document.querySelector('.file-editor .cm-content')?.innerText.includes('256;')")
            assert run("return !document.querySelector('dialog.file-editor,.source') && !!document.querySelector('.editor-workspace .live-header .editor-save')")
            assert len(request("GET", session + "/window/handles")) == 2
            run("document.querySelector('.editor-external-trigger button').click()")
            wait("document.querySelector('.editor-external-menu')?.innerText.includes('Versit Test Editor')")
            if os.environ.get("VERSIT_SCREENSHOTS"):
                Path(os.environ["VERSIT_SCREENSHOTS"], "editor-menu.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
            run("Array.from(document.querySelectorAll('.editor-external-menu button')).find(e=>e.textContent==='Versit Test Editor').click()")
            wait("!document.querySelector('.editor-external-menu')")
            for _ in range(80):
                if editor_probe.with_suffix(".path").exists():
                    break
                time.sleep(.05)
            assert editor_probe.with_suffix(".path").read_text() == str(source)
            run("""document.querySelector('[aria-label="Back to Diff"]').click()""")
            wait("!document.querySelector('.file-editor')")
            wait("document.querySelector('.source')?.innerText.includes('// line 39')")
            assert run("return document.querySelector('.diff-window .brand svg') && getComputedStyle(document.querySelector('.brand span')).fontSize==='20px' && !!document.querySelector('.source .added') && !!document.querySelector('.source .removed')")
            run("window.__TAURI_INTERNALS__.invoke('window_tab').then(({state:{working:w}})=>window.__TAURI_INTERNALS__.invoke('read_diff',{repoId:w.repoId,generation:w.generation,fileId:w.id,layer:'staged'})).then(()=>window.refused=false,e=>window.refused=e.code==='stale')")
            wait("window.refused===true")
            source.write_text(content(257))
            run("document.querySelector('button[aria-label=\"Show Full File\"]').click()")
            wait("document.querySelector('.source .patch-message')?.innerText.includes('changed')")
            source.write_text(content(256))
            run("document.querySelector('.quit').click()")
            request("POST", session + "/window", {"handle":original})
        else:
            run("window.__TAURI_INTERNALS__.invoke('floating_tabs').then(t=>window.floated=t)")
            wait("window.floated?.some(tab=>tab.kind==='diff')")
            run("window.__TAURI_INTERNALS__.invoke('dock_project',{projectId:window.floated[0].projectId})")
        open_settings()
        wait("document.querySelector('input[aria-label=System]').checked")
        run("document.querySelector('input[aria-label=System]').focus()")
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
        close_settings()
        run("document.querySelector('.layers button:last-child').click()")
        wait("document.querySelector('.source')?.innerText.includes('80;')")
        wait("!document.querySelector('.source').innerText.includes('256;')")
        run("document.querySelector('.layers button:first-child').click()")
        source.write_text(content(512))
        run("document.querySelector('.changes-rail button[aria-label=Refresh]').click()")
        wait("document.querySelector('.source')?.innerText.includes('512;')")
        source.write_text(content(1024))
        wait("document.querySelector('.source')?.innerText.includes('1024;')")
        run("Array.from(document.querySelectorAll('.group button')).find(el=>el.innerText.includes('Untracked Files')).click()")
        run("Array.from(document.querySelectorAll('.file-row')).find(el=>el.innerText.includes('new file.txt')).click()")
        wait("document.querySelector('.source')?.innerText.includes('untracked preview')")
        assert git("rev-parse", "HEAD") == head
        assert (root / ".git/index").read_bytes() == index
        assert source.read_text() == content(1024)
        # The project selector exposes recent projects and the same navigation
        # content as the full welcome screen, in a modal tile.
        assert run("return document.querySelector('.project-menu-trigger').innerText.includes('orbit')")
        run("document.querySelector('.project-menu-trigger').click()")
        wait("document.querySelector('.project-menu-list [role=separator]') !== null")
        run("document.querySelector('.project-menu-actions [data-project-path=open]').click()")
        wait("document.querySelector('.navigation-tile[open] .navigation-actions') !== null")
        assert run("return getComputedStyle(document.querySelector('#root')).paddingLeft==='3px'")
        assert run("return document.querySelector('.source').innerText.includes('untracked preview')")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"], "navigation-tile.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.navigation-back').click()")
        wait("!document.querySelector('.navigation-tile') && document.activeElement.matches('.project-menu-trigger')")
        # Open another project in a distinct process, then verify the current
        # workspace still contains the original selection.
        run("document.querySelector('.project-menu-trigger').click()")
        run("Array.from(document.querySelectorAll('.project-menu-list button')).find(el=>el.dataset.hint?.endsWith('/second')).click()")
        wait("document.querySelector('.open-location[open]') !== null")
        run("Array.from(document.querySelectorAll('.open-location button')).find(el=>el.innerText.includes('New instance')).click()")
        wait("!document.querySelector('.open-location')")
        child = None
        expected = [os.fsencode(binary), os.fsencode(other)]
        for _ in range(100):
            for path in Path('/proc').glob('[0-9]*/cmdline'):
                try:
                    if path.read_bytes().strip(b'\x00').split(b'\x00') == expected:
                        child = int(path.parent.name)
                        break
                except (FileNotFoundError, PermissionError, ProcessLookupError):
                    continue
            if child:
                break
            time.sleep(.05)
        assert child, "New Versit instance was not launched"
        os.kill(child, signal.SIGTERM)
        wait("document.querySelector('.source')?.innerText.includes('untracked preview')")
        # Open in the current instance and switch between project contexts.
        run("document.querySelector('.project-menu-trigger').click()")
        run("Array.from(document.querySelectorAll('.project-menu-list button')).find(el=>el.dataset.hint?.endsWith('/second')).click()")
        wait("document.querySelector('.open-location[open]') !== null")
        run("document.querySelector('.open-location .primary').click()")
        wait("document.querySelector('.trust-dialog[open]') !== null")
        run("document.querySelector('.trust-dialog .primary').click()")
        wait("document.querySelectorAll('.project-tab:not(.detached)').length === 3")
        wait_root_branch("second", "develop")
        run("document.querySelector('.project-menu-trigger').click()")
        run("Array.from(document.querySelectorAll('.project-menu-list button')).find(el=>el.dataset.hint?.endsWith('/orbit')).click()")
        wait("document.querySelector('.source')?.innerText.includes('untracked preview')")
        assert run("return !document.querySelector('.open-location,.trust-dialog')")
        run("document.querySelector('.project-menu-trigger').click()")
        run("Array.from(document.querySelectorAll('.project-menu-list button')).find(el=>el.dataset.hint?.endsWith('/second')).click()")
        wait_root_branch("second", "develop")
        close_project()
        wait("document.querySelectorAll('.project-tab:not(.detached)').length === 2")
        wait("document.querySelector('.source')?.innerText.includes('untracked preview')")
        assert run("return !document.querySelector('.theme') && document.querySelector('.settings-trigger[aria-label=Settings]').innerText.trim()===''")
        assert run("return document.querySelectorAll('.window-buttons button').length") == 3
        run("document.querySelector('.project-menu-trigger').click()")
        run("document.querySelector('.project-menu-actions [data-project-path=open]').click()")
        wait("document.querySelector('.navigation-branches summary') !== null")
        run("document.querySelector('.navigation-branches summary').click()")
        nested_branch = ("Array.from(document.querySelectorAll('.navigation-branches button.branch-filter:enabled'))"
                         f".find(el=>el.dataset.hint==={json.dumps(str(nested) + ' · refs/heads/nested-feature')})")
        wait(f"{nested_branch} !== undefined")
        assert run(f"return {nested_branch}.querySelector('.branch-label').textContent") == "nested-feature"
        run(f"{nested_branch}.click()")
        wait("document.querySelector('.global-details')?.innerText.includes('Nested commit')")
        assert run("return document.querySelectorAll('.global-graph > header [aria-pressed=true]').length===1")
        run("document.querySelector('.header-stash').click()")
        wait("document.querySelectorAll('.global-stash select option').length === 2")
        check_common_frame()
        check_header_spacing()
        before_log = header_positions()
        run("document.querySelector('.header-log').click()")
        wait("document.querySelectorAll('.global-log .log-row').length === 5")
        check_island_limits(".global-log", [210, 500])
        check_island_limits(".global-graph", [260, 220])
        check_five_rows(".global-timeline", ".log-row")
        check_common_frame()
        check_header_spacing()
        assert header_positions()==before_log, (before_log,header_positions())
        assert run("""const panel=document.querySelector('.project-branches');
            return panel.querySelectorAll('.log-root-toggle[aria-expanded=false]').length===2 &&
                [...panel.querySelectorAll('.log-repository')].every(card=>
                    card.querySelector('.log-viewed-branch .ref-badge')?.textContent===card.querySelector('.root-heading .ref-badge').textContent) &&
                !panel.querySelector('.branch-source-list') && [...panel.querySelectorAll('.log-root-toggle')].every(b=>{
                    const r=b.getBoundingClientRect(), card=b.closest('.log-repository').getBoundingClientRect();
                    const icon=getComputedStyle(b,'::after');
                    return r.right<=card.right && card.right-r.right<=8 && r.top-card.top<16 &&
                        panel.scrollWidth===panel.clientWidth && document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b &&
                        icon.width==='10px' &&
                        b.classList.contains('list-chevron') && new DOMMatrix(icon.transform).m22>0;
                })""")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"], "log-collapsed.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.log-root-toggle').focus()")
        keys("\ue007")
        wait("!!document.querySelector('.project-branches .branch-filter[aria-current=true]')")
        assert run("""const panel=document.querySelector('.project-branches');
            return panel.querySelectorAll('.branch-source-list').length===1 &&
                new DOMMatrix(getComputedStyle(document.activeElement,'::after').transform).m22<0""")
        keys(" ")
        wait("!document.querySelector('.project-branches .branch-source-list')")
        keys("\ue007")
        run("document.querySelectorAll('.project-branches .log-root-toggle')[1].click()")
        wait("document.querySelectorAll('.project-branches .branch-source-list').length===2")
        check_current_branch(".project-branches")
        # Selecting a log ref keeps the checkout and its green badge unchanged.
        run("""const other=document.querySelector('.project-branches [data-hint$="refs/heads/feature/expiry"]');
            other.focus()""")
        keys("\ue007")
        wait("document.querySelector('.log-viewed-branch .ref-badge')?.textContent==='feature/expiry' && document.querySelectorAll('.global-timeline .log-row').length===3")
        for palette in ("Light", "Dark"):
            set_theme(palette)
            assert run("""const badge=document.querySelector('.log-viewed-branch .ref-badge');
                const card=badge.closest('.log-repository'), heading=card.querySelector('.root-heading .ref-badge');
                const firstIcon=card.querySelector('.root-heading .repository-branch-icon');
                const label=badge.previousElementSibling, style=getComputedStyle(label), box=label.getBoundingClientRect();
                const dark=document.documentElement.dataset.theme==='dark';
                const rect=badge.getBoundingClientRect();
                const color=getComputedStyle(card.querySelector('.root-heading')).color;
                return heading.textContent==='feature/cache' && rect.top>=heading.getBoundingClientRect().bottom &&
                    label.textContent==='Displayed' && style.color===getComputedStyle(dark?firstIcon:card.querySelector('.root-heading')).color &&
                    !badge.parentElement.querySelector('svg') && Math.abs(rect.left-box.right-8)<0.6 &&
                    style.fontWeight==='600' && Math.abs(box.top+box.bottom-rect.top-rect.bottom)<2 &&
                    rect.bottom<=card.querySelector('.branch-source-pill').getBoundingClientRect().top &&
                    getComputedStyle(badge).color===color && getComputedStyle(badge).borderRadius===getComputedStyle(heading).borderRadius &&
                    [...document.querySelectorAll('.project-branches .log-repository')].every(c=>
                        getComputedStyle(c).backgroundColor===window.activeFill && c.scrollWidth<=c.clientWidth)"""), palette
            if os.environ.get("VERSIT_SCREENSHOTS"):
                time.sleep(.15)
                Path(os.environ["VERSIT_SCREENSHOTS"], "log-branch-" + palette.lower() + ".png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.log-root-toggle').click()")
        wait("document.querySelector('.log-viewed-branch')?.offsetHeight>0 && !document.querySelector('.log-repository').querySelector('.branch-source-pill')")
        run("document.querySelector('.log-root-toggle').click(); document.querySelector('.project-branches .root-heading').click()")
        wait("document.querySelector('.log-viewed-branch .ref-badge')?.textContent==='feature/cache' && document.querySelectorAll('.global-timeline .log-row').length===5")
        assert git("branch", "--show-current").strip() == b"feature/cache"
        run("document.querySelector('.log-filter-trigger').focus()")
        keys("\ue007")
        wait("document.activeElement?.getAttribute('aria-label')==='Search commits'")
        check_dropdown(".log-filter-trigger", ".log-filter-popup", "right")
        keys("\ue00c")
        wait("!document.querySelector('.log-filter-popup')")
        run("""window.clickRoot=(name, ctrlKey)=>Array.from(document.querySelectorAll('.global-log-roots button[aria-pressed]'))
            .find(b=>b.textContent===name).dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey}));
            window.clickRoot('parser',true)""")
        wait("document.querySelectorAll('.global-timeline .log-row').length===1 && document.querySelector('.global-timeline').innerText.includes('Nested commit')")
        assert run("""const other=document.querySelector('.global-log-roots [aria-pressed=false]');
            return other.textContent==='orbit' && parseFloat(getComputedStyle(other).opacity)<1 && getComputedStyle(other).textDecorationLine==='line-through' && [...document.querySelectorAll('.log-repo-items button')].map(b=>b.textContent).join()==='orbit,parser'""")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"], "log-solo.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("window.clickRoot('orbit',true)")
        wait("document.querySelectorAll('.global-timeline .log-row').length===4 && !document.querySelector('.global-timeline').innerText.includes('Nested commit')")
        run("window.clickRoot('parser',false)")
        wait("document.querySelectorAll('.global-timeline .log-row').length===5")
        run("window.clickRoot('parser',true)")
        wait("document.querySelectorAll('.global-timeline .log-row').length===1")
        run("window.clickRoot('parser',true)")
        wait("document.querySelectorAll('.global-timeline .log-row').length===5")
        assert run("return !document.querySelector('.log-repo-trigger')")
        # Exercise the same overflow threshold as a strip with long repository names.
        run("document.querySelectorAll('.log-repo-items button').forEach(el=>el.style.minWidth=innerWidth/3+'px')")
        wait("!!document.querySelector('.log-repo-trigger')")
        # The strip must remain measurable without intercepting clicks or focus.
        assert run("""const strip=document.querySelector('.log-repo-scroll');
            const style=getComputedStyle(strip);
            return strip.inert && strip.getAttribute('aria-hidden')==='true' &&
                style.visibility==='visible' && style.opacity==='0' && style.pointerEvents==='none' &&
                strip.scrollWidth>strip.clientWidth""")
        run("document.querySelector('.log-repo-trigger').focus()")
        keys("\ue007")
        wait("document.activeElement?.matches('.log-repo-menu [role=menuitemcheckbox]')")
        check_dropdown(".log-repo-trigger", ".log-repo-menu", "left")
        assert run("""return [...document.querySelectorAll('.log-repo-list [aria-checked=true]')].map(el=>el.getAttribute('aria-label')).join()==='orbit,parser'""")
        keys("\ue010\ue007")
        wait("document.querySelectorAll('.global-timeline .log-row').length===4")
        run("""document.querySelector('.log-repo-list [aria-checked=true]').dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))""")
        wait("document.querySelectorAll('.global-timeline .log-row').length===5")
        keys("\ue00c")
        wait("!document.querySelector('.log-repo-menu') && document.activeElement.matches('.log-repo-trigger')")
        run("document.querySelectorAll('.log-repo-items button').forEach(el=>el.style.minWidth='')")
        wait("!document.querySelector('.log-repo-trigger')")
        # A pane resize can also switch modes while a repository has focus.
        run("""document.querySelector('.log-repo-items [aria-label=parser]').focus();
            document.querySelector('.log-repo-space').style.maxWidth='100px'""")
        wait("document.activeElement?.matches('.log-repo-trigger[aria-label=Visibility]')")
        keys("\ue007\ue010")
        wait("document.activeElement?.matches('.log-repo-menu [aria-label=parser]')")
        run("document.querySelector('.log-repo-space').style.maxWidth=''")
        wait("!document.querySelector('.log-repo-trigger') && document.activeElement?.matches('.log-repo-items [aria-label=parser]')")
        assert run("""const bar=document.querySelector('.global-graph > header');
            const left=bar.querySelector('.global-log-roots').getBoundingClientRect(),right=bar.querySelector('.log-filter-trigger').getBoundingClientRect();
            const groups=[...document.querySelectorAll('.project-branches .branch-repository')];
            return !bar.querySelector('.log-head, .ref-badge') && left.right<=right.left && left.bottom>right.top && groups.length===2 &&
                groups.every(group=>{
                    const badge=group.querySelector('.root-heading .ref-badge'),r=badge.getBoundingClientRect();
                    const heading=group.querySelector('.root-heading');
                    return group.classList.contains('log-repository') && heading.querySelector('svg.lucide-git-branch') &&
                        heading.querySelector('.repository-branch-icon') && heading.querySelector('.scroll-track').contains(badge) &&
                        getComputedStyle(heading).fontWeight==='600' && getComputedStyle(heading).paddingLeft==='12px' &&
                        !badge.querySelector('svg') && r.width<badge.parentElement.clientWidth &&
                        r.bottom<group.querySelector('.branch-source-pill').getBoundingClientRect().top;
                })""")
        assert run("""const list=getComputedStyle(document.querySelector('.global-timeline'));
            return list.borderRadius==='10px' && getComputedStyle(document.querySelector('.project-branches input')).borderRadius==='10px' &&
                list.backgroundColor===getComputedStyle(document.querySelector('.global-details .changes-tree-scroll')).backgroundColor""")
        run("""window.repositoryHeadingStyle=group=>{
            const heading=group.querySelector('.root-heading'),pill=group.querySelector('.branch-source-pill');
            const style=getComputedStyle(heading), badge=getComputedStyle(heading.querySelector('.ref-badge'));
            return [style.fontSize,style.fontWeight,style.padding,style.height,style.color,
                getComputedStyle(heading.querySelector('.repository-branch-icon')).color,
                badge.fontSize,badge.fontWeight,badge.padding,badge.borderRadius,
                getComputedStyle(pill).height];
        };window.commonRepositoryHeadingStyle=window.repositoryHeadingStyle(document.querySelector('.project-branches .log-repository'));""")
        check_commit_range(".global-timeline")
        # Commit timestamps may straddle a second, changing the order of the two repositories.
        run("""const rows=[...document.querySelectorAll('.global-timeline .log-row')];
            rows.find(row=>row.textContent.includes('Merge expiry changes')).click();
            rows.find(row=>row.textContent.includes('Nested commit')).dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))""")
        wait("document.querySelector('.global-details .show-diff:enabled') !== null")
        assert run("""const button=document.querySelector('.global-details .show-diff');
            const b=button.getBoundingClientRect(), tree=button.closest('.changes-tree').getBoundingClientRect(), style=getComputedStyle(button);
            return style.borderTopLeftRadius==='10px' && ['14px','16px'].includes(style.fontSize) && style.borderTopWidth==='1px' && style.backgroundColor!=='rgba(0, 0, 0, 0)' &&
                Math.abs(b.left-tree.left-12)<1""")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"], "global-log.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        original = request("GET", session + "/window")
        run("document.querySelector('.global-details .show-diff').click()")
        for _ in range(50):
            handles = request("GET", session + "/window/handles")
            if len(handles) == 2:
                break
            time.sleep(.05)
        if len(handles) == 2:
            request("POST", session + "/window", {"handle": next(h for h in handles if h != original)})
            wait("document.querySelectorAll('.diff-graph button').length===2")
            assert run("""return [...document.querySelectorAll('.diff-graph button,.changes-commit-tabs button')]
                .every(b=>getComputedStyle(b).borderRadius==='10px')""")
            wait("document.querySelectorAll('.changes-repository').length===2")
            check_island_limits(".diff-window-content.with-tree", [180, 300])
            check_five_rows(".diff-graph", "button[aria-pressed]")
            run("Array.from(document.querySelectorAll('.diff-graph button')).find(el=>el.innerText.includes('Nested commit')).click()")
            wait("document.querySelector('.diff-window header strong')?.innerText==='nested.txt'")
            wait("document.querySelector('.diff-window .source .added') !== null")
            check_window_corners()
            run("document.querySelector('.quit').click()")
            request("POST", session + "/window", {"handle":original})
        else:
            run("window.__TAURI_INTERNALS__.invoke('floating_tabs').then(t=>window.floated=t)")
            wait("window.floated?.some(tab=>tab.kind==='diff')")
            run("window.__TAURI_INTERNALS__.invoke('dock_project',{projectId:window.floated[0].projectId})")
        run("document.querySelector('.header-changes').click()")
        wait("document.querySelector('.open-log') !== null")
        run("document.querySelector('.open-log').click()")
        wait("document.querySelectorAll('.log-row').length === 4")
        wait("document.querySelectorAll('.log-branches .root-heading').length === 1")
        assert run("return document.querySelector('.log-branches .root-heading .ref-badge').textContent==='feature/cache'")
        assert run("return JSON.stringify(window.repositoryHeadingStyle(document.querySelector('.log-branches .log-repository')))===JSON.stringify(window.commonRepositoryHeadingStyle)")
        check_commit_range(".log-table")
        wait("document.querySelectorAll('.commit-heading select option').length === 2")
        wait("document.querySelector('.commit-files .changes-file button') !== null")
        main_diff_handle = request("GET", session + "/window")
        run("document.querySelector('.commit-files .changes-file button:first-child').click()")
        time.sleep(.2)
        assert len(request("GET", session + "/window/handles")) == 1
        run("document.querySelector('.commit-files .changes-file button:first-child').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
        time.sleep(.5)
        diff_handles = request("GET", session + "/window/handles")
        if len(diff_handles) == 2:
            request("POST", session + "/window", {"handle": next(h for h in diff_handles if h != main_diff_handle)})
            wait("document.querySelector('.diff-window .source')?.innerText.includes('80;')")
            assert run("return document.hasFocus()")
            open_settings()
            run("window.activeFill=getComputedStyle(document.querySelector('.theme .slider')).backgroundColor")
            close_settings()
            run("document.querySelector('.live-header').style.width='780px'")
            wait("!!document.querySelector('.views button[data-header-labels=compact][aria-pressed=true]')")
            run("document.querySelector('.views button[aria-pressed=true]').focus()")
            wait("!!document.querySelector('.versit-tooltip.is-callout')")
            assert run("""const b=document.querySelector('.views button[aria-pressed=true]');
                return !b.dataset.extension &&
                    getComputedStyle(b).backgroundColor===window.activeFill""")
            keys("\ue00c")
            run("document.activeElement?.blur();document.querySelector('.live-header').style.width='1650px'")
            wait("document.querySelectorAll('[data-header-labels=visible]').length>=6")
            assert run("return !document.querySelector('.settings-trigger').textContent && !!document.querySelector('.settings-trigger[aria-label=Settings] svg')")
            assert run("""return [...document.querySelectorAll('[data-header-action]')].every(b=>
                !b.hasAttribute('data-hint') && b.querySelector('.header-action-label').offsetWidth>0 && !!b.querySelector(':scope > .lucide-chevron-down') &&
                getComputedStyle(b).borderRadius==='10px')""")
            run("document.querySelector('.live-header').style.width=''")
            wait("!!document.querySelector('.diff-window [data-renderer=leptos] .line')")
            run("""const style=getComputedStyle(document.querySelector('.patch-hunk'));
                window.hunkText=style.color; window.hunkBackground=style.backgroundColor;
                document.querySelector('[aria-label="Unified diff"]').focus()""")
            keys("\ue007")
            wait("document.querySelectorAll('.source .unified-hunk > .patch-hunk').length===2 && !!document.querySelector('.source .line')")
            assert run("""return [...document.querySelectorAll('.patch-hunk')].every(h => {
                const body=h.parentElement, guide=getComputedStyle(body,'::before'),
                    last=body.lastElementChild.lastElementChild,
                    bounds=body.getBoundingClientRect();
                return body.firstElementChild===h && getComputedStyle(h).color===window.hunkText &&
                    getComputedStyle(h).backgroundColor!==window.hunkBackground &&
                    getComputedStyle(h).backgroundColor!=='rgba(0, 0, 0, 0)' &&
                    guide.borderLeftStyle==='solid' && guide.borderLeftWidth==='2px' &&
                    guide.borderTopWidth==='0px' && guide.borderBottomWidth==='0px' &&
                    guide.borderRadius==='0px' && bounds.top===h.getBoundingClientRect().top &&
                    last.matches('.line') &&
                    last.getBoundingClientRect().bottom===h.parentElement.getBoundingClientRect().bottom &&
                    Math.abs(parseFloat(guide.top)-h.offsetHeight/2)<2 &&
                    Math.abs(parseFloat(guide.bottom)-last.offsetHeight/2)<2;
            })""")
            if os.environ.get("VERSIT_SCREENSHOTS"):
                Path(os.environ["VERSIT_SCREENSHOTS"], "unified-headers.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
            run("document.querySelector('button[aria-label=\"Show Full File\"]').click()")
            wait("document.querySelector('.diff-window .source')?.innerText.includes('// line 39')")
            assert run("return !document.querySelector('.unified-hunk > .patch-hunk')")
            run("document.querySelector('[aria-label=\"Side by side\"]').click()")
            wait("!!document.querySelector('.source .added')")
            assert run("return document.querySelector('.diff-window .brand svg') && getComputedStyle(document.querySelector('.brand span')).fontSize==='20px' && !!document.querySelector('.source .added') && !!document.querySelector('.source .removed')")
            assert run("return document.querySelectorAll('.source .line').length<3000")
            run("const source=document.querySelector('.source');source.scrollTop=source.scrollHeight")
            wait("document.querySelector('.source .added')?.innerText.includes('new tail') && document.querySelector('.source .removed')?.innerText.includes('old tail')")
            run("document.querySelector('.source').scrollTop=0")
            wait("document.querySelector('.source .added')?.innerText.includes('80;')")
            if os.environ.get("VERSIT_SCREENSHOTS"):
                Path(os.environ["VERSIT_SCREENSHOTS"], "diff-window.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
            run("document.querySelector('.edit-working').click()")
            wait("document.querySelector('.file-editor .cm-content')?.innerText.includes('1024;')")
            print("Testing editor handoff",flush=True)
            def check_save_color(dirty):
                assert run("""const root=document.documentElement, previous=root.dataset.theme;
                    const icon=document.querySelector('.editor-save svg');
                    try {
                        return ['light','dark'].every(theme=>{
                            root.dataset.theme=theme;
                            const probe=document.createElement('span');
                            probe.style.color='var(--%s)';
                            document.body.append(probe);
                            const match=getComputedStyle(icon).color===getComputedStyle(probe).color;
                            probe.remove();
                            return match;
                        });
                    } finally {root.dataset.theme=previous;}""" % ('yellow' if dirty else 'muted'))
            check_save_color(False)
            edit_source = request("GET", session + "/window")
            run("document.querySelector('.cm-content').focus()")
            keys("draft")
            wait("!!document.querySelector('.editor-save:enabled')")
            control_key("z")
            wait("document.querySelector('.editor-save').disabled")
            control_key("y")
            wait("document.querySelector('.cm-content').innerText.includes('draft')")
            run("""document.querySelector('[aria-label="Back to Diff"]').click()""")
            wait("!!document.querySelector('.editor-discard')")
            if os.environ.get("VERSIT_SCREENSHOTS"):
                Path(os.environ["VERSIT_SCREENSHOTS"], "editor-unsaved.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
            run("document.querySelector('.editor-discard .dismiss-prompt').click()")
            wait("document.activeElement.matches('.cm-content')")
            run("""document.querySelector('[aria-label="Back to Diff"]').click()""")
            wait("document.activeElement.matches('.editor-discard .discard-edits')")
            keys("\ue00c")
            wait("!document.querySelector('.editor-discard') && document.activeElement.matches('.cm-content')")
            keys("second")
            wait("document.querySelector('.cm-content').innerText.includes('draftsecond')")
            control_key("z")
            wait("document.querySelector('.cm-content').innerText.includes('draft') && !document.querySelector('.cm-content').innerText.includes('draftsecond')")
            run("""document.querySelector('[aria-label="Detach editor"]').click()""")
            wait("!!document.querySelector('.diff-window .source')")
            editor_handles = request("GET", session + "/window/handles")
            editor_handle = next(h for h in editor_handles if h not in diff_handles)
            request("POST",session + "/window",{"handle":editor_handle})
            wait("document.querySelector('.cm-content')?.innerText.includes('draft')")
            assert run("""return !!document.querySelector('.editor-save:enabled') && !document.querySelector('[aria-label="Detach editor"]')""")
            run("document.querySelector('.cm-content').focus()")
            check_save_color(True)
            control_key("z")
            wait("document.querySelector('.editor-save').disabled")
            check_save_color(False)
            control_key("y")
            wait("document.querySelector('.cm-content').innerText.includes('draft')")
            control_key("y")
            wait("document.querySelector('.cm-content').innerText.includes('draftsecond')")
            for z, y in (("я", "н"), ("y", "z")):
                for code, key, expected in (("KeyZ", z, False), ("KeyY", y, True)):
                    assert run("""return !document.querySelector('.cm-content').dispatchEvent(
                        new KeyboardEvent('keydown',{code:'%s', key:'%s', ctrlKey:true,bubbles:true,cancelable:true}))""" % (code, key))
                    wait(("" if expected else "!") + "document.querySelector('.cm-content').innerText.includes('draftsecond')")
            run("document.querySelector('.quit').click()")
            wait("!!document.querySelector('.editor-discard')")
            wait("document.activeElement.matches('.editor-discard .discard-edits')")
            try:
                keys("\ue007")
            except RuntimeError as error:
                # The editor may close on keydown before WebKit delivers keyup.
                if json.loads(str(error))["value"]["error"] != "no such window":
                    raise
            request("POST",session + "/window",{"handle":edit_source})
            # Release any keys still pressed in the driver after the window closed.
            request("DELETE", session + "/actions")
            for _ in range(100):
                if editor_handle not in request("GET", session + "/window/handles"):
                    break
                time.sleep(.05)
            else:
                raise AssertionError("Enter did not discard and close the editor")
            wait("!document.querySelector('.file-editor')")
            assert 'draft' not in source.read_text()
            run("document.querySelector('button[aria-label=\"Show Full File\"]').click()")
            run("document.querySelector('.show-version').click()")
            wait("document.querySelector('.historical-file pre')?.innerText.includes('impl Cache')")
            run("document.querySelector('.show-version').click()")
            run("document.querySelector('.quit').click()")
            request("POST", session + "/window", {"handle": main_diff_handle})
        else:
            run("window.__TAURI_INTERNALS__.invoke('floating_tabs').then(t=>window.floated=t)")
            wait("window.floated?.some(tab=>tab.kind==='diff')")
            run("window.__TAURI_INTERNALS__.invoke('dock_project',{projectId:window.floated[0].projectId})")
        wait("document.querySelector('.commit-files .changes-file') !== null")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            time.sleep(.5)
            wait("document.querySelector('.commit-files .changes-file') !== null")
            Path(os.environ["VERSIT_SCREENSHOTS"], "log.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.log-row:last-child').click()")
        wait("document.querySelector('.log-details pre')?.innerText.includes('base')")
        wait("document.querySelectorAll('.commit-membership [data-kind=local]').length===2 && document.querySelector('.commit-membership [data-kind=tag]')?.innerText.includes('v0.1')")
        # A single root commit opens its entire tree, even after selecting a file.
        wait("document.querySelectorAll('.log-details .changes-file').length===2")
        run("document.querySelector('.log-details .changes-file button').click(); document.querySelector('.log-details .show-diff:enabled').focus()")
        wait("document.hasFocus() && document.activeElement.matches('.log-details .show-diff:enabled')")
        keys("\ue007")
        for _ in range(50):
            handles = request("GET", session + "/window/handles")
            if len(handles) == 2:
                break
            time.sleep(.05)
        if len(handles) == 2:
            request("POST", session + "/window", {"handle":next(h for h in handles if h != main_diff_handle)})
            wait("document.querySelectorAll('.diff-graph button').length===1 && document.querySelector('.diff-graph button span')?.innerText==='base'")
            wait("document.querySelectorAll('.diff-window .changes-file').length===2")
            run("document.querySelector('.changes-file button[data-hint=\"README.md\"]').click()")
            wait("document.querySelector('.diff-window .source .added')?.innerText.includes('# Orbit')")
            run("document.querySelector('.quit').click()")
            request("POST", session + "/window", {"handle":main_diff_handle})
        else:
            run("window.floated=null; window.__TAURI_INTERNALS__.invoke('floating_tabs').then(t=>window.floated=t)")
            wait("window.floated?.some(tab=>tab.kind==='diff')")
            run("window.__TAURI_INTERNALS__.invoke('dock_project',{projectId:window.floated[0].projectId})")
        wait("!!document.querySelector('.pin-compare')")
        run("document.querySelector('.pin-compare').click()")
        run("document.querySelector('.log-row:first-child').click()")
        wait("document.querySelectorAll('.commit-files .changes-file').length === 2")
        run("document.querySelector('.pin-compare').click()")
        wait("document.querySelectorAll('.commit-files .changes-file').length === 1")
        run("document.querySelector('button[data-hint=\"refs/heads/feature/expiry\"]').click()")
        wait("document.querySelectorAll('.log-row').length === 2")
        run("Array.from(document.querySelectorAll('.project-tab[data-kind=log] .activate-tab')).find(el=>el.getAttribute('aria-description')?.endsWith('/vendor/parser')).click()")
        wait("document.querySelector('.log-subject')?.innerText.includes('Nested commit')")
        wait("document.querySelector('.repository-panel')?.getAttribute('aria-label').includes('vendor/parser')")
        run("Array.from(document.querySelectorAll('.project-tab[data-kind=log] .activate-tab')).find(el=>el.getAttribute('aria-description')?.endsWith('/orbit')).click()")
        wait("document.querySelectorAll('.log-row').length === 2")
        run("document.querySelector('.root-heading').click()")
        wait("document.querySelectorAll('.log-row').length === 4")
        wait("Array.from(document.querySelectorAll('.commit-files .changes-file button')).some(el=>el.dataset.hint==='src/cache.rs')")
        run("document.querySelector('.commit-files .changes-file button:last-child').click()")
        wait("document.querySelectorAll('.project-tab:not(.detached)').length === 3")
        wait("document.querySelector('.log-filter-trigger') !== null")
        run("document.querySelector('.log-filter-trigger').click()")
        wait("document.querySelector('input[aria-label=\"File path\"]')?.value === 'src/cache.rs'")
        keys("\ue00c")
        wait("document.querySelector('.log-row') !== null")
        run("document.querySelector('.project-tab.active .detach').click()")
        wait("document.querySelectorAll('.project-tab:not(.detached)').length === 2")
        assert run("return !document.querySelector('.project-tab.detached, .project-tab[data-kind=file]')")
        time.sleep(.7)
        handles = request("GET", session + "/window/handles")
        print("WebView handles", handles, flush=True)
        if len(handles) == 2:
            main = request("GET", session + "/window")
            child = next(h for h in handles if h != main)

            request("POST", session + "/window", {"handle": child})
            wait("document.querySelector('.floating-shell .log-row') !== null")
            open_settings()
            close_settings()
            check_window_corners()
            if os.environ.get("VERSIT_SCREENSHOTS"):
                time.sleep(.2)
                Path(os.environ["VERSIT_SCREENSHOTS"], "detached.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
            assert run("return document.hasFocus()")
            run("document.querySelector('.log-row:last-child').click()")
            wait("document.querySelector('.log-details pre')?.innerText.includes('base')")
            run("document.querySelector('.dock').click()")
            request("POST", session + "/window", {"handle": main})
            wait("document.querySelectorAll('.project-tab:not(.detached)').length === 3")
            wait("document.querySelector('.project-tab')?.dataset.kind==='file'")
            wait("document.querySelector('.log-details pre')?.innerText.includes('base')")
        else:
            run("window.__TAURI_INTERNALS__.invoke('floating_tabs').then(t=>window.floated=t)")
            wait("window.floated?.length===1")
            run("window.__TAURI_INTERNALS__.invoke('dock_project',{projectId:window.floated[0].projectId})")
            wait("document.querySelectorAll('.project-tab:not(.detached)').length === 3")
            wait("document.querySelector('.project-tab')?.dataset.kind==='file'")
        print("Testing Commit and Amend", flush=True)
        # Select a complete new file using the keyboard. Existing staged and
        # unstaged changes in other paths must survive both Commit and Amend.
        run("document.querySelector('.header-changes').click()")
        wait("document.querySelector('.real-commit textarea') !== null")
        wait("document.querySelector('.real-commit textarea').disabled === false")
        run("document.querySelector('input[aria-label=\"Include new file.txt\"]').focus()")
        keys(" ")
        wait("document.querySelector('input[aria-label=\"Include new file.txt\"]').checked")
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
        wait("!document.querySelector('input[aria-label=\"Include new file.txt\"]')")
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
        run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'F5'}))")
        wait("document.querySelector('.log-row')?.innerText.includes('Rename explicit new file commit')")
        run("document.querySelector('.log-row').click()")
        run("document.querySelector('.branch-tools-open').click()")
        select("Branch action", "create")
        run("document.querySelector('input[aria-label=\"Branch name\"]').focus()")
        keys("local-alpha")
        run("document.querySelector('.branch-apply').focus()")
        keys("\ue007")
        wait("document.querySelector('.branch-tools') === null")
        wait_root_branch("orbit", "local-alpha")
        assert git("branch", "--show-current").strip() == b"local-alpha"
        assert git("rev-parse", "HEAD").decode().strip() == origin_oid
        assert git("ls-files", "--stage", "-z") == staged_before_amend
        assert source.read_text() == content(1024)
        run("document.querySelector('.header-changes').click()")
        # Select only B. A is staged, B and C exist only on disk.
        def selected(size):
            return content(size).replace("// line 10\n", "// chosen B\n")
        working = selected(128).replace("// line 30\n", "// remaining C\n")
        source.write_text(working)
        run("Array.from(document.querySelectorAll('.file-row')).find(el=>el.innerText.includes('cache.rs')).click()")
        run("document.querySelector('.changes-rail button[aria-label=Refresh]').click()")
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
        select("Comparison base", "refs/heads/feature/cache")
        select("Comparison tip", "refs/heads/local-alpha")
        run("document.querySelector('.branch-compare').click()")
        wait("document.querySelector('.branch-comparison')?.innerText.includes('" + origin_oid + "')")
        wait("document.querySelector('.branch-comparison .source')?.innerText.includes('chosen B')")
        assert "remaining C" not in run("return document.querySelector('.branch-comparison .source').innerText")
        close_branches()
        before_refusal = git("ls-files", "--stage", "-z")
        switch_original()
        wait("document.querySelector('.branch-tools .error-island[role=alert]') !== null")
        time.sleep(.25)
        assert run('''const card=document.querySelector('.branch-tools .error-island'), stack=card.closest('.error-stack');
            const bottom=document.querySelector('.tabs-bar')?.getBoundingClientRect().top ?? innerHeight;
            return getComputedStyle(stack).position==='fixed' && getComputedStyle(stack).pointerEvents==='none' &&
                getComputedStyle(card).backdropFilter==='none' && Math.abs(card.getBoundingClientRect().bottom-bottom)<20''')
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"],"error-island.png").write_bytes(base64.b64decode(request("GET",session+"/screenshot")))
        assert git("rev-parse", "HEAD").decode().strip() == partial_oid
        assert git("ls-files", "--stage", "-z") == before_refusal
        assert source.read_text() == working
        close_branches()
        # Explicitly commit the remaining cache edits, retaining independent
        # README and nested worktree edits throughout the return journey.
        run("document.querySelector('.header-changes').click()")
        wait("!document.querySelector('.changes-rail button[aria-label=Refresh]').disabled")
        run("document.querySelector('.changes-rail button[aria-label=Refresh]').click()")
        wait("!document.querySelector('.changes-rail button[aria-label=Refresh]').disabled")
        run("document.querySelector('input[aria-label=\"Include src/cache.rs\"]').focus()")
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
        wait_root_branch("orbit", "feature/cache")
        assert git("rev-parse", "HEAD").decode().strip() == origin_oid
        assert source.read_text() == content(80)
        assert git("diff", "--cached", "--name-only") == b""
        assert git("diff", "--name-only").splitlines() == [b"README.md"]
        assert (root / "README.md").read_text() == "# Orbit cache"
        assert (nested / "nested.txt").read_text() == "nested edit"
        assert git("show", "local-alpha:src/cache.rs").decode() == working
        print("Testing branch search, upstream, rename and safe deletion", flush=True)
        run("document.querySelector('.log-branches .log-branch-search').focus()")
        keys("tracking-test")
        wait("document.querySelector('button[data-hint=\"refs/remotes/origin/tracking-test\"]')?.offsetHeight > 0")
        assert run("return document.querySelector('button[data-hint=\"refs/heads/local-alpha\"]') === null")
        def branch_action(kind, name):
            run("document.querySelector('.branch-tools-open').click()")
            select("Branch action", kind)
            select("Local branch", "refs/heads/" + name)

        def apply_branch():
            wait("document.querySelector('.branch-apply:enabled') !== null")
            run("document.querySelector('.branch-apply').click()")
            wait("document.querySelector('.branch-tools') === null")

        branch_action("track", "merged-test")
        select("Upstream", "refs/remotes/origin/tracking-test")
        apply_branch()
        assert git("rev-parse", "--symbolic-full-name", "merged-test@{upstream}").strip() == b"refs/remotes/origin/tracking-test"
        branch_action("rename", "merged-test")
        run("document.querySelector('input[aria-label=\"Branch name\"]').focus()")
        keys("merged-renamed")
        apply_branch()
        assert git("rev-parse", "refs/heads/merged-renamed").decode().strip() == origin_oid
        wait("document.querySelector('.branch-tools-open') !== null")
        branch_action("delete", "merged-renamed")
        apply_branch()
        assert not git("branch", "--list", "merged-renamed")
        assert git("rev-parse", "HEAD").decode().strip() == origin_oid
        assert (root / "README.md").read_text() == "# Orbit cache"
        run("document.querySelector('.header-changes').click()")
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
        wait("Array.from(document.querySelectorAll('.cm-content span')).some(e=>e.innerText.includes('Orbit') && getComputedStyle(e).fontWeight==='700')")
        replace_editor("A [link](https://example.org) and `code`")
        wait("Array.from(document.querySelectorAll('.cm-content span')).some(e=>e.innerText.includes('example.org') && getComputedStyle(e).textDecorationLine==='underline')")
        wait("Array.from(document.querySelectorAll('.cm-content span')).some(e=>e.innerText.includes('code') && getComputedStyle(e).color!==getComputedStyle(document.querySelector('.cm-content')).color)")
        replace_editor("# Edited with Versit")
        def physical_ctrl(code, key):
            assert run("""return !document.activeElement.dispatchEvent(new KeyboardEvent(
                'keydown',{code:'%s', key:'%s', ctrlKey:true,bubbles:true,cancelable:true}))""" % (code, key))
        physical_ctrl("KeyF", "а")
        wait("!!document.activeElement.closest('.cm-search')")
        physical_ctrl("KeyS", "ы")
        keys("\ue00c")
        wait("!document.querySelector('.cm-search')")
        wait("document.querySelector('.editor-save').disabled && !document.querySelector('.editor-heading').innerText.includes('•')")
        assert readme.read_bytes() == b"# Edited with Versit"
        assert git("ls-files", "--stage", "-z") == index_before_edit
        replace_editor("# Unsaved local buffer")
        readme.write_text("# Changed in another editor")
        run("document.querySelector('.editor-save').click()")
        wait("document.querySelector('.editor-conflict') !== null")
        assert readme.read_bytes() == b"# Changed in another editor"
        assert "Unsaved local buffer" in run("return document.querySelector('.editor-buffer .cm-content').innerText")
        run("Array.from(document.querySelectorAll('.file-editor button')).find(e=>e.textContent==='Compare with disk').click()")
        wait("document.querySelector('.editor-disk pre')?.innerText.includes('Changed in another editor')")
        run("Array.from(document.querySelectorAll('.editor-disk button')).find(e=>e.textContent==='Reload and replace buffer').click()")
        wait("document.querySelector('.editor-conflict') === null && document.querySelector('.editor-buffer .cm-content').innerText.includes('Changed in another editor')")
        run("document.querySelector('.editor-heading button').click()")
        wait("document.querySelector('.file-editor') === null")
        assert readme.read_bytes() == b"# Changed in another editor"

        print("Testing stash preview, apply and confirmed drop", flush=True)
        new_stash_file = root / "stash new file.txt"
        new_stash_file.write_text("explicit stash file")
        run("document.querySelector('.open-log').click()")
        wait("document.querySelector('.repository-panel:not([hidden]) .open-stash:enabled') !== null")
        run("document.querySelector('.repository-panel:not([hidden]) .open-stash').click()")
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
        wait("document.querySelectorAll('.stash-content .changes-file').length>=2")
        check_island_limits(".stash-content", [180, 240])
        check_five_rows(".stash-content aside", ".stash-entry")
        check_five_rows(".stash-content .changes-tree-scroll", ".changes-file")
        original = request("GET", session + "/window")
        run("document.querySelector('.stash-content .show-diff').click()")
        for _ in range(50):
            handles = request("GET", session + "/window/handles")
            if len(handles) == 2:
                break
            time.sleep(.05)
        if len(handles) == 2:
            request("POST", session + "/window", {"handle":next(h for h in handles if h != original)})
            wait("document.querySelectorAll('.diff-window .changes-file').length>=2")
            run("Array.from(document.querySelectorAll('.changes-file button')).find(el=>el.dataset.hint==='README.md').click()")
            wait("document.querySelector('.diff-window .source')?.innerText.includes('Changed in another editor')")
            run("Array.from(document.querySelectorAll('.changes-file button')).find(el=>el.dataset.hint==='stash new file.txt').click()")
            wait("document.querySelector('.diff-window .source')?.innerText.includes('explicit stash file')")
            run("document.querySelector('.quit').click()")
            request("POST", session + "/window", {"handle":original})
        else:
            run("window.__TAURI_INTERNALS__.invoke('floating_tabs').then(t=>window.floated=t)")
            wait("window.floated?.some(tab=>tab.kind==='diff')")
            run("window.__TAURI_INTERNALS__.invoke('dock_project',{projectId:window.floated[0].projectId})")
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
        wait("document.querySelector('.stash-entry') === null && !!document.querySelector('.repository-panel:not([hidden]) .open-branch:enabled')")
        assert git("stash", "list") == b""
        print("Testing confirmed stash Pop with the keyboard", flush=True)
        wait("document.querySelector('.stash-push:enabled') !== null")
        if not run("return document.querySelector('.stash-untracked').checked"):
            run("document.querySelector('.stash-untracked').click()")
        run("document.querySelector('.stash-push').click()")
        wait("document.querySelector('.stash-pop:enabled') !== null")
        pop_head = git("rev-parse", "HEAD")
        pop_oid = git("rev-parse", "refs/stash").decode().strip()
        run("document.querySelector('.stash-pop').focus()")
        keys("\ue007")
        wait("document.querySelector('.stash-pop-confirm:enabled') !== null")
        assert pop_oid in run("return document.querySelector('.stash-confirmation').innerText")
        assert not new_stash_file.exists()
        run("document.querySelector('.stash-pop-confirm').focus()")
        keys("\ue007")
        wait("!document.querySelector('.stash-entry,.stash-pop-confirm') && document.querySelector('.stash-push:enabled')")
        assert git("rev-parse","HEAD") == pop_head
        assert git("stash", "list") == b""
        assert readme.read_bytes() == b"# Changed in another editor"
        assert new_stash_file.read_bytes() == b"explicit stash file"
        assert git("ls-files", "--stage", "-z") == index_before_edit
        print("Testing Pop of the selected middle stash", flush=True)
        preserved_status = git("status", "--porcelain=v2", "-z")
        preserved_diff = git("diff", "--binary")
        preserved_index = git("ls-files", "--stage", "-z")
        # Save the existing fixture work before creating two distinct entries.
        # This lets the middle-entry check leave subsequent scenarios intact.
        git("stash", "push", "-u", "-m", "Desktop fixture work")
        baseline_oid = git("rev-parse", "refs/stash").decode().strip()
        middle_file, top_file = root / "middle-pop.txt", root / "top-pop.txt"
        middle_file.write_text("selected middle stash\n")
        git("stash", "push", "-u", "-m", "Apply this middle entry")
        middle_oid = git("rev-parse", "refs/stash").decode().strip()
        top_file.write_text("leave the newest stash intact\n")
        git("stash", "push", "-u", "-m", "Keep this newest entry")
        top_oid = git("rev-parse", "refs/stash").decode().strip()
        assert len({baseline_oid, middle_oid, top_oid}) == 3
        assert git("stash", "list", "--format=%H").splitlines() == [
            top_oid.encode(), middle_oid.encode(), baseline_oid.encode()]
        clean_index = git("ls-files", "--stage", "-z")
        run("document.querySelector('button[aria-label=\"Refresh stash\"]').focus()")
        keys("\ue007")
        wait("document.querySelectorAll('.stash-entry').length===3 && !document.querySelector('.stash-entry:disabled')")
        run("document.querySelectorAll('.stash-entry')[1].focus()")
        keys("\ue007")
        wait("document.querySelector('.stash-entry[aria-pressed=true]')?.innerText.includes('Apply this middle entry') && document.querySelector('.stash-pop:enabled') && document.querySelector('.stash-content .changes-file')?.innerText.includes('middle-pop.txt')")
        run("document.querySelector('.stash-pop').focus()")
        keys("\ue007")
        wait("document.querySelector('.stash-pop-confirm:enabled') !== null")
        confirmation = run("return document.querySelector('.stash-confirmation').innerText")
        assert middle_oid in confirmation and "stash@{1}" in confirmation
        assert run("""const button=document.querySelector('.stash-pop-confirm');
            return button.getBoundingClientRect().bottom<=button.closest('.stash-dialog').getBoundingClientRect().bottom""")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"], "stash-pop-middle.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("document.querySelector('.stash-pop-confirm').focus()")
        keys("\ue007")
        wait("document.querySelectorAll('.stash-entry').length===2 && !document.querySelector('.stash-pop-confirm') && !!document.querySelector('.stash-apply:enabled')")
        assert git("stash", "list", "--format=%H").splitlines() == [
            top_oid.encode(), baseline_oid.encode()]
        assert git("rev-parse", "refs/stash").decode().strip() == top_oid
        assert git("rev-parse", "HEAD") == pop_head
        assert git("ls-files", "--stage", "-z") == clean_index
        assert middle_file.read_bytes() == b"selected middle stash\n"
        assert not top_file.exists() and not new_stash_file.exists()
        assert readme.read_bytes() == b"# Orbit"
        # Restore the pre-scenario fixture using the independently checked OIDs.
        middle_file.unlink()
        git("stash", "apply", top_oid)
        assert top_file.read_bytes() == b"leave the newest stash intact\n"
        git("stash", "drop", "stash@{0}")
        top_file.unlink()
        git("stash", "apply", baseline_oid)
        git("stash", "drop", "stash@{0}")
        assert git("stash", "list") == b""
        assert git("status", "--porcelain=v2", "-z") == preserved_status
        assert git("diff", "--binary") == preserved_diff
        assert git("ls-files", "--stage", "-z") == preserved_index
        assert readme.read_bytes() == b"# Changed in another editor"
        assert new_stash_file.read_bytes() == b"explicit stash file"
        run("document.querySelector('.repository-panel:not([hidden]) .open-branch[aria-label=Branches]').click()")
        wait("document.querySelector('.stash-message') === null")
        run("document.querySelector('.branch-picker').click()")
        wait("document.querySelector('.stop-tracking:enabled') !== null")
        run("document.querySelector('.stop-tracking').click()")
        wait("document.querySelector('.stopped-repository') !== null")
        wait("document.querySelector('.branch-menu-search button:enabled') !== null")
        run("document.querySelector('button[aria-label=\"Close branch menu\"]').click()")
        wait("!document.querySelector('.branch-menu')")
        close_project()
        wait("document.querySelector('.navigation-screen .navigation-actions') !== null")
        for label in ("Light", "Dark"):
            set_theme(label)
            wait(f"document.documentElement.dataset.theme === '{label.lower()}'")
            check_header_dividers()
            check_window_corners()
            for i in (3,2,1):
                hover_action(f".navigation-actions button:nth-child({i})")
                assert run("""const b=document.querySelector('.navigation-actions button:hover');
                    return getComputedStyle(b).borderRadius==='10px' &&
                        getComputedStyle(b).backgroundColor===window.activeFill"""), (label,i)
            assert run("""const style=getComputedStyle(document.querySelector('.navigation-screen'));
                return style.backgroundImage==='none' && style.overflowY==='auto' &&
                    style.backgroundColor!=='rgba(0, 0, 0, 0)' && style.borderTopWidth==='1px'"""), label
            if os.environ.get("VERSIT_SCREENSHOTS"):
                time.sleep(.25)
                name="navigation-screen.png" if label=="Dark" else "navigation-screen-light.png"
                Path(os.environ["VERSIT_SCREENSHOTS"], name).write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        run("Array.from(document.querySelectorAll('.navigation-recent-entry button')).find(el=>el.dataset.hint?.endsWith('/orbit')).click()")
        wait("document.querySelectorAll('.root-group').length === 1")
        assert run("return !document.querySelector('.trust-dialog')")
        run("document.querySelector('.branch-picker').click()")
        wait("!!document.querySelector('.known-repositories .list-chevron[aria-expanded=false]')")
        run("document.querySelector('.known-repositories .list-chevron').click()")
        wait("document.querySelector('.known-repositories .start-tracking:enabled') !== null")
        run("document.querySelector('.known-repositories .start-tracking').click()")
        wait("!document.querySelector('.known-repositories .start-tracking') && document.querySelectorAll('.project-tab[data-tab-id^=repo-]').length === 2")
        wait("document.querySelector('.branch-menu-search button:enabled') !== null")
        run("document.querySelector('button[aria-label=\"Close branch menu\"]').click()")
        wait("!document.querySelector('.branch-menu')")
        close_project()
        wait("document.querySelector('.navigation-screen .navigation-revoke') !== null")
        run("document.querySelector('.navigation-screen .navigation-revoke').click()")
        wait("!document.querySelector('.navigation-screen .navigation-revoke')")
        run("Array.from(document.querySelectorAll('.navigation-recent-entry button')).find(el=>el.dataset.hint?.endsWith('/orbit')).click()")
        wait("document.querySelector('.trust-dialog[open]') !== null")
        run("Array.from(document.querySelectorAll('.trust-dialog button')).find(el=>el.textContent==='Cancel').click()")
        wait("document.querySelector('.welcome') !== null && !document.querySelector('dialog')")
        request("POST", session + "/refresh", {})
        wait("document.documentElement.dataset.theme==='dark'")
        open_settings()
        wait("document.querySelector('input[aria-label=Dark]')?.checked")
        close_settings()
        assert run("return !document.querySelector('footer')")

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

        def restart_project(path, tool):
            nonlocal session
            request("DELETE", session)
            session = None
            caps["alwaysMatch"]["webkitgtk:browserOptions"]["args"] = [str(path)]
            result = request("POST", "/session", {"capabilities": caps}, timeout=90)
            session = "/session/" + result["sessionId"]
            wait("document.querySelector('dialog[open] .primary') !== null")
            run("document.querySelector('dialog .primary').click()")
            wait("document.querySelector('.project-tab[data-kind=log] .activate-tab') !== null")
            run("document.querySelector('.project-tab[data-kind=log] .activate-tab').click()")
            wait(f"document.querySelector('.repository-panel:not([hidden]) .open-{tool}:enabled') !== null")
            run(f"document.querySelector('.repository-panel:not([hidden]) .open-{tool}').click()")

        restart_project(other, "merge")
        wait("document.querySelector('.integration-branches[aria-label=\"Merge from\"] [data-ref=\"refs/heads/incoming\"]') !== null")
        run("document.querySelector('.integration-branches[aria-label=\"Merge from\"] [data-ref=\"refs/heads/incoming\"]').click()")
        wait("document.querySelector('.merge-preview:enabled') !== null")
        run("document.querySelector('.merge-preview').click()")
        wait("document.querySelector('.merge-start:enabled') !== null")
        assert incoming.decode() in run("return document.querySelector('.merge-preview-details').innerText")
        merge_main = request("GET", session + "/window")
        def enter_resolver(main):
            # WebKit can enumerate a new handle before it accepts a switch.
            # Retry only window selection, never the action that opened it.
            deadline = time.monotonic() + 5
            handles = []
            while (remaining := deadline - time.monotonic()) > 0:
                handles = request("GET", session + "/window/handles", timeout=remaining)
                assert main in handles and len(handles) <= 2, handles
                if len(handles) == 2:
                    child = next(handle for handle in handles if handle != main)
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    try:
                        request("POST", session + "/window", {"handle": child}, timeout=remaining)
                    except RuntimeError as error:
                        if json.loads(str(error))["value"]["error"] != "no such window":
                            raise
                    else:
                        wait("!!document.querySelector('.conflict-sidebar')")
                        return child
                time.sleep(min(.05, max(0, deadline - time.monotonic())))
            raise AssertionError(("Cannot switch to the conflict window", handles))

        def close_resolver(main):
            wait("!!document.querySelector('button[aria-label=\"Close resolver\"]:enabled')")
            child = request("GET", session + "/window")
            run("document.querySelector('button[aria-label=\"Close resolver\"]').click()")
            for _ in range(100):
                if child not in request("GET", session + "/window/handles"):
                    break
                time.sleep(.05)
            assert child not in request("GET", session + "/window/handles")
            request("POST", session + "/window", {"handle": main})

        run("document.querySelector('.merge-start').click()")
        wait("document.querySelector('.merge-resolve:enabled') !== null")
        assert other_git("rev-parse", "MERGE_HEAD").strip() == incoming
        assert not run("return !!document.querySelector('.merge-continue')")
        run("document.querySelector('.merge-abort').click()")
        wait("document.querySelector('.merge-confirm') !== null")
        warning = run("return document.querySelector('.merge-dialog [role=alertdialog]').innerText")
        assert "may be lost" in warning and "nested.txt" in warning
        run("document.querySelector('.merge-dialog [role=alertdialog] button').click()")
        wait("!document.querySelector('.merge-confirm')")
        run("document.querySelector('.merge-resolve').click()")
        enter_resolver(merge_main)
        wait("document.querySelector('.accept-theirs:enabled') && document.querySelector('.editor-buffer .cm-content')")
        assert run("""const result=document.querySelector('.conflict-result'), left=document.querySelector('.conflict-source-ours'), right=document.querySelector('.conflict-source-theirs');
            return result && left && right && left.getBoundingClientRect().right<=result.getBoundingClientRect().left &&
                result.getBoundingClientRect().right<=right.getBoundingClientRect().left &&
                left.querySelector('.cm-content').getAttribute('contenteditable')==='false' &&
                right.querySelector('.cm-content').getAttribute('contenteditable')==='false' &&
                result.querySelector('.cm-content').getAttribute('contenteditable')==='true'""")
        run("document.querySelector('.accept-theirs').focus()")
        keys("\ue007")
        wait("document.querySelector('.editor-save:enabled') !== null")
        assert run("return document.querySelector('.stage-conflict').disabled")
        # Closing a dirty resolver preserves its buffer until Save or Discard.
        run("document.querySelector('button[aria-label=\"Close resolver\"]').click()")
        wait("!!document.querySelector('.editor-discard[open]')")
        assert run("return document.activeElement.matches('.discard-edits') && document.querySelector('.editor-discard').innerText.includes('Save')")
        keys("\ue00c")
        wait("!document.querySelector('.editor-discard') && !!document.querySelector('.editor-buffer')")
        run("document.querySelector('.editor-save').click()")
        wait("document.querySelector('.stage-conflict:enabled') !== null")
        assert result_file.read_bytes() == b"incoming line\n"
        assert other_git("ls-files", "-u")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"], "conflict-resolver.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
        close_resolver(merge_main)
        restart_project(other, "merge")
        merge_main = request("GET", session + "/window")
        wait("document.querySelector('.merge-resolve:enabled') !== null")
        run("document.querySelector('.merge-resolve').click()")
        enter_resolver(merge_main)
        wait("document.querySelector('.stage-conflict:enabled') !== null")
        assert "incoming line" in run("return document.querySelector('.editor-buffer .cm-content').innerText")
        run("document.querySelector('.stage-conflict').click()")
        wait("!document.querySelector('.editor-buffer') && !!document.querySelector('.conflict-operation-actions')")
        close_resolver(merge_main)
        wait("document.querySelector('.merge-continue:enabled') !== null")
        assert not other_git("ls-files", "-u")
        assert other_git("show", ":nested.txt") == b"incoming line\n"
        assert other_git("rev-parse","HEAD").strip() == original
        run("document.querySelector('.merge-continue').click()")
        wait("document.querySelector('.merge-confirm:enabled') !== null")
        run("document.querySelector('.merge-confirm').click()")
        wait("document.querySelector('.integration-branches[aria-label=\"Merge from\"] [data-ref=\"refs/heads/incoming\"]') !== null")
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
        run("document.querySelector('.integration-toolbar [aria-label=\"Refresh branches\"]').click()")
        wait("document.querySelector('.repository-panel:not([hidden]) .open-merge')?.dataset.operation==='unmerged' && !!document.querySelector('.merge-resolve')")
        assert not run("return !!document.querySelector('.merge-continue,.merge-abort')")
        assert other_git("rev-parse","refs/stash") == stash_hash
        enter_resolver(merge_main)
        wait("!!document.querySelector('.accept-theirs')")
        assert not run("return [...document.querySelectorAll('.conflict-operation-actions button')].some(button=>/Continue|Abort|Skip/.test(button.textContent))")
        close_resolver(merge_main)

        print("Testing Sync with two worktrees and a local bare remote", flush=True)
        bare = Path(profile) / "shared remote.git"
        first, second = Path(profile) / "publisher", Path(profile) / "peer"

        def local(repo, *args):
            return subprocess.check_output(["git", *args], cwd=repo, env=git_env)

        from replay_smoke import check_replay, check_rebase_conflict
        check_replay(run, wait, keys, control_key, local, profile, restart_project,
                     lambda: request("GET", session + "/screenshot"))

        check_rebase_conflict(run, wait, local, profile, restart_project,
                              lambda: request("GET", session + "/window"),
                              enter_resolver, close_resolver,
                              lambda: request("GET", session + "/screenshot"),
                              lambda handle: request("POST", session + "/window", {"handle": handle}))

        local(profile, "init", "-q", "--bare", "-b", "main", str(bare))
        local(profile, "init", "-q", "-b", "main", str(first))
        local(first, "config", "user.name", "Test")
        local(first, "config", "user.email", "test@example.invalid")
        local(first, "config", "commit.gpgsign", "false")
        (first / "notes").write_text("first\n")
        local(first, "add", "notes")
        local(first, "commit", "-qm", "publish via Versit")
        restart_project(first, "pull")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .manage-remotes:enabled') !== null")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .manage-remotes').click()")
        wait("document.querySelector('.sync-remotes .sync-name:enabled') && document.querySelector('.sync-remotes .sync-url:enabled')")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) details').open=true;document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-name').focus()")
        wait("document.activeElement?.matches('.sync-remotes .sync-name')")
        keys("origin")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-url').focus()")
        wait("document.activeElement?.matches('.sync-remotes .sync-url')")
        keys(str(bare))
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-add:enabled') !== null")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-add').click()")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-remote')?.value==='origin' && !document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-progress')")

        def open_sync(mode):
            if mode != "remotes":
                wait("document.querySelector('.repository-panel:not([hidden]) .open-branch[aria-label=Branches]:enabled') !== null")
                run("document.querySelector('.repository-panel:not([hidden]) .open-branch[aria-label=Branches]').click()")
                wait("document.querySelector('.git-log') !== null")
            button = "pull" if mode == "remotes" else mode
            wait(f"document.querySelector('.repository-panel:not([hidden]) .open-{button}:enabled') !== null")
            run(f"document.querySelector('.repository-panel:not([hidden]) .open-{button}').click()")
            if mode == "remotes":
                wait("document.querySelector('.sync-pull-tile:not([hidden],[hidden] *) .manage-remotes:enabled') !== null")
                run("document.querySelector('.sync-pull-tile:not([hidden],[hidden] *) .manage-remotes').click()")
            surface = ".sync-remotes" if mode == "remotes" else f".repository-panel:not([hidden]) .sync-{mode}-tile:not([hidden])"
            wait(f"document.querySelector('{surface} .sync-remote option[value=origin]') !== null")
            run(f"const el=document.querySelector('{surface} .sync-remote');el.value='origin';el.dispatchEvent(new Event('change',{{bubbles:true}}))")

        open_sync("push")
        assert run("""const d=document.querySelector('.repository-panel:not([hidden]) .sync-push-tile:not([hidden])');
            return getComputedStyle(d.querySelector('h2')).outlineStyle==='none' &&
                d.querySelector('.sync-branch').getAttribute('aria-label')==='Upstream' &&
                d.querySelector('.sync-source').value==='main'""")
        check_local_panel("push")
        # Changing tools preserves the transfer form and leaves the rail usable.
        run("document.querySelector('.repository-panel:not([hidden]) .open-branch:enabled').focus()")
        keys("\ue007")
        wait("!!document.querySelector('.repository-panel:not([hidden]) .git-log') && !document.querySelector('.repository-panel:not([hidden]) .sync-dialog:not([hidden])')")
        run("document.querySelector('.repository-panel:not([hidden]) .open-push').focus()")
        keys("\ue007")
        wait("document.querySelector('.repository-panel:not([hidden]) .sync-push-tile:not([hidden]) .sync-preview:enabled') !== null")

        def publish():
            run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-preview').click()")
            wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push:enabled') !== null")
            wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .outgoing-row') && document.querySelector('.sync-dialog:not([hidden],[hidden] *) .outgoing-tree .changes-file')")
            if os.environ.get("VERSIT_SCREENSHOTS"):
                Path(os.environ["VERSIT_SCREENSHOTS"],"push.png").write_bytes(base64.b64decode(request("GET",session+"/screenshot")))
            preview = run("return document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push-preview').innerText")
            assert str(bare) in preview and "refs/heads/main" in preview
            head = local(first, "rev-parse", "HEAD")
            assert head.decode().strip() in preview
            run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push').click()")
            wait("document.querySelector('.repository-panel:not([hidden]) .sync-dialog:not([hidden]) .sync-refresh:enabled') && !document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push') && document.querySelector('body > .error-stack .operation-notice[data-kind=result]')")
            assert local(bare, "rev-parse", "refs/heads/main") == head

        publish()
        local(profile, "clone", "-q", "--no-local", str(bare), str(second))
        (second / "notes").write_text("incoming\n")
        local(second, "commit", "-qam", "peer update")
        local(second, "push", "-q", "origin", "main")
        peer = local(second, "rev-parse", "HEAD")
        (first / "notes").write_text("ours\n")
        local(first, "commit", "-qam", "diverge")
        ours = local(first, "rev-parse", "HEAD")
        wait("document.querySelector('.repository-panel:not([hidden]) .sync-push-tile:not([hidden]) .sync-refresh:enabled') !== null")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-refresh').click()")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *)')?.innerText.includes('"+ours.decode().strip()[:10]+"') && !!document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-preview:enabled')")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-preview').click()")
        wait("document.querySelector('body > .error-stack [role=alert]')?.innerText.includes('Fetch')")
        assert not run("return !!document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push')")
        assert local(bare, "rev-parse", "main") == peer
        open_local_branches()
        wait("document.querySelector('.repository-panel:not([hidden]) .open-fetch:enabled') !== null")
        run("document.querySelector('.repository-panel:not([hidden]) .open-fetch').focus()")
        keys("\ue007")
        wait("document.querySelector('.operation-notice')?.innerText.includes('Fetch completed')")
        wait("!document.querySelector('.operation-notice').getAnimations().length")
        assert run("""const notices=document.querySelectorAll('.operation-notice'), card=notices[0], b=card.getBoundingClientRect();
            const bottom=document.querySelector('.tabs-bar').getBoundingClientRect().top;
            return notices.length===1 && card.querySelector('.notice-countdown-progress').getAnimations().length===1 && b.right<=innerWidth && innerWidth-b.right<16 && b.bottom<=bottom && bottom-b.bottom<16 &&
                getComputedStyle(card).backdropFilter==='none' && getComputedStyle(card.parentElement.parentElement).position==='fixed'""")
        wait("parseFloat(getComputedStyle(document.querySelector('.notice-countdown-progress')).strokeDashoffset)>0.25")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"],"operation-notice.png").write_bytes(base64.b64decode(request("GET",session+"/screenshot")))
        run("document.querySelector('.operation-notice .dismiss-notice').click()")
        wait("!document.querySelector('.operation-notice')")
        run("document.querySelector('.repository-panel:not([hidden]) .open-push').click()")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-remote option[value=origin]') !== null")
        run("const el=document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-remote');el.value='origin';el.dispatchEvent(new Event('change',{bubbles:true}))")
        wait("document.querySelector('.repository-panel:not([hidden]) .sync-push-tile:not([hidden]) .sync-preview:enabled') !== null")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-force').click()")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-preview').click()")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push:enabled') !== null")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push').click()")
        wait("document.querySelector('.force-confirm[open]') !== null")
        assert str(bare) in run("return document.querySelector('.force-confirm').innerText")
        keys("\ue00c")
        wait("!document.querySelector('.force-confirm[open]')")
        assert run("return !!document.querySelector('.repository-panel:not([hidden]) .sync-push-tile:not([hidden])')")
        assert local(bare, "rev-parse", "main") == peer
        assert local(first, "rev-parse", "HEAD") == ours
        open_sync("remotes")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-upstream option[value=\"refs/remotes/origin/main\"]') && !!document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-track:enabled')")
        run("const el=document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-upstream');el.value='refs/remotes/origin/main';el.dispatchEvent(new Event('change',{bubbles:true}))")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-track').click()")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-track:enabled') && document.querySelector('body > .error-stack .operation-notice')?.innerText.includes('Remotes completed')")
        assert local(first, "rev-parse", "@{upstream}") == peer
        open_sync("pull")
        wait("document.querySelector('.repository-panel:not([hidden]) .sync-pull-tile:not([hidden]) .outgoing-tree .changes-file') !== null")
        check_island_limits(".repository-panel:not([hidden]) .sync-pull-tile:not([hidden]) .transfer-layout", [300, 240])
        check_five_rows(".repository-panel:not([hidden]) .sync-pull-tile:not([hidden]) .outgoing-list", ".outgoing-row")
        check_five_rows(".repository-panel:not([hidden]) .sync-pull-tile:not([hidden]) .changes-tree-scroll", ".changes-file")
        assert run("""const d=document.querySelector('.repository-panel:not([hidden]) .sync-pull-tile:not([hidden])');
            return getComputedStyle(d.querySelector('h2')).outlineStyle==='none' &&
                d.innerText.includes('peer update') && d.innerText.includes('1 ahead') && d.innerText.includes('1 behind') &&
                d.querySelector('.sync-pull').disabled""")
        if os.environ.get("VERSIT_SCREENSHOTS"):
            Path(os.environ["VERSIT_SCREENSHOTS"],"pull.png").write_bytes(base64.b64decode(request("GET",session+"/screenshot")))

        def pull(strategy):
            run(f"const el=document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-strategy');el.value='{strategy}';el.dispatchEvent(new Event('change',{{bubbles:true}}))")
            wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-pull:enabled') !== null")
            run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-pull').click()")

        pull("ffOnly")
        wait("document.querySelector('.repository-panel:not([hidden]) .sync-dialog:not([hidden]) .sync-refresh:enabled') && document.querySelector('body > .error-stack [role=alert]')")
        assert local(first, "rev-parse", "HEAD") == ours
        sync_main = request("GET", session + "/window")
        pull("merge")
        wait("document.querySelector('.repository-panel:not([hidden]) .sync-dialog:not([hidden]) .sync-refresh:enabled') && document.querySelector('.repository-panel:not([hidden]) .open-merge')?.dataset.operation==='merge'")
        open_local_branches()
        wait("document.querySelector('.repository-panel:not([hidden]) .open-merge:enabled') !== null")
        run("document.querySelector('.repository-panel:not([hidden]) .open-merge').click()")
        wait("document.querySelector('.merge-resolve:enabled') !== null")
        run("document.querySelector('.merge-resolve').click()")
        enter_resolver(sync_main)
        wait("document.querySelector('.accept-theirs:enabled') && document.querySelector('.editor-buffer .cm-content')")
        run("document.querySelector('.accept-theirs').click()")
        wait("document.querySelector('.editor-save:enabled') !== null")
        run("document.querySelector('.editor-save').click()")
        wait("document.querySelector('.stage-conflict:enabled') !== null")
        run("document.querySelector('.stage-conflict').click()")
        wait("!document.querySelector('.editor-buffer') && !!document.querySelector('.conflict-operation-actions')")
        close_resolver(sync_main)
        wait("document.querySelector('.merge-continue:enabled') !== null")
        run("document.querySelector('.merge-continue').click()")
        # A late refresh after staging invalidates the first confirmation.
        # Reopen the preview only, never repeat the merge write.
        time.sleep(.25)
        if run("return !!document.querySelector('.merge-continue:enabled')"):
            run("document.querySelector('.merge-continue').click()")
        wait("document.querySelector('.merge-confirm:enabled') !== null")
        run("document.querySelector('.merge-confirm').click()")
        wait("document.querySelector('.integration-branches[aria-label=\"Merge from\"]') !== null")
        assert local(first,"show","-s","--format=%P","HEAD").split()==[ours.strip(),peer.strip()]
        run("document.querySelector('.repository-panel:not([hidden]) .open-branch[aria-label=Branches]').click()")
        wait("document.querySelector('.repository-panel:not([hidden]) .open-push:enabled') !== null")
        run("document.querySelector('.repository-panel:not([hidden]) .open-push').click()")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-preview:enabled') !== null")
        publish()
        assert local(bare,"show","main:notes")==b"incoming\n"
        open_local_branches()
        local(second, "pull", "-q", "--ff-only", "origin", "main")
        (second / "peer-only").write_text("remote addition\n")
        local(second, "add", "peer-only")
        local(second, "commit", "-qm", "update without tile")
        local(second, "push", "-q", "origin", "main")
        updated = local(second, "rev-parse", "HEAD")
        (first / "staged-local").write_text("prepared\n")
        local(first, "add", "staged-local")
        (first / "staged-local").write_text("prepared plus working edit\n")
        (first / "untracked-local").write_text("new local file\n")
        staged = local(first, "show", ":staged-local")
        wait("document.querySelector('.repository-panel:not([hidden]) .open-update:enabled') !== null")
        run("document.querySelector('.repository-panel:not([hidden]) .open-update').focus()")
        keys("\ue007")
        wait("document.querySelector('.operation-notice')?.innerText.includes('Update completed')")
        assert not run("return !!document.querySelector('.repository-panel:not([hidden]) .sync-dialog:not([hidden])')")
        assert local(first, "rev-parse", "HEAD") == updated
        assert local(first, "show", ":staged-local") == staged
        assert (first / "staged-local").read_text() == "prepared plus working edit\n"
        assert (first / "untracked-local").read_text() == "new local file\n"
        assert (first / "peer-only").read_text() == "remote addition\n"
        print("Testing local Commit and Push with unrelated staged changes", flush=True)
        run("document.querySelector('.repository-panel:not([hidden]) .open-branch').focus()")
        keys("\ue007")
        wait("document.querySelector('.log-branches .branch-filter') !== null")
        assert run("return !!document.querySelector('.log-branches .branch-dropdown') && !document.querySelector('.repository-branches-menu')")
        run("document.querySelector('.header-changes').click()")
        wait("document.querySelector('.tab-body > .changes-panel .real-commit textarea:enabled') !== null")
        run("document.querySelector('.tab-body > .changes-panel .real-commit textarea').focus()")
        keys("Global draft for later")
        run("document.querySelector('.project-tab[data-kind=log] .activate-tab').click()")
        wait("document.querySelector('.repository-panel:not([hidden]) .open-commit:enabled') !== null")
        run("document.querySelector('.repository-panel:not([hidden]) .open-commit').focus()")
        keys("\ue007")
        wait("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .real-commit textarea:enabled') !== null")
        run("Array.from(document.querySelectorAll('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .group button')).find(el=>el.innerText.includes('Untracked Files')).click()")
        run("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) input[aria-label=\"Include untracked-local\"]').click()")
        run("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .real-commit textarea').focus()")
        keys("Publish selected file")
        open_local_branches()
        wait("!document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden])')")
        run("document.querySelector('.header-changes').click()")
        wait("document.querySelector('.tab-body > .changes-panel textarea')?.value==='Global draft for later'")
        run("document.querySelector('.project-tab[data-kind=log] .activate-tab').click()")
        wait("document.querySelector('.repository-panel:not([hidden]) .open-commit:enabled') !== null")
        run("document.querySelector('.repository-panel:not([hidden]) .open-commit').click()")
        wait("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .commit-and-push:enabled') !== null")
        assert run("return document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .real-commit textarea').value") == "Publish selected file"
        run("document.querySelector('.repository-panel:not([hidden]) .local-commit-panel:not([hidden]) .commit-and-push').click()")
        wait("document.querySelector('.commit-confirm[open]')?.innerText.includes('refs/heads/main')")
        run("document.querySelector('.commit-confirm .primary').click()")
        wait("document.querySelector('body > .error-stack .commit-success') !== null")
        assert local(first, "rev-parse", "HEAD") == local(bare, "rev-parse", "main")
        assert any(b"Global draft for later" in path.read_bytes() for path in Path(profile).glob("*/drafts-v1/*") if path.is_file())
        assert local(bare, "show", "main:untracked-local") == b"new local file\n"
        assert local(first, "show", ":staged-local") == staged
        assert (first / "staged-local").read_text() == "prepared plus working edit\n"

        print("Testing global Fetch target selection and independent failures", flush=True)
        batch_root = Path(profile) / "batch-project"
        local(profile, "clone", "-q", str(bare), str(batch_root))
        children = batch_root / "vendor"
        children.mkdir()
        bad, good = children / "a-failed", children / "b-good"
        for child in (bad, good):
            local(profile, "clone", "-q", str(bare), str(child))
            local(child, "config", "user.name", "Test")
            local(child, "config", "user.email", "test@example.invalid")
            local(child, "config", "commit.gpgsign", "false")
            (child / "notes").write_text(child.name + " edits\n")
        # Valid local transport syntax keeps the target configurable. Its
        # missing destination fails at execution without involving the network.
        local(bad, "remote", "set-url", "origin", str(Path(profile) / "missing-remote.git"))
        local(batch_root, "config", "user.name", "Test")
        local(batch_root, "config", "user.email", "test@example.invalid")
        (batch_root / ".git/info/exclude").write_text("vendor/\n")
        # A non-current branch with its own tracking ref exercises the
        # offline comparison and shared file tree without changing main.
        local(batch_root, "switch", "-qc", "feature/cache-policy", "--track", "origin/main")
        (batch_root / "src").mkdir()
        (batch_root / "src/cache.rs").write_text("pub const CAPACITY: usize = 64;\n")
        local(batch_root, "add", "src/cache.rs")
        local(batch_root, "commit", "-qm", "Configure cache capacity")
        (batch_root / "src/cache.rs").write_text("pub const CAPACITY: usize = 128;\n")
        (batch_root / "src/expiry.rs").write_text("pub const TTL: u64 = 300;\n")
        local(batch_root, "add", "src")
        local(batch_root, "commit", "-qm", "Add cache expiry")
        local(batch_root, "switch", "-q", "main")
        (second / "batch-incoming").write_text("only fetched\n")
        local(second, "pull", "-q", "--ff-only", "origin", "main")
        local(second, "add", "batch-incoming")
        local(second, "commit", "-qm", "incoming batch fetch")
        local(second, "push", "-q", "origin", "main")
        incoming = local(second, "rev-parse", "HEAD")
        unchanged = {
            path: (local(path, "rev-parse", "HEAD"), local(path, "ls-files", "--stage", "-z"),
                   local(path, "status", "--porcelain=v2", "-z"))
            for path in (batch_root, bad, good)
        }
        root_tracking = local(batch_root, "rev-parse", "refs/remotes/origin/main")
        request("DELETE", session)
        session = None
        caps["alwaysMatch"]["webkitgtk:browserOptions"]["args"] = [str(batch_root)]
        result = request("POST", "/session", {"capabilities": caps}, timeout=90)
        session = "/session/" + result["sessionId"]
        wait("document.querySelector('.trust-dialog .primary') !== null")
        run("document.querySelector('.trust-dialog .primary').click()")
        wait("document.querySelector('.open-synchronization:enabled') !== null")
        print("Testing grouped repository visibility", flush=True)
        for label in ("Light", "Dark"):
            set_theme(label)
            run("document.querySelector('.branch-picker').click()")
            wait("document.querySelectorAll('.repository-tracking-row .stop-tracking:enabled').length===2")
            assert run("return !document.querySelector('.repository-tracking-row input[type=checkbox],.repository-selection-tools')")
            if label == "Light":
                run("document.querySelector('.stop-tracking').closest('.repository-tracking-row').querySelector('.branch-menu-root').focus()")
                control_key("a")
            else:
                for index in (0, 1):
                    run(f"document.querySelectorAll('.stop-tracking')[{index}].closest('.repository-tracking-row').querySelector('.branch-menu-root').focus()")
                    control_key(" ")
            wait("document.querySelectorAll('.repository-tracking-row[data-selected=true]').length===2")
            assert run("""const rows = document.querySelectorAll('.repository-tracking-row[data-selected=true]');
                const accent = getComputedStyle(document.querySelector('.tracked-heading')).color;
                return rows[0].getBoundingClientRect().bottom===rows[1].getBoundingClientRect().top &&
                    getComputedStyle(rows[0]).borderBottomRightRadius==='0px' &&
                    getComputedStyle(rows[1]).borderTopLeftRadius==='0px' &&
                    [...rows].every(row => getComputedStyle(row).backgroundColor === accent &&
                    getComputedStyle(row.querySelector('.branch-menu-root')).color !== accent) &&
                    !document.querySelector('.repository-tracking-row[data-selected=true] .tracking-root-slot')""")
            if os.environ.get("VERSIT_SCREENSHOTS"):
                Path(os.environ["VERSIT_SCREENSHOTS"], f"repos-selected-{label.lower()}.png").write_bytes(base64.b64decode(request("GET", session + "/screenshot")))
            run("document.querySelector('.stop-tracking').focus()")
            keys("\ue007")
            wait("document.querySelectorAll('.stopped-repository .start-tracking:enabled').length===2 && document.querySelectorAll('.root-group').length===1")
            run("document.querySelectorAll('.start-tracking')[1].focus()")
            keys("\ue007")
            wait("document.querySelectorAll('.stop-tracking:enabled').length===2 && document.querySelectorAll('.project-tab[data-kind=log]').length===3")
            run("document.querySelector('.branch-menu-search button').click(); document.querySelector('.header-changes').click()")
            wait("!document.querySelector('.branch-menu')")
        for path, state in unchanged.items():
            assert local(path, "rev-parse", "HEAD") == state[0]
            assert local(path, "ls-files", "--stage", "-z") == state[1]
            assert local(path, "status", "--porcelain=v2", "-z") == state[2]
        for label, theme in (("Light", "light"), ("Dark", "dark")):
            set_theme(label)
            wait(f"document.documentElement.dataset.theme === '{theme}'")
            run("document.querySelector('.open-synchronization').focus()")
            keys("\ue007")
            wait("document.querySelector('.global-sync:not([hidden]) .batch-row') !== null")
            assert run("return Array.from(document.querySelectorAll('.batch-row')).length") == 3
            wait("document.querySelector('.batch-main .sync-source:enabled') !== null")
            select("Local branch", "feature/cache-policy")
            wait("document.querySelectorAll('.transfer-left .outgoing-row').length===2 && document.querySelectorAll('.batch-main .changes-file').length===2")
            assert run("""const view=document.querySelector('.global-sync');
                return view.querySelector('.sync-branch').value==='main' &&
                    view.querySelector('.batch-row .repository-branch-icon + .ref-badge').innerText==='feature/cache-policy' &&
                    !view.querySelector('.batch-row input:checked') && view.innerText.includes('2 ahead')""")
            run("document.querySelector('.transfer-left .outgoing-row').focus()")
            keys("\ue015")
            wait("document.querySelectorAll('.batch-main .changes-file').length===1 && document.activeElement.innerText.includes('Configure cache capacity')")
            keys("\ue013")
            wait("document.querySelectorAll('.batch-main .changes-file').length===2")
            run("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,shiftKey:true}))")
            wait("document.querySelectorAll('.transfer-left .outgoing-row[aria-pressed=true]').length===2")
            assert run("""const [first,second]=document.querySelectorAll('.transfer-left .outgoing-row');
                const a=getComputedStyle(first), b=getComputedStyle(second);
                return a.borderTopLeftRadius==='10px' && a.borderBottomLeftRadius==='0px' &&
                    b.borderTopLeftRadius==='0px' && b.borderBottomLeftRadius==='10px' &&
                    first.getBoundingClientRect().bottom===second.getBoundingClientRect().top""")
            run("document.querySelector('.transfer-left .outgoing-row').click();document.activeElement.blur()")
            wait("document.querySelectorAll('.batch-main .changes-file').length===2")
            assert run("""const rect = s => document.querySelector('.global-sync '+s).getBoundingClientRect();
                const left=rect('.transfer-left'), top=rect('.transfer-target'), bottom=rect('.outgoing-tree');
                return left.right < top.left && top.bottom < bottom.top && bottom.height > top.height &&
                    Math.abs(top.left - bottom.left) < 1 && Math.abs(top.right - bottom.right) < 1""")
            if os.environ.get("VERSIT_SCREENSHOTS"):
                Path(os.environ["VERSIT_SCREENSHOTS"],"sync-"+theme+".png").write_bytes(base64.b64decode(request("GET",session+"/screenshot")))
            # The tile must fit both palettes without horizontal overflow.
            assert run("const d=document.querySelector('.global-sync');return d.scrollWidth<=d.clientWidth+1")
            if theme == "light":
                run("document.querySelector('.header-changes').focus()")
                keys("\ue007")
                wait("!document.querySelector('.global-sync:not([hidden])')")
        wait("document.querySelector('.batch-fetch:enabled') !== null")
        run("document.querySelector('.batch-fetch').focus()")
        keys("\ue007")
        wait("document.querySelector('.batch-fetch[aria-pressed=true]') !== null")
        # Assign execution only to the two children, then preview the root.
        run("for(const row of document.querySelectorAll('.batch-row')){const box=row.querySelector('input[type=checkbox]');const wanted=row.innerText.includes('a-failed')||row.innerText.includes('b-good');if(box.checked!==wanted)box.click()}")
        run("Array.from(document.querySelectorAll('.batch-row')).find(row=>!row.innerText.includes('a-failed')&&!row.innerText.includes('b-good')).querySelector('button').focus()")
        keys("\ue007")
        assert run("return Array.from(document.querySelectorAll('.batch-row input[type=checkbox]')).filter(box=>box.checked).length") == 2
        run("document.querySelector('.batch-run').focus()")
        keys("\ue007")
        wait("document.querySelector('.batch-confirm:enabled') !== null")
        run("window.reviewRow=document.querySelector('.batch-main article');document.querySelector('.header-changes').focus()")
        keys("\ue007")
        wait("!!document.querySelector('.global-sync[hidden]')")
        run("document.querySelector('.open-synchronization').focus()")
        keys("\ue007")
        wait("document.querySelector('.global-sync:not([hidden]) .batch-run:enabled') !== null")
        assert run("return window.reviewRow && document.querySelector('.batch-main article')===window.reviewRow && !document.querySelector('.batch-confirm')")
        assert local(good, "rev-parse", "refs/remotes/origin/main") != incoming
        run("document.querySelector('.batch-run').focus()")
        keys("\ue007")
        wait("document.querySelector('.batch-confirm:enabled') !== null")
        # Pause real Fetch while Git prepares the remote-tracking ref. A
        # concurrent Stop Tracking may be rejected or queued until stale.
        hooks = good / ".git/hooks"
        hooks.mkdir(exist_ok=True)
        hook = hooks / "reference-transaction"
        hook.write_text("""#!/usr/bin/env python3
from pathlib import Path
import sys, time
sys.stdin.read()
if sys.argv[1] == "prepared":
    folder = Path(__file__).parent
    (folder / "started").touch()
    for _ in range(300):
        if (folder / "release").exists():
            break
        time.sleep(.05)
    else:
        sys.exit(1)
""")
        hook.chmod(0o700)
        try:
            run("document.querySelector('.batch-confirm').focus()")
            keys("\ue007")
            for _ in range(200):
                if (hooks / "started").exists():
                    break
                time.sleep(.05)
            assert (hooks / "started").exists(), "Fetch did not reach the ref transaction"
            run("""const root = [...document.querySelectorAll('.project-tab')].find(t=>!t.querySelector('.close-tab'));
                window.__TAURI_INTERNALS__.invoke('project_snapshot',{repoId:root.dataset.tabId.slice(5)})
                    .then(p=>window.batchProject=p)""")
            wait("window.batchProject?.repositories.length===3")
            run("""const p=window.batchProject, r=p.repositories.find(r=>r.path.endsWith('/b-good'));
                window.__TAURI_INTERNALS__.invoke('set_repository_tracking',{
                    projectId:p.repoId,repoIds:[r.repoId],tracked:false,expectedRevision:p.branchRevision
                }).then(()=>window.stopResult='unexpected success',e=>window.stopResult=e.code)""")
        finally:
            (hooks / "release").touch()
        wait("document.querySelector('.batch-result[data-status=failed]') && document.querySelector('.batch-result[data-status=success]')")
        wait("['stale','repositoryBusy'].includes(window.stopResult)")
        assert run("return document.querySelectorAll('.project-tab[data-kind=log]:not(.detached)').length===3")
        hook.unlink()
        assert local(good, "rev-parse", "refs/remotes/origin/main") == incoming
        assert local(batch_root, "rev-parse", "refs/remotes/origin/main") == root_tracking
        for path, state in unchanged.items():
            assert local(path, "rev-parse", "HEAD") == state[0]
            assert local(path, "ls-files", "--stage", "-z") == state[1]
            assert local(path, "status", "--porcelain=v2", "-z") == state[2]
        print("Testing global Update and Commit and Push with partial success", flush=True)

        def batch_mode(mode):
            wait("document.querySelector('.batch-controls button:enabled') !== null")
            run("document.querySelector('.batch-controls button').click()")
            run(f"document.querySelector('.batch-{mode}').click()")

        def batch_target(name):
            run(f"const row=Array.from(document.querySelectorAll('.batch-row')).find(row=>row.innerText.includes('{name}'));row.querySelector('input').click();row.querySelector('button').click()")

        def batch_confirm():
            run("document.querySelector('.batch-run').click()")
            wait("document.querySelector('.batch-confirm:enabled') !== null")
            run("document.querySelector('.batch-confirm').click()")

        batch_mode("update")
        batch_target("b-good")
        batch_confirm()
        wait("document.querySelector('.batch-result[data-status=success]') !== null")
        assert local(good, "rev-parse", "HEAD") == incoming
        assert (good / "notes").read_text() == "b-good edits\n"
        batch_mode("commit")
        for index, name in enumerate(("a-failed", "b-good")):
            batch_target(name)
            wait("document.querySelector('.batch-commit-tree input[aria-label=\"Include notes\"]:enabled') !== null")
            check_island_limits(".global-sync:not([hidden]) .batch-body", [180, 420])
            check_island_limits(".global-sync:not([hidden]) .batch-commit-content", [160, 220])
            run("document.querySelector('.batch-commit-tree input[aria-label=\"Include notes\"]').click()")
            run(f"document.querySelectorAll('.batch-messages textarea')[{index}].focus()")
            keys("Shared batch message" if index == 0 else "Override for good")
        run("document.querySelector('.batch-controls input').click()")
        batch_confirm()
        wait("document.querySelector('.batch-result[data-status=partial]') && document.querySelector('.batch-result[data-status=success]')")
        assert local(bad, "show", "-s", "--format=%s", "HEAD").strip() == b"Shared batch message"
        assert local(good, "show", "-s", "--format=%s", "HEAD").strip() == b"Override for good"
        assert local(bare, "rev-parse", "main") == local(good, "rev-parse", "HEAD")
        assert local(batch_root, "rev-parse", "HEAD") == unchanged[batch_root][0]
        for path in (good, bad):
            assert local(path, "show", "HEAD:notes") == (path.name + " edits\n").encode()
            assert not local(path, "status", "--porcelain")
        print("Testing global Force Push with a stale lease", flush=True)
        local(bad, "remote", "set-url", "origin", str(bare))
        local(bad, "fetch", "-q", "origin")
        old_tip = local(bare, "rev-parse", "main")
        batch_mode("push")
        batch_target("a-failed")
        batch_target("b-good")
        run("document.querySelector('.batch-controls input').click()")
        run("document.querySelector('.batch-run').click()")
        wait("document.querySelector('.batch-confirm:enabled')?.innerText.includes('Force Push')")
        assert run("return document.querySelectorAll('.batch-main article').length") == 2
        assert old_tip.decode().strip() in run("return document.querySelector('.batch-main').innerText")
        local(second, "pull", "-q", "--ff-only", "origin", "main")
        (second / "advanced").write_text("new remote tip\n")
        local(second, "add", "advanced")
        local(second, "commit", "-qm", "advance during review")
        local(second, "push", "-q", "origin", "main")
        advanced = local(second, "rev-parse", "HEAD")
        run("document.querySelector('.batch-confirm').click()")
        wait("document.querySelector('.batch-result[data-status=failed]') && document.querySelector('.batch-result[data-status=skipped]')")
        assert local(bare, "rev-parse", "main") == advanced
        assert local(good, "rev-parse", "HEAD") == old_tip
        print("Testing explicit global Pull for two repositories", flush=True)
        batch_mode("pull")
        for name in ("batch-project", "b-good"):
            batch_target(name)
            wait("document.querySelector('.batch-fields .sync-remote')?.value==='origin'")
            run("const el=document.querySelector('.batch-fields .sync-strategy');el.value='ffOnly';el.dispatchEvent(new Event('change',{bubbles:true}))")
        batch_confirm()
        wait("document.querySelectorAll('.batch-result[data-status=success]').length===2")
        for path in (batch_root, good):
            assert local(path, "rev-parse", "HEAD") == advanced
            assert (path / "advanced").read_text() == "new remote tip\n"
        assert local(bad, "show", "HEAD:notes") == b"a-failed edits\n"
        print("Testing non-current branch Push and virtual history gaps", flush=True)
        history_root = Path(profile) / "long-history"
        local(profile, "init", "-q", "-b", "main", str(history_root))
        local(history_root, "remote", "add", "origin", str(bare))
        tree = local(history_root, "write-tree").decode().strip()
        parents = []
        for i in range(125):
            tip = local(history_root, "commit-tree", tree, *parents, "-m", f"History entry {i}")
            parents = ["-p", tip.decode().strip()]
        local(history_root, "update-ref", "refs/heads/main", parents[1])
        topic = "feature/cache-policy"
        local(history_root, "switch", "-qc", topic)
        (history_root / "topic-only.txt").write_text("only on topic\n")
        local(history_root, "add", "topic-only.txt")
        local(history_root, "commit", "-qm", "Publish a different branch")
        topic_tip = local(history_root, "rev-parse", "HEAD")
        local(history_root, "switch", "-q", "main")
        before_index = local(history_root, "ls-files", "--stage", "-z")
        restart_project(history_root, "push")
        select("Local branch", topic)
        select("Remote", "origin")
        wait("document.querySelector('.repository-panel:not([hidden]) .sync-push-tile:not([hidden]) .sync-branch')?.value==='feature/cache-policy'")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-preview').focus()")
        keys("\ue007")
        wait("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push:enabled') && document.querySelector('.sync-dialog:not([hidden],[hidden] *) .outgoing-tree')?.innerText.includes('topic-only.txt')")
        run("document.querySelector('.sync-dialog:not([hidden],[hidden] *) .sync-push').focus()")
        keys("\ue007")
        wait("!!document.querySelector('body > .error-stack .operation-notice[data-kind=result]')")
        assert local(bare, "rev-parse", "refs/heads/" + topic) == topic_tip
        assert local(history_root, "rev-parse", "HEAD") == tip
        assert local(history_root, "symbolic-ref", "--short", "HEAD") == b"main\n"
        assert local(history_root, "ls-files", "--stage", "-z") == before_index
        assert not (history_root / "topic-only.txt").exists()
        # The rail can briefly be enabled between the push notification
        # and reloading refs. Wait for the new tracking range before focusing.
        wait("""(() => {
            const panel = document.querySelector('.repository-panel:not([hidden])');
            const push = panel?.querySelector('.sync-push-tile:not([hidden])');
            return push?.querySelector('.sync-branch')?.value === 'feature/cache-policy'
                && push.querySelector('.outgoing-graph .outgoing-empty:not([role])')?.textContent === 'No outgoing commits.'
                && !!panel.querySelector('.open-branch:enabled');
        })()""")
        run("document.querySelector('.repository-panel:not([hidden]) .open-branch:enabled').focus()")
        keys("\ue007")
        wait("!document.querySelector('dialog[open]') && !!document.querySelector('.log-table .virtual-commit-gap[data-gap=after]')")
        heading_top = run("return document.querySelector('.log-center .log-column-heading').getBoundingClientRect().top")
        run("const list=document.querySelector('.log-table');list.scrollTop=list.scrollHeight")
        wait("!!document.querySelector('.log-table .virtual-commit-gap[data-gap=before]')")
        assert heading_top == run("return document.querySelector('.log-center .log-column-heading').getBoundingClientRect().top")
        # Inspect the unloaded area in the same frame as the native jump.
        assert run("""const list=document.querySelector('.log-table');
            list.scrollTop=0;
            const motion=list.querySelector('[data-gap=before] .virtual-commit-motion');
            const area=list.getBoundingClientRect(), box=motion.getBoundingClientRect();
            const style=getComputedStyle(motion);
            const contentTop=list.querySelector('.virtual-commit-gap').parentElement.getBoundingClientRect().top;
            return Math.abs(box.top-contentTop)<1 && box.bottom>=area.bottom-2 && box.height<=list.clientHeight+68 &&
                style.pointerEvents==='none' && style.filter.includes('blur') &&
                (matchMedia('(prefers-reduced-motion: reduce)').matches || motion.getAnimations().length>0)""")
        wait("!document.querySelector('.log-table [data-gap=before]') && document.querySelector('.log-table .log-row')?.style.top==='0px'")
        print("All desktop checks passed", flush=True)
    finally:
        try:
            if session:
                request("DELETE", session)
        finally:
            driver.terminate()
            driver.wait(timeout=5)


if __name__ == "__main__":
    profile = tempfile.TemporaryDirectory()
    try:
        test_window(profile.name)
    finally:
        # WebKit may finish flushing its cache just after the driver exits.
        for attempt in range(6):
            try:
                profile.cleanup()
                break
            except OSError as error:
                if error.errno != errno.ENOTEMPTY or attempt == 5:
                    raise
                time.sleep(0.1 * (attempt + 1))
