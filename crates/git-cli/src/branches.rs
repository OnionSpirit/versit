use crate::{
    GitError, commit,
    repository::{args, run},
};
use serde::{Deserialize, Serialize};
use std::{ffi::OsString, path::Path};
type Result<T> = std::result::Result<T, GitError>;
fn invalid() -> GitError {
    GitError {
        code: "invalidBranch",
        message: "Check the branch name and refresh the list. The branch or HEAD may have changed.",
    }
}
fn blocked() -> GitError {
    GitError {
        code: "branchBlocked",
        message: "Git rejected the operation. Save local changes, check whether the branch or Git locks are in use, then refresh. Changes are not stashed automatically.",
    }
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub head: Option<String>,
    pub branch: String,
    pub action: Action,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    Create {
        name: String,
        oid: String,
        switch: bool,
    },
    Switch {
        name: String,
        oid: String,
    },
    CheckoutRemote {
        name: String,
        oid: String,
        remote_ref: String,
    },
    Rename {
        name: String,
        oid: String,
        new_name: String,
    },
    Delete {
        name: String,
        oid: String,
    },
    Track {
        name: String,
        oid: String,
        upstream: Option<String>,
        upstream_oid: Option<String>,
    },
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub base: String,
    pub tip: String,
    pub merge_base: String,
}
async fn name(root: &Path, value: &str) -> Result<()> {
    if value.is_empty()
        || value.len() > 1024
        || value.starts_with('-')
        || matches!(value, "HEAD" | "@")
        || value.contains('\0')
        || value.starts_with("refs/")
    {
        return Err(invalid());
    }
    run(
        root,
        args(&["check-ref-format", &format!("refs/heads/{value}")]),
    )
    .await
    .map_err(|_| invalid())?;
    Ok(())
}
async fn object(root: &Path, value: &str) -> Result<()> {
    if !matches!(value.len(), 40 | 64) || !value.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid());
    }
    if run(root, args(&["cat-file", "-t", value])).await? != b"commit\n" {
        return Err(invalid());
    }
    Ok(())
}
async fn check_config_lock(root: &Path) -> Result<()> {
    let mut raw = run(
        root,
        args(&["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    )
    .await?;
    if raw.pop() != Some(b'\n') {
        return Err(invalid());
    }
    let path =
        std::path::PathBuf::from(crate::platform::owned_path_bytes(raw)?).join("config.lock");
    if !path.is_absolute() {
        return Err(invalid());
    }
    if path.try_exists().map_err(|_| blocked())? {
        return Err(GitError {
            code: "configLocked",
            message: "Git configuration is locked. Wait for the other operation to finish and refresh.",
        });
    }
    Ok(())
}

async fn execute(
    root: &Path,
    before: &crate::Status,
    refs: &[crate::Branch],
    values: Vec<OsString>,
) -> Result<()> {
    // Recheck after resolving all arguments, including tracking and worktrees.
    if crate::status(root).await? != *before || crate::branches(root).await? != refs {
        return Err(invalid());
    }
    let switching = values.first().is_some_and(|s| s == "switch");
    let result = crate::repository::command(root)
        .args(values)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .await;
    if matches!(result, Ok(status) if status.success()) {
        return Ok(());
    }
    // Git can move a ref before writing its tracking configuration, or
    // change HEAD before post-checkout fails. Never describe that as a refusal.
    if !matches!(crate::status(root).await, Ok(current) if current==*before)
        || !matches!(crate::branches(root).await, Ok(current) if current==refs)
    {
        return Err(GitError {
            code: "outcomeUnknown",
            message: "Git failed, but the state changed. Check HEAD, branches and tracking settings before retrying.",
        });
    }
    if switching {
        return Err(GitError {
            code: "switchBlocked",
            message: "Git did not switch branches. Check local changes, untracked and ignored files. Commit overlapping changes or move conflicting files manually. Also check Git locks.",
        });
    }
    Err(blocked())
}
pub async fn change(root: &Path, r: &Request) -> Result<()> {
    let dir = commit::git_dir(root).await?;
    commit::check_operation(&dir)?;
    if !run(root, args(&["ls-files", "-u", "-z"])).await?.is_empty() {
        return Err(blocked());
    }
    let status = crate::status(root).await?;
    if status.head != r.head || status.branch != r.branch {
        return Err(invalid());
    }
    let refs = crate::branches(root).await?;
    let write = |values| execute(root, &status, &refs, values);
    let (branch, oid) = match &r.action {
        Action::Create { name, oid, .. }
        | Action::Switch { name, oid }
        | Action::CheckoutRemote { name, oid, .. }
        | Action::Rename { name, oid, .. }
        | Action::Delete { name, oid }
        | Action::Track { name, oid, .. } => (name, oid),
    };
    name(root, branch).await?;
    object(root, oid).await?;
    let existing = refs
        .iter()
        .find(|b| b.ref_name == format!("refs/heads/{branch}"));
    if matches!(
        r.action,
        Action::Create { .. } | Action::CheckoutRemote { .. }
    ) {
        if existing.is_some() {
            return Err(invalid());
        }
    } else if existing.is_none_or(|b| b.read_only || b.oid != *oid) {
        return Err(invalid());
    }
    let other_worktree = existing.is_some_and(|b| b.worktree.is_some() && !b.current);
    if other_worktree {
        return Err(GitError {
            code: "branchBusy",
            message: "The branch is in use in another working copy. Operation unavailable.",
        });
    }
    if !matches!(r.action, Action::Switch { .. }) {
        check_config_lock(root).await?;
    }
    match &r.action {
        Action::Create { switch, .. } => {
            if *switch {
                write(args(&[
                    "switch",
                    "--no-overwrite-ignore",
                    "--no-recurse-submodules",
                    "--no-guess",
                    "--no-track",
                    "-c",
                    branch,
                    oid,
                ]))
                .await
            } else {
                write(args(&["branch", "--no-track", branch, oid])).await
            }
        }
        Action::Switch { .. } => {
            write(args(&[
                "switch",
                "--no-overwrite-ignore",
                "--no-recurse-submodules",
                "--no-guess",
                branch,
            ]))
            .await
        }
        Action::CheckoutRemote { remote_ref, .. } => {
            let target = refs
                .iter()
                .find(|b| {
                    b.kind == "remote" && !b.read_only && b.ref_name == *remote_ref && b.oid == *oid
                })
                .ok_or_else(invalid)?;
            write(args(&[
                "switch",
                "--no-overwrite-ignore",
                "--no-recurse-submodules",
                "--no-guess",
                "--track=direct",
                "-c",
                branch,
                &target.ref_name,
            ]))
            .await
        }
        Action::Rename { new_name, .. } => {
            name(root, new_name).await?;
            if refs
                .iter()
                .any(|b| b.ref_name == format!("refs/heads/{new_name}"))
            {
                return Err(invalid());
            }
            write(args(&["branch", "-m", branch, new_name])).await
        }
        Action::Delete { .. } => {
            if existing.is_some_and(|b| b.worktree.is_some()) {
                return Err(blocked());
            }
            let head = r.head.as_deref().ok_or_else(invalid)?;
            run(root, args(&["merge-base", "--is-ancestor", oid, head]))
                .await
                .map_err(|_| GitError {
                    code: "notMerged",
                    message: "The branch is not merged into the current HEAD. Deletion unavailable.",
                })?;
            write(args(&["branch", "-d", branch])).await
        }
        Action::Track {
            upstream,
            upstream_oid,
            ..
        } => {
            if let Some(upstream) = upstream {
                let target = refs
                    .iter()
                    .find(|b| {
                        b.kind == "remote"
                            && !b.read_only
                            && b.ref_name == *upstream
                            && Some(&b.oid) == upstream_oid.as_ref()
                    })
                    .ok_or_else(invalid)?;
                write(args(&[
                    "branch",
                    &format!("--set-upstream-to={}", target.ref_name),
                    branch,
                ]))
                .await
            } else {
                if upstream_oid.is_some() {
                    return Err(invalid());
                }
                write(args(&["branch", "--unset-upstream", branch])).await
            }
        }
    }
}
pub async fn compare(root: &Path, base: &str, tip: &str) -> Result<Comparison> {
    let refs = crate::branches(root).await?;
    let resolve = |value: &str| {
        refs.iter()
            .find(|b| b.ref_name == value && b.kind != "tag")
            .map(|b| b.oid.clone())
            .ok_or_else(invalid)
    };
    let base = resolve(base)?;
    let tip = resolve(tip)?;
    let ancestors = run(root, args(&["merge-base", "--all", &base, &tip]))
        .await
        .map_err(|_| GitError {
            code: "unrelated",
            message: "The branches have no common ancestor.",
        })?;
    let ancestors = String::from_utf8_lossy(&ancestors);
    let mut lines = ancestors.lines();
    let merge_base = lines.next().ok_or_else(invalid)?.to_owned();
    if lines.next().is_some() {
        return Err(GitError {
            code: "multipleBases",
            message: "The branches have multiple merge bases. Select specific commits to compare.",
        });
    }
    Ok(Comparison {
        base,
        tip,
        merge_base,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
    };
    struct Repo(PathBuf);
    impl Repo {
        fn new() -> Self {
            static ID: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "versit-branches-{}-{}",
                std::process::id(),
                ID.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            let r = Self(path);
            r.git(&["init", "-q", "-b", "main"]);
            for (k, v) in [
                ("user.name", "Test"),
                ("user.email", "test@example.invalid"),
                ("commit.gpgsign", "false"),
                ("core.hooksPath", ".git/hooks"),
            ] {
                r.git(&["config", k, v]);
            }
            fs::write(r.0.join("file"), "base\n").unwrap();
            r.git(&["add", "."]);
            r.git(&["commit", "-qm", "base"]);
            r
        }
        fn git(&self, a: &[&str]) -> String {
            let out = std::process::Command::new("git")
                .args(a)
                .current_dir(&self.0)
                .env("HOME", &self.0)
                .env("XDG_CONFIG_HOME", &self.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8_lossy(&out.stdout)
                .trim_end_matches('\n')
                .to_owned()
        }
        async fn change(&self, action: Action) -> Result<()> {
            let s = crate::status(&self.0).await?;
            change(
                &self.0,
                &Request {
                    head: s.head,
                    branch: s.branch,
                    action,
                },
            )
            .await
        }
        fn oid(&self) -> String {
            self.git(&["rev-parse", "HEAD"])
        }
    }
    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[tokio::test]
    async fn create_switch_tracking_rename_delete_compare() {
        let r = Repo::new();
        let oid = r.oid();
        r.change(Action::Create {
            name: "topic".into(),
            oid: oid.clone(),
            switch: true,
        })
        .await
        .unwrap();
        assert_eq!(r.git(&["branch", "--show-current"]), "topic");
        r.git(&["config", "remote.origin.url", "/does-not-exist"]);
        r.git(&[
            "config",
            "remote.origin.fetch",
            "+refs/heads/*:refs/remotes/origin/*",
        ]);
        r.git(&["update-ref", "refs/remotes/origin/main", &oid]);
        r.change(Action::Track {
            name: "topic".into(),
            oid: oid.clone(),
            upstream: Some("refs/remotes/origin/main".into()),
            upstream_oid: Some(oid.clone()),
        })
        .await
        .unwrap();
        assert!(crate::branches(&r.0).await.unwrap().iter().any(
            |b| b.name == "topic" && b.upstream.as_deref() == Some("refs/remotes/origin/main")
        ));
        r.change(Action::Rename {
            name: "topic".into(),
            oid: oid.clone(),
            new_name: "renamed".into(),
        })
        .await
        .unwrap();
        let comparison = compare(&r.0, "refs/heads/main", "refs/heads/renamed")
            .await
            .unwrap();
        assert_eq!(comparison.merge_base, oid);
        r.change(Action::Switch {
            name: "main".into(),
            oid: oid.clone(),
        })
        .await
        .unwrap();
        r.change(Action::Delete {
            name: "renamed".into(),
            oid,
        })
        .await
        .unwrap();
        assert!(
            !crate::branches(&r.0)
                .await
                .unwrap()
                .iter()
                .any(|b| b.name == "renamed")
        );
    }
    #[tokio::test]
    async fn remote_checkout_tracks_and_rejects_stale_refs_and_local_collisions() {
        let r = Repo::new();
        let oid = r.oid();
        r.git(&["config", "remote.origin.url", "/does-not-exist"]);
        r.git(&[
            "config",
            "remote.origin.fetch",
            "+refs/heads/*:refs/remotes/origin/*",
        ]);
        r.git(&["update-ref", "refs/remotes/origin/topic", &oid]);
        r.git(&["branch", "collision"]);
        let index = fs::read(r.0.join(".git/index")).unwrap();
        let action = |name: &str, oid: &str| Action::CheckoutRemote {
            name: name.into(),
            oid: oid.into(),
            remote_ref: "refs/remotes/origin/topic".into(),
        };
        assert_eq!(
            r.change(action("collision", &oid)).await.unwrap_err().code,
            "invalidBranch"
        );
        assert_eq!(fs::read(r.0.join(".git/index")).unwrap(), index);
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"base\n");
        fs::write(r.0.join("file"), "next\n").unwrap();
        r.git(&["commit", "-qam", "next"]);
        let latest = r.oid();
        r.git(&["update-ref", "refs/remotes/origin/topic", &latest]);
        let status = crate::status(&r.0).await.unwrap();
        assert_eq!(
            r.change(action("topic", &oid)).await.unwrap_err().code,
            "invalidBranch"
        );
        assert_eq!(crate::status(&r.0).await.unwrap(), status);
        assert_eq!(r.git(&["branch", "--show-current"]), "main");
        assert_eq!(r.git(&["rev-parse", "refs/heads/collision"]), oid);
        r.change(action("topic", &latest)).await.unwrap();
        assert_eq!(r.git(&["branch", "--show-current"]), "topic");
        assert_eq!(r.git(&["rev-parse", "HEAD"]), latest);
        assert_eq!(
            r.git(&["rev-parse", "--symbolic-full-name", "@{upstream}"]),
            "refs/remotes/origin/topic"
        );
    }

    #[tokio::test]
    async fn dirty_switch_refusal_and_ignored_file_preservation() {
        let r = Repo::new();
        let oid = r.oid();
        r.git(&["switch", "-qc", "other"]);
        fs::write(r.0.join("file"), "branch\n").unwrap();
        fs::write(r.0.join("ignored"), "tracked\n").unwrap();
        r.git(&["add", "."]);
        r.git(&["commit", "-qm", "other"]);
        let other = r.oid();
        r.git(&["switch", "-q", "main"]);
        fs::write(r.0.join("file"), "dirty\n").unwrap();
        let before = fs::read(r.0.join(".git/index")).unwrap();
        assert!(
            r.change(Action::Switch {
                name: "other".into(),
                oid: other.clone()
            })
            .await
            .is_err()
        );
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"dirty\n");
        assert_eq!(fs::read(r.0.join(".git/index")).unwrap(), before);
        assert_eq!(r.oid(), oid);
        fs::write(r.0.join("file"), "base\n").unwrap();
        fs::write(r.0.join(".git/info/exclude"), "ignored\n").unwrap();
        fs::write(r.0.join("ignored"), "private\n").unwrap();
        assert!(
            r.change(Action::Switch {
                name: "other".into(),
                oid: other
            })
            .await
            .is_err()
        );
        assert_eq!(fs::read(r.0.join("ignored")).unwrap(), b"private\n");
        assert_eq!(r.oid(), oid);
    }
    #[tokio::test]
    async fn rejects_invalid_stale_busy_and_unmerged() {
        let r = Repo::new();
        let oid = r.oid();
        for name in ["-", "@", "@{-1}", "--force", "HEAD", "refs/heads/x", "a..b"] {
            assert!(
                r.change(Action::Create {
                    name: name.into(),
                    oid: oid.clone(),
                    switch: false
                })
                .await
                .is_err()
            );
        }
        r.git(&["branch", "busy"]);
        let worktree = r.0.join("linked");
        r.git(&["worktree", "add", "-q", worktree.to_str().unwrap(), "busy"]);
        let branches = crate::branches(&r.0).await.unwrap();
        assert!(
            branches
                .iter()
                .any(|b| b.name == "busy" && b.worktree.as_deref() == worktree.to_str())
        );
        assert_eq!(
            r.change(Action::Switch {
                name: "busy".into(),
                oid: oid.clone()
            })
            .await
            .unwrap_err()
            .code,
            "branchBusy"
        );
        r.git(&["switch", "-qc", "unmerged"]);
        fs::write(r.0.join("file"), "new\n").unwrap();
        r.git(&["commit", "-qam", "new"]);
        let unmerged = r.oid();
        r.git(&["switch", "-q", "main"]);
        assert_eq!(
            r.change(Action::Delete {
                name: "unmerged".into(),
                oid: unmerged
            })
            .await
            .unwrap_err()
            .code,
            "notMerged"
        );
        assert!(
            r.change(Action::Switch {
                name: "unmerged".into(),
                oid
            })
            .await
            .is_err()
        );
    }
    #[tokio::test]
    async fn newline_worktree_and_tracking_protected_deletion() {
        let r = Repo::new();
        let oid = r.oid();
        r.git(&["branch", "busy"]);
        let linked = r.0.join("line\nbreak");
        r.git(&["worktree", "add", "-q", linked.to_str().unwrap(), "busy"]);
        assert!(
            crate::branches(&r.0)
                .await
                .unwrap()
                .iter()
                .any(|b| b.name == "busy" && b.worktree.as_deref() == linked.to_str())
        );
        r.git(&["branch", "topic"]);
        r.git(&["config", "remote.origin.url", "/does-not-exist"]);
        r.git(&[
            "config",
            "remote.origin.fetch",
            "+refs/heads/*:refs/remotes/origin/*",
        ]);
        r.git(&["update-ref", "refs/remotes/origin/main", &oid]);
        r.change(Action::Track {
            name: "topic".into(),
            oid: oid.clone(),
            upstream: Some("refs/remotes/origin/main".into()),
            upstream_oid: Some(oid.clone()),
        })
        .await
        .unwrap();
        r.change(Action::Track {
            name: "topic".into(),
            oid: oid.clone(),
            upstream: None,
            upstream_oid: None,
        })
        .await
        .unwrap();
        assert!(
            crate::branches(&r.0)
                .await
                .unwrap()
                .iter()
                .find(|b| b.name == "topic")
                .unwrap()
                .upstream
                .is_none()
        );
        fs::write(r.0.join("file"), "next\n").unwrap();
        r.git(&["commit", "-qam", "next"]);
        let new = r.oid();
        r.git(&["branch", "protected", &new]);
        r.change(Action::Track {
            name: "protected".into(),
            oid: new.clone(),
            upstream: Some("refs/remotes/origin/main".into()),
            upstream_oid: Some(oid),
        })
        .await
        .unwrap();
        assert_eq!(
            r.change(Action::Delete {
                name: "protected".into(),
                oid: new
            })
            .await
            .unwrap_err()
            .code,
            "branchBlocked"
        );
        assert!(
            crate::branches(&r.0)
                .await
                .unwrap()
                .iter()
                .any(|b| b.name == "protected")
        );
    }

    #[tokio::test]
    async fn locked_config_does_not_partially_rename_branch() {
        let r = Repo::new();
        r.git(&["branch", "--track", "topic", "main"]);
        let lock = r.0.join(".git/config.lock");
        fs::write(&lock, b"other process").unwrap();
        let err = r
            .change(Action::Rename {
                name: "topic".into(),
                oid: r.oid(),
                new_name: "elsewhere".into(),
            })
            .await
            .unwrap_err();
        assert_eq!(err.code, "configLocked");
        assert_eq!(r.git(&["rev-parse", "refs/heads/topic"]), r.oid());
        assert_eq!(r.git(&["config", "branch.topic.merge"]), "refs/heads/main");
        assert_eq!(fs::read(lock).unwrap(), b"other process");
    }

    #[tokio::test]
    async fn invalid_utf8_cannot_target_a_different_ref() {
        use std::{ffi::OsStr, os::unix::ffi::OsStrExt};
        let r = Repo::new();
        r.git(&["branch", "bad�"]);
        let path =
            r.0.join(".git/refs/heads")
                .join(OsStr::from_bytes(b"bad\xff"));
        fs::write(&path, format!("{}\n", r.oid())).unwrap();
        let refs = crate::branches(&r.0).await.unwrap();
        assert_eq!(
            refs.iter()
                .filter(|b| b.ref_name == "refs/heads/bad�")
                .count(),
            1
        );
        let invalid = refs
            .iter()
            .find(|b| b.name != "bad�" && b.name != "main")
            .unwrap();
        assert!(
            r.change(Action::Delete {
                name: invalid.name.clone(),
                oid: r.oid()
            })
            .await
            .is_err()
        );
        assert_eq!(r.git(&["rev-parse", "refs/heads/bad�"]), r.oid());
        assert!(path.exists());
    }
    #[tokio::test]
    async fn failing_hook_after_switch_reports_changed_state() {
        use std::os::unix::fs::PermissionsExt;
        let r = Repo::new();
        let hook = r.0.join(".git/hooks/post-checkout");
        fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
        let result = r
            .change(Action::Create {
                name: "topic".into(),
                oid: r.oid(),
                switch: true,
            })
            .await;
        assert_eq!(result.unwrap_err().code, "outcomeUnknown");
        assert_eq!(r.git(&["branch", "--show-current"]), "topic");
    }
}
