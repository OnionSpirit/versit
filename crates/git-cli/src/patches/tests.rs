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
        let repo = Self(std::env::temp_dir().join(format!(
            "versit-patches-{}-{}",
            std::process::id(),
            ID.fetch_add(1, Ordering::Relaxed)
        )));
        fs::create_dir(&repo.0).unwrap();
        repo.git(&["init", "-q", "-b", "main"]);
        repo.git(&["config", "user.name", "Test"]);
        repo.git(&["config", "user.email", "test@example.invalid"]);
        repo.git(&["config", "commit.gpgsign", "false"]);
        fs::write(repo.0.join("file.txt"), "base\n").unwrap();
        repo.git(&["add", "."]);
        repo.git(&["commit", "-qm", "base"]);
        repo
    }
    fn git(&self, args: &[&str]) -> Vec<u8> {
        let result = std::process::Command::new("git")
            .args(args)
            .current_dir(&self.0)
            .env("HOME", &self.0)
            .env("XDG_CONFIG_HOME", &self.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env(
                "GIT_CONFIG_GLOBAL",
                if cfg!(windows) { "NUL" } else { "/dev/null" },
            )
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        result.stdout
    }
    async fn patch(&self) -> String {
        fs::write(self.0.join("file.txt"), "changed\n").unwrap();
        let patch = create(&self.0, Source::WorkingTree).await.unwrap();
        fs::write(self.0.join("file.txt"), "base\n").unwrap();
        patch
    }
}
impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
#[tokio::test]
async fn applies_and_reverses_without_changing_head_or_index() {
    let repo = Repo::new();
    let patch = repo.patch().await;
    let head = repo.git(&["rev-parse", "HEAD"]);
    let index = repo.git(&["ls-files", "--stage"]);
    let p = preview(&repo.0, &patch, false).await.unwrap();
    assert_eq!(p.paths, vec!["file.txt"]);
    assert_eq!((p.additions, p.deletions), (1, 1));
    apply(&repo.0, &patch, false, &p.token, true).await.unwrap();
    assert_eq!(
        fs::read_to_string(repo.0.join("file.txt")).unwrap(),
        "changed\n"
    );
    assert_eq!(repo.git(&["rev-parse", "HEAD"]), head);
    assert_eq!(repo.git(&["ls-files", "--stage"]), index);
    let p = preview(&repo.0, &patch, true).await.unwrap();
    apply(&repo.0, &patch, true, &p.token, true).await.unwrap();
    assert_eq!(repo.git(&["status", "--porcelain"]), b"");
}
#[tokio::test]
async fn rejects_stale_confirmation_and_keeps_unrelated_staged_changes() {
    let repo = Repo::new();
    let patch = repo.patch().await;
    let p = preview(&repo.0, &patch, false).await.unwrap();
    fs::write(repo.0.join("other"), "staged").unwrap();
    repo.git(&["add", "other"]);
    let index = repo.git(&["ls-files", "--stage"]);
    assert!(apply(&repo.0, &patch, false, &p.token, true).await.is_err());
    assert_eq!(
        fs::read_to_string(repo.0.join("file.txt")).unwrap(),
        "base\n"
    );
    let p = preview(&repo.0, &patch, false).await.unwrap();
    apply(&repo.0, &patch, false, &p.token, true).await.unwrap();
    assert_eq!(repo.git(&["ls-files", "--stage"]), index);
}
#[tokio::test]
async fn rejects_missing_confirmation_malformed_binary_and_unsafe_paths() {
    let repo = Repo::new();
    let patch = repo.patch().await;
    let p = preview(&repo.0, &patch, false).await.unwrap();
    assert!(
        apply(&repo.0, &patch, false, &p.token, false)
            .await
            .is_err()
    );
    for value in [
        "no patch",
        "GIT binary patch\nliteral 4",
        "",
        &patch.replace("file.txt", "../escape"),
        &patch.replace("file.txt", ".git/config"),
        &patch.replace("100644", "120000"),
    ] {
        assert!(preview(&repo.0, value, false).await.is_err(), "{value}");
    }
    assert_eq!(repo.git(&["status", "--porcelain"]), b"");
}
#[tokio::test]
async fn create_staged_does_not_capture_unstaged_edits() {
    let repo = Repo::new();
    fs::write(repo.0.join("file.txt"), "staged\n").unwrap();
    repo.git(&["add", "file.txt"]);
    fs::write(repo.0.join("file.txt"), "working\n").unwrap();
    let patch = create(&repo.0, Source::Staged).await.unwrap();
    assert!(patch.contains("+staged"));
    assert!(!patch.contains("+working"));
    let patch = create(&repo.0, Source::WorkingTree).await.unwrap();
    assert!(patch.contains("+working"));
    assert!(!patch.contains("+staged"));
}
#[cfg(unix)]
#[tokio::test]
async fn refuses_symlinks_hardlinks_and_nested_repositories() {
    let repo = Repo::new();
    let patch = repo.patch().await;
    let original = repo.0.join("file.txt");
    let outside = repo.0.join("outside");
    fs::rename(&original, &outside).unwrap();
    std::os::unix::fs::symlink(&outside, &original).unwrap();
    assert!(preview(&repo.0, &patch, false).await.is_err());
    fs::remove_file(&original).unwrap();
    fs::hard_link(&outside, &original).unwrap();
    assert!(preview(&repo.0, &patch, false).await.is_err());
    fs::remove_file(&original).unwrap();
    fs::rename(&outside, &original).unwrap();
    let nested = repo.0.join("nested");
    fs::create_dir(&nested).unwrap();
    fs::create_dir(nested.join(".git")).unwrap();
    fs::write(nested.join("file.txt"), "base\n").unwrap();
    assert!(
        preview(
            &repo.0,
            &patch.replace("file.txt", "nested/file.txt"),
            false
        )
        .await
        .is_err()
    );
}

