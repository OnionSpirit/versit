mod drop;
#[cfg(unix)]
mod stack;
#[cfg(windows)]
#[path = "stash/stack_windows.rs"]
mod stack;
use crate::{
    GitError, HistoryFile, commit,
    repository::{args, command, run},
};
use serde::{Deserialize, Serialize};
use std::{path::Path, process::Stdio};
type Result<T> = std::result::Result<T, GitError>;
fn stale() -> GitError {
    GitError {
        code: "staleStash",
        message: "HEAD or the stash entry changed. Refresh the list before retrying.",
    }
}
fn failed() -> GitError {
    GitError {
        code: "stashFailed",
        message: "Git did not complete the stash operation. Check the working copy before retrying.",
    }
}
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub oid: String,
    pub index: usize,
    pub message: String,
    pub can_drop: bool,
    pub pop_token: Option<String>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub head: Option<String>,
    pub branch: String,
    pub action: Action,
}
#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    Push {
        message: String,
        include_untracked: bool,
    },
    Apply {
        index: usize,
        oid: String,
    },
    Pop {
        token: String,
        index: usize,
        oid: String,
        confirmed: bool,
    },
    Drop {
        index: usize,
        oid: String,
        confirmed: bool,
    },
}
#[derive(Debug, Serialize)]
pub struct Outcome {
    pub conflicts: Vec<String>,
    pub oid: Option<String>,
}
fn valid_oid(oid: &str) -> bool {
    matches!(oid.len(), 40 | 64) && oid.bytes().all(|b| b.is_ascii_hexdigit())
}
pub async fn list(root: &Path) -> Result<Vec<Entry>> {
    crate::repository::validate(root).await?;
    let bytes = run(
        root,
        args(&["stash", "list", "--format=%H%x00%gs%x00", "-z"]),
    )
    .await?;
    let mut fields = bytes.split(|b| *b == 0);
    let mut entries = Vec::new();
    while let Some(hash) = fields.next() {
        if hash.is_empty() {
            if fields.clone().all(|p| p.is_empty()) {
                break;
            } else {
                continue;
            }
        }
        let oid = std::str::from_utf8(hash).map_err(|_| stale())?.to_owned();
        if !valid_oid(&oid) {
            return Err(stale());
        }
        let message = String::from_utf8_lossy(fields.next().ok_or_else(stale)?).into_owned();
        entries.push(Entry {
            oid,
            can_drop: false,
            pop_token: None,
            index: entries.len(),
            message,
        });
    }
    // Unsupported storage still allows inspection and Apply. An interrupted
    // ref update makes even the apparent position of the newest stash suspect.
    if let Err(error) = stack::authorize(root, &mut entries).await
        && error.code == "stashRecovery"
    {
        return Err(error);
    }
    Ok(entries)
}
async fn checked(root: &Path, index: usize, oid: &str) -> Result<()> {
    if !valid_oid(oid)
        || !list(root)
            .await?
            .iter()
            .any(|e| e.index == index && e.oid == oid)
    {
        return Err(stale());
    }
    Ok(())
}
#[derive(Debug, Serialize)]
pub struct StashFiles {
    pub layer: crate::Layer,
    pub oid: String,
    pub parent: Option<String>,
    pub files: Vec<HistoryFile>,
}

async fn parents(root: &Path, oid: &str) -> Result<Vec<String>> {
    let output = run(
        root,
        args(&[
            "show",
            "--no-patch",
            "--no-show-signature",
            "--format=%P",
            oid,
            "--",
        ]),
    )
    .await?;
    let ids: Vec<_> = std::str::from_utf8(&output)
        .map_err(|_| stale())?
        .split_whitespace()
        .map(str::to_owned)
        .collect();
    if ids.iter().any(|id| !valid_oid(id)) {
        return Err(stale());
    }
    Ok(ids)
}

