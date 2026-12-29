use super::*;

fn stopped(code: &'static str, message: &'static str) -> GitError {
    GitError { code, message }
}
async fn upstream(
    root: &Path,
    name: &str,
    destination: &str,
    head: &str,
    local: &str,
) -> Result<()> {
    let status = crate::status(root).await?;
    if status.head.as_deref() != Some(head)
        || status.branch != local
        || crate::merge::state(root).await?.kind != "idle"
        || config(root, &format!("branch.{local}.remote")).await? != vec![name.as_bytes().to_vec()]
        || config(root, &format!("branch.{local}.merge")).await?
            != vec![format!("refs/heads/{destination}").into_bytes()]
    {
        return Err(stale());
    }
    branch(root, destination).await?;
    Ok(())
}
async fn ignored_collision(root: &Path, target: &str) -> Result<()> {
    let ignored = run(
        root,
        args(&[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "-z",
        ]),
    )
    .await?;
    let tree = run(
        root,
        args(&["ls-tree", "-r", "--name-only", "-z", target, "--"]),
    )
    .await?;
    for path in ignored.split(|b| *b == 0).filter(|p| !p.is_empty()) {
        if tree.split(|b| *b == 0).filter(|p| !p.is_empty()).any(|p| {
            p == path
                || p.strip_prefix(path)
                    .is_some_and(|tail| tail.starts_with(b"/"))
                || path
                    .strip_prefix(p)
                    .is_some_and(|tail| tail.starts_with(b"/"))
        }) {
            return Err(stopped(
                "updateIgnoredCollision",
                "An ignored file overlaps the upstream tree. Move it before Update.",
            ));
        }
    }
    Ok(())
}

