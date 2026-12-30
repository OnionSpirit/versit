//! Verified history operations. Git owns the sequencer and recovery state.
use crate::{
    GitError, commit, merge,
    repository::{args, command, run},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    ffi::OsString,
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::io::AsyncWriteExt;
type Result<T> = std::result::Result<T, GitError>;
fn invalid() -> GitError {
    GitError {
        code: "staleReplay",
        message: "Git state or the selected branches changed. Refresh and review the operation.",
    }
}
fn blocked() -> GitError {
    GitError {
        code: "replayBlocked",
        message: "A clean working copy and an available local branch are required. Commit or save local changes and refresh.",
    }
}
fn failed() -> GitError {
    GitError {
        code: "replayFailed",
        message: "Git stopped the operation. Review the current branch, conflicts and operation state before continuing.",
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Request {
    Rebase {
        branch: String,
        onto: String,
        interactive: bool,
    },
    CherryPick {
        branch: String,
        commits: Vec<String>,
        mainline: Option<u32>,
    },
    Merge {
        branch: String,
        source: String,
    },
}
impl Request {
    fn branch(&self) -> &str {
        match self {
            Self::Rebase { branch, .. }
            | Self::CherryPick { branch, .. }
            | Self::Merge { branch, .. } => branch,
        }
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub oid: String,
    pub subject: String,
    pub author: String,
    pub message: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub request: Request,
    pub token: String,
    pub head: String,
    pub current_branch: String,
    pub branch_oid: String,
    pub target_oid: String,
    pub commits: Vec<Commit>,
    pub paths: Vec<String>,
    pub mode: Option<String>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StepKind {
    Pick,
    Reword,
    Edit,
    Squash,
    Fixup,
    Drop,
}
impl StepKind {
    fn name(&self) -> &'static str {
        match self {
            Self::Pick => "pick",
            Self::Reword => "reword",
            Self::Edit => "edit",
            Self::Squash => "squash",
            Self::Fixup => "fixup",
            Self::Drop => "drop",
        }
    }
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub oid: String,
    pub action: StepKind,
    pub message: Option<String>,
}
#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    Start {
        request: Request,
        token: String,
        steps: Option<Vec<Step>>,
    },
    Continue {
        token: String,
        confirmed: bool,
    },
    Abort {
        token: String,
        confirmed: bool,
    },
    Skip {
        token: String,
        confirmed: bool,
    },
    Amend {
        token: String,
        confirmed: bool,
        message: Option<String>,
    },
}
fn is_oid(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|c| c.is_ascii_hexdigit())
}
async fn object(root: &Path, value: &str) -> Result<String> {
    if !is_oid(value) {
        return Err(invalid());
    }
    if run(root, args(&["cat-file", "-t", value])).await? != b"commit\n" {
        return Err(invalid());
    }
    Ok(value.to_ascii_lowercase())
}
async fn reference(root: &Path, value: &str, local: bool) -> Result<String> {
    if value.len() > 1024
        || !(value.starts_with("refs/heads/") || (!local && value.starts_with("refs/remotes/")))
        || value.contains('\0')
    {
        return Err(invalid());
    }
    run(root, args(&["check-ref-format", value])).await?;
    let raw = run(
        root,
        args(&["rev-parse", "--verify", &format!("{value}^{{commit}}")]),
    )
    .await?;
    let value = String::from_utf8(raw)
        .map_err(|_| invalid())?
        .trim()
        .to_owned();
    object(root, &value).await
}
async fn metadata(root: &Path, oid: &str) -> Result<Commit> {
    let raw = run(root, args(&["show", "-s", "--format=%an%x00%B", oid, "--"])).await?;
    if raw.len() > 65536 {
        return Err(GitError {
            code: "messageLimit",
            message: "A commit message is too large for the replay preview. Use system Git for this operation.",
        });
    }
    let Some(split) = raw.iter().position(|b| *b == 0) else {
        return Err(invalid());
    };
    let author = String::from_utf8_lossy(&raw[..split]).into_owned();
    let message = String::from_utf8(raw[split + 1..].to_vec()).map_err(|_| invalid())?;
    let message = message.trim_end_matches('\n').to_owned();
    Ok(Commit {
        oid: oid.into(),
        subject: message.lines().next().unwrap_or_default().into(),
        author,
        message,
    })
}
async fn refuse_unsafe(root: &Path, targets: &[String]) -> Result<()> {
    if !merge::clean(root).await? {
        return Err(blocked());
    }
    let staged = run(root, args(&["ls-files", "--stage", "-z"])).await?;
    if staged
        .split(|b| *b == 0)
        .any(|line| line.starts_with(b"160000 "))
    {
        return Err(blocked());
    }
    for target in targets {
        if merge::ignored_collision(root, target).await? {
            return Err(GitError {
                code: "ignoredCollision",
                message: "An intermediate commit overlaps local ignored files. Move those files to a safe location before continuing.",
            });
        }
    }
    Ok(())
}
pub async fn preview(root: &Path, request: &Request) -> Result<Preview> {
    let state = merge::state(root).await?;
    if state.kind != "idle" {
        return Err(blocked());
    }
    let head = state.head.ok_or_else(blocked)?;
    let current = crate::status(root).await?;
    let branch_oid = reference(root, request.branch(), true).await?;
    let branches = crate::branches(root).await?;
    if branches
        .iter()
        .find(|b| b.ref_name == request.branch())
        .is_none_or(|b| b.read_only || (b.worktree.is_some() && !b.current))
    {
        return Err(blocked());
    }
    let mut commits = Vec::new();
    let target_oid = match request {
        Request::Rebase { onto, .. } => {
            let target = reference(root, onto, false).await?;
            if target == branch_oid {
                return Err(GitError {
                    code: "sameBranch",
                    message: "Choose a different branch as the rebase target.",
                });
            }
            let raw = run(
                root,
                args(&[
                    "rev-list",
                    "--reverse",
                    "--topo-order",
                    &branch_oid,
                    &format!("^{target}"),
                    "--",
                ]),
            )
            .await?;
            let text = String::from_utf8(raw).map_err(|_| invalid())?;
            if text.lines().count() > 500 {
                return Err(GitError {
                    code: "replayLimit",
                    message: "The rebase has more than 500 commits. Narrow the range or use system Git.",
                });
            }
            for oid in text.lines() {
                object(root, oid).await?;
                let parents =
                    run(root, args(&["rev-list", "--parents", "-n", "1", oid, "--"])).await?;
                if parents
                    .split(|b| b.is_ascii_whitespace())
                    .filter(|p| !p.is_empty())
                    .count()
                    > 2
                {
                    return Err(GitError {
                        code: "mergeHistory",
                        message: "This rebase includes merge commits. Use system Git with rebase-merges to preserve the merge topology.",
                    });
                }
                commits.push(metadata(root, oid).await?);
            }
            target
        }
        Request::CherryPick {
            commits: oids,
            mainline,
            ..
        } => {
            if oids.is_empty() || oids.len() > 500 {
                return Err(invalid());
            }
            let mut seen = BTreeSet::new();
            for oid in oids {
                let oid = object(root, oid).await?;
                if !seen.insert(oid.clone()) {
                    return Err(invalid());
                }
                let parents = run(
                    root,
                    args(&["rev-list", "--parents", "-n", "1", &oid, "--"]),
                )
                .await?;
                let count = parents
                    .split(|b| b.is_ascii_whitespace())
                    .filter(|p| !p.is_empty())
                    .count()
                    .saturating_sub(1);
                if count > 1 && mainline.is_none_or(|p| p == 0 || p as usize > count) {
                    return Err(GitError {
                        code: "mainlineRequired",
                        message: "Choose the mainline parent before cherry-picking a merge commit.",
                    });
                }
                if count <= 1 && mainline.is_some() {
                    return Err(invalid());
                }
                commits.push(metadata(root, &oid).await?);
            }
            branch_oid.clone()
        }
        Request::Merge { source, .. } => reference(root, source, false).await?,
    };
    if commits
        .iter()
        .map(|commit| commit.message.len() + commit.author.len())
        .sum::<usize>()
        > 2 * 1024 * 1024
    {
        return Err(GitError {
            code: "replayLimit",
            message: "The replay preview exceeds 2 MiB. Narrow the commit range or use system Git.",
        });
    }
    let mut trees = vec![branch_oid.clone(), target_oid.clone()];
    trees.extend(commits.iter().map(|commit| commit.oid.clone()));
    refuse_unsafe(root, &trees).await?;
    let paths = match request {
        Request::CherryPick { mainline, .. } => {
            let mut paths = BTreeSet::new();
            let mut path_bytes = 0;
            for c in &commits {
                let raw = if let Some(parent) = mainline {
                    run(
                        root,
                        args(&[
                            "diff",
                            "--name-only",
                            "-z",
                            &format!("{}^{parent}", c.oid),
                            &c.oid,
                            "--",
                        ]),
                    )
                    .await?
                } else {
                    run(
                        root,
                        args(&[
                            "diff-tree",
                            "--root",
                            "--no-commit-id",
                            "--name-only",
                            "-r",
                            "-z",
                            &c.oid,
                            "--",
                        ]),
                    )
                    .await?
                };
                for path in raw.split(|b| *b == 0).filter(|p| !p.is_empty()) {
                    let path = String::from_utf8_lossy(path).into_owned();
                    if !paths.contains(&path) {
                        path_bytes += path.len();
                        if path_bytes > 2 * 1024 * 1024 {
                            return Err(GitError {
                                code: "replayLimit",
                                message: "The changed-file preview exceeds 2 MiB. Narrow the commit range or use system Git.",
                            });
                        }
                        paths.insert(path);
                    }
                }
            }
            paths.into_iter().collect()
        }
        _ => run(
            root,
            args(&["diff", "--name-only", "-z", &branch_oid, &target_oid, "--"]),
        )
        .await?
        .split(|b| *b == 0)
        .filter(|p| !p.is_empty())
        .map(|p| String::from_utf8_lossy(p).into_owned())
        .collect(),
    };
    let mut fingerprint = format!(
        "{:?}:{head}:{}:{branch_oid}:{target_oid}:{}",
        request, current.branch, state.token
    );
    for c in &commits {
        fingerprint.push_str(&c.oid);
    }
    let token = commit::fingerprint(fingerprint.as_bytes());
    let mode = if matches!(request, Request::Merge { .. }) {
        let is_ancestor = |a: String, b: String| async move {
            command(root)
                .args(["merge-base", "--is-ancestor", &a, &b])
                .stdout(Stdio::null())
                .status()
                .await
                .map(|status| status.success())
                .map_err(|_| failed())
        };
        Some(
            if is_ancestor(target_oid.clone(), branch_oid.clone()).await? {
                "upToDate"
            } else if is_ancestor(branch_oid.clone(), target_oid.clone()).await? {
                "fastForward"
            } else {
                "merge"
            }
            .into(),
        )
    } else {
        None
    };
    Ok(Preview {
        request: request.clone(),
        token,
        head,
        current_branch: current.branch,
        branch_oid,
        target_oid,
        commits,
        paths,
        mode,
    })
}
fn validate_steps(preview: &Preview, steps: &[Step]) -> Result<String> {
    if steps.len() != preview.commits.len() {
        return Err(invalid());
    }
    let expected = preview
        .commits
        .iter()
        .map(|c| c.oid.as_str())
        .collect::<BTreeSet<_>>();
    let actual = steps
        .iter()
        .map(|s| s.oid.as_str())
        .collect::<BTreeSet<_>>();
    if actual != expected || actual.len() != steps.len() {
        return Err(invalid());
    }
    let mut active = false;
    let mut todo = String::new();
    for step in steps {
        if step
            .message
            .as_ref()
            .is_some_and(|s| s.len() > 65536 || s.contains('\0'))
        {
            return Err(invalid());
        }
        if matches!(step.action, StepKind::Reword)
            && step.message.as_ref().is_none_or(|s| s.trim().is_empty())
        {
            return Err(GitError {
                code: "messageRequired",
                message: "Enter a commit message for every reword action.",
            });
        }
        if matches!(step.action, StepKind::Squash | StepKind::Fixup) && !active {
            return Err(GitError {
                code: "invalidTodo",
                message: "Squash and fixup need an earlier commit. Move a pick before this action.",
            });
        }
        if !matches!(step.action, StepKind::Drop) {
            active = true;
        }
        todo.push_str(&format!("{} {}\n", step.action.name(), step.oid));
    }
    if todo.is_empty() {
        todo.push_str("noop\n");
    }
    Ok(todo)
}
fn helper_command() -> Result<OsString> {
    let exe = std::env::current_exe().map_err(|_| failed())?;
    let text = exe.to_str().ok_or_else(failed)?;
    // Git's editor protocol uses a shell command. Only our installed executable
    // and a fixed argument enter this string, never repository data or messages.
    #[cfg(not(test))]
    let mode = "--versit-replay-editor";
    #[cfg(test)]
    let mode = "--exact replay::tests::editor_process --ignored --nocapture --";
    Ok(format!("'{}' {mode}", text.replace('\'', "'\\''")).into())
}
const EDITOR_DIR: &str = "versit-replay-editor";

fn remove_created_plan(path: &Path, steps: &[Step]) {
    // A hook may have put unrelated data in the directory. Only remove the
    // names written by this invocation, and only remove the directory if empty.
    if !path.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
        return;
    }
    for step in steps {
        if step.message.is_some() && matches!(step.action, StepKind::Reword | StepKind::Squash) {
            let _ = std::fs::remove_file(path.join(&step.oid));
        }
    }
    let _ = std::fs::remove_file(path.join("todo"));
    let _ = std::fs::remove_dir(path);
}

