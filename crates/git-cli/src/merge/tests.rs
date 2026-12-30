use super::*;
use std::{
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};
struct Repo(PathBuf);
impl Repo {
    fn new() -> Self {
        static ID: AtomicU64 = AtomicU64::new(0);
        let r = Self(std::env::temp_dir().join(format!(
            "versit-merge-{}-{}",
            std::process::id(),
            ID.fetch_add(1, Ordering::Relaxed)
        )));
        fs::create_dir(&r.0).unwrap();
        r.git(&["init", "-q", "-b", "main"]);
        for (k, v) in [
            ("user.name", "Test"),
            ("user.email", "test@example.invalid"),
            ("commit.gpgsign", "false"),
        ] {
            r.git(&["config", k, v]);
        }
        fs::write(r.0.join("file"), "base\n").unwrap();
        r.git(&["add", "."]);
        r.git(&["commit", "-qm", "base"]);
        r
    }
    fn git(&self, a: &[&str]) -> Vec<u8> {
        let o = std::process::Command::new("git")
            .args(a)
            .current_dir(&self.0)
            .env("HOME", &self.0)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .output()
            .unwrap();
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        o.stdout
    }
    fn side(&self, conflict: bool) {
        self.git(&["switch", "-qc", "side"]);
        fs::write(
            self.0.join(if conflict { "file" } else { "side" }),
            "side\n",
        )
        .unwrap();
        self.git(&["add", "."]);
        self.git(&["commit", "-qm", "side"]);
        self.git(&["switch", "-q", "main"]);
    }
    async fn start(&self) -> Result<()> {
        let p = preview(&self.0, "refs/heads/side").await?;
        change(
            &self.0,
            &Action::Start {
                source: p.source,
                token: p.token,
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
async fn fast_forward_and_dirty_refusal() {
    let r = Repo::new();
    r.side(false);
    let p = preview(&r.0, "refs/heads/side").await.unwrap();
    assert_eq!(p.mode, "fastForward");
    fs::write(r.0.join("file"), "private").unwrap();
    assert!(
        change(
            &r.0,
            &Action::Start {
                source: p.source,
                token: p.token
            }
        )
        .await
        .is_err()
    );
    assert_eq!(fs::read(r.0.join("file")).unwrap(), b"private");
    fs::write(r.0.join("file"), "base\n").unwrap();
    r.start().await.unwrap();
    assert_eq!(r.git(&["rev-parse", "HEAD"]), r.git(&["rev-parse", "side"]));
}
#[tokio::test]
async fn ordinary_merge_reopens_then_commits_real_index() {
    let r = Repo::new();
    r.side(false);
    fs::write(r.0.join("main"), "main").unwrap();
    r.git(&["add", "."]);
    r.git(&["commit", "-qm", "main"]);
    assert_eq!(
        preview(&r.0, "refs/heads/side").await.unwrap().mode,
        "merge"
    );
    r.start().await.unwrap();
    let s = state(&r.0).await.unwrap();
    assert_eq!(s.kind, "merge");
    assert!(s.can_continue);
    assert_eq!(state(&r.0).await.unwrap(), s);
    assert!(
        change(
            &r.0,
            &Action::Continue {
                token: s.token.clone(),
                confirmed: false
            }
        )
        .await
        .is_err()
    );
    change(
        &r.0,
        &Action::Continue {
            token: s.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(state(&r.0).await.unwrap().kind, "idle");
    assert_eq!(
        String::from_utf8(r.git(&["rev-list", "--parents", "-1", "HEAD"]))
            .unwrap()
            .split_whitespace()
            .count(),
        3
    );
}
#[tokio::test]
async fn conflict_abort_confirmation_and_stale_content() {
    let r = Repo::new();
    r.side(true);
    fs::write(r.0.join("file"), "main\n").unwrap();
    r.git(&["commit", "-qam", "main"]);
    r.start().await.unwrap();
    let s = state(&r.0).await.unwrap();
    assert_eq!(s.conflicts, ["file"]);
    assert!(!s.can_continue);
    assert!(s.can_abort);
    assert!(
        change(
            &r.0,
            &Action::Abort {
                token: s.token.clone(),
                confirmed: false
            }
        )
        .await
        .is_err()
    );
    fs::write(r.0.join("file"), "resolution\n").unwrap();
    assert!(
        change(
            &r.0,
            &Action::Abort {
                token: s.token,
                confirmed: true
            }
        )
        .await
        .is_err()
    );
    let updated = state(&r.0).await.unwrap();
    change(
        &r.0,
        &Action::Abort {
            token: updated.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(fs::read(r.0.join("file")).unwrap(), b"main\n");
}
#[tokio::test]
async fn stash_conflict_has_no_continue_or_abort() {
    let r = Repo::new();
    fs::write(r.0.join("file"), "saved\n").unwrap();
    r.git(&["stash", "push"]);
    fs::write(r.0.join("file"), "committed\n").unwrap();
    r.git(&["commit", "-qam", "other"]);
    let _ = command(&r.0)
        .args(["stash", "apply"])
        .stdout(Stdio::null())
        .status()
        .await
        .unwrap();
    let s = state(&r.0).await.unwrap();
    assert_eq!(s.kind, "unmerged");
    assert!(!s.can_continue && !s.can_abort);
    assert!(!r.git(&["stash", "list"]).is_empty());
}
#[tokio::test]
async fn external_rebase_and_autostash_fail_closed() {
    let r = Repo::new();
    fs::create_dir(r.0.join(".git/rebase-merge")).unwrap();
    let s = state(&r.0).await.unwrap();
    assert_eq!(s.kind, "unsupported");
    assert!(!s.can_continue && !s.can_abort);
    fs::remove_dir(r.0.join(".git/rebase-merge")).unwrap();
    fs::write(r.0.join(".git/MERGE_HEAD"), r.git(&["rev-parse", "HEAD"])).unwrap();
    fs::write(
        r.0.join(".git/MERGE_AUTOSTASH"),
        r.git(&["rev-parse", "HEAD"]),
    )
    .unwrap();
    assert_eq!(state(&r.0).await.unwrap().kind, "unsupported");
}
#[tokio::test]
async fn ignored_file_is_not_overwritten_and_stale_ref_is_rejected() {
    let r = Repo::new();
    r.side(false);
    fs::write(r.0.join(".git/info/exclude"), "side\n").unwrap();
    fs::write(r.0.join("side"), "valuable ignored contents").unwrap();
    assert!(r.start().await.is_err());
    assert_eq!(
        fs::read(r.0.join("side")).unwrap(),
        b"valuable ignored contents"
    );
    fs::remove_file(r.0.join("side")).unwrap();
    let p = preview(&r.0, "refs/heads/side").await.unwrap();
    r.git(&["branch", "-f", "side", "HEAD"]);
    assert!(
        change(
            &r.0,
            &Action::Start {
                source: p.source,
                token: p.token
            }
        )
        .await
        .is_err()
    );
}
#[tokio::test]
async fn both_merge_modes_preserve_ignored_collision_head_and_index() {
    for divergent in [false, true] {
        let r = Repo::new();
        r.side(false);
        if divergent {
            fs::write(r.0.join("main"), "local history").unwrap();
            r.git(&["add", "main"]);
            r.git(&["commit", "-qm", "main"]);
        }
        fs::write(r.0.join(".git/info/exclude"), "side\n").unwrap();
        let before = preview(&r.0, "refs/heads/side").await.unwrap();
        assert_eq!(before.mode, if divergent { "merge" } else { "fastForward" });
        fs::write(r.0.join("side"), "valuable ignored contents").unwrap();
        let head = r.git(&["rev-parse", "HEAD"]);
        let index = r.git(&["ls-files", "--stage", "-z"]);
        let index_bytes = fs::read(r.0.join(".git/index")).unwrap();
        assert!(
            change(
                &r.0,
                &Action::Start {
                    source: before.source,
                    token: before.token
                }
            )
            .await
            .is_err()
        );
        assert_eq!(
            fs::read(r.0.join("side")).unwrap(),
            b"valuable ignored contents"
        );
        assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
        assert_eq!(r.git(&["ls-files", "--stage", "-z"]), index);
        assert_eq!(fs::read(r.0.join(".git/index")).unwrap(), index_bytes);
        assert!(!r.0.join(".git/MERGE_HEAD").exists());
    }
}
#[tokio::test]
async fn hidden_index_paths_block_start_and_abort() {
    let r = Repo::new();
    r.side(false);
    r.git(&["update-index", "--assume-unchanged", "file"]);
    fs::write(r.0.join("file"), "hidden changes").unwrap();
    assert!(r.start().await.is_err());
    fs::write(r.0.join(".git/MERGE_HEAD"), r.git(&["rev-parse", "side"])).unwrap();
    let s = state(&r.0).await.unwrap();
    assert!(!s.can_continue && !s.can_abort);
    assert!(s.diagnostic.is_some());
    assert_eq!(fs::read(r.0.join("file")).unwrap(), b"hidden changes");
}
#[tokio::test]
async fn gitlink_merge_cannot_abort_without_external_data_review() {
    let r = Repo::new();
    r.side(false);
    let head = String::from_utf8(r.git(&["rev-parse", "HEAD"]))
        .unwrap()
        .trim()
        .to_owned();
    r.git(&[
        "update-index",
        "--add",
        "--cacheinfo",
        &format!("160000,{head},nested"),
    ]);
    fs::write(r.0.join(".git/MERGE_HEAD"), r.git(&["rev-parse", "side"])).unwrap();
    let s = state(&r.0).await.unwrap();
    assert_eq!(s.kind, "merge");
    assert!(!s.can_abort && !s.can_continue);
    assert!(s.diagnostic.unwrap().contains("submodule"));
    assert!(
        change(
            &r.0,
            &Action::Abort {
                token: s.token,
                confirmed: true
            }
        )
        .await
        .is_err()
    );
    assert!(
        String::from_utf8(r.git(&["ls-files", "--stage"]))
            .unwrap()
            .contains("160000")
    );
}
#[tokio::test]
async fn binary_conflict_overwrite_invalidates_abort_confirmation() {
    let r = Repo::new();
    fs::write(r.0.join("file"), b"base\0").unwrap();
    r.git(&["commit", "-qam", "binary base"]);
    r.git(&["switch", "-qc", "side"]);
    fs::write(r.0.join("file"), b"side\0").unwrap();
    r.git(&["commit", "-qam", "side"]);
    r.git(&["switch", "-q", "main"]);
    fs::write(r.0.join("file"), b"main\0").unwrap();
    r.git(&["commit", "-qam", "main"]);
    r.start().await.unwrap();
    let s = state(&r.0).await.unwrap();
    assert!(s.can_abort);
    assert_eq!(s.conflicts, ["file"]);
    let head = r.git(&["rev-parse", "HEAD"]);
    let index = r.git(&["ls-files", "--stage", "-z"]);
    fs::write(r.0.join("file"), b"external binary\0data").unwrap();
    assert!(
        change(
            &r.0,
            &Action::Abort {
                token: s.token,
                confirmed: true
            }
        )
        .await
        .is_err()
    );
    assert_eq!(
        fs::read(r.0.join("file")).unwrap(),
        b"external binary\0data"
    );
    assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
    assert_eq!(r.git(&["ls-files", "--stage", "-z"]), index);
    let s = state(&r.0).await.unwrap();
    assert!(s.can_abort);
    fs::remove_file(r.0.join("file")).unwrap();
    assert!(
        change(
            &r.0,
            &Action::Abort {
                token: s.token,
                confirmed: true
            }
        )
        .await
        .is_err()
    );
}
#[tokio::test]
async fn actual_rebase_reports_replayed_commit_as_other() {
    let r = Repo::new();
    r.side(true);
    fs::write(r.0.join("file"), "main changes\n").unwrap();
    r.git(&["commit", "-qam", "replay this"]);
    let replay = String::from_utf8(r.git(&["rev-parse", "HEAD"]))
        .unwrap()
        .trim()
        .to_owned();
    let status = command(&r.0)
        .args(["rebase", "side"])
        .stdout(Stdio::null())
        .status()
        .await
        .unwrap();
    assert!(!status.success());
    let s = state(&r.0).await.unwrap();
    assert_eq!(s.kind, "rebase");
    assert_eq!(s.other, Some(replay));
    assert_eq!(
        s.head,
        Some(
            String::from_utf8(r.git(&["rev-parse", "side"]))
                .unwrap()
                .trim()
                .into()
        )
    );
    assert!(!s.can_continue && s.can_abort && s.can_skip);
}
#[tokio::test]
async fn uncertain_worktree_file_disables_abort() {
    use std::os::unix::fs::symlink;
    let r = Repo::new();
    r.side(false);
    fs::write(r.0.join("main"), "main").unwrap();
    r.git(&["add", "main"]);
    r.git(&["commit", "-qm", "main"]);
    r.start().await.unwrap();
    fs::remove_file(r.0.join("file")).unwrap();
    symlink("side", r.0.join("file")).unwrap();
    let s = state(&r.0).await.unwrap();
    assert!(!s.can_abort);
    assert!(s.diagnostic.is_some());
}
#[tokio::test]
async fn ignored_parent_collision_checks_child_prefix_separately() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "side"]);
    fs::create_dir(r.0.join("collision")).unwrap();
    fs::write(r.0.join("collision/nested"), "incoming").unwrap();
    fs::write(r.0.join("collision-"), "sorts first").unwrap();
    r.git(&["add", "."]);
    r.git(&["commit", "-qm", "directory"]);
    r.git(&["switch", "-q", "main"]);
    fs::write(r.0.join(".git/info/exclude"), "collision\n").unwrap();
    fs::write(r.0.join("collision"), "keep me").unwrap();
    assert!(r.start().await.is_err());
    assert_eq!(fs::read(r.0.join("collision")).unwrap(), b"keep me");
}
#[tokio::test]
async fn unrelated_large_file_does_not_disable_abort() {
    let r = Repo::new();
    fs::write(r.0.join("large"), vec![b'a'; 2 * 1024 * 1024 + 1]).unwrap();
    r.git(&["add", "large"]);
    r.git(&["commit", "-qm", "large unchanged"]);
    r.side(false);
    fs::write(r.0.join("main"), "main").unwrap();
    r.git(&["add", "main"]);
    r.git(&["commit", "-qm", "main"]);
    r.start().await.unwrap();
    assert!(state(&r.0).await.unwrap().can_abort);
}
