#![cfg(windows)]

use std::{fs, path::PathBuf, process::Command};
use versit_git_cli::{Layer, LogQuery, branches, diff, git_version, log, status, transport};

struct Fixture(PathBuf);
impl Fixture {
    fn git(&self, args: &[&str]) -> Vec<u8> {
        let result = Command::new("git.exe")
            .current_dir(&self.0)
            .env("HOME", &self.0)
            .env("XDG_CONFIG_HOME", &self.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "NUL")
            .args([
                "-c",
                "user.name=Versit",
                "-c",
                "user.email=test@example.invalid",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "Git fixture command failed: {args:?}"
        );
        result.stdout
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
async fn opens_a_worktree_and_reads_history_and_both_file_previews() {
    assert!(git_version().await.unwrap().starts_with("git version "));
    let path = std::env::temp_dir().join(format!("versit проект {}", std::process::id()));
    fs::create_dir(&path).unwrap();
    let repo = Fixture(path);
    repo.git(&["init", "-b", "main"]);
    repo.git(&["config", "core.autocrlf", "false"]);
    fs::write(repo.0.join("file name.txt"), "before\n").unwrap();
    repo.git(&["add", "--", "file name.txt"]);
    repo.git(&["commit", "-m", "Initial"]);
    fs::write(repo.0.join("file name.txt"), "after\n").unwrap();
    fs::write(repo.0.join("новый.txt"), "new\r\n").unwrap();

    let root = repo.0.canonicalize().unwrap();
    let before = repo.git(&["status", "--porcelain=v2", "-z"]);
    let snapshot = status(&root).await.unwrap();
    assert_eq!(snapshot.branch, "main");
    assert_eq!(branches(&root).await.unwrap().len(), 1);
    let history = log(&root, LogQuery::default()).await.unwrap();
    assert_eq!(history.commits[0].subject, "Initial");
    for (name, layer, added) in [
        ("file name.txt", Layer::Unstaged, "+after"),
        ("новый.txt", Layer::Untracked, "+new"),
    ] {
        let file = snapshot.files.iter().find(|f| f.path == name).unwrap();
        assert!(
            diff(&root, file, layer)
                .await
                .unwrap()
                .patch
                .contains(added)
        );
    }
    let control = transport::Control::default();
    let err = transport::execute(&root, vec!["--version".into()], &control)
        .await
        .unwrap_err();
    assert_eq!(err.code, "unsupportedPlatform");
    assert_eq!(before, repo.git(&["status", "--porcelain=v2", "-z"]));
}
