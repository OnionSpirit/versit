# Versit

## Quick start · [Русский](README.ru.md)

Run the `leptos` branch from the project root.

```sh
cargo run --locked --release
```

For a fresh checkout, [clone and build the branch](#build-and-run-from-source). The downloads below contain the earlier `wasm-desktop` preview.

**[Download Versit Desktop v0.1.0-wasm.1](https://github.com/OnionSpirit/versit/releases/tag/v0.1.0-wasm.1)** · Preview

Pick your system and extract the archive. **Each download contains one executable.** The interface is built in. You can run it without Node.js, npm, pnpm, Rust or a local server.

| Download | Run | System requirements |
| --- | --- | --- |
| [Windows x64 · ZIP](https://github.com/OnionSpirit/versit/releases/download/v0.1.0-wasm.1/versit-windows-x64.zip) | Double-click `versit.exe` | [Git for Windows](https://gitforwindows.org/) and [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) |
| [Linux x64 · tar.gz](https://github.com/OnionSpirit/versit/releases/download/v0.1.0-wasm.1/versit-linux-x64.tar.gz) | Run `./versit` in the extracted folder | Git, GTK 3 and WebKitGTK 4.1. Built on Ubuntu 24.04 |
| [macOS · Apple Silicon and Intel · tar.gz](https://github.com/OnionSpirit/versit/releases/download/v0.1.0-wasm.1/versit-macos.tar.gz) | Open `versit` or run `./versit` in the extracted folder | Git and the system WebKit. Ad hoc signed, not notarized |

On Windows, the [preview](#windows-x64-preview) supports browsing repositories, history and diffs. Several write and network operations are unavailable. The [macOS build](#macos-experimental) is experimental. GitHub’s **Source code** archives are for building the application yourself.

## Build and run from source

Install Git, [rustup](https://rustup.rs/) and the platform build tools for [Linux](#linux-development-and-verification), [Windows](#windows-x64-preview) or [macOS](#macos-experimental). From the root of the `leptos` checkout, run

```sh
cargo run --locked --release
```

To start with a fresh checkout, paste this into a terminal or PowerShell.

```sh
git clone --branch leptos --depth 1 https://github.com/OnionSpirit/versit.git versit-leptos
cd versit-leptos
cargo run --locked --release
```

To build without launching, run `cargo build --locked --release`. Open `target/release/versit.exe` on Windows or `target/release/versit` on Linux and macOS. You can move the executable on its own.

The Tauri shell embeds the [interface](docs/adr/012-leptos.md) from `embedded-ui/`. Leptos and Rust/WASM render every window. TypeScript connects controls to application commands. CodeMirror loads on demand. Only [rebuilding the interface](#updating-the-embedded-interface) requires frontend tools.

## About Versit

Versit is a desktop Git client for Linux with a [Windows x64 preview](#windows-x64-preview) built with Rust, Tokio, Tauri 2 and Leptos. It supports working-copy changes, history, partial commits and Amend, branches, small file edits, stash, merge, rebase, cherry-pick, conflict resolution, text patches and remote synchronization. The [UI roadmap](VERSIT_UI_ROADMAP.md) is in progress. Its unchecked requirements describe planned work. Shared UI rules are recorded in the [design system](docs/ui-design-system.md).

## Projects and navigation

Versit uses English for its controls, prompts and error messages. Repository names, paths, branch names and commit messages retain their original text. The interface follows the system theme by default. Open **Settings → Appearance** in the title bar to choose Dark, Light or System. Hold the pointer over an icon for 0.7 seconds to see its tooltip. Moving away hides it immediately. Keyboard focus shows it immediately.

At startup, the navigation screen offers Open folder, Create, Clone and recent projects. The root repository name in the header opens a scrollable list of up to five recent projects at a time. Open… and Close Project stay below the list. Open… presents the same navigation content as a tile over the current workspace. Close or Return restores the project context.

Opening another project offers the current application instance or a new instance. Before opening an unfamiliar folder, inspect the discovered nested repositories and confirm trust. Git configuration, filters and hooks can execute programs. Remembered trust applies to the verified folder identities and nested repository set. The navigation screen can forget a saved folder trust decision.

Changes in the header combines the project's working copies. The main and Diff headers show action names beside their icons when space permits. In compact windows, hover or focus an icon to read its name.

Use the chevrons at the edges of a list to jump to the beginning or end. The ring around Close counts down six seconds before an operation result disappears. Hover or focus the notice to pause the countdown.

Each repository has its own tab below the workspace. On the left rail, **Branches** opens the branch list, commit graph and changed files together. Commit, Push and Pull each fill the tab’s workspace. Rebase and Merge sit beside Commit. Use Manage remote URLs in Pull or Push to configure remote addresses. Reopening the root folder discovers newly added nested repositories.

Switch tools or tabs to return to a commit draft or transfer settings. Refresh the preview before confirming a push. Running Git operations continue across tab changes.

In **Repos**, use **Filter repos** to search by repository name. Under **Tracked**, click a name to open the branch menu and search with **Filter branches**. The arrow on the right takes you to the existing tab or detached window and preserves its current tool. Click the eye to stop tracking. **Untracked** starts collapsed. Expand it with the chevron or search for a repository. Each row has only the repository name and an eye to enable tracking and create the tab. Closing a nested repository tab also stops tracking. Closing a file history tab or returning a window to the main workspace keeps tracking enabled. Detaching a tab keeps the repository in Common Changes, Common Stash and Common Git Log. The root always stays tracked. Slide a tab horizontally or use Alt+Shift+Left/Right to reorder it. The tabs menu appears on the right when the strip overflows. Detached tabs leave the strip. Return a window to put its tab first. The overflow menu can focus a detached window.

To change visibility together, Ctrl-click nested repository names or use Ctrl+Space on a focused name. Shift-click selects a range. Selected rows have a bright blue background. Ctrl+A selects all visible nested repositories. Changing the search alone preserves the selection. Click the eye on any selected row to give the entire selection the same visibility. An eye outside the selection affects only that row. Ctrl+Shift+A clears the selection.

## Changes and commits

Select a file to view its diff. Open File Diff opens the selected layer in a separate window. Edit working file opens the current working copy even when the comparison shows a historical revision. Versit checks the snapshot and patch fingerprint on subsequent reads. If the file changes, reopen the comparison from Changes. Partial commit selection remains in the main window. The staged layer compares HEAD with the index, and the working-copy layer compares the index with files on disk. New files are collapsed under Untracked Files. Diff controls support unified and split views, with Alt+Up and Alt+Down for hunk navigation. Changes refresh on focus, F5 and periodically in the visible Changes workspace.

Changelists organize selection by path. Select whole files or supported text hunks, enter a commit message and inspect the commit preview before confirming. Checkboxes leave Git's index untouched. New files require explicit selection. Partial selection uses one layer per file. Binary files, renames, mode changes and unusual filters require whole-file selection.

Each commit belongs to one working copy. Local hooks and signing settings apply, and Git identity must be configured. Amend can change only the last commit message when files are unselected. Turning Amend off restores the ordinary draft. Published-history warnings use locally known remote refs and may be stale.

If HEAD may have changed before index reconciliation completed, repeat submission is blocked. Inspect `versit-pending` in the working copy's Git directory, `git reflog`, `git show HEAD`, `git diff --cached` and `git diff` before following the [recovery procedure](docs/adr/003-partial-commit.md). Keep backups while reconciling the state.

## Branches and history

The **Repos** menu in the header highlights tracked working copies. Click a repository or focus its name and press Right Arrow to browse branches. Escape closes one level at a time. Repository submenus provide branch search, favorites, recent switches and local/remote branches. Remote checkout asks for a local branch name and establishes tracking. Branch tools support creating from a selected commit, switching, renaming, configuring upstream, safely deleting merged local branches and comparing trees. Git checks protect local changes and worktree ownership. See [ADR 004](docs/adr/004-branches.md).

Git Log in the header combines tracked histories in separate lanes. Both this view and the repository tab use the same branch selector. The heading joins the repository name, the Branches button icon and a green current branch badge. If this line overflows, hover or focus it to scroll the whole line together. In a repository tab, the entire left panel takes the color of the branch source selected below Search branches. The current HEAD revision appears above the graph. Toggle repository names above the common graph to filter the view. Browse project branches in the navigation tile to open a branch's history without checking it out. Stash in the header lets you choose which tracked working copy to inspect or change.

Ctrl-click selects individual commits and Shift-click extends a range. Overlapping file histories appear in separate commit tabs. Click a file to select it. Double-click or press Enter to open its diff. View diff opens all changed files from one or more selected commits. In the viewer, Full diff expands unchanged lines while keeping additions and deletions visible within preview limits. Diff windows, Commit and Common Changes remember the layout and full context across launches. Switch back to changed sections to select hunks. Snapshot shows a single revision for this window only. You can also detach one file from a larger selection.

Git Log loads history in pages of 100 commits. In Common Git Log, Ctrl-click a repository above the graph to show only its commits. Ctrl-click it again to restore all repositories. A plain click toggles one repository. Hidden names are struck through and stay in place. When the strip fills up, **Visibility** lists every tracked repository with an eye toggle. Use **View** beside Filters to choose columns. Drag a heading to reorder columns or a divider to resize them. In the left panel, use the chevron on each collapsed repository to show its branches. Searching temporarily expands matching repositories. A green check and bold name mark the current branch. Choose Recent, Favorites, Local or Remote in the branch list. Hover over the clock, star, monitor or cloud to see its label. In either Git Log, open Filters above the graph to search by message or hash prefix, author, dates and path. In the calendar, click a day and confirm with **Apply date**. You can also type DD.MM.YYYY and press Enter. Today sets the current date and Clear date removes that date limit. Back at the top right or Escape returns to the filter fields without applying a draft. Below the files, the details and containing branches and tags refer to the topmost selected commit. File history follows renames recognized by Git. Choose a merge parent or pin a commit to compare revisions, then inspect changed files or historical content. Repository and history tabs can be detached into windows and returned with their selection and filters during the session. F11 toggles fullscreen.

During fast scrolling, blurred moving rows fill gaps until the virtual commit rows render. This applies to both Git Log views and Push/Pull previews. Reduced motion disables the animation.

## Editing, stash and merge

In the Diff window, **Edit working file** switches to an editor for the current working copy. **Back to Diff** offers to save, discard or keep editing if you have unsaved changes. **Detach editor** moves your draft to a separate window and returns the original window to the comparison. Versit shortcuts follow physical key positions across keyboard layouts. Use Ctrl+Z and Ctrl+Y to undo and redo, Ctrl+F to search and Ctrl+S to save. The editor highlights C, C++, JavaScript, TypeScript, Python, Rust, JSON, TOML, YAML and Markdown without static analysis. Choose a registered text editor from the header menu or select an executable. External changes produce a conflict workflow before replacing the buffer. An external editor receives the saved file. Mixed line endings, unsupported encodings and special permissions can restrict writing. See [ADR 005](docs/adr/005-editor-stash.md).

Open a stash file in the diff viewer to inspect staged, unstaged or untracked content. If the same path occurs in multiple layers, each layer has a separate tab.

Stash operates on the chosen repository, including staged changes, independently of commit checkboxes. Untracked files are opt-in. Apply keeps the stash and reports conflicts. Select any entry and confirm **Pop** to apply it to the current working tree. Only that entry is removed on success. A conflict or failed application keeps the entire list. If the list changed, refresh it and select the entry again. Pop requires a verifiable file-based stash log. The separate Delete action still requires one entry and a loose ref. Apply and Pop use the saved final working tree without restoring the saved index. Changes saved only in the index may be lost after Pop, so inspect the staged layer before confirming. Open the repository's merge/conflict tool after conflicting application.

## History operations and patches

In **Repos**, **Branches** and the common **Git Log**, use the star for favorites. Open the adjacent chevron for Switch, New branch, Copy, Rebase and Merge. Select a branch name in either history to filter commits without checking it out. In Repos, the name also opens the action menu. Check the direction before pressing **Apply**. Rebase moves the current branch onto the chosen branch. Merge brings the chosen branch into the current branch.

On Linux, open **Rebase** or **Merge** beside Commit, or choose either in **Sync** for one repository. Select the local branch on the left and a local or remote branch on the right. Preview before starting. Git switches to the selected local branch and stays there. Start with a clean working copy. A divergent merge pauses for separate confirmation of the merge commit.

Turn on **Interactive** before previewing a rebase to reorder commits by dragging or using the arrows. Choose Pick, Reword, Edit, Squash, Fixup or Drop. Edit pauses for Amend and Continue. Rebase can change commit IDs. Versit accepts up to 500 commits and refuses ranges containing merges to preserve their topology.

In either Git Log, select commits from one repository and press **Cherry Pick** beside View diff. Confirm the local target branch. Versit applies the selection oldest first. Pick a merge commit separately and select its mainline parent.

In **Branches** and the common **Git Log**, **Reset** runs `git revert` and creates a new commit on the current branch that undoes a single selected commit. For a merge commit, select the mainline parent. Start with a clean working copy.

**Drop** removes one or more selected commits from the current branch’s history. Review the selection before confirming. Later commits may get new IDs. The range must be linear, contain at most 500 commits and exclude the root and merge commits. Git temporarily stashes unstaged edits to tracked files and restores them after rebasing. Save staged changes and untracked files first. If restoration conflicts, the backup remains in Stash.

Conflicts open a separate window. The red button at the start of the tab strip lists open conflicts. Choose **Open window** to focus a resolver or **Abort** to review and confirm cancellation of the operation when available. Choose a file, compare both sides and edit the result in the center. **Save** writes the file. **Mark as resolved** updates the index. Continue, Skip or Abort when offered. Saved resolutions survive reopening. Binary files, missing sides and unsupported operations can require external Git. See [ADR 006](docs/adr/006-merge.md) and [ADR 010](docs/adr/010-history-operations.md).

**Patch** beside Stash is experimental. Capture tracked changes or the staged layer, import a file or paste a unified diff. Edit, save, export or delete patches. Check the affected paths and confirm Apply or Reverse to update the working files while preserving HEAD and the index. The library stores up to 32 entries totaling 8 MiB. A UTF-8 text patch can address up to 256 regular files and occupy up to 2 MiB. Binary, link, rename and copy headers are unsupported.

## Synchronization

Open **Sync** in the header to work across tracked repositories. Choose an operation from the left rail. Select a name to preview it and tick the checkboxes to choose targets. Review each destination before confirming. For Commit, select changes in each repository and enter a shared message or individual overrides. Switching workspaces leaves a running batch active. Return to Sync for the per-repository report. A failure does not roll back completed work or stop the other targets.

In global Push and Pull, the left island contains the repository list and commit graph. A compact upper-right island holds Remote above Local branch and the Upstream field. The larger island below uses the shared changes tree. Selecting commits changes the files shown for review. The branch tip determines what Git sends.

The repository rail provides Branches, Push, Update, Commit, Rebase, Merge, Fetch, Pull and Stash. Configure tracking via Manage remote URLs. Fetch only downloads refs. Update fetches once and rebases onto the upstream, saving local edits and restoring the index. If integration or restoration stops, inspect the **Versit Update recovery** stash before retrying. Pull requires an explicit strategy.

Push can send another local branch without checking it out. Review Local branch and Upstream, then use Preview Push to check the remote before confirming Push. Initial Push and Pull ranges use locally available tracking refs and show Last fetched. Opening a tile does not fetch. Pull fetches before integrating and requires a clean working copy. Force Push requires separate confirmation and an exact lease. Commit and Push uses a normal push to the configured upstream. If the push fails, the commit remains local. Credential helpers and SSH use system configuration.

## Limits and appearance

Linux is the primary platform. Linked worktrees, detached HEAD and unborn repositories are supported. Bare repositories and submodule management are unavailable. Initialized nested working copies are shown independently. A parent-index gitlink change is omitted. Individual Git output and new-file reads are limited to 2 MiB. Ordinary previews can shorten large patches with a notice. Full diff shows all lines within the 2 MiB response limit. Binary and non-UTF-8 files can be metadata-only. Commit messages are limited to 64 KiB.

Catppuccin Mocha, Latte and live system-following themes are available. The choice is saved locally, with separate browser stores for development and packaged builds. Typography uses Fira Code when installed, with monospace fallbacks.

## Windows x64 preview

Extract `versit-windows-x64.zip` and open `versit.exe`. The release ZIP contains just this file. Install [Git for Windows](https://gitforwindows.org/) and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Open an existing trusted working copy to browse Changes, branches, Git Log and diffs.

This preview has [platform limits](docs/adr/009-windows-preview.md). Use an external editor to save working files. Commit, Amend, conflict staging, merge, rebase, cherry-pick, stash Pop and Drop, repository creation, cloning and network synchronization are unavailable. Other local Git actions can still modify repositories.

For source builds install the [Windows build tools](https://v2.tauri.app/start/prerequisites/) (C++ toolchain and Windows SDK) and rustup with x64 MSVC. Use the Cargo command above in PowerShell.

## macOS (experimental)

Install Git, Xcode Command Line Tools and rustup. Use the Cargo command above. macOS supplies WebKit. This is an experimental desktop target. Use an external editor to save working files. GitHub Actions builds a universal executable for Apple Silicon and Intel in `versit-macos.tar.gz`. The binary has an ad hoc signature and is not notarized. The macOS window has not been tested.

## Linux development and verification

For a source build install Git, rustup and the [Linux development packages](https://v2.tauri.app/start/prerequisites/) including WebKitGTK 4.1 and GTK 3. Rust is pinned in `rust-toolchain.toml`.

### Updating the embedded interface

Only contributors changing TypeScript, CSS or `crates/diff-wasm/` need to rebuild the frontend. Install Node.js 26 and pnpm 12.29.0, then run

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

Keep the generated `embedded-ui/` files with the corresponding sources. Rebuild the desktop binary with Cargo to include the new UI.

`pnpm test:e2e` builds the debug executable and runs WebKitWebDriver against temporary repositories in an isolated profile. It requires Python 3, WebKitWebDriver in PATH and a graphical session. Set VERSIT_SCREENSHOTS to an existing directory to save screenshots. For a focused layout check on a dedicated virtual monitor, set `VERSIT_TEST_VIEWPORT` to its physical resolution (for example `780x530`). This mode uses full screen and long repository and branch names. Leave it unset for the full suite. Development checks and safety rules are in [AGENTS.md](AGENTS.md), with product stages in the [implementation plan](docs/implementation-plan.md).
