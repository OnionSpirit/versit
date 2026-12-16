use crate::commit::{self, Request, Selection, fingerprint, indexed};
use crate::{Layer, repository::args};
use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};
static NEXT: AtomicU64 = AtomicU64::new(0);
struct Repo(std::path::PathBuf);
impl Repo {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "versit-prepare-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir(&path).unwrap();
        let r = Self(path);
        r.git(&["init", "-q", "-b", "main"]);
        r.git(&["config", "commit.gpgsign", "false"]);
        r.git(&["config", "user.name", "Test"]);
        r.git(&["config", "user.email", "test@example.invalid"]);
        r.git(&["config", "core.hooksPath", ".git/hooks"]);
        r
    }
    fn git(&self, a: &[&str]) -> Vec<u8> {
        let out = std::process::Command::new("git")
            .current_dir(&self.0)
            .args(a)
            .env("HOME", &self.0)
            .env("XDG_CONFIG_HOME", &self.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@example.invalid")
            .env("GIT_COMMITTER_EMAIL", "test@example.invalid")
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        out.stdout
    }
    async fn indexes(&self) -> (std::path::PathBuf, std::path::PathBuf) {
        let a = self.0.join(".git/selected");
        let b = self.0.join(".git/future");
        indexed(&self.0, &a, args(&["read-tree", "HEAD"]), &[])
            .await
            .unwrap();
        std::fs::copy(self.0.join(".git/index"), &b).unwrap();
        (a, b)
    }
}
impl Drop for Repo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn content(a: bool, b: bool, c: bool) -> Vec<u8> {
    (0..60)
        .map(|i| {
            if i == 2 && a {
                "A\n".into()
            } else if i == 22 && b {
                "B\n".into()
            } else if i == 42 && c {
                "C\n".into()
            } else {
                format!("line {i}\n")
            }
        })
        .collect::<String>()
        .into_bytes()
}
#[tokio::test]
async fn selected_unstaged_hunk_preserves_three_layers() {
    let r = Repo::new();
    let path = r.0.join("file");
    std::fs::write(&path, content(false, false, false)).unwrap();
    r.git(&["add", "file"]);
    r.git(&["commit", "-qm", "base"]);
    std::fs::write(&path, content(true, false, false)).unwrap();
    r.git(&["add", "file"]);
    std::fs::write(&path, content(true, true, true)).unwrap();
    let index = std::fs::read(r.0.join(".git/index")).unwrap();
    let files = crate::status(&r.0).await.unwrap().files;
    let patch = crate::diff(&r.0, &files[0], Layer::Unstaged)
        .await
        .unwrap()
        .patch;
    let (commit, future) = r.indexes().await;
    let selection = Selection {
        file_id: files[0].id.clone(),
        partial: Some(crate::commit::Partial {
            layer: Layer::Unstaged,
            indices: vec![0],
            patch: fingerprint(patch.as_bytes()),
        }),
    };
    crate::prepare::prepare(&r.0, &commit, &future, &files, &[selection])
        .await
        .unwrap();
    assert_eq!(
        indexed(&r.0, &commit, args(&["show", ":file"]), &[])
            .await
            .unwrap(),
        content(false, true, false)
    );
    assert_eq!(
        indexed(&r.0, &future, args(&["show", ":file"]), &[])
            .await
            .unwrap(),
        content(true, true, false)
    );
    assert_eq!(std::fs::read(path).unwrap(), content(true, true, true));
    assert_eq!(std::fs::read(r.0.join(".git/index")).unwrap(), index);
}
#[tokio::test]
async fn whole_staged_rename_keeps_worktree_changes_out() {
    let r = Repo::new();
    std::fs::write(r.0.join("before"), b"base\n").unwrap();
    r.git(&["add", "."]);
    r.git(&["commit", "-qm", "base"]);
    r.git(&["mv", "before", "after"]);
    let files = crate::status(&r.0).await.unwrap().files;
    let (commit, future) = r.indexes().await;
    let selection = Selection {
        file_id: files[0].id.clone(),
        partial: None,
    };
    crate::prepare::prepare(&r.0, &commit, &future, &files, &[selection])
        .await
        .unwrap();
    assert_eq!(
        indexed(&r.0, &commit, args(&["ls-files"]), &[])
            .await
            .unwrap(),
        b"after\n"
    );
}

