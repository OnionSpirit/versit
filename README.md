# Versit

## Quick start · [Русский](README.ru.md)

**Already in the Versit folder on Linux or Windows?** Paste both lines into your terminal.

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

**First run** — copy one command for your system. It downloads the project into a new `versit` folder, installs dependencies and launches the app.

### Linux

```sh
git clone --depth 1 https://github.com/OnionSpirit/versit.git && cd versit && pnpm start
```

### Windows x64 · PowerShell

```powershell
cmd /c "git clone --depth 1 https://github.com/OnionSpirit/versit.git && cd versit && pnpm start"
```

### macOS · browser demo

```sh
git clone --depth 1 https://github.com/OnionSpirit/versit.git && cd versit && pnpm demo
```

To run again from the `versit` folder, use `pnpm start` on Linux and Windows or `pnpm demo` on macOS. The demo uses sample data without accessing local repositories.

You need Git, Node.js 26 and pnpm 12.29.0. For the desktop app, also install Rust and the system dependencies for [Linux](#linux-development-and-verification) or [Windows](#windows-x64-preview).

## About Versit

Versit is a desktop Git client for Linux with a [Windows x64 preview](#windows-x64-preview) built with Rust, Tokio, Tauri 2 and React. It supports working-copy changes, history, partial commits and Amend, branches, small file edits, stash, merge, rebase, cherry-pick, conflict resolution, text patches and remote synchronization. The [UI roadmap](VERSIT_UI_ROADMAP.md) is in progress. Its unchecked requirements describe planned work. Shared UI rules are recorded in the [design system](docs/ui-design-system.md).

## Projects and navigation

Versit uses English for its controls, prompts and error messages. Repository names, paths, branch names and commit messages retain their original text. The interface follows the system theme by default. Open **Settings → Appearance** in the title bar to choose Dark, Light or System. Hold the pointer over an icon for 0.7 seconds to see its tooltip. Moving away hides it immediately. Keyboard focus shows it immediately.

At startup, the navigation screen offers Open folder, Create, Clone and recent projects. The root repository name in the header opens a scrollable list of up to five recent projects at a time. Open… and Close Project stay below the list. Open… presents the same navigation content as a tile over the current workspace. Close or Return restores the project context.

Opening another project offers the current application instance or a new instance. Before opening an unfamiliar folder, inspect the discovered nested repositories and confirm trust. Git configuration, filters and hooks can execute programs. Remembered trust applies to the verified folder identities and nested repository set. The navigation screen can forget a saved folder trust decision.

Changes in the header combines the project's working copies. The main and Diff headers show action names beside their icons when space permits. In compact windows, hover or focus an icon to read its name.

Use the chevrons at the edges of a list to jump to the beginning or end. The ring around Close counts down six seconds before an operation result disappears. Hover or focus the notice to pause the countdown.

Each repository has its own tab below the workspace. The upper group on the left contains branch and Git operations. Rebase and Merge sit beside Commit. Use the lower group for Git Log and Stash. Use Manage remote URLs in Pull or Push to configure remote addresses. Push, Pull and Commit open over the current workspace. Close the tile to return to that workspace. Selecting a file or commit keeps the operation scoped to the displayed repository. Reopening the root folder discovers newly added nested repositories.

Minimize or click the dimmed background to keep a tile while switching tabs in the same window. Close or Escape discards its temporary inputs. Neither action cancels a running Git operation. After restoring Push or a batch review, refresh the preview before confirming. The navigation tile closes on a background click.

In **Repos**, use **Filter repos** to search by repository name in **Tracked** and **Untracked**. Open a repository and use **Filter branches** to search its branches. Click the open eye to stop tracking a nested repository. Click the crossed eye to restore it, either immediately or later under **Untracked**. Clicking a repository name opens its branches without changing tracking. Closing a nested repository tab also stops tracking. Closing a file history tab or returning a window to the main workspace keeps tracking enabled. Detaching a tab keeps the repository in Common Changes, Common Stash and Common Git Log. The root always stays tracked. Slide a tab horizontally or use Alt+Shift+Left/Right to reorder it. The tabs menu appears on the right when the strip overflows. Detached tabs leave the strip. Return a window to put its tab first. The overflow menu can focus a detached window.

To change visibility together, Ctrl-click nested repository names or use Ctrl+Space on a focused name. Shift-click selects a range. Selected rows have a bright blue background. **Select all** selects every nested repository. With a search active, **Select filtered** replaces the selection with the matches. Changing the search alone preserves the selection. Click the eye on any selected row to give the entire selection the same visibility. An eye outside the selection affects only that row. **Clear** resets the selection.

## Changes and commits

Select a file to view its diff. Open File Diff opens the selected layer in a separate window. Edit working file opens the current working copy even when the comparison shows a historical revision. Versit checks the snapshot and patch fingerprint on subsequent reads. If the file changes, reopen the comparison from Changes. Partial commit selection remains in the main window. The staged layer compares HEAD with the index, and the working-copy layer compares the index with files on disk. New files are collapsed under Untracked Files. Diff controls support unified and split views, with Alt+Up and Alt+Down for hunk navigation. Changes refresh on focus, F5 and periodically in the visible Changes workspace.

Changelists organize selection by path. Select whole files or supported text hunks, enter a commit message and inspect the commit preview before confirming. Checkboxes leave Git's index untouched. New files require explicit selection. Partial selection uses one layer per file. Binary files, renames, mode changes and unusual filters require whole-file selection.

Each commit belongs to one working copy. Local hooks and signing settings apply, and Git identity must be configured. Amend can change only the last commit message when files are unselected. Turning Amend off restores the ordinary draft. Published-history warnings use locally known remote refs and may be stale.

If HEAD may have changed before index reconciliation completed, repeat submission is blocked. Inspect `versit-pending` in the working copy's Git directory, `git reflog`, `git show HEAD`, `git diff --cached` and `git diff` before following the [recovery procedure](docs/adr/003-partial-commit.md). Keep backups while reconciling the state.

## Branches and history

The **Repos** menu in the header highlights tracked working copies. Click a repository or focus its name and press Right Arrow to browse branches. Escape closes one level at a time. Repository submenus provide branch search, favorites, recent switches and local/remote branches. Remote checkout asks for a local branch name and establishes tracking. Branch tools support creating from a selected commit, switching, renaming, configuring upstream, safely deleting merged local branches and comparing trees. Git checks protect local changes and worktree ownership. See [ADR 004](docs/adr/004-branches.md).

Git Log in the header combines tracked histories in separate lanes. Both this view and the repository tab use the same branch selector. The heading joins the repository name, the Branch button icon and a green current branch badge. If this line overflows, hover or focus it to scroll the whole line together. In a repository tab, the entire left panel takes the color of the branch source selected below Search branches. The current HEAD revision appears above the graph. Toggle repository names above the common graph to filter the view. Browse project branches in the navigation tile to open a branch's history without checking it out. Stash in the header lets you choose which tracked working copy to inspect or change.

Ctrl-click selects individual commits and Shift-click extends a range. Overlapping file histories appear in separate commit tabs. Click a file to select it. Double-click or press Enter to open its diff. Show Diff opens all changed files from one or more selected commits. In the viewer, Full diff expands unchanged lines while keeping additions and deletions visible within preview limits. Diff windows, Commit and Common Changes remember the layout and full context across launches. Switch back to changed sections to select hunks. Snapshot shows a single revision for this window only. You can also detach one file from a larger selection.

Git Log loads history in pages of 100 commits. In Common Git Log, Ctrl-click a repository above the graph to show only its commits. Ctrl-click it again to restore all repositories. A plain click toggles one repository. Hidden names are struck through and stay in place. When the strip fills up, **Visibility** lists every tracked repository with an eye toggle. Use **View** beside Filters to choose columns. Drag a heading to reorder columns or a divider to resize them. In the left panel, use the chevron on each collapsed repository to show its branches. Searching temporarily expands matching repositories. A green check and bold name mark the current branch. Choose Recent, Favorites, Local or Remote in the branch list. Hover over the clock, star, monitor or cloud to see its label. In either Git Log, open Filters above the graph to search by message or hash prefix, author, dates and path. In the calendar, click a day and confirm with **Apply date**. You can also type DD.MM.YYYY and press Enter. Today sets the current date and Clear date removes that date limit. Back at the top right or Escape returns to the filter fields without applying a draft. Below the files, the details and containing branches and tags refer to the topmost selected commit. File history follows renames recognized by Git. Choose a merge parent or pin a commit to compare revisions, then inspect changed files or historical content. Repository and history tabs can be detached into windows and returned with their selection and filters during the session. F11 toggles fullscreen.

During fast scrolling, blurred moving rows fill gaps until the virtual commit rows render. This applies to both Git Log views and Push/Pull previews. Reduced motion disables the animation.

## Editing, stash and merge

In the Diff window, **Edit working file** switches to an editor for the current working copy. **Back to Diff** offers to save, discard or keep editing if you have unsaved changes. **Detach editor** moves your draft to a separate window and returns the original window to the comparison. Versit shortcuts follow physical key positions across keyboard layouts. Use Ctrl+Z and Ctrl+Y to undo and redo, Ctrl+F to search and Ctrl+S to save. The editor highlights C, C++, JavaScript, TypeScript, Python, Rust, JSON, TOML, YAML and Markdown without static analysis. Choose a registered text editor from the header menu or select an executable. External changes produce a conflict workflow before replacing the buffer. An external editor receives the saved file. Mixed line endings, unsupported encodings and special permissions can restrict writing. See [ADR 005](docs/adr/005-editor-stash.md).

Open a stash file in the diff viewer to inspect staged, unstaged or untracked content. If the same path occurs in multiple layers, each layer has a separate tab.

Stash operates on the chosen repository, including staged changes, independently of commit checkboxes. Untracked files are opt-in. Apply keeps the stash and reports conflicts. Select any entry and confirm **Pop** to apply it to the current working tree. Only that entry is removed on success. A conflict or failed application keeps the entire list. If the list changed, refresh it and select the entry again. Pop requires a verifiable file-based stash log. The separate Delete action still requires one entry and a loose ref. Apply and Pop use the saved final working tree without restoring the saved index. Changes saved only in the index may be lost after Pop, so inspect the staged layer before confirming. Open the repository's merge/conflict tool after conflicting application.

## History operations and patches

In **Repos** or **Branch**, use the star for favorites. Open the branch name for Switch, New branch, Copy and quick integration. Check the direction before pressing **Apply**. Rebase moves the current branch onto the chosen branch. Merge brings the chosen branch into the current branch.

On Linux, open **Rebase** or **Merge** beside Commit, or choose either in **Sync** for one repository. Select the local branch on the left and a local or remote branch on the right. Preview before starting. Git switches to the selected local branch and stays there. Start with a clean working copy. A divergent merge pauses for separate confirmation of the merge commit.

Turn on **Interactive** before previewing a rebase to reorder commits by dragging or using the arrows. Choose Pick, Reword, Edit, Squash, Fixup or Drop. Edit pauses for Amend and Continue. Rebase can change commit IDs. Versit accepts up to 500 commits and refuses ranges containing merges to preserve their topology.

In either Git Log, select commits from one repository and press **Cherry Pick** beside Show Diff. Confirm the local target branch. Versit applies the selection oldest first. Pick a merge commit separately and select its mainline parent.

Conflicts open a separate window. Choose a file, compare both sides and edit the result in the center. **Save** writes the file. **Mark as resolved** updates the index. Continue, Skip or Abort when offered. Saved resolutions survive reopening. Binary files, missing sides and unsupported operations can require external Git. See [ADR 006](docs/adr/006-merge.md) and [ADR 010](docs/adr/010-history-operations.md).

**Patch** beside Stash is experimental. Capture tracked changes or the staged layer, import a file or paste a unified diff. Edit, save, export or delete patches. Check the affected paths and confirm Apply or Reverse to update the working files while preserving HEAD and the index. The library stores up to 32 entries totaling 8 MiB. A UTF-8 text patch can address up to 256 regular files and occupy up to 2 MiB. Binary, link, rename and copy headers are unsupported.

## Synchronization

Open **Sync** in the header to work across tracked repositories. Choose an operation from the left rail. Select a name to preview it and tick the checkboxes to choose targets. Review each destination before confirming. For Commit, select changes in each repository and enter a shared message or individual overrides. Switching workspaces leaves a running batch active. Return to Sync for the per-repository report. A failure does not roll back completed work or stop the other targets.

In global Push and Pull, the left island contains the repository list and commit graph. A compact upper-right island holds Remote above Local branch and the Upstream field. The larger island below uses the shared changes tree. Selecting commits changes the files shown for review. The branch tip determines what Git sends.

The repository rail provides Branch, Push, Update, Commit, Fetch and Pull. Configure tracking via Manage remote URLs. Fetch only downloads refs. Update fetches once and rebases onto the upstream, saving local edits and restoring the index. If integration or restoration stops, inspect the **Versit Update recovery** stash before retrying. Pull requires an explicit strategy.

Push can send another local branch without checking it out. Review Local branch and Upstream, then use Preview Push to check the remote before confirming Push. Initial Push and Pull ranges use locally available tracking refs and show Last fetched. Opening a tile does not fetch. Pull fetches before integrating and requires a clean working copy. Force Push requires separate confirmation and an exact lease. Commit and Push uses a normal push to the configured upstream. If the push fails, the commit remains local. Credential helpers and SSH use system configuration.

## Limits and appearance

Linux is the primary platform. Linked worktrees, detached HEAD and unborn repositories are supported. Bare repositories and submodule management are unavailable. Initialized nested working copies are shown independently. A parent-index gitlink change is omitted. Individual Git output and new-file reads are limited to 2 MiB. Ordinary previews can shorten large patches with a notice. Full diff shows all lines within the 2 MiB response limit. Binary and non-UTF-8 files can be metadata-only. Commit messages are limited to 64 KiB.

Catppuccin Mocha, Latte and live system-following themes are available. The choice is saved locally, with separate browser stores for development and packaged builds. Typography uses Fira Code when installed, with monospace fallbacks.

## Windows x64 preview

To try the portable build, extract the entire ZIP into one folder and run `versit.exe`. Keep `WebView2Loader.dll` next to it if included. Install [Git for Windows](https://gitforwindows.org/) and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Open an existing trusted working copy to browse Changes, branches, Git Log and diffs.

This preview has [platform limits](docs/adr/009-windows-preview.md). Use an external editor to save working files. Commit, Amend, conflict staging, merge, rebase, cherry-pick, stash Pop and Drop, repository creation, cloning and network synchronization are unavailable. Other local Git actions can still modify repositories.

To build from source on Windows, install the [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/), including the C++ build tools and Windows SDK, rustup with the x64 MSVC toolchain, Node.js 26 and the pnpm version pinned in package.json. Run these commands in PowerShell at the repository root.

```powershell
pnpm install --frozen-lockfile
pnpm tauri build --no-bundle
```

## Linux development and verification

Install Git, rustup, Node.js, the pnpm version pinned in package.json and the [Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/), including WebKitGTK 4.1. Rust is pinned in rust-toolchain.toml.

To build a local executable without the development server, run

```sh
pnpm tauri build --debug --no-bundle
```

`pnpm test:e2e` builds the debug executable and runs WebKitWebDriver against temporary repositories in an isolated profile. It requires Python 3, WebKitWebDriver in PATH and a graphical session. Set VERSIT_SCREENSHOTS to an existing directory to save screenshots. For a focused layout check on a dedicated virtual monitor, set `VERSIT_TEST_VIEWPORT` to its physical resolution (for example `780x530`). This mode uses full screen and long repository and branch names. Leave it unset for the full suite. Development checks and safety rules are in [AGENTS.md](AGENTS.md), with product stages in the [implementation plan](docs/implementation-plan.md).
