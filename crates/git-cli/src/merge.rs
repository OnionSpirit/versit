use crate::{
    GitError, commit,
    repository::{args, command, run},
};
use serde::{Deserialize, Serialize};
#[cfg(unix)]
use std::fs;
use std::{path::Path, process::Stdio};
type Result<T> = std::result::Result<T, GitError>;
fn stale() -> GitError {
    GitError {
        code: "staleMerge",
        message: "Git state changed or the operation is unavailable. Refresh and review the data.",
    }
}
fn failed() -> GitError {
    GitError {
        code: "mergeFailed",
        message: "Git did not complete the operation. Check HEAD, the index and merge state before retrying.",
    }
}
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub kind: String,
    pub token: String,
    pub head: Option<String>,
    pub other: Option<String>,
    pub conflicts: Vec<String>,
    pub can_continue: bool,
    pub can_abort: bool,
    pub can_skip: bool,
    pub can_amend: bool,
    pub diagnostic: Option<String>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub source: String,
    pub oid: String,
    pub head: String,
    pub mode: String,
    pub paths: Vec<String>,
    pub token: String,
}
#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    Start { source: String, token: String },
    Continue { token: String, confirmed: bool },
    Abort { token: String, confirmed: bool },
}
fn oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}
#[cfg(windows)]
fn read(_: &Path) -> Result<Vec<u8>> {
    Err(crate::platform::unsupported())
}
#[cfg(unix)]
fn read(path: &Path) -> Result<Vec<u8>> {
    use std::{io::Read, os::unix::fs::OpenOptionsExt};
    let f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| stale())?;
    if !f.metadata().map_err(|_| stale())?.is_file() {
        return Err(stale());
    }
    let mut bytes = vec![];
    f.take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| stale())?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err(stale());
    }
    Ok(bytes)
}
pub async fn state(root: &Path) -> Result<State> {
    let s = crate::status(root).await?;
    state_for_status(root, &s).await
}
pub async fn state_for_status(root: &Path, s: &crate::Status) -> Result<State> {
    let dir = commit::git_dir(root).await?;
    let mut hash = Vec::new();
    hash.extend_from_slice(format!("{:?}", s).as_bytes());
    let drop = crate::replay::drop_recovery(root).await?;
    let mut kinds = vec![];
    let mut other = None;
    let mut unsupported = false;
    for (marker, kind) in [
        ("MERGE_HEAD", "merge"),
        ("rebase-merge", "rebase"),
        ("rebase-apply", "rebase"),
        ("CHERRY_PICK_HEAD", "cherryPick"),
        ("REVERT_HEAD", "revert"),
        ("versit-pending", "unsupported"),
        ("MERGE_AUTOSTASH", "unsupported"),
        ("rebase-apply/applying", "unsupported"),
        ("BISECT_START", "unsupported"),
    ] {
        let p = dir.join(marker);
        if !p.try_exists().map_err(|_| stale())? {
            continue;
        }
        kinds.push(kind);
        hash.extend_from_slice(marker.as_bytes());
        if p.is_file() {
            let data = read(&p)?;
            hash.extend_from_slice(&data);
            if marker == "MERGE_HEAD" {
                let text = String::from_utf8_lossy(&data);
                let value = text.trim();
                if oid(value) {
                    other = Some(value.to_owned())
                } else {
                    unsupported = true
                }
            }
        } else {
            for child in [
                "head-name",
                "onto",
                "orig-head",
                "stopped-sha",
                "git-rebase-todo",
                "done",
                "autostash",
            ] {
                let child = p.join(child);
                if child.try_exists().map_err(|_| stale())? {
                    hash.extend_from_slice(&read(&child)?);
                }
            }
        }
    }
    for name in ["REBASE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"] {
        let p = dir.join(name);
        if p.try_exists().map_err(|_| stale())?
            && (name != "REBASE_HEAD" || kinds.contains(&"rebase"))
        {
            let data = read(&p)?;
            hash.extend_from_slice(&data);
            let text = String::from_utf8_lossy(&data).trim().to_owned();
            if other.is_none() && oid(&text) {
                other = Some(text);
            }
        }
    }
    if dir.join("sequencer").try_exists().map_err(|_| stale())? {
        let todo = read(&dir.join("sequencer/todo"))?;
        let valid = std::str::from_utf8(&todo).ok().is_some_and(|text| {
            text.lines()
                .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
                .all(|line| {
                    let mut fields = line.split_whitespace();
                    matches!(fields.next(), Some("pick" | "revert"))
                        && fields.next().is_some_and(|value| {
                            (4..=64).contains(&value.len())
                                && value.bytes().all(|b| b.is_ascii_hexdigit())
                        })
                })
        });
        let reverting = std::str::from_utf8(&todo).ok().is_some_and(|text| {
            text.lines()
                .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
                .all(|line| line.starts_with("revert "))
        });
        kinds.push(if valid {
            if reverting { "revert" } else { "cherryPick" }
        } else {
            "unsupported"
        });
        hash.extend_from_slice(&todo);
        for name in ["head", "abort-safety", "opts"] {
            let path = dir.join("sequencer").join(name);
            if path.try_exists().map_err(|_| stale())? {
                hash.extend_from_slice(&read(&path)?);
            }
        }
    }
    if kinds.contains(&"rebase") {
        let metadata = if dir.join("rebase-merge").is_dir() {
            dir.join("rebase-merge")
        } else {
            dir.join("rebase-apply")
        };
        let valid = ["head-name", "onto", "orig-head"]
            .iter()
            .all(|name| metadata.join(name).is_file());
        if !valid {
            unsupported = true;
        }
        if metadata.ends_with("rebase-merge") {
            for name in ["git-rebase-todo", "done"] {
                let file = metadata.join(name);
                if file.is_file() {
                    let todo = read(&file)?;
                    unsupported |= !std::str::from_utf8(&todo).ok().is_some_and(|text| {
                        text.lines()
                            .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
                            .all(|line| {
                                let mut fields = line.split_whitespace();
                                matches!(
                                    fields.next(),
                                    Some(
                                        "pick"
                                            | "reword"
                                            | "edit"
                                            | "squash"
                                            | "fixup"
                                            | "drop"
                                            | "noop"
                                    )
                                )
                            })
                    });
                }
            }
        }
    }
    if drop.is_none()
        && (dir
            .join("rebase-merge/autostash")
            .try_exists()
            .map_err(|_| stale())?
            || dir
                .join("rebase-apply/autostash")
                .try_exists()
                .map_err(|_| stale())?)
    {
        unsupported = true;
    }
    if kinds.contains(&"merge") && (s.head.is_none() || other.is_none()) {
        unsupported = true;
    }
    if let Some(ref tip) = other {
        unsupported |= run(root, args(&["cat-file", "-t", tip])).await? != b"commit\n";
    }
    let unmerged = run(root, args(&["ls-files", "-u", "-z"])).await?;
    hash.extend_from_slice(&unmerged);
    let mut conflicts = Vec::new();
    for record in unmerged.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let Some(tab) = record.iter().position(|b| *b == b'\t') else {
            return Err(stale());
        };
        let path = String::from_utf8_lossy(&record[tab + 1..]).into_owned();
        if !conflicts.contains(&path) {
            conflicts.push(path);
        }
    }
    if let Some(drop) = &drop {
        hash.extend_from_slice(format!("{drop:?}").as_bytes());
        if !kinds.contains(&"rebase") {
            kinds.push("dropRestore");
        }
    }
    kinds.sort();
    kinds.dedup();
    let kind = if unsupported || kinds.len() > 1 {
        "unsupported"
    } else {
        kinds.first().copied().unwrap_or(if conflicts.is_empty() {
            "idle"
        } else {
            "unmerged"
        })
    };
    // A content token, not just status flags, also invalidates confirmation after edits.
    if kind != "idle" {
        hash.extend_from_slice(&run(root, args(&["ls-files", "--stage", "-z"])).await?);
        hash.extend_from_slice(
            &run(
                root,
                args(&[
                    "diff",
                    "--binary",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--ignore-submodules=none",
                ]),
            )
            .await?,
        );
        for name in ["MERGE_MSG", "ORIG_HEAD"] {
            let p = dir.join(name);
            if p.try_exists().map_err(|_| stale())? {
                hash.extend_from_slice(&read(&p)?);
            }
        }
    }
    let merge = kind == "merge" && other.is_some();
    let replay = matches!(kind, "rebase" | "cherryPick" | "revert" | "dropRestore");
    let mut hidden = false;
    if merge || replay {
        hidden = hidden_index(root).await?;
        let staged = run(root, args(&["ls-files", "--stage", "-z"])).await?;
        // Gitlinks carry nested data that the parent diff cannot fingerprint.
        hidden |= staged.split(|b| *b == 0).any(|r| r.starts_with(b"160000 "));
        match tracked_bytes(root, s).await {
            Ok(bytes) => hash.extend_from_slice(&bytes),
            Err(_) => hidden = true,
        }
    }

    Ok(State {
        kind: kind.into(),
        token: commit::fingerprint(&hash),
        head: s.head.clone(),
        other,
        can_continue: (merge || replay)
            && conflicts.is_empty()
            && !hidden
            && !(kind == "rebase"
                && dir.join("rebase-merge/amend").is_file()
                && !s.files.is_empty()),
        can_abort: (merge || replay)
            && !hidden
            && !(kind == "dropRestore"
                && drop
                    .as_ref()
                    .is_some_and(|d| d.rewritten.is_none() || d.stash.is_none())),
        can_skip: matches!(kind, "rebase" | "cherryPick") && !hidden,
        can_amend: kind == "rebase"
            && conflicts.is_empty()
            && !hidden
            && dir.join("rebase-merge/amend").is_file(),
        conflicts,
        diagnostic: if hidden {
            Some("Cannot verify all working files, or the index contains hidden paths or a submodule. Check local data, then complete or abort the merge using system Git.".into())
        } else if matches!(kind, "unsupported" | "unmerged") {
            Some("Complete this operation using system Git. Resolve all conflicting files before continuing.".into())
        } else if kind == "dropRestore"
            && drop
                .as_ref()
                .is_some_and(|d| d.rewritten.is_none() || d.stash.is_none())
        {
            Some("Git stopped or finished outside Versit. Review the current branch and local changes, resolve any conflicts, then continue to clear the recovery record. This does not change Git state.".into())
        } else if kind == "dropRestore" {
            Some("Resolve the local changes saved before Drop, then continue. The autostash remains in the stash list until you remove it.".into())
        } else {
            None
        },
    })
}
async fn ancestor(root: &Path, a: &str, b: &str) -> Result<bool> {
    let status = command(root)
        .args(["merge-base", "--is-ancestor", a, b])
        .stdout(Stdio::null())
        .status()
        .await
        .map_err(|_| failed())?;
    match status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(failed()),
    }
}
pub(crate) async fn hidden_index(root: &Path) -> Result<bool> {
    let entries = run(root, args(&["ls-files", "-v", "-z"])).await?;
    Ok(entries
        .split(|b| *b == 0)
        .filter(|r| !r.is_empty())
        .any(|r| r[0] == b'S' || r[0].is_ascii_lowercase()))
}
pub(crate) async fn clean(root: &Path) -> Result<bool> {
    if hidden_index(root).await? {
        return Ok(false);
    }
    Ok(run(
        root,
        args(&[
            "status",
            "--porcelain=v2",
            "-z",
            "--untracked-files=all",
            "--ignore-submodules=none",
        ]),
    )
    .await?
    .is_empty())
}
#[cfg(windows)]
pub(crate) async fn tracked_bytes(_: &Path, _: &crate::Status) -> Result<Vec<u8>> {
    Err(crate::platform::unsupported())
}
#[cfg(unix)]
pub(crate) async fn tracked_bytes(root: &Path, status: &crate::Status) -> Result<Vec<u8>> {
    let mut paths = Vec::new();
    for file in &status.files {
        paths.extend_from_slice(&file.raw);
        paths.push(0);
        if let Some(old) = &file.old {
            paths.extend_from_slice(old);
            paths.push(0);
        }
    }
    let root = root.to_path_buf();
    tokio::task::spawn_blocking(move || {
        use sha2::{Digest, Sha256};
        use std::{
            ffi::{CString, OsStr},
            io::Read,
            os::{
                fd::{AsRawFd, FromRawFd},
                unix::{
                    ffi::OsStrExt,
                    fs::{MetadataExt, OpenOptionsExt},
                },
            },
        };
        let parent = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY)
            .open(root)
            .map_err(|_| stale())?;
        let paths = paths
            .split(|b| *b == 0)
            .filter(|p| !p.is_empty())
            .collect::<std::collections::BTreeSet<_>>();
        let mut hash = Sha256::new();
        let mut remaining = 16 * 1024 * 1024;
        for path in paths {
            hash.update((path.len() as u64).to_le_bytes());
            hash.update(path);
            let components = Path::new(OsStr::from_bytes(path))
                .components()
                .collect::<Vec<_>>();
            let mut dir = parent.try_clone().map_err(|_| stale())?;
            for (i, c) in components.iter().enumerate() {
                let std::path::Component::Normal(c) = c else {
                    return Err(stale());
                };
                let c = CString::new(c.as_bytes()).map_err(|_| stale())?;
                let last = i + 1 == components.len();
                let flags = libc::O_RDONLY
                    | libc::O_CLOEXEC
                    | libc::O_NOFOLLOW
                    | libc::O_NONBLOCK
                    | if last { 0 } else { libc::O_DIRECTORY };
                let fd = unsafe { libc::openat(dir.as_raw_fd(), c.as_ptr(), flags) };
                if fd < 0 {
                    if std::io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT) {
                        hash.update(b"absent");
                        break;
                    }
                    return Err(stale());
                }
                let mut file = unsafe { fs::File::from_raw_fd(fd) };
                if !last {
                    dir = file;
                    continue;
                }
                let meta = file.metadata().map_err(|_| stale())?;
                if !meta.is_file() || meta.len() > 2 * 1024 * 1024 || meta.len() > remaining {
                    return Err(stale());
                }
                let mut data = Vec::new();
                Read::by_ref(&mut file)
                    .take(2 * 1024 * 1024 + 1)
                    .read_to_end(&mut data)
                    .map_err(|_| stale())?;
                let after = file.metadata().map_err(|_| stale())?;
                if data.len() as u64 != meta.len()
                    || meta.len() != after.len()
                    || meta.mode() != after.mode()
                    || meta.mtime() != after.mtime()
                    || meta.mtime_nsec() != after.mtime_nsec()
                {
                    return Err(stale());
                }
                remaining -= data.len() as u64;
                hash.update(b"file");
                hash.update(meta.mode().to_le_bytes());
                hash.update((data.len() as u64).to_le_bytes());
                hash.update(data);
            }
        }
        Ok(hash.finalize().to_vec())
    })
    .await
    .map_err(|_| stale())?
}
pub(crate) async fn ignored_collision(root: &Path, target: &str) -> Result<bool> {
    let ignored = run(
        root,
        args(&[
            "ls-files",
            "--others",
            "--ignored",
            "--directory",
            "--exclude-standard",
            "-z",
        ]),
    )
    .await?;
    if ignored.is_empty() {
        return Ok(false);
    }
    let tree = run(root, args(&["ls-tree", "-r", "--name-only", "-z", target])).await?;
    let mut tree = tree
        .split(|b| *b == 0)
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>();
    tree.sort_unstable();
    for path in ignored.split(|b| *b == 0).filter(|p| !p.is_empty()) {
        let path = path.strip_suffix(b"/").unwrap_or(path);
        // A lower-bound lookup covers the exact path and any incoming child.
        let pos = tree.partition_point(|p| *p < path);
        if tree.get(pos).is_some_and(|p| *p == path) {
            return Ok(true);
        }
        let mut prefix = path.to_vec();
        prefix.push(b'/');
        let child = tree.partition_point(|p| *p < prefix.as_slice());
        if tree.get(child).is_some_and(|p| p.starts_with(&prefix)) {
            return Ok(true);
        }
        // A file in the incoming tree can replace an ignored file's ancestor.
        for (i, b) in path.iter().enumerate() {
            if *b == b'/' && tree.binary_search(&&path[..i]).is_ok() {
                return Ok(true);
            }
        }
    }
    Ok(false)
}
pub async fn preview(root: &Path, source: &str) -> Result<Preview> {
    if source.len() > 4096
        || source.contains('\0')
        || !(source.starts_with("refs/heads/") || source.starts_with("refs/remotes/"))
    {
        return Err(stale());
    }
    run(root, args(&["check-ref-format", source])).await?;
    let state = state(root).await?;
    if state.kind != "idle" || !clean(root).await? {
        return Err(stale());
    }
    let head = state.head.ok_or_else(stale)?;
    let raw = run(
        root,
        args(&["rev-parse", "--verify", &format!("{source}^{{commit}}")]),
    )
    .await?;
    let target = String::from_utf8(raw)
        .map_err(|_| stale())?
        .trim()
        .to_owned();
    if !oid(&target) {
        return Err(stale());
    }
    if ignored_collision(root, &target).await? {
        return Err(GitError {
            code: "ignoredCollision",
            message: "The source overlaps local ignored files. Move them to a safe location before merging.",
        });
    }
    let mode = if ancestor(root, &target, &head).await? {
        "upToDate"
    } else if ancestor(root, &head, &target).await? {
        "fastForward"
    } else {
        "merge"
    };
    let base = run(root, args(&["merge-base", &head, &target])).await?;
    let base = String::from_utf8(base)
        .map_err(|_| stale())?
        .trim()
        .to_owned();
    if !oid(&base) {
        return Err(stale());
    }
    let paths = run(
        root,
        args(&["diff", "--name-only", "-z", &base, &target, "--"]),
    )
    .await?
    .split(|b| *b == 0)
    .filter(|b| !b.is_empty())
    .map(|b| String::from_utf8_lossy(b).into_owned())
    .collect();
    let token =
        commit::fingerprint(format!("{}:{source}:{head}:{target}:{mode}", state.token).as_bytes());
    Ok(Preview {
        source: source.into(),
        oid: target,
        head,
        mode: mode.into(),
        paths,
        token,
    })
}
pub async fn change(root: &Path, action: &Action) -> Result<()> {
    // A non-fast-forward merge would leave a state we cannot safely resume.
    if cfg!(windows) {
        return Err(crate::platform::unsupported());
    }
    let values = match action {
        Action::Start { source, token } => {
            let p = preview(root, source).await?;
            if p.token != *token {
                return Err(stale());
            }
            if p.mode == "upToDate" {
                return Ok(());
            }
            let latest = crate::status(root).await?;
            if latest.head.as_deref() != Some(&p.head) || !latest.files.is_empty() {
                return Err(stale());
            }
            let branch = latest.branch;
            if !branch.starts_with("detached ") {
                let status = command(root)
                    .args([
                        "config",
                        "--get-all",
                        &format!("branch.{branch}.mergeOptions"),
                    ])
                    .stdout(Stdio::null())
                    .status()
                    .await
                    .map_err(|_| failed())?;
                if status.code() != Some(1) {
                    return Err(GitError {
                        code: "mergeOptions",
                        message: "The branch defines mergeOptions. Use system Git to merge safely.",
                    });
                }
            }
            let mut v = args(&[
                "-c",
                "merge.autoStash=false",
                "-c",
                "rerere.autoupdate=false",
                "-c",
                "submodule.recurse=false",
                "merge",
                "--no-autostash",
                "--no-edit",
                "--no-overwrite-ignore",
            ]);
            if p.mode == "fastForward" {
                v.push("--ff-only".into())
            } else {
                v.extend(args(&["--no-ff", "--no-commit"]))
            }
            v.push(p.oid.into());
            v
        }
        Action::Continue { token, confirmed } => {
            let s = state(root).await?;
            if !confirmed || s.kind != "merge" || s.token != *token || !s.can_continue {
                return Err(stale());
            }
            args(&["merge", "--continue"])
        }
        Action::Abort { token, confirmed } => {
            let s = state(root).await?;
            if !confirmed || s.kind != "merge" || s.token != *token || !s.can_abort {
                return Err(stale());
            }
            args(&[
                "-c",
                "merge.autoStash=false",
                "-c",
                "submodule.recurse=false",
                "merge",
                "--abort",
            ])
        }
    };
    let mut process = command(root);
    if matches!(action, Action::Continue { .. }) {
        // Ask Git to recheck MERGE_HEAD itself and use the prepared message.
        process.env("GIT_EDITOR", ":");
    }
    let result = process
        .args(values)
        .stdout(Stdio::null())
        .status()
        .await
        .map_err(|_| failed())?;
    if !result.success() {
        let s = state(root).await?;
        if matches!(action, Action::Start { .. }) && s.kind == "merge" && !s.conflicts.is_empty() {
            return Ok(());
        }
        return Err(failed());
    }
    Ok(())
}
#[cfg(test)]
mod tests;