impl Repo {
    fn base() -> Self {
        let r = Self::new();
        fs::write(r.0.join("file"), content(false, false, false)).unwrap();
        fs::write(r.0.join("other"), "old").unwrap();
        r.git(&["add", "."]);
        r.git(&["commit", "-qm", "base"]);
        fs::write(r.0.join("other"), "unrelated").unwrap();
        r.git(&["add", "other"]);
        r
    }
    async fn request(&self, path: Option<&str>, amend: bool) -> Request {
        let status = crate::status(&self.0).await.unwrap();
        let selections = path
            .into_iter()
            .map(|name| Selection {
                file_id: status
                    .files
                    .iter()
                    .find(|f| f.path == name)
                    .unwrap()
                    .id
                    .clone(),
                partial: None,
            })
            .collect();
        Request {
            head: status.head,
            branch: status.branch,
            selections,
            amend,
            message: "updated".into(),
        }
    }
    async fn partial(&self, amend: bool) -> Request {
        let mut req = self.request(Some("file"), amend).await;
        let status = crate::status(&self.0).await.unwrap();
        let file = status.files.iter().find(|f| f.path == "file").unwrap();
        let patch = crate::diff(&self.0, file, Layer::Unstaged).await.unwrap();
        req.selections[0].partial = Some(commit::Partial {
            layer: Layer::Unstaged,
            patch: fingerprint(patch.patch.as_bytes()),
            indices: vec![0],
        });
        req
    }
    fn hook(&self, name: &str, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        let path = self.0.join(".git/hooks").join(name);
        fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
    }
    fn index(&self) -> Vec<u8> {
        fs::read(self.0.join(".git/index")).unwrap()
    }
}

#[tokio::test]
async fn commit_and_amend_only_b() {
    for amend in [false, true] {
        let r = Repo::base();
        let file = r.0.join("file");
        fs::write(&file, content(true, false, false)).unwrap();
        r.git(&["add", "file"]);
        fs::write(&file, content(true, true, true)).unwrap();
        let before = r.index();
        let req = r.partial(amend).await;
        let preview = commit::preview(&r.0, &req).await.unwrap();
        assert!(preview.patch.contains("+B"));
        assert!(!preview.patch.contains("+A") && !preview.patch.contains("+C"));
        assert_eq!(before, r.index());
        let oid = commit::create(&r.0, &req, &preview.token).await.unwrap();
        assert_eq!(r.git(&["rev-parse", "HEAD"]), format!("{oid}\n").as_bytes());
        assert_eq!(r.git(&["show", "HEAD:file"]), content(false, true, false));
        assert_eq!(r.git(&["show", ":file"]), content(true, true, false));
        assert_eq!(fs::read(&file).unwrap(), content(true, true, true));
        assert_eq!(r.git(&["show", "HEAD:other"]), b"old");
        assert_eq!(r.git(&["show", ":other"]), b"unrelated");
        let parent = if amend {
            String::new()
        } else {
            req.head.unwrap()
        };
        assert_eq!(
            r.git(&["show", "-s", "--format=%P", "HEAD"]),
            format!("{parent}\n").as_bytes()
        );
    }
}

#[tokio::test]
async fn unborn_then_published_message_only_amend() {
    let r = Repo::new();
    fs::write(r.0.join("only"), b"first\0").unwrap();
    fs::write(r.0.join("other"), "private").unwrap();
    r.git(&["add", "other"]);
    let req = r.request(Some("only"), false).await;
    let preview = commit::preview(&r.0, &req).await.unwrap();
    assert_eq!(preview.files, ["only"]);
    let oid = commit::create(&r.0, &req, &preview.token).await.unwrap();
    assert_eq!(r.git(&["ls-tree", "--name-only", "HEAD"]), b"only\n");
    r.git(&["update-ref", "refs/remotes/origin/main", &oid]);
    let tree = r.git(&["rev-parse", "HEAD^{tree}"]);
    let index = r.index();
    let mut req = r.request(None, true).await;
    req.message = "new message".into();
    let info = commit::info(&r.0, &req.head, &req.branch).await.unwrap();
    assert_eq!(info.message, "updated");
    assert!(info.published);
    let preview = commit::preview(&r.0, &req).await.unwrap();
    assert!(preview.published && preview.patch.is_empty());
    commit::create(&r.0, &req, &preview.token).await.unwrap();
    assert_eq!(tree, r.git(&["rev-parse", "HEAD^{tree}"]));
    assert_eq!(index, r.index());
    assert_eq!(
        r.git(&["show", "-s", "--format=%s", "HEAD"]),
        b"new message\n"
    );
}

