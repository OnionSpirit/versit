use super::*;
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        static ID: AtomicU64 = AtomicU64::new(0);
        let r = Self(std::env::temp_dir().join(format!(
            "versit-sync-{}-{}",
            std::process::id(),
            ID.fetch_add(1, Ordering::Relaxed)
        )));
        fs::create_dir(&r.0).unwrap();
        for dir in ["one", "two", "remote"] {
            fs::create_dir(r.0.join(dir)).unwrap();
        }
        r.git("remote", &["init", "--bare", "-q", "-b", "main"]);
        for dir in ["one", "two"] {
            r.git(dir, &["init", "-q", "-b", "main"]);
            r.git(dir, &["config", "user.name", "Test"]);
            r.git(dir, &["config", "user.email", "test@example.invalid"]);
            r.git(dir, &["config", "commit.gpgsign", "false"]);
            r.git(
                dir,
                &[
                    "remote",
                    "add",
                    "origin",
                    r.0.join("remote").to_str().unwrap(),
                ],
            );
        }
        r
    }
    fn git(&self, dir: &str, a: &[&str]) -> Vec<u8> {
        let o = std::process::Command::new("git")
            .args(a)
            .current_dir(self.0.join(dir))
            .env("HOME", &self.0)
            .env("XDG_CONFIG_HOME", &self.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .output()
            .unwrap();
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        o.stdout
    }
    fn commit(&self, dir: &str, text: &str) {
        fs::write(self.0.join(dir).join("file"), text).unwrap();
        self.git(dir, &["add", "file"]);
        self.git(dir, &["commit", "-qm", "test"]);
    }
    async fn publish(&self, dir: &str) -> Result<()> {
        let root = self.0.join(dir);
        let r = list(&root).await.unwrap().remove(0);
        let p = preview(
            &root,
            "origin",
            "main",
            &r.token,
            false,
            &Control::default(),
        )
        .await?;
        change(
            &root,
            &Action::Push {
                source: None,
                remote: "origin".into(),
                branch: "main".into(),
                token: p.token,
                force: false,
                lease: None,
                confirmed: true,
            },
            &Control::default(),
        )
        .await
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
#[tokio::test]
async fn two_copies_diverge_fetch_conflict_resolve_and_republish() {
    let f = Fixture::new();
    f.commit("one", "base\n");
    f.publish("one").await.unwrap();
    f.git("two", &["fetch", "origin"]);
    f.git("two", &["merge", "--ff-only", "origin/main"]);
    f.commit("one", "first\n");
    f.publish("one").await.unwrap();
    f.commit("two", "second\n");
    assert!(f.publish("two").await.is_err());
    let root = f.0.join("two");
    let remote = list(&root).await.unwrap().remove(0);
    let head = crate::status(&root).await.unwrap().head.unwrap();
    let pull = |strategy: &str| Action::Pull {
        remote: "origin".into(),
        branch: "main".into(),
        token: remote.token.clone(),
        head: head.clone(),
        strategy: strategy.into(),
    };
    assert!(
        change(&root, &pull("ffOnly"), &Control::default())
            .await
            .is_err()
    );
    assert_eq!(fs::read(root.join("file")).unwrap(), b"second\n");
    change(&root, &pull("merge"), &Control::default())
        .await
        .unwrap();
    assert_eq!(crate::merge::state(&root).await.unwrap().kind, "merge");
    assert!(!f.git("two", &["ls-files", "-u"]).is_empty());
    fs::write(root.join("file"), "combined\n").unwrap();
    f.git("two", &["add", "file"]);
    f.git("two", &["commit", "--no-edit"]);
    f.publish("two").await.unwrap();
    assert_eq!(
        f.git("remote", &["rev-parse", "refs/heads/main"]),
        f.git("two", &["rev-parse", "HEAD"])
    );
}
#[tokio::test]
async fn changed_destination_and_confirmation_refuse_push() {
    let f = Fixture::new();
    f.commit("one", "base");
    let root = f.0.join("one");
    let r = list(&root).await.unwrap().remove(0);
    let p = preview(
        &root,
        "origin",
        "main",
        &r.token,
        false,
        &Control::default(),
    )
    .await
    .unwrap();
    assert!(
        change(
            &root,
            &Action::Push {
                source: None,
                remote: "origin".into(),
                branch: "main".into(),
                token: p.token.clone(),
                force: false,
                lease: None,
                confirmed: false
            },
            &Control::default()
        )
        .await
        .is_err()
    );
    f.git(
        "one",
        &[
            "remote",
            "set-url",
            "origin",
            "/tmp/nonexistent-versit-remote",
        ],
    );
    assert!(
        change(
            &root,
            &Action::Push {
                source: None,
                remote: "origin".into(),
                branch: "main".into(),
                token: p.token,
                force: false,
                lease: None,
                confirmed: true
            },
            &Control::default()
        )
        .await
        .is_err()
    );
}
#[tokio::test]
async fn remote_secrets_redacted_and_multiple_endpoints_disabled() {
    let f = Fixture::new();
    f.git(
        "one",
        &[
            "config",
            "remote.origin.url",
            "https://user:secret@example.invalid/repo",
        ],
    );
    let r = list(&f.0.join("one")).await.unwrap().remove(0);
    assert!(!r.usable);
    assert!(!r.url.contains("secret"));
}
#[tokio::test]
async fn rewrite_configuration_is_unusable() {
    let f = Fixture::new();
    f.git(
        "one",
        &[
            "config",
            "url.https://example.invalid/.insteadOf",
            f.0.to_str().unwrap(),
        ],
    );
    let r = list(&f.0.join("one")).await.unwrap().remove(0);
    assert!(!r.usable);
}
#[tokio::test]
async fn reconciles_remote_update_even_when_sending_process_reports_failure() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new();
    f.commit("one", "base");
    let root = f.0.join("one");
    let hook = root.join(".git/hooks/pre-push");
    // This receiver fixture updates the remote before returning a failed sender
    // result. The subsequent fresh ls-remote must confirm the accepted HEAD.
    fs::write(&hook,format!("#!/bin/sh\ngit --git-dir='{}' fetch '{}' HEAD:refs/heads/main >/dev/null 2>&1\nexit 1\n",f.0.join("remote").display(),root.display())).unwrap();
    fs::set_permissions(hook, fs::Permissions::from_mode(0o700)).unwrap();
    f.publish("one").await.unwrap();
    assert_eq!(
        f.git("remote", &["rev-parse", "main"]),
        f.git("one", &["rev-parse", "HEAD"])
    );
}
#[tokio::test]
async fn safe_remote_management_and_fast_forward_pull() {
    let f = Fixture::new();
    f.commit("one", "base\n");
    f.publish("one").await.unwrap();
    let root = f.0.join("two");
    let control = Control::default();
    f.git("two", &["fetch", "origin"]);
    f.git("two", &["merge", "--ff-only", "origin/main"]);
    f.commit("one", "next\n");
    f.publish("one").await.unwrap();
    let r = list(&root).await.unwrap().remove(0);
    let head = crate::status(&root).await.unwrap().head.unwrap();
    change(
        &root,
        &Action::Pull {
            remote: "origin".into(),
            branch: "main".into(),
            token: r.token,
            head,
            strategy: "ffOnly".into(),
        },
        &control,
    )
    .await
    .unwrap();
    assert_eq!(
        f.git("one", &["rev-parse", "HEAD"]),
        f.git("two", &["rev-parse", "HEAD"])
    );
    change(
        &root,
        &Action::Add {
            name: "backup".into(),
            url: f.0.join("remote").to_string_lossy().into(),
        },
        &control,
    )
    .await
    .unwrap();
    let r = list(&root)
        .await
        .unwrap()
        .into_iter()
        .find(|r| r.name == "backup")
        .unwrap();
    change(
        &root,
        &Action::Rename {
            name: r.name,
            new_name: "renamed".into(),
            token: r.token,
        },
        &control,
    )
    .await
    .unwrap();
    let r = list(&root)
        .await
        .unwrap()
        .into_iter()
        .find(|r| r.name == "renamed")
        .unwrap();
    assert!(
        change(
            &root,
            &Action::Remove {
                name: r.name.clone(),
                token: r.token.clone(),
                confirmed: false
            },
            &control
        )
        .await
        .is_err()
    );
    change(
        &root,
        &Action::Remove {
            name: r.name,
            token: r.token,
            confirmed: true,
        },
        &control,
    )
    .await
    .unwrap();
    assert_eq!(list(&root).await.unwrap().len(), 1);
}

#[tokio::test]
async fn force_push_requires_exact_lease_and_preserves_local_state() {
    let f = Fixture::new();
    f.commit("one", "base");
    f.publish("one").await.unwrap();
    f.git("two", &["fetch", "origin"]);
    f.git("two", &["merge", "--ff-only", "origin/main"]);
    f.commit("one", "remote change");
    f.publish("one").await.unwrap();
    f.commit("two", "local change");
    f.git("two", &["fetch", "origin"]);
    let root = f.0.join("two");
    let r = list(&root).await.unwrap().remove(0);
    let p = preview(&root, "origin", "main", &r.token, true, &Control::default())
        .await
        .unwrap();
    assert!(p.force);
    assert_eq!(p.commits.len(), 1);
    let index = f.git("two", &["ls-files", "--stage"]);
    let action = Action::Push {
        source: None,
        remote: "origin".into(),
        branch: "main".into(),
        token: p.token.clone(),
        confirmed: true,
        force: true,
        lease: p.previous.clone(),
    };
    f.commit("one", "remote advanced");
    f.publish("one").await.unwrap();
    let advanced = f.git("remote", &["rev-parse", "main"]);
    assert!(change(&root, &action, &Control::default()).await.is_err());
    assert_eq!(f.git("remote", &["rev-parse", "main"]), advanced);
    f.git("two", &["fetch", "origin"]);
    let p = preview(&root, "origin", "main", &r.token, true, &Control::default())
        .await
        .unwrap();
    let action = Action::Push {
        source: None,
        remote: "origin".into(),
        branch: "main".into(),
        token: p.token,
        confirmed: true,
        force: true,
        lease: p.previous,
    };
    change(&root, &action, &Control::default()).await.unwrap();
    assert_eq!(
        f.git("remote", &["rev-parse", "main"]),
        f.git("two", &["rev-parse", "HEAD"])
    );
    assert_eq!(f.git("two", &["ls-files", "--stage"]), index);
    assert_eq!(fs::read(root.join("file")).unwrap(), b"local change");
}
#[tokio::test]
async fn force_cannot_create_a_new_remote_branch() {
    let f = Fixture::new();
    f.commit("one", "base");
    let root = f.0.join("one");
    let r = list(&root).await.unwrap().remove(0);
    assert!(
        preview(&root, "origin", "main", &r.token, true, &Control::default())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn selected_source_push_preserves_checkout_index_and_working_files() {
    let f = Fixture::new();
    f.commit("one", "base\n");
    f.publish("one").await.unwrap();
    f.git("one", &["switch", "-qc", "topic"]);
    f.commit("one", "topic\n");
    let topic = f.git("one", &["rev-parse", "HEAD"]);
    f.git("one", &["switch", "main"]);
    let root = f.0.join("one");
    fs::write(root.join("file"), "staged\n").unwrap();
    f.git("one", &["add", "file"]);
    fs::write(root.join("file"), "working\n").unwrap();
    let head = f.git("one", &["rev-parse", "HEAD"]);
    let index = fs::read(root.join(".git/index")).unwrap();
    let remote = list(&root).await.unwrap().remove(0);
    let preview = preview_source(
        &root,
        "origin",
        "main",
        Some("topic"),
        &remote.token,
        false,
        &Control::default(),
    )
    .await
    .unwrap();
    assert_eq!(preview.head.as_bytes(), topic.trim_ascii());
    assert_eq!(preview.commits.len(), 1);
    assert_eq!(preview.commits[0].oid, preview.head);
    change(
        &root,
        &Action::Push {
            remote: "origin".into(),
            branch: "main".into(),
            source: Some("topic".into()),
            token: preview.token,
            force: false,
            lease: None,
            confirmed: true,
        },
        &Control::default(),
    )
    .await
    .unwrap();
    assert_eq!(f.git("remote", &["rev-parse", "main"]), topic);
    assert_eq!(f.git("one", &["rev-parse", "HEAD"]), head);
    assert_eq!(
        f.git("one", &["symbolic-ref", "HEAD"]),
        b"refs/heads/main\n"
    );
    assert_eq!(fs::read(root.join(".git/index")).unwrap(), index);
    assert_eq!(fs::read(root.join("file")).unwrap(), b"working\n");
}

#[tokio::test]
async fn selected_source_must_still_match_preview_name_tip_and_checkout() {
    let f = Fixture::new();
    f.commit("one", "base\n");
    f.publish("one").await.unwrap();
    f.git("one", &["branch", "topic"]);
    f.git("one", &["branch", "same-tip"]);
    let root = f.0.join("one");
    let remote = list(&root).await.unwrap().remove(0);
    let preview = preview_source(
        &root,
        "origin",
        "release",
        Some("topic"),
        &remote.token,
        false,
        &Control::default(),
    )
    .await
    .unwrap();
    let action = |source: &str| Action::Push {
        remote: "origin".into(),
        branch: "release".into(),
        source: Some(source.into()),
        token: preview.token.clone(),
        force: false,
        lease: None,
        confirmed: true,
    };
    assert!(
        change(&root, &action("same-tip"), &Control::default())
            .await
            .is_err()
    );
    for invalid in [
        "missing",
        "--all",
        "refs/heads/topic",
        "topic~1",
        "topic:evil",
        "topic\0",
    ] {
        assert!(
            preview_source(
                &root,
                "origin",
                "release",
                Some(invalid),
                &remote.token,
                false,
                &Control::default()
            )
            .await
            .is_err()
        );
        assert!(
            change(&root, &action(invalid), &Control::default())
                .await
                .is_err()
        );
    }
    f.git("one", &["switch", "same-tip"]);
    assert!(
        change(&root, &action("topic"), &Control::default())
            .await
            .is_err()
    );
    f.git("one", &["switch", "main"]);
    let advanced = f.git(
        "one",
        &["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "advanced"],
    );
    f.git(
        "one",
        &[
            "update-ref",
            "refs/heads/topic",
            std::str::from_utf8(advanced.trim_ascii()).unwrap(),
        ],
    );
    assert!(
        change(&root, &action("topic"), &Control::default())
            .await
            .is_err()
    );
    assert!(
        f.git(
            "remote",
            &["for-each-ref", "--format=%(refname)", "refs/heads/release"]
        )
        .is_empty()
    );
    f.git("one", &["branch", "-D", "topic"]);
    assert!(
        change(&root, &action("topic"), &Control::default())
            .await
            .is_err()
    );
}