#[tokio::test]
async fn rejects_an_active_operation_and_detects_working_file_changes() {
    let repo = Repo::new();
    let patch = repo.patch().await;
    let p = preview(&repo.0, &patch, false).await.unwrap();
    fs::write(repo.0.join("file.txt"), "external\n").unwrap();
    assert!(apply(&repo.0, &patch, false, &p.token, true).await.is_err());
    assert_eq!(
        fs::read_to_string(repo.0.join("file.txt")).unwrap(),
        "external\n"
    );
    fs::write(repo.0.join("file.txt"), "base\n").unwrap();
    let head = repo.git(&["rev-parse", "HEAD"]);
    fs::write(repo.0.join(".git/CHERRY_PICK_HEAD"), head).unwrap();
    assert!(preview(&repo.0, &patch, false).await.is_err());
}
#[tokio::test]
async fn initial_staged_patch_is_available_without_head() {
    let repo = Repo::new();
    repo.git(&["checkout", "--orphan", "initial"]);
    repo.git(&["rm", "-rf", "."]);
    fs::write(repo.0.join("new.txt"), "initial\n").unwrap();
    repo.git(&["add", "new.txt"]);
    let patch = create(&repo.0, Source::Staged).await.unwrap();
    assert!(patch.contains("+initial"));
    assert_eq!(
        create(&repo.0, Source::WorkingTree).await.unwrap_err().code,
        "unbornPatch"
    );
}

#[tokio::test]
async fn refuses_nested_bare_metadata() {
    let repo = Repo::new();
    repo.git(&["init", "-q", "--bare", "-b", "main", "backup.git"]);
    let head = repo.0.join("backup.git/HEAD");
    let before = fs::read(&head).unwrap();
    let patch = "diff --git a/backup.git/HEAD b/backup.git/HEAD\n--- a/backup.git/HEAD\n+++ b/backup.git/HEAD\n@@ -1 +1 @@\n-ref: refs/heads/main\n+ref: refs/heads/other\n";
    assert!(preview(&repo.0, patch, false).await.is_err());
    assert_eq!(fs::read(head).unwrap(), before);
}