#[tokio::test]
async fn hook_rejection_and_foreign_lock_preserve_index() {
    let r = Repo::base();
    fs::write(r.0.join("new"), "chosen").unwrap();
    let req = r.request(Some("new"), false).await;
    let preview = commit::preview(&r.0, &req).await.unwrap();
    let index = r.index();
    let head = r.git(&["rev-parse", "HEAD"]);
    let lock = r.0.join(".git/index.lock");
    fs::write(&lock, "foreign").unwrap();
    assert_eq!(
        commit::create(&r.0, &req, &preview.token)
            .await
            .unwrap_err()
            .code,
        "locked"
    );
    assert_eq!(fs::read(&lock).unwrap(), b"foreign");
    fs::remove_file(lock).unwrap();
    r.hook("pre-commit", "exit 1");
    assert_eq!(
        commit::create(&r.0, &req, &preview.token)
            .await
            .unwrap_err()
            .code,
        "commitFailed"
    );
    assert_eq!(index, r.index());
    assert_eq!(head, r.git(&["rev-parse", "HEAD"]));
    assert!(!r.0.join(".git/versit-pending").exists());
}

#[tokio::test]
async fn stale_head_index_or_file_cancels_confirmation() {
    for change in ["head", "index", "file"] {
        let r = Repo::base();
        fs::write(r.0.join("new"), "chosen").unwrap();
        let req = r.request(Some("new"), false).await;
        let preview = commit::preview(&r.0, &req).await.unwrap();
        match change {
            "head" => {
                r.git(&["commit", "-qm", "external"]);
            }
            "index" => {
                r.git(&["restore", "--staged", "other"]);
            }
            _ => fs::write(r.0.join("new"), "changed").unwrap(),
        }
        let head = r.git(&["rev-parse", "HEAD"]);
        let before = r.index();
        assert!(commit::create(&r.0, &req, &preview.token).await.is_err());
        assert_eq!(head, r.git(&["rev-parse", "HEAD"]));
        assert_eq!(before, r.index());
    }
}

#[tokio::test]
async fn hook_changed_tree_retains_recovery_and_blocks_retry() {
    let r = Repo::base();
    fs::write(r.0.join("new"), "chosen").unwrap();
    let req = r.request(Some("new"), false).await;
    let preview = commit::preview(&r.0, &req).await.unwrap();
    let before = r.index();
    r.hook("pre-commit", "git add -- other");
    assert_eq!(
        commit::create(&r.0, &req, &preview.token)
            .await
            .unwrap_err()
            .code,
        "recovery"
    );
    assert_eq!(before, r.index());
    assert_eq!(
        before,
        fs::read(r.0.join(".git/versit-pending/original")).unwrap()
    );
    assert!(r.0.join(".git/versit-pending/future").is_file());
    assert_eq!(
        commit::preview(&r.0, &req).await.unwrap_err().code,
        "recovery"
    );
}

#[tokio::test]
async fn renamed_file_never_sweeps_in_recreated_source() {
    for include_old in [false, true] {
        let r = Repo::base();
        r.git(&["mv", "file", "renamed"]);
        fs::write(r.0.join("file"), "private").unwrap();
        fs::write(r.0.join("renamed"), content(false, true, false)).unwrap();
        let mut req = r.request(Some("renamed"), false).await;
        if include_old {
            req.selections
                .insert(0, r.request(Some("file"), false).await.selections.remove(0));
        }
        let preview = commit::preview(&r.0, &req).await.unwrap();
        assert_eq!(preview.patch.contains("private"), include_old);
        commit::create(&r.0, &req, &preview.token).await.unwrap();
        assert_eq!(r.git(&["ls-files", "file"]) == b"file\n", include_old);
        assert_eq!(
            r.git(&["show", "HEAD:renamed"]),
            content(false, true, false)
        );
        assert_eq!(fs::read(r.0.join("file")).unwrap(), b"private");
    }
}

