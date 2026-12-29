use super::*;
use std::{fs, path::PathBuf, sync::atomic::AtomicU64};
struct Dir(PathBuf);
impl Dir {
    fn new() -> Self {
        static ID: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "versit-transport-{}-{}",
            std::process::id(),
            ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn git(&self, a: &[&str]) {
        let out = std::process::Command::new("git")
            .args(a)
            .current_dir(&self.0)
            .env("HOME", &self.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .output()
            .unwrap();
        assert!(out.status.success());
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
#[test]
fn addresses_and_numeric_progress() {
    for valid in [
        "git@example.invalid:repo.git",
        "ssh://git@example.invalid/repo",
        "https://example.invalid/repo",
        "/tmp/with spaces",
    ] {
        assert!(validate_url(valid).is_ok(), "{valid}");
    }
    for invalid in [
        "--upload-pack=bad",
        "ext::bad",
        "http://example.invalid/repo",
        "https://token@example.invalid/repo",
        "https://host/r?token=bad",
        "ssh://a:secret@host/repo",
    ] {
        assert!(validate_url(invalid).is_err(), "{invalid}");
    }
    assert_eq!(percent(b"Receiving objects:  42% (4/10)"), Some(42));
    assert_eq!(percent(b"password: secret"), None);
}
#[tokio::test]
async fn init_and_clone_preserve_existing_data() {
    let src = Dir::new();
    create(&src.0, None, &Control::default()).await.unwrap();
    src.git(&["config", "user.name", "Test"]);
    src.git(&["config", "user.email", "test@example.invalid"]);
    fs::write(src.0.join("with space"), "data").unwrap();
    src.git(&["add", "."]);
    src.git(&["commit", "-qm", "base"]);
    let dst = Dir::new();
    create(&dst.0, Some(src.0.to_str().unwrap()), &Control::default())
        .await
        .unwrap();
    assert_eq!(fs::read(dst.0.join("with space")).unwrap(), b"data");
    assert!(
        create(&dst.0, Some(src.0.to_str().unwrap()), &Control::default())
            .await
            .is_err()
    );
    assert_eq!(fs::read(dst.0.join("with space")).unwrap(), b"data");
    let invalid = Dir::new();
    std::os::unix::fs::symlink("missing", invalid.0.join(".git")).unwrap();
    assert!(create(&invalid.0, None, &Control::default()).await.is_err());
}
#[tokio::test]
async fn cancellation_and_timeout_reap_git_children() {
    let d = Dir::new();
    d.git(&["init", "-q"]);
    d.git(&["config", "alias.slow", "!sleep 5"]);
    let control = Control::default();
    let cancel = control.clone();
    let operation = execute(&d.0, vec!["slow".into()], &control);
    let cancellation = async {
        tokio::time::sleep(Duration::from_millis(80)).await;
        cancel.cancel();
    };
    let (result, ()) = tokio::join!(operation, cancellation);
    assert_eq!(result.unwrap_err().code, "transportCancelled");
    let timed = execute_with_timeout(
        &d.0,
        vec!["slow".into()],
        &Control::default(),
        Duration::from_millis(80),
    )
    .await;
    assert_eq!(timed.unwrap_err().code, "transportTimeout");
}
#[tokio::test]
async fn rewrite_is_rejected_before_clone_and_errors_do_not_expose_secrets() {
    let d = Dir::new();
    d.git(&["init", "-q"]);
    d.git(&[
        "config",
        "url.ext::secret-helper.insteadOf",
        "https://example.invalid/",
    ]);
    let err = checked_clone_url(&d.0, "https://example.invalid/repo", &Control::default())
        .await
        .unwrap_err();
    assert_eq!(err.code, "invalidUrl");
    assert!(!err.message.contains("secret-helper"));

    for url in ["user@host:ext::secret", "ssh://user:password@host/repo"] {
        let err = validate_url(url).unwrap_err();
        assert!(!err.message.contains("password"));
        assert!(!err.message.contains("secret"));
    }
}
#[tokio::test]
async fn execution_keeps_only_numeric_progress_and_denied_flag() {
    let d = Dir::new();
    d.git(&["init", "-q"]);
    d.git(&[
        "config",
        "alias.progress",
        "!printf 'Receiving objects: 42%% (4/10)\\rPermission denied secret-token\\n' >&2; exit 1",
    ]);
    let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
    let events = seen.clone();
    let control = Control::new(move |p| events.lock().unwrap().push(p));
    let result = execute(&d.0, vec!["progress".into()], &control)
        .await
        .unwrap();
    assert!(!result.success && result.denied);
    assert!(result.stdout.is_empty());
    assert_eq!(*seen.lock().unwrap(), vec![42]);
}