/// The caller owns the common-directory mutation queue throughout this chain.
pub(super) async fn update(
    root: &Path,
    name: &str,
    destination: &str,
    token: &str,
    head: &str,
    local_branch: &str,
    c: &Control,
) -> Result<()> {
    let remote = checked(root, name, token).await?;
    upstream(root, name, destination, head, local_branch).await?;
    let before = crate::status(root).await?;
    fetched(root, &remote, Some(destination), c).await?;
    checked(root, name, token).await?;
    upstream(root, name, destination, head, local_branch).await?;
    if c.cancelled() || crate::status(root).await? != before {
        return Err(stale());
    }
    let reference = format!("refs/remotes/{name}/{destination}");
    let target = String::from_utf8(
        run(
            root,
            args(&["rev-parse", "--verify", &format!("{reference}^{{commit}}")]),
        )
        .await?,
    )
    .map_err(|_| stale())?
    .trim()
    .to_owned();
    if !oid(&target) {
        return Err(stale());
    }
    ignored_collision(root, &target).await?;
    let saved = if before.files.is_empty() {
        None
    } else {
        let result = crate::stash::change(
            root,
            &crate::stash::Request {
                head: before.head.clone(),
                branch: before.branch.clone(),
                action: crate::stash::Action::Push {
                    message: "Versit Update recovery".into(),
                    include_untracked: true,
                },
            },
        )
        .await?;
        Some(result.oid.ok_or_else(stale)?)
    };
    let recovery = |err| {
        if saved.is_some() {
            stopped(
                "updateRecoveryRequired",
                "Update stopped after saving your changes. Inspect the repository and restore the Versit Update recovery stash before retrying.",
            )
        } else {
            err
        }
    };
    upstream(root, name, destination, head, local_branch)
        .await
        .map_err(recovery)?;
    ignored_collision(root, &target).await.map_err(recovery)?;
    if !crate::status(root)
        .await
        .map_err(recovery)?
        .files
        .is_empty()
    {
        return Err(recovery(stale()));
    }
    let output = command(root)
        .args([
            "-c",
            "rebase.autoStash=false",
            "-c",
            "rebase.updateRefs=false",
            "-c",
            "submodule.recurse=false",
            "rebase",
            "--no-autostash",
            "--no-update-refs",
            "--no-autosquash",
            "--no-rebase-merges",
            "--no-fork-point",
            &target,
        ])
        .env("GIT_SEQUENCE_EDITOR", "true")
        .env("GIT_EDITOR", "true")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map_err(|_| recovery(failed()))?;
    if !output.success() {
        return Err(stopped(
            "updateRebaseStopped",
            "Rebase stopped. Inspect the repository and resolve or abort the rebase. Any Update recovery stash was kept.",
        ));
    }
    if let Some(saved) = saved {
        if !crate::merge::state(root)
            .await
            .is_ok_and(|s| s.kind == "idle")
            || !crate::status(root)
                .await
                .is_ok_and(|s| s.files.is_empty() && s.branch == local_branch)
        {
            return Err(stopped(
                "updateRecoveryRequired",
                "Integration finished. Restore the Update recovery stash after checking the repository.",
            ));
        }
        let restored = command(root)
            .args([
                "-c",
                "submodule.recurse=false",
                "stash",
                "apply",
                "--index",
                &saved,
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await;
        if !restored.is_ok_and(|s| s.success()) {
            return Err(stopped(
                "updateStashConflict",
                "Integration finished, but restoring local changes failed. The Update recovery stash was kept. Inspect files and index before recovery.",
            ));
        }
        let retained = |_| {
            stopped(
                "updateRecoveryCheck",
                "Integration and restoration finished. Check the Versit Update recovery stash before deleting it.",
            )
        };
        let entries = crate::stash::list(root).await.map_err(retained)?;
        if entries.len() != 1 || entries[0].oid != saved || !entries[0].can_drop {
            return Err(stopped(
                "updateStashRetained",
                "Update and restoration finished. The Update recovery stash was kept because safe automatic removal was unavailable.",
            ));
        }
        let now = crate::status(root).await.map_err(retained)?;
        crate::stash::change(
            root,
            &crate::stash::Request {
                head: now.head,
                branch: now.branch,
                action: crate::stash::Action::Drop {
                    index: 0,
                    oid: saved,
                    confirmed: true,
                },
            },
        )
        .await
        .map_err(retained)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
    };
    struct Fixture(PathBuf);
    impl Fixture {
        fn git(&self, dir: &str, values: &[&str]) -> Vec<u8> {
            let result = std::process::Command::new("git")
                .args(values)
                .current_dir(self.0.join(dir))
                .env("HOME", &self.0)
                .env("XDG_CONFIG_HOME", &self.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            result.stdout
        }
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let fixture = Self(std::env::temp_dir().join(format!(
                "versit-update-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            )));
            fs::create_dir(&fixture.0).unwrap();
            fixture.git("", &["init", "--bare", "-q", "-b", "main", "remote"]);
            fixture.git("", &["init", "-q", "-b", "main", "one"]);
            fixture.git("one", &["config", "user.name", "Test"]);
            fixture.git("one", &["config", "user.email", "test@example.invalid"]);
            fixture.git("one", &["config", "commit.gpgsign", "false"]);
            fs::write(fixture.0.join("one/file"), "base\n").unwrap();
            fixture.git("one", &["add", "file"]);
            fixture.git("one", &["commit", "-qm", "base"]);
            fixture.git(
                "one",
                &[
                    "remote",
                    "add",
                    "origin",
                    fixture.0.join("remote").to_str().unwrap(),
                ],
            );
            fixture.git("one", &["push", "-qu", "origin", "main"]);
            fixture.git(
                "",
                &[
                    "clone",
                    "-q",
                    fixture.0.join("remote").to_str().unwrap(),
                    "two",
                ],
            );
            fixture.git("two", &["config", "user.name", "Test"]);
            fixture.git("two", &["config", "user.email", "test@example.invalid"]);
            fixture.git("two", &["config", "commit.gpgsign", "false"]);
            fixture
        }
        fn incoming(&self, path: &str, data: &str) {
            fs::write(self.0.join("two").join(path), data).unwrap();
            self.git("two", &["add", path]);
            self.git("two", &["commit", "-qm", "incoming"]);
            self.git("two", &["push", "-q"]);
        }
        async fn update(&self) -> Result<()> {
            let root = self.0.join("one");
            let remote = list(&root).await?.remove(0);
            let head = crate::status(&root).await?.head.unwrap();
            super::update(
                &root,
                "origin",
                "main",
                &remote.token,
                &head,
                "main",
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
    async fn clean_update_rebases_local_commit() {
        let f = Fixture::new();
        f.incoming("incoming", "server\n");
        fs::write(f.0.join("one/local"), "local\n").unwrap();
        f.git("one", &["add", "local"]);
        f.git("one", &["commit", "-qm", "local"]);
        f.update().await.unwrap();
        assert_eq!(f.git("one", &["show", "HEAD:incoming"]), b"server\n");
        assert_eq!(f.git("one", &["show", "HEAD:local"]), b"local\n");
        assert_eq!(
            f.git("one", &["rev-parse", "HEAD^"]),
            f.git("remote", &["rev-parse", "main"])
        );
        assert!(f.git("one", &["status", "--porcelain"]).is_empty());
    }
    #[tokio::test]
    async fn dirty_update_restores_both_layers_and_untracked() {
        let f = Fixture::new();
        f.incoming("incoming", "server\n");
        fs::write(f.0.join("one/file"), "staged\n").unwrap();
        f.git("one", &["add", "file"]);
        fs::write(f.0.join("one/file"), "working\n").unwrap();
        fs::write(f.0.join("one/new file"), "untracked\n").unwrap();
        f.update().await.unwrap();
        assert_eq!(f.git("one", &["show", ":file"]), b"staged\n");
        assert_eq!(fs::read(f.0.join("one/file")).unwrap(), b"working\n");
        assert_eq!(fs::read(f.0.join("one/new file")).unwrap(), b"untracked\n");
        assert!(f.git("one", &["stash", "list"]).is_empty());
    }
    #[tokio::test]
    async fn restore_conflict_preserves_saved_bytes_and_integrated_head() {
        let f = Fixture::new();
        f.incoming("file", "upstream\n");
        fs::write(f.0.join("one/file"), "local edit\n").unwrap();
        assert_eq!(f.update().await.unwrap_err().code, "updateStashConflict");
        assert_eq!(f.git("one", &["show", "HEAD:file"]), b"upstream\n");
        assert_eq!(f.git("one", &["show", "stash@{0}:file"]), b"local edit\n");
        assert!(!f.git("one", &["ls-files", "-u"]).is_empty());
    }
    #[tokio::test]
    async fn rebase_conflict_keeps_recovery_stash() {
        let f = Fixture::new();
        f.incoming("file", "server\n");
        fs::write(f.0.join("one/file"), "local\n").unwrap();
        f.git("one", &["commit", "-qam", "local"]);
        fs::write(f.0.join("one/new"), "unsaved\n").unwrap();
        assert_eq!(f.update().await.unwrap_err().code, "updateRebaseStopped");
        let entries = crate::stash::list(&f.0.join("one")).await.unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(
            f.git("one", &["show", &format!("{}^3:new", entries[0].oid)]),
            b"unsaved\n"
        );
        assert_eq!(
            crate::merge::state(&f.0.join("one")).await.unwrap().kind,
            "rebase"
        );
    }
    #[tokio::test]
    async fn ignored_collision_refuses_before_removing_work() {
        let f = Fixture::new();
        f.incoming("secret", "server\n");
        fs::write(f.0.join("one/.git/info/exclude"), "secret\n").unwrap();
        fs::write(f.0.join("one/secret"), "private\n").unwrap();
        let head = f.git("one", &["rev-parse", "HEAD"]);
        assert_eq!(f.update().await.unwrap_err().code, "updateIgnoredCollision");
        assert_eq!(f.git("one", &["rev-parse", "HEAD"]), head);
        assert_eq!(fs::read(f.0.join("one/secret")).unwrap(), b"private\n");
    }
}