#[tokio::test]
async fn staged_insert_before_selected_hunk_maps_back_to_head() {
    let r = Repo::base();
    let file = r.0.join("file");
    let staged = [b"insert\n".as_slice(), &content(false, false, false)].concat();
    fs::write(&file, &staged).unwrap();
    r.git(&["add", "file"]);
    let working = [b"insert\n".as_slice(), &content(false, true, true)].concat();
    fs::write(&file, &working).unwrap();
    let req = r.partial(false).await;
    let preview = commit::preview(&r.0, &req).await.unwrap();
    commit::create(&r.0, &req, &preview.token).await.unwrap();
    assert_eq!(r.git(&["show", "HEAD:file"]), content(false, true, false));
    assert_eq!(
        r.git(&["show", ":file"]),
        [b"insert\n".as_slice(), &content(false, true, false)].concat()
    );
    assert_eq!(fs::read(&file).unwrap(), working);
}

#[tokio::test]
async fn changed_lock_after_head_preserves_foreign_file_and_recovery() {
    let r = Repo::base();
    fs::write(r.0.join("new"), "chosen").unwrap();
    let req = r.request(Some("new"), false).await;
    let preview = commit::preview(&r.0, &req).await.unwrap();
    let before = r.index();
    r.hook(
        "post-commit",
        "mv .git/index.lock .git/interrupted && printf foreign >.git/index.lock",
    );
    assert_eq!(
        commit::create(&r.0, &req, &preview.token)
            .await
            .unwrap_err()
            .code,
        "recovery"
    );
    assert_eq!(r.git(&["show", "HEAD:new"]), b"chosen");
    assert_eq!(before, r.index());
    assert_eq!(fs::read(r.0.join(".git/index.lock")).unwrap(), b"foreign");
    assert_eq!(
        before,
        fs::read(r.0.join(".git/versit-pending/original")).unwrap()
    );
    assert_eq!(
        commit::create(&r.0, &req, &preview.token)
            .await
            .unwrap_err()
            .code,
        "recovery"
    );
}

#[tokio::test]
async fn refuses_missing_identity_and_failed_signing() {
    let r = Repo::base();
    let req = r.request(Some("other"), false).await;
    let original = r.index();
    let head = r.git(&["rev-parse", "HEAD"]);
    r.git(&["config", "user.useConfigOnly", "true"]);
    r.git(&["config", "--unset", "user.email"]);
    assert_eq!(
        commit::preview(&r.0, &req).await.unwrap_err().code,
        "identity"
    );
    r.git(&["config", "user.email", "test@example.invalid"]);
    r.git(&["config", "commit.gpgsign", "true"]);
    r.git(&["config", "gpg.program", "/bin/false"]);
    let preview = commit::preview(&r.0, &req).await.unwrap();
    assert_eq!(
        commit::create(&r.0, &req, &preview.token)
            .await
            .unwrap_err()
            .code,
        "commitFailed"
    );
    assert_eq!(r.index(), original);
    assert_eq!(head, r.git(&["rev-parse", "HEAD"]));
}

#[tokio::test]
async fn overlap_and_in_progress_merge_block_amend() {
    let r = Repo::base();
    let file = r.0.join("file");
    fs::write(&file, content(true, false, false)).unwrap();
    r.git(&["add", "file"]);
    fs::write(&file, content(false, false, false)).unwrap();
    let req = r.partial(true).await;
    let index = r.index();
    assert_eq!(
        commit::preview(&r.0, &req).await.unwrap_err().code,
        "selectionConflict"
    );
    fs::write(r.0.join(".git/MERGE_HEAD"), r.git(&["rev-parse", "HEAD"])).unwrap();
    assert!(
        !commit::info(&r.0, &req.head, &req.branch)
            .await
            .unwrap()
            .can_commit
    );
    assert_eq!(
        commit::preview(&r.0, &req).await.unwrap_err().code,
        "operation"
    );
    assert_eq!(r.index(), index);
}

#[tokio::test]
async fn whole_file_preview_identifies_replaced_staging() {
    let r = Repo::base();
    fs::write(r.0.join("other"), "working").unwrap();
    let req = r.request(Some("other"), false).await;
    let preview = commit::preview(&r.0, &req).await.unwrap();
    assert_eq!(preview.mixed, ["other"]);
    assert!(preview.patch.contains("+working"));
    assert_eq!(r.git(&["show", ":other"]), b"unrelated");
}