pub async fn diff(root: &Path, index: usize, oid: &str) -> Result<Vec<StashFiles>> {
    checked(root, index, oid).await?;
    // A stash stores tracked work against its original HEAD and untracked
    // files in an optional, independent root commit. Never diff that root
    // against HEAD, which would turn unrelated files into deletions.
    let ids = parents(root, oid).await?;
    if !matches!(ids.len(), 2 | 3) {
        return Err(stale());
    }
    // Keep both sides of a staged edit reverted in the worktree.
    let mut groups = Vec::new();
    for (layer, base, tip) in [
        (crate::Layer::Staged, ids[0].as_str(), ids[1].as_str()),
        (crate::Layer::Unstaged, ids[1].as_str(), oid),
    ] {
        let files = crate::history::changed(root, tip, Some(base)).await?;
        if !files.is_empty() {
            groups.push(StashFiles {
                layer,
                oid: tip.into(),
                parent: Some(base.into()),
                files,
            });
        }
    }
    if let Some(extra) = ids.get(2) {
        if !parents(root, extra).await?.is_empty() {
            return Err(stale());
        }
        groups.push(StashFiles {
            layer: crate::Layer::Untracked,
            oid: extra.clone(),
            parent: None,
            files: crate::history::changed(root, extra, None).await?,
        });
    }
    groups.retain(|group| !group.files.is_empty());
    Ok(groups)
}
pub async fn change(root: &Path, r: &Request) -> Result<Outcome> {
    let dir = commit::git_dir(root).await?;
    commit::check_operation(&dir)?;
    let before = crate::status(root).await?;
    if before.head != r.head || before.branch != r.branch {
        return Err(stale());
    }
    if before.head.is_none()
        || before
            .files
            .iter()
            .any(|f| f.xy.contains('U') || matches!(f.xy.as_str(), "AA" | "DD"))
    {
        return Err(failed());
    }
    let entries = list(root).await?;
    let mut stack_edit = None;
    let mut values = match &r.action {
        Action::Push {
            message,
            include_untracked,
        } => {
            if message.len() > 65536 || message.contains('\0') {
                return Err(failed());
            }
            if !before
                .files
                .iter()
                .any(|f| f.xy != "??" || *include_untracked)
            {
                return Err(GitError {
                    code: "emptyStash",
                    message: "No changes to stash.",
                });
            }
            let mut v = args(&["stash", "push", "--message", message]);
            if *include_untracked {
                v.push("--include-untracked".into())
            }
            v
        }
        Action::Apply { index, oid } => {
            checked(root, *index, oid).await?;
            args(&["stash", "apply", oid])
        }
        Action::Pop {
            token,
            index,
            oid,
            confirmed,
        } => {
            if !confirmed {
                return Err(GitError {
                    code: "confirmation",
                    message: "Confirm applying and removing the stash entry.",
                });
            }
            let entry = entries.get(*index).ok_or_else(stale)?;
            if entry.oid != *oid || entry.pop_token.as_ref() != Some(token) {
                return Err(stale());
            }
            if entries.len() > 1 {
                stack_edit = Some(stack::prepare(root, &entries, *index).await?);
            }
            args(&["stash", "apply", oid])
        }
        Action::Drop {
            index,
            oid,
            confirmed,
        } => {
            if !confirmed {
                return Err(GitError {
                    code: "confirmation",
                    message: "Confirm deletion of the stash entry.",
                });
            }
            if !entries.get(*index).is_some_and(|entry| entry.can_drop) {
                return Err(stale());
            }
            return drop::remove(root, &entries, *index, oid).await;
        }
    };
    values.push("--".into());
    // Stash internally feeds pathspecs to clean. Inherited literal mode breaks
    // removal of untracked paths containing spaces. No user pathspec is used.
    values.splice(
        0..0,
        args(&["--no-literal-pathspecs", "-c", "submodule.recurse=false"]),
    );
    if crate::status(root).await? != before || list(root).await? != entries {
        return Err(stale());
    }
    let result = command(root)
        .args(values)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map_err(|_| failed())?;
    let after = crate::status(root).await?;
    let conflicts = after
        .files
        .iter()
        .filter(|f| f.xy.contains('U') || matches!(f.xy.as_str(), "AA" | "DD"))
        .map(|f| f.path.clone())
        .collect::<Vec<_>>();
    let now = list(root).await?;
    match &r.action {
        Action::Pop { index, oid, .. } => {
            if now != entries || after.head != before.head || after.branch != before.branch {
                return Err(GitError {
                    code: "stashPopIncomplete",
                    message: "The stash or checkout changed while applying. Changes may be present. The application did not remove the stash entry. Refresh and inspect the working copy before retrying.",
                });
            }
            if !conflicts.is_empty() {
                return Ok(Outcome {
                    conflicts,
                    oid: Some(oid.clone()),
                });
            }
            if !result.success() {
                return Err(GitError {
                    code: "stashPopFailed",
                    message: "Git did not finish applying the stash. The entry was kept. Inspect the working copy before retrying.",
                });
            }
            if commit::check_operation(&dir).is_err() || crate::status(root).await? != after {
                return Err(GitError {
                    code: "stashPopIncomplete",
                    message: "Changes were applied, but the working copy changed before removal. The stash entry was kept. Refresh and inspect it before retrying.",
                });
            }
            let removed = match stack_edit {
                Some(edit) => edit.finish(root, oid).await,
                None => drop::remove(root, &entries, *index, oid).await,
            };
            removed.map_err(|error| GitError {
                code: "stashPopIncomplete",
                message: if error.code == "outcomeUnknown" {
                    "Changes were applied, but removal could not be confirmed. Refresh and inspect the stash list before retrying."
                } else {
                    "Changes were applied, but the stash entry could not be removed. The entry was kept. Refresh and inspect it before retrying."
                },
            })
        }
        Action::Apply { oid, .. } => {
            if now != entries {
                return Err(stale());
            }
            if !result.success() && conflicts.is_empty() {
                return Err(failed());
            }
            Ok(Outcome {
                conflicts,
                oid: Some(oid.clone()),
            })
        }
        Action::Push { .. } => {
            if !result.success() {
                return Err(failed());
            }
            let oid = now
                .first()
                .filter(|_| {
                    now.len() == entries.len() + 1
                        && now[1..].iter().zip(&entries).all(|(a, b)| a.oid == b.oid && a.message == b.message)
                })
                .ok_or(GitError {
                    code: "outcomeUnknown",
                    message: "The stash list differs from the expected result after saving. Check entries and working files.",
                })?
                .oid
                .clone();
            Ok(Outcome {
                conflicts,
                oid: Some(oid),
            })
        }
        Action::Drop { .. } => unreachable!("drop completes in its own ref transaction"),
    }
}

