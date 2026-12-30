"""Exercise the experimental patch library in an already isolated desktop fixture."""

def check_patches(run, wait, keys, git, root, check_layout=None):
    before_head = git("rev-parse", "HEAD")
    before_index = git("ls-files", "--stage")
    before_status = git("--no-optional-locks", "status", "--porcelain=v2", "-z")
    before_files = {path: (root / path).read_bytes() for path in ("README.md", "src/cache.rs", "new file.txt")}
    run("document.querySelector('.header-patch').click()")
    wait("!!document.querySelector('.patch-workspace')")
    wait("document.querySelector('.patch-library-list')?.innerText.includes('No saved patches')")
    run("[...document.querySelectorAll('.patch-library footer button')].find(button=>button.textContent.includes('Create patch')).click()")
    wait("document.querySelector('[aria-label=\"Patch text\"]')?.value.includes('diff --git')")
    assert run("return document.querySelector('[aria-label=\"Patch text\"]').value.includes('README.md')")
    assert run("return !document.querySelector('[aria-label=\"Patch text\"]').value.includes('new file.txt')")
    # Use the controlled input setter rather than assigning its React value.
    run("const field=document.querySelector('[aria-label=\"Patch name\"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Desktop patch'); field.dispatchEvent(new Event('input',{bubbles:true}))")
    run("document.querySelector('[aria-label=\"Save patch\"]').focus()")
    run("document.querySelector('.patch-workspace').dispatchEvent(new KeyboardEvent('keydown',{key:'ы',code:'KeyS',ctrlKey:true,bubbles:true,cancelable:true}))")
    wait("!![...document.querySelectorAll('.patch-library-list button')].find(button=>button.textContent.includes('Desktop patch'))")
    run("document.querySelector('.patch-draft-controls input[type=checkbox]').click()")
    run("[...document.querySelectorAll('.patch-draft footer button')].find(button=>button.textContent.includes('Check patch')).click()")
    wait("!document.querySelector('.patch-draft footer .primary').disabled")
    assert run("return document.querySelector('.patch-content .real-diff')!==null")
    run("document.querySelector('.patch-draft footer .primary').click()")
    wait("document.querySelector('.patch-confirmation')?.open")
    assert run("return document.querySelector('.patch-confirmation').textContent.includes('README.md') && document.querySelector('.patch-confirmation').textContent.includes('Reverse this patch')")
    if check_layout:
        check_layout("patch-confirmation", [".patch-confirmation"])
    keys("\ue00c")
    wait("!document.querySelector('.patch-confirmation').open")
    # Apply and reverse a patch only inside the caller's temporary Git fixture.
    for reverse in (True, False):
        run(f"const box=document.querySelector('.patch-draft-controls input[type=checkbox]');if(box.checked!=={str(reverse).lower()})box.click()")
        run("[...document.querySelectorAll('.patch-draft footer button')].find(button=>button.textContent.includes('Check patch')).click()")
        wait("!document.querySelector('.patch-draft footer .primary').disabled")
        run("document.querySelector('.patch-draft footer .primary').click()")
        wait("document.querySelector('.patch-confirmation')?.open")
        run("document.querySelector('.patch-confirmation footer .primary').click()")
        wait("!document.querySelector('.patch-confirmation').open && !document.querySelector('[aria-label=\"Save patch\"]').disabled")
        assert git("rev-parse", "HEAD") == before_head
        assert git("ls-files", "--stage") == before_index
    # A complete reverse/apply cycle must preserve every original Git layer.
    assert git("rev-parse", "HEAD") == before_head
    assert git("ls-files", "--stage") == before_index
    assert git("--no-optional-locks", "status", "--porcelain=v2", "-z") == before_status
    assert all((root / path).read_bytes() == data for path, data in before_files.items())
    run("document.querySelector('[aria-label=\"Delete patch\"]').click()")
    wait("document.querySelector('.patch-confirmation')?.open")
    run("document.querySelector('.patch-confirmation footer .primary').click()")
    wait("document.querySelector('.patch-library-list')?.innerText.includes('No saved patches')")
    wait("!document.querySelector('.patch-confirmation').open")
    run("document.querySelector('.header-changes').click()")
    wait("!document.querySelector('.patch-workspace')")