async fn execute(root: &Path, values: Vec<OsString>, sequence: Option<&[Step]>) -> Result<()> {
    let gitdir = commit::git_dir(root).await?;
    let rebase = gitdir.join("rebase-merge");
    let private = if sequence.is_some() {
        gitdir.join(EDITOR_DIR)
    } else {
        rebase.join(EDITOR_DIR)
    };
    let mut process = command(root);
    process.env("VERSIT_REPLAY_GITDIR", &gitdir);
    if private.is_dir() {
        process
            .env("GIT_EDITOR", helper_command()?)
            .env("VERSIT_REPLAY_PLAN", &private);
    } else {
        process.env("GIT_EDITOR", ":");
    }
    if sequence.is_some() {
        process.env("GIT_SEQUENCE_EDITOR", helper_command()?);
    }
    let result = process.args(values).stdout(Stdio::null()).status().await;
    if let Some(steps) = sequence {
        // Git removes its own rebase directory on completion or abort, even if
        // the user finishes from a terminal while Versit is closed.
        if rebase.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
            let paused = rebase.join(EDITOR_DIR);
            if paused.try_exists().map_err(|_| invalid())? {
                return Err(invalid());
            }
            std::fs::rename(&private, paused).map_err(|_| failed())?;
        } else {
            remove_created_plan(&private, steps);
        }
    }
    let state = merge::state(root).await?;
    if result.map_err(|_| failed())?.success()
        || (!state.conflicts.is_empty()
            && matches!(state.kind.as_str(), "rebase" | "cherryPick" | "merge"))
    {
        Ok(())
    } else {
        Err(failed())
    }
}
// Recovery can check out both the original tip and commits still in Git's
// todo. Ignored files may have appeared since the operation was started.
async fn check_recovery_ignored(root: &Path, kind: &str) -> Result<()> {
    if run(
        root,
        args(&[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "-z",
        ]),
    )
    .await?
    .is_empty()
    {
        return Ok(());
    }
    let dir = commit::git_dir(root).await?;
    let mut candidates = BTreeSet::new();
    let current = crate::status(root).await?.head.ok_or_else(invalid)?;
    candidates.insert(current);
    let mut metadata = vec![];
    if kind == "rebase" {
        let folder = if dir.join("rebase-merge").is_dir() {
            "rebase-merge"
        } else {
            "rebase-apply"
        };
        metadata.push("REBASE_HEAD".into());
        for name in ["orig-head", "onto", "stopped-sha"] {
            metadata.push(format!("{folder}/{name}"));
        }
        for name in ["git-rebase-todo", "done"] {
            let path = dir.join(folder).join(name);
            if path.is_file() {
                let bytes = read_editor_file(&path).map_err(|_| invalid())?;
                let text = std::str::from_utf8(&bytes).map_err(|_| invalid())?;
                for line in text
                    .lines()
                    .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
                {
                    let mut fields = line.split_whitespace();
                    let action = fields.next();
                    if action == Some("noop") {
                        continue;
                    }
                    let oid = fields.next().ok_or_else(invalid)?;
                    if !(4..=64).contains(&oid.len()) || !oid.bytes().all(|b| b.is_ascii_hexdigit())
                    {
                        return Err(invalid());
                    }
                    candidates.insert(oid.to_owned());
                }
            }
        }
        if folder == "rebase-apply" {
            let original =
                read_editor_file(&dir.join(folder).join("orig-head")).map_err(|_| invalid())?;
            let onto = read_editor_file(&dir.join(folder).join("onto")).map_err(|_| invalid())?;
            let original = std::str::from_utf8(&original)
                .map_err(|_| invalid())?
                .trim();
            let onto = std::str::from_utf8(&onto).map_err(|_| invalid())?.trim();
            if !is_oid(original) || !is_oid(onto) {
                return Err(invalid());
            }
            let bytes = run(
                root,
                args(&[
                    "rev-list",
                    "--max-count=501",
                    original,
                    &format!("^{onto}"),
                    "--",
                ]),
            )
            .await?;
            let text = std::str::from_utf8(&bytes).map_err(|_| invalid())?;
            if text.lines().count() > 500 {
                return Err(invalid());
            }
            candidates.extend(text.lines().map(str::to_owned));
        }
    } else {
        metadata.extend(["sequencer/head", "CHERRY_PICK_HEAD"].map(str::to_owned));
        let todo = dir.join("sequencer/todo");
        if todo.is_file() {
            let bytes = read_editor_file(&todo).map_err(|_| invalid())?;
            for line in std::str::from_utf8(&bytes).map_err(|_| invalid())?.lines() {
                let mut fields = line.split_whitespace();
                if fields.next() != Some("pick") {
                    return Err(invalid());
                }
                let oid = fields.next().ok_or_else(invalid)?;
                if !(4..=64).contains(&oid.len()) || !oid.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err(invalid());
                }
                candidates.insert(oid.to_owned());
            }
        }
    }
    for name in metadata {
        let path = dir.join(name);
        if path.is_file() {
            let bytes = read_editor_file(&path).map_err(|_| invalid())?;
            let oid = std::str::from_utf8(&bytes).map_err(|_| invalid())?.trim();
            if !is_oid(oid) {
                return Err(invalid());
            }
            candidates.insert(oid.to_owned());
        }
    }
    for candidate in candidates {
        let raw = run(
            root,
            args(&["rev-parse", "--verify", &format!("{candidate}^{{commit}}")]),
        )
        .await?;
        let oid = std::str::from_utf8(&raw).map_err(|_| invalid())?.trim();
        if !is_oid(oid) {
            return Err(invalid());
        }
        if merge::ignored_collision(root, oid).await? {
            return Err(GitError {
                code: "ignoredCollision",
                message: "Operation recovery overlaps local ignored files. Move those files to a safe location before continuing, skipping or aborting.",
            });
        }
    }
    Ok(())
}
pub async fn change(root: &Path, action: &Action) -> Result<()> {
    if cfg!(windows) {
        return Err(crate::platform::unsupported());
    }
    match action {
        Action::Start {
            request,
            token,
            steps,
        } => {
            let p = preview(root, request).await?;
            if p.token != *token {
                return Err(invalid());
            }
            let interactive = matches!(
                request,
                Request::Rebase {
                    interactive: true,
                    ..
                }
            );
            let todo = if interactive {
                Some(validate_steps(&p, steps.as_deref().ok_or_else(invalid)?)?)
            } else {
                if steps.is_some() {
                    return Err(invalid());
                }
                None
            };
            // Recheck the whole preview immediately before the first write.
            if preview(root, request).await?.token != *token {
                return Err(invalid());
            }
            let name = request
                .branch()
                .strip_prefix("refs/heads/")
                .ok_or_else(invalid)?;
            if p.current_branch != name {
                crate::branches::change(
                    root,
                    &crate::branches::Request {
                        head: Some(p.head),
                        branch: p.current_branch,
                        action: crate::branches::Action::Switch {
                            name: name.into(),
                            oid: p.branch_oid.clone(),
                        },
                    },
                )
                .await?;
            }
            let switched = crate::status(root).await?;
            if switched.branch != name
                || switched.head.as_deref() != Some(&p.branch_oid)
                || !merge::clean(root).await?
            {
                return Err(invalid());
            }
            match request {
                Request::Rebase { onto, .. }
                    if reference(root, onto, false).await? != p.target_oid =>
                {
                    return Err(invalid());
                }
                Request::Merge { source, .. }
                    if reference(root, source, false).await? != p.target_oid =>
                {
                    return Err(invalid());
                }
                _ => {}
            }
            let mut trees = vec![p.branch_oid.clone(), p.target_oid.clone()];
            trees.extend(p.commits.iter().map(|commit| commit.oid.clone()));
            refuse_unsafe(root, &trees).await?;
            if let Request::Merge { source, .. } = request {
                let p = merge::preview(root, source).await?;
                return merge::change(
                    root,
                    &merge::Action::Start {
                        source: source.clone(),
                        token: p.token,
                    },
                )
                .await;
            }
            let mut values = args(&[
                "-c",
                "rebase.autoStash=false",
                "-c",
                "rebase.updateRefs=false",
                "-c",
                "rebase.abbreviateCommands=false",
                "-c",
                "rerere.autoupdate=false",
                "-c",
                "submodule.recurse=false",
            ]);
            match request {
                Request::Rebase { interactive, .. } => {
                    if let Some(todo) = todo {
                        write_plan(root, &todo, steps.as_deref().unwrap_or_default()).await?;
                    }
                    values.extend(args(&[
                        "rebase",
                        "--merge",
                        "--no-autostash",
                        "--no-update-refs",
                        "--no-rebase-merges",
                        "--no-fork-point",
                        "--reapply-cherry-picks",
                        "--keep-empty",
                        "--empty=stop",
                    ]));
                    if *interactive {
                        values.push("--interactive".into());
                    }
                    values.push(p.target_oid.into());
                }
                Request::CherryPick {
                    commits, mainline, ..
                } => {
                    values.extend(args(&["cherry-pick", "--no-edit"]));
                    if let Some(parent) = mainline {
                        values.extend(args(&["--mainline", &parent.to_string()]));
                    }
                    values.push("--".into());
                    values.extend(commits.iter().map(OsString::from));
                }
                Request::Merge { .. } => unreachable!(),
            }
            execute(root, values, steps.as_deref()).await
        }
        Action::Continue { token, confirmed }
        | Action::Abort { token, confirmed }
        | Action::Skip { token, confirmed }
        | Action::Amend {
            token, confirmed, ..
        } => {
            let state = merge::state(root).await?;
            if !confirmed
                || state.token != *token
                || !matches!(state.kind.as_str(), "rebase" | "cherryPick")
            {
                return Err(invalid());
            }
            let abort = matches!(action, Action::Abort { .. });
            let skip = matches!(action, Action::Skip { .. });
            let amending = matches!(action, Action::Amend { .. });
            if abort && !state.can_abort
                || skip && !state.can_skip
                || amending && !state.can_amend
                || !abort && !skip && !amending && !state.can_continue
            {
                return Err(invalid());
            }
            check_recovery_ignored(root, &state.kind).await?;
            if merge::state(root).await?.token != *token {
                return Err(invalid());
            }
            if matches!(action, Action::Amend { .. }) {
                return amend(root, action).await;
            }
            let verb = if abort {
                "--abort"
            } else if skip {
                "--skip"
            } else {
                "--continue"
            };
            execute(
                root,
                args(&[
                    "-c",
                    "rerere.autoupdate=false",
                    "-c",
                    "submodule.recurse=false",
                    if state.kind == "rebase" {
                        "rebase"
                    } else {
                        "cherry-pick"
                    },
                    verb,
                ]),
                None,
            )
            .await
        }
    }
}
async fn amend(root: &Path, action: &Action) -> Result<()> {
    let dir = commit::git_dir(root).await?;
    if !dir.join("rebase-merge/amend").is_file() {
        return Err(invalid());
    }
    let status = crate::status(root).await?;
    if status
        .files
        .iter()
        .any(|f| f.xy == "??" || f.xy.contains('U'))
    {
        return Err(blocked());
    }
    let Action::Amend { message, .. } = action else {
        return Err(invalid());
    };
    if message
        .as_ref()
        .is_some_and(|m| m.trim().is_empty() || m.len() > 65536 || m.contains('\0'))
    {
        return Err(invalid());
    }
    // This explicit action stages tracked edits only. Untracked data never enters
    // the amended commit implicitly.
    let result = command(root)
        .args(["add", "--update", "--"])
        .stdout(Stdio::null())
        .status()
        .await
        .map_err(|_| failed())?;
    if !result.success() {
        return Err(failed());
    }
    let mut process = command(root);
    let mut values = args(&["commit", "--amend"]);
    if message.is_some() {
        values.extend(args(&["--file", "-"]));
        process.stdin(Stdio::piped());
    } else {
        values.push("--no-edit".into());
    }
    let mut child = process
        .args(values)
        .stdout(Stdio::null())
        .spawn()
        .map_err(|_| failed())?;
    if let Some(message) = message {
        let mut stdin = child.stdin.take().ok_or_else(failed)?;
        stdin
            .write_all(message.as_bytes())
            .await
            .map_err(|_| failed())?;
        drop(stdin);
    }
    if child.wait().await.map_err(|_| failed())?.success() {
        Ok(())
    } else if crate::status(root).await?.head != status.head {
        Err(GitError {
            code: "outcomeUnknown",
            message: "Git changed HEAD before reporting a failure. Review the current commit and working files before retrying.",
        })
    } else {
        Err(failed())
    }
}
async fn write_plan(root: &Path, todo: &str, steps: &[Step]) -> Result<()> {
    let dir = commit::git_dir(root).await?.join(EDITOR_DIR);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&dir)
            .map_err(|_| invalid())?;
    }
    #[cfg(windows)]
    std::fs::create_dir(&dir).map_err(|_| invalid())?;
    let result = (|| {
        write_private(&dir.join("todo"), todo.as_bytes())?;
        for step in steps {
            if let Some(message) = &step.message {
                if matches!(step.action, StepKind::Reword | StepKind::Squash) {
                    write_private(&dir.join(&step.oid), message.as_bytes())?;
                }
            }
        }
        Ok(())
    })();
    if result.is_err() {
        remove_created_plan(&dir, steps);
    }
    result
}
fn write_private(path: &Path, data: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = options.open(path).map_err(|_| invalid())?;
    file.write_all(data).map_err(|_| invalid())
}
/// Called before Tauri initializes. An editor invocation accepts only Git's
/// own todo/message file in the exact working-copy gitdir provided by us.
pub fn editor_helper() -> Option<i32> {
    let mut arguments = std::env::args_os().skip(1);
    if arguments.next().as_deref() != Some(std::ffi::OsStr::new("--versit-replay-editor")) {
        return None;
    }
    Some(
        (|| -> std::io::Result<()> {
            let target = PathBuf::from(
                arguments
                    .next()
                    .ok_or_else(|| std::io::Error::other("Missing editor file"))?,
            );
            if arguments.next().is_some() {
                return Err(std::io::Error::other("Unexpected editor argument"));
            }
            let gitdir = std::env::var_os("VERSIT_REPLAY_GITDIR")
                .map(PathBuf::from)
                .ok_or_else(|| std::io::Error::other("Missing working copy"))?
                .canonicalize()?;
            let plan = std::env::var_os("VERSIT_REPLAY_PLAN").map(PathBuf::from);
            apply_editor(&gitdir, plan.as_deref(), &target)
        })()
        .map_or(1, |()| 0),
    )
}