#[cfg(test)]
mod tests {
    mod pop_tests;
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
            let r = Self(std::env::temp_dir().join(format!(
                "versit-stash-{}-{}",
                std::process::id(),
                ID.fetch_add(1, Ordering::Relaxed)
            )));
            fs::create_dir(&r.0).unwrap();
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
        fn git(&self, a: &[&str]) -> Vec<u8> {
            let out = self.external(a);
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            out.stdout
        }
        fn external(&self, a: &[&str]) -> std::process::Output {
            std::process::Command::new("git")
                .args(a)
                .current_dir(&self.0)
                .env("HOME", &self.0)
                .env("XDG_CONFIG_HOME", &self.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .output()
                .unwrap()
        }
        async fn change(&self, action: Action) -> Result<Outcome> {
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
    }
    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[tokio::test]
    async fn pop_applies_then_deletes_only_after_confirmation() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "staged\n").unwrap();
        r.git(&["add", "file"]);
        fs::write(r.0.join("file"), "working\n").unwrap();
        r.git(&["stash", "push", "-m", "pop me"]);
        let entry = list(&r.0).await.unwrap().remove(0);
        let head = r.git(&["rev-parse", "HEAD"]);
        let index = r.git(&["ls-files", "--stage"]);
        assert!(
            r.change(Action::Pop {
                token: entry.pop_token.clone().unwrap(),
                index: 0,
                oid: entry.oid.clone(),
                confirmed: false
            })
            .await
            .is_err()
        );
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"base\n");
        assert_eq!(list(&r.0).await.unwrap(), vec![entry]);
        let entry = list(&r.0).await.unwrap().remove(0);
        let result = r
            .change(Action::Pop {
                token: entry.pop_token.clone().unwrap(),
                index: 0,
                oid: entry.oid.clone(),
                confirmed: true,
            })
            .await
            .unwrap();
        assert!(result.conflicts.is_empty());
        assert_eq!(result.oid, Some(entry.oid));
        assert!(list(&r.0).await.unwrap().is_empty());
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"working\n");
        assert_eq!(r.git(&["ls-files", "--stage"]), index);
        assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
    }
    #[tokio::test]
    async fn pop_preserves_the_entry_after_conflict_or_failed_apply() {
        for conflict in [false, true] {
            let r = Repo::new();
            fs::write(r.0.join("file"), "stashed\n").unwrap();
            r.git(&["stash", "push"]);
            let entries = list(&r.0).await.unwrap();
            fs::write(r.0.join("file"), "other\n").unwrap();
            if conflict {
                r.git(&["commit", "-qam", "other"]);
            }
            let head = r.git(&["rev-parse", "HEAD"]);
            let result = r
                .change(Action::Pop {
                    token: entries[0].pop_token.clone().unwrap(),
                    index: 0,
                    oid: entries[0].oid.clone(),
                    confirmed: true,
                })
                .await;
            if conflict {
                assert_eq!(result.unwrap().conflicts, ["file"]);
                assert!(!r.git(&["ls-files", "-u"]).is_empty());
            } else {
                assert_eq!(result.unwrap_err().code, "stashPopFailed");
                assert_eq!(fs::read(r.0.join("file")).unwrap(), b"other\n");
            }
            assert_eq!(list(&r.0).await.unwrap(), entries);
            assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
        }
    }
    #[tokio::test]
    async fn pop_rejects_stale_entry_and_foreign_locks_before_apply() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "first\n").unwrap();
        r.git(&["stash", "push"]);
        let first = list(&r.0).await.unwrap().remove(0);
        fs::write(r.0.join("file"), "second\n").unwrap();
        r.git(&["stash", "push"]);
        let entries = list(&r.0).await.unwrap();
        assert!(
            r.change(Action::Pop {
                index: 0,
                oid: first.oid,
                token: first.pop_token.unwrap(),
                confirmed: true,
            })
            .await
            .is_err()
        );
        assert_eq!(list(&r.0).await.unwrap(), entries);
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"base\n");

        // A foreign lock on either file must prevent application, and survive.
        for path in [".git/refs/stash.lock", ".git/logs/refs/stash.lock"] {
            fs::write(r.0.join(path), b"other client").unwrap();
            assert!(
                r.change(Action::Pop {
                    index: 1,
                    oid: entries[1].oid.clone(),
                    token: entries[1].pop_token.clone().unwrap(),
                    confirmed: true,
                })
                .await
                .is_err()
            );
            assert_eq!(fs::read(r.0.join(path)).unwrap(), b"other client");
            fs::remove_file(r.0.join(path)).unwrap();
            assert_eq!(list(&r.0).await.unwrap(), entries);
            assert_eq!(fs::read(r.0.join("file")).unwrap(), b"base\n");
        }
    }
    #[tokio::test]
    async fn pop_rejects_a_changed_head_before_applying() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "saved\n").unwrap();
        r.git(&["stash", "push"]);
        let entry = list(&r.0).await.unwrap().remove(0);
        let before = crate::status(&r.0).await.unwrap();
        r.git(&["commit", "--allow-empty", "-qm", "advanced"]);
        let head = r.git(&["rev-parse", "HEAD"]);
        let result = change(
            &r.0,
            &Request {
                head: before.head,
                branch: before.branch,
                action: Action::Pop {
                    token: entry.pop_token.clone().unwrap(),
                    index: 0,
                    oid: entry.oid.clone(),
                    confirmed: true,
                },
            },
        )
        .await;
        assert_eq!(result.unwrap_err().code, "staleStash");
        assert_eq!(list(&r.0).await.unwrap(), vec![entry]);
        assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"base\n");
    }
    #[tokio::test]
    async fn preview_keeps_staged_content_even_when_worktree_reverts_it() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "only in index\n").unwrap();
        r.git(&["add", "file"]);
        fs::write(r.0.join("file"), "base\n").unwrap();
        r.git(&["stash", "push", "-m", "two layers"]);
        let entry = list(&r.0).await.unwrap().remove(0);
        let groups = diff(&r.0, 0, &entry.oid).await.unwrap();
        assert_eq!(groups.len(), 2);
        for (group, expected) in [
            (&groups[0], "+only in index"),
            (&groups[1], "-only in index"),
        ] {
            let patch = crate::commit_diff(
                &r.0,
                group.oid.clone(),
                group.parent.clone(),
                group.files[0].id.clone(),
            )
            .await
            .unwrap();
            assert!(patch.patch.contains(expected));
        }
        assert_eq!(r.git(&["show", ":file"]), b"base\n");
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"base\n");
    }
    #[tokio::test]
    async fn push_diff_apply_keep_and_confirmed_drop() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "changed\n").unwrap();
        fs::write(r.0.join("new file"), "new\n").unwrap();
        r.change(Action::Push {
            message: "saved".into(),
            include_untracked: true,
        })
        .await
        .unwrap();
        let entries = list(&r.0).await.unwrap();
        assert_eq!(entries.len(), 1);
        assert!(!r.0.join("new file").exists());
        let before = r.git(&["ls-files", "--stage"]);
        let groups = diff(&r.0, 0, &entries[0].oid).await.unwrap();
        assert_eq!(groups.len(), 2);
        for (group, path, expected) in [
            (&groups[0], "file", "+changed"),
            (&groups[1], "new file", "+new"),
        ] {
            assert_eq!(group.files.len(), 1);
            assert_eq!(group.files[0].path, path);
            let patch = crate::commit_diff(
                &r.0,
                group.oid.clone(),
                group.parent.clone(),
                group.files[0].id.clone(),
            )
            .await
            .unwrap();
            assert!(patch.patch.contains(expected));
        }
        assert_eq!(before, r.git(&["ls-files", "--stage"]));
        assert_eq!(r.git(&["status", "--porcelain"]), b"");
        assert_eq!(
            diff(&r.0, 1, &entries[0].oid).await.unwrap_err().code,
            "staleStash"
        );
        let oid = entries[0].oid.clone();
        r.change(Action::Apply {
            index: 0,
            oid: oid.clone(),
        })
        .await
        .unwrap();
        assert_eq!(list(&r.0).await.unwrap(), entries);
        assert_eq!(fs::read(r.0.join("new file")).unwrap(), b"new\n");
        assert!(
            r.change(Action::Drop {
                index: 0,
                oid: oid.clone(),
                confirmed: false
            })
            .await
            .is_err()
        );
        r.change(Action::Drop {
            index: 0,
            oid,
            confirmed: true,
        })
        .await
        .unwrap();
        assert!(list(&r.0).await.unwrap().is_empty());
    }
    #[tokio::test]
    async fn conflict_preserves_stash_and_reports_paths() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "stashed\n").unwrap();
        r.change(Action::Push {
            message: "conflict".into(),
            include_untracked: false,
        })
        .await
        .unwrap();
        let entries = list(&r.0).await.unwrap();
        fs::write(r.0.join("file"), "committed\n").unwrap();
        r.git(&["commit", "-qam", "other"]);
        let out = r
            .change(Action::Apply {
                index: 0,
                oid: entries[0].oid.clone(),
            })
            .await
            .unwrap();
        assert_eq!(out.conflicts, ["file"]);
        assert_eq!(list(&r.0).await.unwrap(), entries);
        assert!(!r.git(&["ls-files", "-u"]).is_empty());
    }
    #[tokio::test]
    async fn untracked_is_opt_in_and_stale_oid_rejected() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "first\n").unwrap();
        fs::write(r.0.join("new"), "private").unwrap();
        r.change(Action::Push {
            message: "first".into(),
            include_untracked: false,
        })
        .await
        .unwrap();
        assert!(r.0.join("new").exists());
        let first = list(&r.0).await.unwrap().remove(0);
        fs::write(r.0.join("file"), "second\n").unwrap();
        r.change(Action::Push {
            message: "second".into(),
            include_untracked: false,
        })
        .await
        .unwrap();
        assert!(
            r.change(Action::Drop {
                index: 0,
                oid: first.oid,
                confirmed: true
            })
            .await
            .is_err()
        );
        assert_eq!(list(&r.0).await.unwrap().len(), 2);
    }
    #[tokio::test]
    async fn prepared_drop_locks_out_system_git_and_abort_releases_lock() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "first").unwrap();
        r.git(&["stash", "push", "-m", "first"]);
        let initial = list(&r.0).await.unwrap();
        assert!(initial[0].can_drop);
        let mut transaction = drop::prepare(&r.0, &initial[0].oid).await.unwrap();
        assert!(!r.external(&["stash", "drop", "stash@{0}"]).status.success());
        assert!(
            !r.external(&["update-ref", "refs/stash", "HEAD"])
                .status
                .success()
        );
        assert_eq!(list(&r.0).await.unwrap(), initial);
        drop(transaction.stdin.take());
        transaction.wait().await.unwrap();
        assert_eq!(list(&r.0).await.unwrap(), initial);
        assert!(!r.0.join(".git/refs/stash.lock").exists());
    }
    #[tokio::test]
    async fn concurrent_push_and_restored_tip_do_not_delete_other_records() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "first").unwrap();
        r.git(&["stash", "push", "-m", "first"]);
        let initial = list(&r.0).await.unwrap();
        let oid = &initial[0].oid;
        fs::write(r.0.join("file"), "second").unwrap();
        r.git(&["stash", "push", "-m", "other"]);
        let two = r.git(&["stash", "list", "--format=%H %gs"]);
        assert!(drop::remove(&r.0, &initial, 0, oid).await.is_err());
        assert_eq!(r.git(&["stash", "list", "--format=%H %gs"]), two);
        // Same tip OID as before, but two additional records in its reflog.
        r.git(&["stash", "store", "-m", "first", oid]);
        let three = list(&r.0).await.unwrap();
        assert_eq!(three.len(), 3);
        assert_eq!(&three[0].oid, oid);
        assert!(three.iter().all(|e| !e.can_drop));
        assert!(drop::remove(&r.0, &initial, 0, oid).await.is_err());
        assert!(
            r.change(Action::Drop {
                index: 0,
                oid: oid.clone(),
                confirmed: true
            })
            .await
            .is_err()
        );
        assert_eq!(list(&r.0).await.unwrap(), three);
        assert!(!r.0.join(".git/refs/stash.lock").exists());
    }
    #[tokio::test]
    async fn packed_stash_still_readable_but_cannot_be_deleted() {
        let r = Repo::new();
        fs::write(r.0.join("file"), "first").unwrap();
        r.git(&["stash", "push"]);
        r.git(&["pack-refs", "--all"]);
        let initial = list(&r.0).await.unwrap();
        assert!(!initial[0].can_drop);
        assert!(
            r.change(Action::Drop {
                index: 0,
                oid: initial[0].oid.clone(),
                confirmed: true
            })
            .await
            .is_err()
        );
        assert_eq!(list(&r.0).await.unwrap(), initial);
    }
    #[tokio::test]
    async fn linked_worktree_shares_stash_without_touching_nested_repo() {
        let r = Repo::new();
        let linked = r.0.join("linked space");
        r.git(&[
            "worktree",
            "add",
            "-q",
            "-b",
            "linked",
            linked.to_str().unwrap(),
        ]);
        fs::write(linked.join("file"), "linked edit\n").unwrap();
        let state = crate::status(&linked).await.unwrap();
        change(
            &linked,
            &Request {
                head: state.head,
                branch: state.branch,
                action: Action::Push {
                    message: "linked".into(),
                    include_untracked: true,
                },
            },
        )
        .await
        .unwrap();
        assert_eq!(list(&r.0).await.unwrap().len(), 1);
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"base\n");
        assert!(linked.join(".git").exists());
        let nested = r.0.join("nested");
        fs::create_dir(&nested).unwrap();
        assert!(
            std::process::Command::new("git")
                .args(["init", "-q"])
                .arg(&nested)
                .env("HOME", &r.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .status()
                .unwrap()
                .success()
        );
        fs::write(nested.join("valuable"), "private").unwrap();
        fs::write(r.0.join("file"), "parent edit\n").unwrap();
        r.change(Action::Push {
            message: "parent".into(),
            include_untracked: true,
        })
        .await
        .unwrap();
        assert_eq!(fs::read(nested.join("valuable")).unwrap(), b"private");
    }
}