fn read_editor_file(path: &Path) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > 1024 * 1024 {
        return Err(std::io::Error::other("Invalid editor payload"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.nlink() != 1 {
            return Err(std::io::Error::other("Linked editor payload"));
        }
    }
    let mut bytes = Vec::new();
    file.take(1024 * 1024 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > 1024 * 1024 {
        return Err(std::io::Error::other("Editor payload too large"));
    }
    Ok(bytes)
}
fn apply_editor(gitdir: &Path, plan: Option<&Path>, target: &Path) -> std::io::Result<()> {
    let gitdir = gitdir.canonicalize()?;
    if let Some(plan) = plan {
        let canonical = plan.canonicalize()?;
        if !plan.symlink_metadata()?.is_dir()
            || (canonical != gitdir.join(EDITOR_DIR)
                && canonical != gitdir.join("rebase-merge").join(EDITOR_DIR))
        {
            return Err(std::io::Error::other("Unexpected editor plan"));
        }
    }
    let canonical = target.canonicalize()?;
    if target.symlink_metadata()?.file_type().is_symlink() || !canonical.starts_with(&gitdir) {
        return Err(std::io::Error::other("Unexpected editor file"));
    }
    let relative = canonical
        .strip_prefix(&gitdir)
        .map_err(std::io::Error::other)?;
    let bytes = if relative == Path::new("rebase-merge/git-rebase-todo") {
        let plan = plan.ok_or_else(|| std::io::Error::other("Missing rebase plan"))?;
        read_editor_file(&plan.join("todo"))?
    } else if relative == Path::new("COMMIT_EDITMSG") || relative == Path::new("MERGE_MSG") {
        let done = read_editor_file(&gitdir.join("rebase-merge/done"))
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .unwrap_or_default();
        let Some(plan) = plan else {
            return Ok(());
        };
        let mut selected = None;
        let mut chain = false;
        for (index, line) in done
            .lines()
            .rev()
            .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
            .enumerate()
        {
            let mut fields = line.split_whitespace();
            let action = fields.next().unwrap_or_default();
            let oid = fields.next().unwrap_or_default();
            if index == 0 {
                chain = matches!(action, "squash" | "fixup");
            }
            if chain && action == "drop" {
                continue;
            }
            if !(matches!(action, "squash" | "fixup") && chain || index == 0 && action == "reword")
            {
                break;
            }
            if action == "fixup" {
                continue;
            }
            if !is_oid(oid) {
                return Err(std::io::Error::other("Invalid commit"));
            }
            match read_editor_file(&plan.join(oid)) {
                Ok(bytes) => {
                    selected = Some(bytes);
                    break;
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
        }
        let Some(bytes) = selected else {
            return Ok(());
        };
        bytes
    } else {
        return Err(std::io::Error::other("Unexpected editor file"));
    };
    if bytes.len() > 1024 * 1024 {
        return Err(std::io::Error::other("Editor payload too large"));
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = options.open(&canonical)?;
    let metadata = file.metadata()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.nlink() != 1 {
            return Err(std::io::Error::other("Linked editor target"));
        }
    }
    if !metadata.is_file() {
        return Err(std::io::Error::other("Invalid editor target"));
    }
    file.set_len(0)?;
    use std::io::Write;
    file.write_all(&bytes)
}

#[cfg(all(test, unix))]
mod tests;
