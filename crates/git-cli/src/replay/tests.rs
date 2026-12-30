use super::*;

fn reword_request(oid: &str) -> Request {
    Request::Reword {
        branch: "refs/heads/main".into(),
        commit: oid.into(),
    }
}

fn reword_steps(p: &Preview, oid: &str, message: &str) -> Vec<Step> {
    p.commits
        .iter()
        .map(|commit| Step {
            oid: commit.oid.clone(),
            action: if commit.oid == oid {
                StepKind::Reword
            } else {
                StepKind::Pick
            },
            message: (commit.oid == oid).then(|| message.into()),
        })
        .collect()
}

#[tokio::test]
async fn reword_old_commit_and_head_preserves_trees_authors_and_other_refs() {
    let r = Repo::new();
    let oid = r.commit("first", "one\n", "old subject\n\nFull message body");
    let tip = r.commit("second", "two\n", "later subject\n\nLater body");
    r.git(&["branch", "keep", &tip]);
    let old_trees = r.git(&["log", "--format=%T %an <%ae> %aI"]);
    let p = preview(&r.0, &reword_request(&oid)).await.unwrap();
    assert_eq!(p.commits.len(), 2);
    assert_eq!(p.commits[0].message, "old subject\n\nFull message body");
    let steps = reword_steps(&p, &oid, "new subject\n\nFull replacement body");
    change(
        &r.0,
        &Action::Start {
            request: reword_request(&oid),
            token: p.token,
            steps: Some(steps),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        r.git(&["show", "-s", "--format=%B", "HEAD^"]),
        "new subject\n\nFull replacement body"
    );
    assert_eq!(
        r.git(&["show", "-s", "--format=%B", "HEAD"]),
        "later subject\n\nLater body"
    );
    assert_eq!(r.git(&["log", "--format=%T %an <%ae> %aI"]), old_trees);
    assert_eq!(r.git(&["rev-parse", "keep"]), tip);
    assert_eq!(r.git(&["status", "--porcelain"]), "");
    let tip = r.git(&["rev-parse", "HEAD"]);
    let p = preview(&r.0, &reword_request(&tip)).await.unwrap();
    let steps = reword_steps(&p, &tip, "edited head");
    change(
        &r.0,
        &Action::Start {
            request: reword_request(&tip),
            token: p.token,
            steps: Some(steps),
        },
    )
    .await
    .unwrap();
    assert_eq!(r.git(&["show", "-s", "--format=%s", "HEAD"]), "edited head");
    assert_eq!(r.git(&["log", "--format=%T %an <%ae> %aI"]), old_trees);
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}

#[tokio::test]
async fn reword_root_commit_preserves_entire_tree_sequence() {
    let r = Repo::new();
    let root = r.git(&["rev-parse", "HEAD"]);
    r.commit("later", "later\n", "later");
    let trees = r.git(&["log", "--format=%T"]);
    let p = preview(&r.0, &reword_request(&root)).await.unwrap();
    let steps = reword_steps(&p, &root, "edited root");
    change(
        &r.0,
        &Action::Start {
            request: reword_request(&root),
            token: p.token,
            steps: Some(steps),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        r.git(&["log", "--reverse", "--format=%s"]),
        "edited root\nlater"
    );
    assert_eq!(r.git(&["log", "--format=%T"]), trees);
    assert_eq!(r.git(&["status", "--porcelain"]), "");
}

#[tokio::test]
async fn reword_rejects_reordering_extra_actions_and_empty_messages_without_writes() {
    let r = Repo::new();
    let oid = r.commit("first", "one\n", "first");
    let tip = r.commit("second", "two\n", "second");
    let p = preview(&r.0, &reword_request(&oid)).await.unwrap();
    for mode in 0..6 {
        let mut steps = reword_steps(&p, &oid, "replacement");
        match mode {
            0 => steps.reverse(),
            1 => steps[1].action = StepKind::Drop,
            2 => {
                steps[1].action = StepKind::Reword;
                steps[1].message = Some("injected".into());
            }
            3 => steps[0].message = Some("  \n".into()),
            4 => steps[0].action = StepKind::Pick,
            _ => steps[1].message = Some("injected".into()),
        }
        assert!(
            change(
                &r.0,
                &Action::Start {
                    request: reword_request(&oid),
                    token: p.token.clone(),
                    steps: Some(steps)
                }
            )
            .await
            .is_err()
        );
        assert_eq!(r.git(&["rev-parse", "HEAD"]), tip);
        assert_eq!(r.git(&["status", "--porcelain"]), "");
        assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
        assert!(
            !commit::git_dir(&r.0)
                .await
                .unwrap()
                .join(EDITOR_DIR)
                .exists()
        );
    }
}

#[tokio::test]
async fn reword_rejects_stale_head_dirty_working_copy_and_noncurrent_branch() {
    let r = Repo::new();
    let oid = r.git(&["rev-parse", "HEAD"]);
    let p = preview(&r.0, &reword_request(&oid)).await.unwrap();
    let tip = r.commit("later", "later", "later");
    let steps = reword_steps(&p, &oid, "replacement");
    assert!(
        change(
            &r.0,
            &Action::Start {
                request: reword_request(&oid),
                token: p.token,
                steps: Some(steps)
            }
        )
        .await
        .is_err()
    );
    assert_eq!(r.git(&["rev-parse", "HEAD"]), tip);
    fs::write(r.0.join("file"), "local edits").unwrap();
    assert!(preview(&r.0, &reword_request(&oid)).await.is_err());
    assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "local edits");
    r.git(&["add", "file"]);
    assert!(preview(&r.0, &reword_request(&oid)).await.is_err());
    r.git(&["commit", "-qm", "save edits"]);
    fs::write(r.0.join("untracked"), "local file").unwrap();
    assert!(preview(&r.0, &reword_request(&oid)).await.is_err());
    r.git(&["add", "untracked"]);
    r.git(&["commit", "-qm", "save new file"]);
    r.git(&["branch", "other"]);
    let request = Request::Reword {
        branch: "refs/heads/other".into(),
        commit: oid,
    };
    assert!(preview(&r.0, &request).await.is_err());
    assert_eq!(r.git(&["branch", "--show-current"]), "main");
}

#[tokio::test]
async fn reword_refuses_merge_ranges_and_commits_outside_the_current_branch() {
    let r = Repo::new();
    let root = r.git(&["rev-parse", "HEAD"]);
    r.git(&["switch", "-qc", "topic"]);
    let topic = r.commit("topic", "topic", "topic");
    r.git(&["switch", "-q", "main"]);
    let main = r.commit("main", "main", "main");
    assert!(preview(&r.0, &reword_request(&topic)).await.is_err());
    assert_eq!(r.git(&["rev-parse", "HEAD"]), main);
    r.git(&["merge", "--no-ff", "-qm", "merge topic", "topic"]);
    let merged = r.git(&["rev-parse", "HEAD"]);
    assert_eq!(
        preview(&r.0, &reword_request(&root))
            .await
            .unwrap_err()
            .code,
        "mergeHistory"
    );
    assert_eq!(
        preview(&r.0, &reword_request(&merged))
            .await
            .unwrap_err()
            .code,
        "mergeHistory"
    );
    assert_eq!(r.git(&["rev-parse", "HEAD"]), merged);
    assert_eq!(r.git(&["rev-parse", "topic"]), topic);
    assert_eq!(r.git(&["status", "--porcelain"]), "");
}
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
            "versit-replay-{}-{}",
            std::process::id(),
            ID.fetch_add(1, Ordering::Relaxed)
        )));
        fs::create_dir(&repo.0).unwrap();
        repo.git(&["init", "-q", "-b", "main"]);
        for (k, v) in [
            ("user.name", "Test"),
            ("user.email", "test@example.invalid"),
            ("commit.gpgsign", "false"),
        ] {
            repo.git(&["config", k, v]);
        }
        fs::write(repo.0.join("file"), "base\n").unwrap();
        repo.git(&["add", "."]);
        repo.git(&["commit", "-qm", "base"]);
        repo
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
        String::from_utf8(out.stdout).unwrap().trim().into()
    }
    fn commit(&self, file: &str, text: &str, subject: &str) -> String {
        fs::write(self.0.join(file), text).unwrap();
        self.git(&["add", "--", file]);
        self.git(&["commit", "-qm", subject]);
        self.git(&["rev-parse", "HEAD"])
    }
    async fn start(&self, request: Request) -> Result<()> {
        let p = preview(&self.0, &request).await?;
        change(
            &self.0,
            &Action::Start {
                request,
                token: p.token,
                steps: None,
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
fn rebase() -> Request {
    Request::Rebase {
        branch: "refs/heads/topic".into(),
        onto: "refs/heads/main".into(),
        interactive: false,
    }
}
#[tokio::test]
async fn rebases_another_local_branch_and_preserves_target_and_clean_index() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    r.commit("topic", "topic", "topic change");
    r.git(&["switch", "-q", "main"]);
    let base = r.commit("main", "main", "main change");
    let p = preview(&r.0, &rebase()).await.unwrap();
    assert_eq!(p.commits.len(), 1);
    assert_eq!(p.commits[0].subject, "topic change");
    r.start(rebase()).await.unwrap();
    assert_eq!(r.git(&["branch", "--show-current"]), "topic");
    assert_eq!(r.git(&["rev-parse", "HEAD^"]), base);
    assert_eq!(r.git(&["rev-parse", "main"]), base);
    assert_eq!(r.git(&["status", "--porcelain"]), "");
    assert!(r.0.join("main").is_file());
    assert!(r.0.join("topic").is_file());
}
#[tokio::test]
async fn rebase_conflict_can_be_reopened_resolved_and_continued() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    r.commit("file", "topic\n", "topic");
    r.git(&["switch", "-q", "main"]);
    let base = r.commit("file", "main\n", "main");
    r.start(rebase()).await.unwrap();
    let state = merge::state(&r.0).await.unwrap();
    assert_eq!(state.kind, "rebase");
    assert!(state.can_abort);
    assert!(state.can_skip);
    assert!(!state.can_continue);
    assert_eq!(state.conflicts, ["file"]);
    fs::write(r.0.join("file"), "combined\n").unwrap();
    r.git(&["add", "file"]);
    let state = merge::state(&r.0).await.unwrap();
    assert!(state.can_continue);
    // No editor is needed for the original replay message.
    change(
        &r.0,
        &Action::Continue {
            token: state.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(r.git(&["rev-parse", "HEAD^"]), base);
    assert_eq!(r.git(&["show", "HEAD:file"]), "combined");
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}
#[tokio::test]
async fn rebase_abort_requires_fresh_confirmation_and_returns_original_branch_tip() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let tip = r.commit("file", "topic\n", "topic");
    r.git(&["switch", "-q", "main"]);
    r.commit("file", "main\n", "main");
    r.start(rebase()).await.unwrap();
    let stale = merge::state(&r.0).await.unwrap();
    fs::write(r.0.join("file"), "private resolution\n").unwrap();
    assert!(
        change(
            &r.0,
            &Action::Abort {
                token: stale.token,
                confirmed: true
            }
        )
        .await
        .is_err()
    );
    assert_eq!(
        fs::read_to_string(r.0.join("file")).unwrap(),
        "private resolution\n"
    );
    let state = merge::state(&r.0).await.unwrap();
    change(
        &r.0,
        &Action::Abort {
            token: state.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(r.git(&["branch", "--show-current"]), "topic");
    assert_eq!(r.git(&["rev-parse", "HEAD"]), tip);
    assert_eq!(r.git(&["status", "--porcelain"]), "");
}
#[tokio::test]
async fn cherry_picks_several_commits_in_order_onto_selected_branch() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let first = r.commit("one", "1", "first");
    let second = r.commit("two", "2", "second");
    r.git(&["switch", "-q", "main"]);
    r.start(Request::CherryPick {
        branch: "refs/heads/main".into(),
        commits: vec![first, second],
        mainline: None,
    })
    .await
    .unwrap();
    assert_eq!(r.git(&["log", "-2", "--format=%s"]), "second\nfirst");
    assert_eq!(r.git(&["status", "--porcelain"]), "");
    assert_eq!(r.git(&["ls-files", "--unmerged"]), "");
}
#[tokio::test]
async fn cherry_pick_conflict_skip_continues_the_remaining_sequence() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let first = r.commit("file", "topic\n", "first");
    let second = r.commit("two", "2", "second");
    r.git(&["switch", "-q", "main"]);
    r.commit("file", "main\n", "main");
    r.start(Request::CherryPick {
        branch: "refs/heads/main".into(),
        commits: vec![first, second],
        mainline: None,
    })
    .await
    .unwrap();
    let state = merge::state(&r.0).await.unwrap();
    assert_eq!(state.kind, "cherryPick");
    assert!(state.can_abort);
    assert!(state.can_skip);
    assert!(!state.can_continue);
    change(
        &r.0,
        &Action::Skip {
            token: state.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(r.git(&["log", "-1", "--format=%s"]), "second");
    assert_eq!(r.git(&["show", "HEAD:file"]), "main");
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}
#[tokio::test]
async fn stale_dirty_duplicate_and_ignored_previews_do_not_write() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    r.commit("topic", "topic", "topic");
    r.git(&["switch", "-q", "main"]);
    let p = preview(&r.0, &rebase()).await.unwrap();
    let head = r.git(&["rev-parse", "HEAD"]);
    fs::write(r.0.join("file"), "private\n").unwrap();
    assert!(
        change(
            &r.0,
            &Action::Start {
                request: rebase(),
                token: p.token,
                steps: None
            }
        )
        .await
        .is_err()
    );
    assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
    assert_eq!(r.git(&["branch", "--show-current"]), "main");
    assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "private\n");
    r.git(&["restore", "file"]);
    fs::write(r.0.join(".git/info/exclude"), "ignored\n").unwrap();
    fs::write(r.0.join("ignored"), "private").unwrap();
    assert!(preview(&r.0, &rebase()).await.is_ok());
    r.git(&["switch", "topic"]);
    r.git(&["add", "--force", "ignored"]);
    r.git(&["commit", "-qm", "tracked ignored path"]);
    r.git(&["switch", "main"]);
    fs::write(r.0.join("ignored"), "private local data").unwrap();
    assert_eq!(
        preview(&r.0, &rebase()).await.unwrap_err().code,
        "ignoredCollision"
    );
}
#[tokio::test]
async fn merge_on_selected_branch_uses_existing_preview_safeguards() {
    let r = Repo::new();
    r.git(&["branch", "topic"]);
    r.commit("main", "main", "main change");
    r.git(&["switch", "-q", "topic"]);
    let req = Request::Merge {
        branch: "refs/heads/topic".into(),
        source: "refs/heads/main".into(),
    };
    let p = preview(&r.0, &req).await.unwrap();
    assert_eq!(p.mode.as_deref(), Some("fastForward"));
    r.start(req).await.unwrap();
    assert_eq!(r.git(&["rev-parse", "HEAD"]), r.git(&["rev-parse", "main"]));
}
#[tokio::test]
async fn interactive_plan_validates_membership_order_and_message_before_switching() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let oid = r.commit("topic", "topic", "topic");
    r.git(&["switch", "-q", "main"]);
    r.commit("main", "main", "main");
    let req = Request::Rebase {
        branch: "refs/heads/topic".into(),
        onto: "refs/heads/main".into(),
        interactive: true,
    };
    let p = preview(&r.0, &req).await.unwrap();
    let step = Step {
        oid,
        action: StepKind::Squash,
        message: None,
    };
    assert!(validate_steps(&p, std::slice::from_ref(&step)).is_err());
    assert!(
        change(
            &r.0,
            &Action::Start {
                request: req,
                token: p.token,
                steps: Some(vec![step])
            }
        )
        .await
        .is_err()
    );
    assert_eq!(r.git(&["branch", "--show-current"]), "main");
}

#[tokio::test]
async fn helper_writes_only_the_generated_todo_and_matches_reword_messages_after_restart() {
    let r = Repo::new();
    let dir = commit::git_dir(&r.0).await.unwrap();
    fs::create_dir(dir.join("rebase-merge")).unwrap();
    let oid = r.git(&["rev-parse", "HEAD"]);
    let step = Step {
        oid: oid.clone(),
        action: StepKind::Reword,
        message: Some("changed message\nbody".into()),
    };
    let todo = format!("reword {oid}\n");
    write_plan(&r.0, &todo, &[step]).await.unwrap();
    let plan = dir.join("versit-replay-editor");
    let target = dir.join("rebase-merge/git-rebase-todo");
    fs::write(&target, "original").unwrap();
    apply_editor(&dir, Some(&plan), &target).unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), todo);
    fs::write(dir.join("rebase-merge/done"), &todo).unwrap();
    let message = dir.join("COMMIT_EDITMSG");
    fs::write(&message, "old message").unwrap();
    apply_editor(&dir, Some(&plan), &message).unwrap();
    assert_eq!(
        fs::read_to_string(&message).unwrap(),
        "changed message\nbody"
    );
    assert!(apply_editor(&dir, Some(&plan), &r.0.join("file")).is_err());
    let outside = r.0.join("outside");
    fs::create_dir(&outside).unwrap();
    assert!(apply_editor(&dir, Some(&outside), &message).is_err());
    #[cfg(unix)]
    {
        use std::os::unix::fs::{PermissionsExt, symlink};
        assert_eq!(
            fs::metadata(&plan).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(plan.join("todo"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        fs::remove_file(&message).unwrap();
        symlink(r.0.join("file"), &message).unwrap();
        assert!(apply_editor(&dir, Some(&plan), &message).is_err());
        fs::remove_file(&message).unwrap();
        fs::hard_link(r.0.join("file"), &message).unwrap();
        assert!(apply_editor(&dir, Some(&plan), &message).is_err());
        assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "base\n");
    }
}

#[test]
#[ignore = "Invoked by Git as the isolated test sequence editor"]
fn editor_process() {
    let gitdir =
        PathBuf::from(std::env::var_os("VERSIT_REPLAY_GITDIR").expect("Git editor working copy"));
    let plan = std::env::var_os("VERSIT_REPLAY_PLAN").map(PathBuf::from);
    let target = PathBuf::from(std::env::args_os().last().expect("Git editor file"));
    apply_editor(&gitdir, plan.as_deref(), &target).unwrap();
}
#[tokio::test]
async fn interactive_reword_reorder_drop_and_fixup_are_executed_by_git() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let one = r.commit("one", "1", "one");
    let two = r.commit("two", "2", "two");
    let three = r.commit("three", "3", "three");
    let four = r.commit("four", "4", "four");
    r.git(&["switch", "main"]);
    let base = r.commit("main", "main", "main");
    let req = Request::Rebase {
        branch: "refs/heads/topic".into(),
        onto: "refs/heads/main".into(),
        interactive: true,
    };
    let p = preview(&r.0, &req).await.unwrap();
    let steps = vec![
        Step {
            oid: two,
            action: StepKind::Reword,
            message: Some("renamed two".into()),
        },
        Step {
            oid: one,
            action: StepKind::Fixup,
            message: None,
        },
        Step {
            oid: three,
            action: StepKind::Drop,
            message: None,
        },
        Step {
            oid: four,
            action: StepKind::Pick,
            message: None,
        },
    ];
    change(
        &r.0,
        &Action::Start {
            request: req,
            token: p.token,
            steps: Some(steps),
        },
    )
    .await
    .unwrap();
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
    assert_eq!(r.git(&["log", "-2", "--format=%s"]), "four\nrenamed two");
    assert_eq!(r.git(&["rev-parse", "HEAD~2"]), base);
    assert!(r.0.join("one").exists() && r.0.join("two").exists() && !r.0.join("three").exists());
    assert!(
        !commit::git_dir(&r.0)
            .await
            .unwrap()
            .join("versit-replay-editor")
            .exists()
    );
}
#[tokio::test]
async fn interactive_edit_requires_explicit_amend_then_continues() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let oid = r.commit("topic", "initial", "topic");
    r.git(&["switch", "main"]);
    r.commit("main", "main", "main");
    let req = Request::Rebase {
        branch: "refs/heads/topic".into(),
        onto: "refs/heads/main".into(),
        interactive: true,
    };
    let p = preview(&r.0, &req).await.unwrap();
    change(
        &r.0,
        &Action::Start {
            request: req,
            token: p.token,
            steps: Some(vec![Step {
                oid,
                action: StepKind::Edit,
                message: None,
            }]),
        },
    )
    .await
    .unwrap();
    let s = merge::state(&r.0).await.unwrap();
    assert_eq!(s.kind, "rebase");
    assert!(s.can_amend);
    assert!(s.can_continue);
    fs::write(r.0.join("topic"), "edited").unwrap();
    let s = merge::state(&r.0).await.unwrap();
    assert!(!s.can_continue && s.can_amend);
    change(
        &r.0,
        &Action::Amend {
            token: s.token,
            confirmed: true,
            message: Some("edited topic".into()),
        },
    )
    .await
    .unwrap();
    let s = merge::state(&r.0).await.unwrap();
    assert!(s.can_continue);
    change(
        &r.0,
        &Action::Continue {
            token: s.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(r.git(&["show", "HEAD:topic"]), "edited");
    assert_eq!(r.git(&["log", "-1", "--format=%s"]), "edited topic");
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}
#[tokio::test]
async fn interactive_squash_message_survives_a_conflict_and_reopening() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let first = r.commit("file", "topic\n", "first");
    let second = r.commit("two", "two", "second");
    r.git(&["switch", "main"]);
    r.commit("file", "main\n", "main");
    let req = Request::Rebase {
        branch: "refs/heads/topic".into(),
        onto: "refs/heads/main".into(),
        interactive: true,
    };
    let p = preview(&r.0, &req).await.unwrap();
    let steps = vec![
        Step {
            oid: first,
            action: StepKind::Pick,
            message: None,
        },
        Step {
            oid: second,
            action: StepKind::Squash,
            message: Some("combined after conflict".into()),
        },
    ];
    change(
        &r.0,
        &Action::Start {
            request: req,
            token: p.token,
            steps: Some(steps),
        },
    )
    .await
    .unwrap();
    let s = merge::state(&r.0).await.unwrap();
    assert_eq!(s.kind, "rebase");
    assert!(!s.can_continue);
    fs::write(r.0.join("file"), "combined\n").unwrap();
    r.git(&["add", "file"]);
    let s = merge::state(&r.0).await.unwrap();
    change(
        &r.0,
        &Action::Continue {
            token: s.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
    assert_eq!(
        r.git(&["log", "-1", "--format=%s"]),
        "combined after conflict"
    );
    assert_eq!(r.git(&["show", "HEAD:file"]), "combined");
    assert_eq!(r.git(&["show", "HEAD:two"]), "two");
}

#[tokio::test]
async fn cherry_pick_merge_requires_and_uses_verified_mainline_parent() {
    let r = Repo::new();
    r.git(&["branch", "target"]);
    r.git(&["switch", "-qc", "topic"]);
    r.commit("topic", "topic", "topic");
    r.git(&["switch", "main"]);
    r.commit("main", "main", "main");
    r.git(&["merge", "--no-ff", "--no-edit", "topic"]);
    let oid = r.git(&["rev-parse", "HEAD"]);
    let req = Request::CherryPick {
        branch: "refs/heads/target".into(),
        commits: vec![oid.clone()],
        mainline: None,
    };
    assert_eq!(
        preview(&r.0, &req).await.unwrap_err().code,
        "mainlineRequired"
    );
    let req = Request::CherryPick {
        branch: "refs/heads/target".into(),
        commits: vec![oid],
        mainline: Some(1),
    };
    let p = preview(&r.0, &req).await.unwrap();
    assert_eq!(p.paths, ["topic"]);
    r.start(req).await.unwrap();
    assert!(r.0.join("topic").exists());
    assert!(!r.0.join("main").exists());
    assert_eq!(r.git(&["status", "--porcelain"]), "");
}
#[cfg(unix)]
#[tokio::test]
async fn switching_hook_cannot_replace_the_previewed_rebase_target() {
    use std::os::unix::fs::PermissionsExt;
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let tip = r.commit("topic", "topic", "topic");
    r.git(&["switch", "main"]);
    r.commit("main", "main", "main");
    let p = preview(&r.0, &rebase()).await.unwrap();
    let hook = r.0.join(".git/hooks/post-checkout");
    fs::write(
        &hook,
        format!("#!/bin/sh\ngit update-ref refs/heads/main {tip}\n"),
    )
    .unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(
        change(
            &r.0,
            &Action::Start {
                request: rebase(),
                token: p.token,
                steps: None
            }
        )
        .await
        .is_err()
    );
    assert_eq!(r.git(&["rev-parse", "topic"]), tip);
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}

#[tokio::test]
async fn interactive_rebase_with_no_commits_fast_forwards_with_a_noop_plan() {
    let r = Repo::new();
    r.git(&["branch", "topic"]);
    let base = r.commit("main", "main", "main");
    let req = Request::Rebase {
        branch: "refs/heads/topic".into(),
        onto: "refs/heads/main".into(),
        interactive: true,
    };
    let p = preview(&r.0, &req).await.unwrap();
    assert!(p.commits.is_empty());
    change(
        &r.0,
        &Action::Start {
            request: req,
            token: p.token,
            steps: Some(vec![]),
        },
    )
    .await
    .unwrap();
    assert_eq!(r.git(&["rev-parse", "HEAD"]), base);
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}

#[tokio::test]
async fn recovery_protects_ignored_files_created_during_rebase_pause() {
    for recovery in ["abort", "skip", "continue"] {
        let r = Repo::new();
        r.git(&["switch", "-qc", "topic"]);
        r.commit("file", "topic\n", "first conflict");
        r.commit("later", "committed later\n", "later file");
        r.git(&["switch", "main"]);
        r.commit("file", "main\n", "main");
        r.start(rebase()).await.unwrap();
        if recovery == "continue" {
            fs::write(r.0.join("file"), "resolved\n").unwrap();
            r.git(&["add", "file"]);
        }
        fs::write(r.0.join(".git/info/exclude"), "later\n").unwrap();
        fs::write(r.0.join("later"), "valuable ignored bytes\n").unwrap();
        let before = merge::state(&r.0).await.unwrap();
        let index = fs::read(r.0.join(".git/index")).unwrap();
        let action = match recovery {
            "abort" => Action::Abort {
                token: before.token.clone(),
                confirmed: true,
            },
            "skip" => Action::Skip {
                token: before.token.clone(),
                confirmed: true,
            },
            _ => Action::Continue {
                token: before.token.clone(),
                confirmed: true,
            },
        };
        assert_eq!(
            change(&r.0, &action).await.unwrap_err().code,
            "ignoredCollision",
            "{recovery}"
        );
        assert_eq!(
            fs::read_to_string(r.0.join("later")).unwrap(),
            "valuable ignored bytes\n"
        );
        assert_eq!(merge::state(&r.0).await.unwrap().token, before.token);
        assert_eq!(fs::read(r.0.join(".git/index")).unwrap(), index);
        assert_eq!(r.git(&["rev-parse", "HEAD"]), before.head.unwrap());
    }
}

#[tokio::test]
async fn recovery_checks_pending_intermediate_trees_and_allows_unrelated_ignored_files() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    r.commit("file", "topic\n", "first conflict");
    r.commit("later", "later\n", "temporary file");
    r.git(&["rm", "later"]);
    r.git(&["commit", "-qm", "remove temporary file"]);
    r.git(&["switch", "main"]);
    r.commit("file", "main\n", "main");
    r.start(rebase()).await.unwrap();
    fs::write(r.0.join(".git/info/exclude"), "later\nunrelated\n").unwrap();
    fs::write(r.0.join("later"), "private\n").unwrap();
    let state = merge::state(&r.0).await.unwrap();
    assert_eq!(
        change(
            &r.0,
            &Action::Skip {
                token: state.token,
                confirmed: true
            }
        )
        .await
        .unwrap_err()
        .code,
        "ignoredCollision"
    );
    fs::remove_file(r.0.join("later")).unwrap();
    fs::write(r.0.join("unrelated"), "untouched\n").unwrap();
    let state = merge::state(&r.0).await.unwrap();
    change(
        &r.0,
        &Action::Skip {
            token: state.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
    assert_eq!(
        fs::read_to_string(r.0.join("unrelated")).unwrap(),
        "untouched\n"
    );
}

#[tokio::test]
async fn custom_squash_message_survives_trailing_fixups_and_multiple_squashes() {
    for actions in [
        [StepKind::Pick, StepKind::Squash, StepKind::Fixup],
        [StepKind::Pick, StepKind::Squash, StepKind::Squash],
    ] {
        let r = Repo::new();
        r.git(&["switch", "-qc", "topic"]);
        let oids = [
            r.commit("one", "1", "one"),
            r.commit("two", "2", "two"),
            r.commit("three", "3", "three"),
        ];
        r.git(&["switch", "main"]);
        r.commit("main", "main", "main");
        let req = Request::Rebase {
            branch: "refs/heads/topic".into(),
            onto: "refs/heads/main".into(),
            interactive: true,
        };
        let preview = preview(&r.0, &req).await.unwrap();
        let steps = oids
            .into_iter()
            .zip(actions)
            .enumerate()
            .map(|(index, (oid, action))| Step {
                oid,
                action,
                message: if index == 1 {
                    Some("custom combined message".into())
                } else {
                    None
                },
            })
            .collect();
        change(
            &r.0,
            &Action::Start {
                request: req,
                token: preview.token,
                steps: Some(steps),
            },
        )
        .await
        .unwrap();
        assert_eq!(
            r.git(&["log", "-1", "--format=%B"]),
            "custom combined message"
        );
        assert!(r.0.join("one").exists() && r.0.join("two").exists() && r.0.join("three").exists());
    }
}

#[cfg(unix)]
#[tokio::test]
async fn post_checkout_ignored_file_is_protected_before_rebase_starts() {
    use std::os::unix::fs::PermissionsExt;
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    r.commit("topic", "topic", "topic");
    r.git(&["switch", "main"]);
    r.commit("cache", "tracked cache", "cache");
    fs::write(r.0.join(".git/info/exclude"), "cache\n").unwrap();
    let req = rebase();
    let p = preview(&r.0, &req).await.unwrap();
    let hook = r.0.join(".git/hooks/post-checkout");
    fs::write(&hook,"#!/bin/sh\nif ! git ls-files --error-unmatch cache >/dev/null 2>&1; then printf 'private cache' > cache; fi\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(
        change(
            &r.0,
            &Action::Start {
                request: req,
                token: p.token,
                steps: None
            }
        )
        .await
        .unwrap_err()
        .code,
        "ignoredCollision"
    );
    assert_eq!(
        fs::read_to_string(r.0.join("cache")).unwrap(),
        "private cache"
    );
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}

#[tokio::test]
async fn cherry_pick_recovery_protects_pending_ignored_paths() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let first = r.commit("file", "topic\n", "first");
    let second = r.commit("later", "later\n", "later");
    r.git(&["switch", "main"]);
    r.commit("file", "main\n", "main");
    r.start(Request::CherryPick {
        branch: "refs/heads/main".into(),
        commits: vec![first, second],
        mainline: None,
    })
    .await
    .unwrap();
    fs::write(r.0.join(".git/info/exclude"), "later\n").unwrap();
    fs::write(r.0.join("later"), "private\n").unwrap();
    let state = merge::state(&r.0).await.unwrap();
    assert_eq!(state.kind, "cherryPick");
    assert_eq!(
        change(
            &r.0,
            &Action::Skip {
                token: state.token,
                confirmed: true
            }
        )
        .await
        .unwrap_err()
        .code,
        "ignoredCollision"
    );
    assert_eq!(fs::read_to_string(r.0.join("later")).unwrap(), "private\n");
}

#[tokio::test]
async fn regular_operations_do_not_remove_a_preexisting_editor_directory() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    r.commit("topic", "topic", "topic");
    r.git(&["switch", "-q", "main"]);
    r.commit("main", "main", "main");
    let dir = commit::git_dir(&r.0)
        .await
        .unwrap()
        .join("versit-replay-editor");
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("notes"), "keep").unwrap();
    r.start(rebase()).await.unwrap();
    assert_eq!(fs::read_to_string(dir.join("notes")).unwrap(), "keep");
}

#[tokio::test]
async fn external_abort_releases_the_paused_plan_and_allows_another_interactive_rebase() {
    let r = Repo::new();
    r.git(&["switch", "-qc", "topic"]);
    let oid = r.commit("topic", "topic", "topic");
    r.git(&["switch", "main"]);
    r.commit("main", "main", "main");
    for action in [StepKind::Edit, StepKind::Reword] {
        let request = Request::Rebase {
            branch: "refs/heads/topic".into(),
            onto: "refs/heads/main".into(),
            interactive: true,
        };
        let p = preview(&r.0, &request).await.unwrap();
        let stopping = matches!(action, StepKind::Edit);
        change(
            &r.0,
            &Action::Start {
                request,
                token: p.token,
                steps: Some(vec![Step {
                    oid: oid.clone(),
                    action,
                    message: (!stopping).then(|| "second run".to_string()),
                }]),
            },
        )
        .await
        .unwrap();
        if stopping {
            r.git(&["rebase", "--abort"]);
            assert_eq!(r.git(&["rev-parse", "HEAD"]), oid);
        }
    }
    assert_eq!(r.git(&["log", "-1", "--format=%s"]), "second run");
}

fn drop_commits(commits: &[String]) -> Request {
    Request::Drop {
        branch: "refs/heads/main".into(),
        commits: commits.into(),
    }
}
fn revert_commit(commit: &str) -> Request {
    Request::Revert {
        branch: "refs/heads/main".into(),
        commit: commit.into(),
        mainline: None,
    }
}
#[tokio::test]
async fn drop_nonconsecutive_commits_including_head_preserves_other_refs() {
    let r = Repo::new();
    let base = r.git(&["rev-parse", "HEAD"]);
    let first = r.commit("first", "first", "first");
    r.commit("keep", "keep", "keep");
    let last = r.commit("last", "last", "last");
    r.git(&["branch", "backup"]);
    let p = preview(&r.0, &drop_commits(&[first.clone(), last.clone()]))
        .await
        .unwrap();
    assert!(!p.autostash);
    assert_eq!(p.paths, ["first", "last"]);
    assert_eq!(
        p.commits
            .iter()
            .map(|c| c.subject.as_str())
            .collect::<Vec<_>>(),
        ["first", "last"]
    );
    r.start(drop_commits(&[first, last.clone()])).await.unwrap();
    assert_eq!(r.git(&["rev-parse", "HEAD^"]), base);
    assert_eq!(r.git(&["show", "-s", "--format=%s", "HEAD"]), "keep");
    assert_eq!(r.git(&["rev-parse", "backup"]), last);
    assert!(!r.0.join("first").exists());
    assert!(!r.0.join("last").exists());
    assert_eq!(r.git(&["status", "--porcelain"]), "");
}
#[tokio::test]
async fn drop_autostashes_unstaged_changes_and_invalidates_changed_bytes() {
    let r = Repo::new();
    let selected = r.commit("selected", "selected", "drop me");
    fs::write(r.0.join("file"), "local\n").unwrap();
    let request = drop_commits(&[selected]);
    let p = preview(&r.0, &request).await.unwrap();
    assert!(p.autostash);
    fs::write(r.0.join("file"), "new local\n").unwrap();
    assert!(
        change(
            &r.0,
            &Action::Start {
                request: request.clone(),
                token: p.token,
                steps: None
            }
        )
        .await
        .is_err()
    );
    r.start(request).await.unwrap();
    assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "new local\n");
    assert_eq!(r.git(&["diff", "--cached"]), "");
    assert_eq!(r.git(&["stash", "list"]), "");
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}
#[tokio::test]
async fn drop_refuses_staged_untracked_root_and_other_branch_without_writes() {
    let r = Repo::new();
    let root = r.git(&["rev-parse", "HEAD"]);
    let selected = r.commit("selected", "selected", "selected");
    assert!(preview(&r.0, &drop_commits(&[root])).await.is_err());
    fs::write(r.0.join("new"), "new").unwrap();
    assert_eq!(
        preview(&r.0, &drop_commits(std::slice::from_ref(&selected)))
            .await
            .unwrap_err()
            .code,
        "dropWorkingCopy"
    );
    r.git(&["add", "new"]);
    assert_eq!(
        preview(&r.0, &drop_commits(std::slice::from_ref(&selected)))
            .await
            .unwrap_err()
            .code,
        "dropWorkingCopy"
    );
    assert_eq!(r.git(&["rev-parse", "HEAD"]), selected);
    assert_eq!(r.git(&["show", ":new"]), "new");
    assert_eq!(r.git(&["stash", "list"]), "");
}
#[tokio::test]
async fn drop_rebase_conflict_abort_restores_autostash_and_original_head() {
    let r = Repo::new();
    r.commit("local", "committed\n", "local base");
    let selected = r.commit("file", "one\n", "drop me");
    let tip = r.commit("file", "two\n", "dependent");
    fs::write(r.0.join("local"), "uncommitted\n").unwrap();
    r.start(drop_commits(&[selected])).await.unwrap();
    let state = merge::state(&r.0).await.unwrap();
    assert_eq!(state.kind, "rebase");
    assert!(state.can_abort);
    assert_eq!(state.conflicts, ["file"]);
    change(
        &r.0,
        &Action::Abort {
            token: state.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(r.git(&["rev-parse", "HEAD"]), tip);
    assert_eq!(
        fs::read_to_string(r.0.join("local")).unwrap(),
        "uncommitted\n"
    );
    assert_eq!(r.git(&["show", "HEAD:file"]), "two");
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}
async fn autostash_conflict() -> (Repo, String) {
    let r = Repo::new();
    let selected = r.commit("file", "one\n", "drop me");
    let original = r.commit("other", "other", "keep me");
    fs::write(r.0.join("file"), "local\n").unwrap();
    r.start(drop_commits(&[selected])).await.unwrap();
    (r, original)
}
#[tokio::test]
async fn drop_autostash_conflict_survives_reopen_and_can_abort() {
    let (r, original) = autostash_conflict().await;
    let state = merge::state(&r.0).await.unwrap();
    assert_eq!(state.kind, "dropRestore");
    assert_eq!(state.conflicts, ["file"]);
    assert!(state.can_abort);
    assert!(!state.can_continue);
    let stash = r.git(&["rev-parse", "refs/stash"]);
    change(
        &r.0,
        &Action::Abort {
            token: state.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(r.git(&["rev-parse", "HEAD"]), original);
    assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "local\n");
    assert_eq!(r.git(&["rev-parse", "refs/stash"]), stash);
    assert_eq!(r.git(&["diff", "--cached"]), "");
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}
#[tokio::test]
async fn drop_autostash_conflict_continue_keeps_resolved_local_changes_unstaged() {
    let (r, _) = autostash_conflict().await;
    let stale = merge::state(&r.0).await.unwrap();
    fs::write(r.0.join("file"), "resolved\n").unwrap();
    r.git(&["add", "file"]);
    assert!(
        change(
            &r.0,
            &Action::Abort {
                token: stale.token,
                confirmed: true
            }
        )
        .await
        .is_err()
    );
    let state = merge::state(&r.0).await.unwrap();
    assert_eq!(state.kind, "dropRestore");
    assert!(state.can_continue);
    change(
        &r.0,
        &Action::Continue {
            token: state.token,
            confirmed: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "resolved\n");
    assert_eq!(r.git(&["show", "HEAD:file"]), "base");
    assert_eq!(r.git(&["diff", "--cached"]), "");
    assert!(!r.git(&["stash", "list"]).is_empty());
    assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
}
#[tokio::test]
async fn drop_restore_refuses_changed_head_and_symlink_metadata() {
    let (r, original) = autostash_conflict().await;
    let state = merge::state(&r.0).await.unwrap();
    r.git(&["update-ref", "refs/heads/main", &original]);
    assert!(
        change(
            &r.0,
            &Action::Abort {
                token: state.token,
                confirmed: true
            }
        )
        .await
        .is_err()
    );
    assert_eq!(r.git(&["rev-parse", "HEAD"]), original);
    let path = r.0.join(".git").join(DROP_MARKER);
    fs::remove_file(&path).unwrap();
    let outside = r.0.join("outside");
    fs::write(&outside, "do not touch").unwrap();
    std::os::unix::fs::symlink(&outside, &path).unwrap();
    assert!(drop_recovery(&r.0).await.is_err());
    assert_eq!(fs::read_to_string(outside).unwrap(), "do not touch");
}
#[tokio::test]
async fn revert_adds_inverse_commit_without_rewriting_history() {
    let r = Repo::new();
    let selected = r.commit("file", "changed\n", "change");
    let original = r.commit("other", "other", "other");
    r.start(revert_commit(&selected)).await.unwrap();
    assert_eq!(r.git(&["rev-parse", "HEAD^"]), original);
    assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "base\n");
    assert!(r.0.join("other").exists());
    assert_eq!(r.git(&["status", "--porcelain"]), "");
}
#[tokio::test]
async fn revert_conflict_supports_continue_and_abort() {
    for abort in [false, true] {
        let r = Repo::new();
        let selected = r.commit("file", "one\n", "one");
        let original = r.commit("file", "two\n", "two");
        r.start(revert_commit(&selected)).await.unwrap();
        let state = merge::state(&r.0).await.unwrap();
        assert_eq!(state.kind, "revert");
        assert!(state.can_abort);
        assert!(!state.can_continue);
        if abort {
            change(
                &r.0,
                &Action::Abort {
                    token: state.token,
                    confirmed: true,
                },
            )
            .await
            .unwrap();
            assert_eq!(r.git(&["rev-parse", "HEAD"]), original);
            assert_eq!(r.git(&["show", "HEAD:file"]), "two");
        } else {
            fs::write(r.0.join("file"), "resolved\n").unwrap();
            r.git(&["add", "file"]);
            let state = merge::state(&r.0).await.unwrap();
            assert!(state.can_continue);
            change(
                &r.0,
                &Action::Continue {
                    token: state.token,
                    confirmed: true,
                },
            )
            .await
            .unwrap();
            assert_eq!(r.git(&["rev-parse", "HEAD^"]), original);
            assert_eq!(r.git(&["show", "HEAD:file"]), "resolved");
        }
        assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
    }
}

#[tokio::test]
async fn drop_restore_preserves_unrelated_staged_and_unstaged_edits() {
    for staged in [false, true] {
        let (r, _) = autostash_conflict().await;
        fs::write(r.0.join("other"), "unrelated edit").unwrap();
        if staged {
            r.git(&["add", "other"]);
        }
        let state = merge::state(&r.0).await.unwrap();
        let head = r.git(&["rev-parse", "HEAD"]);
        let index = r.git(&["ls-files", "--stage"]);
        let stash = r.git(&["rev-parse", "refs/stash"]);
        assert_eq!(
            change(
                &r.0,
                &Action::Abort {
                    token: state.token,
                    confirmed: true
                }
            )
            .await
            .unwrap_err()
            .code,
            "dropRestoreChanged"
        );
        assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
        assert_eq!(r.git(&["ls-files", "--stage"]), index);
        assert_eq!(r.git(&["rev-parse", "refs/stash"]), stash);
        assert_eq!(
            fs::read_to_string(r.0.join("other")).unwrap(),
            "unrelated edit"
        );
    }
}
#[tokio::test]
async fn revert_preview_protects_ignored_files_present_in_original_parent() {
    let r = Repo::new();
    r.commit("restored", "original", "add path");
    r.git(&["rm", "restored"]);
    r.git(&["commit", "-qm", "delete path"]);
    let selected = r.git(&["rev-parse", "HEAD"]);
    r.git(&["config", "core.excludesFile", ".git/ignore"]);
    fs::write(r.0.join(".git/ignore"), "restored\n").unwrap();
    fs::write(r.0.join("restored"), "local ignored").unwrap();
    assert_eq!(
        preview(&r.0, &revert_commit(&selected))
            .await
            .unwrap_err()
            .code,
        "ignoredCollision"
    );
    assert_eq!(
        fs::read_to_string(r.0.join("restored")).unwrap(),
        "local ignored"
    );
}
#[tokio::test]
async fn drop_refuses_other_checked_out_branch_and_merge_topology() {
    let r = Repo::new();
    let selected = r.commit("a", "a", "a");
    r.git(&["branch", "other"]);
    assert!(
        preview(
            &r.0,
            &Request::Drop {
                branch: "refs/heads/other".into(),
                commits: vec![selected.clone()]
            }
        )
        .await
        .is_err()
    );
    r.git(&["switch", "-q", "other"]);
    r.commit("other", "other", "other");
    r.git(&["switch", "-q", "main"]);
    r.commit("main", "main", "main");
    r.git(&["merge", "--no-edit", "other"]);
    assert_eq!(
        preview(&r.0, &drop_commits(&[selected]))
            .await
            .unwrap_err()
            .code,
        "mergeHistory"
    );
}

#[tokio::test]
async fn drop_autostash_rename_conflict_supports_continue_and_abort() {
    for abort in [false, true] {
        let r = Repo::new();
        let common = "line\n".repeat(9);
        r.commit("old.txt", &format!("{common}base\n"), "base rename");
        r.git(&["mv", "old.txt", "new.txt"]);
        let selected = r.commit("new.txt", &format!("{common}committed\n"), "rename");
        fs::write(r.0.join("new.txt"), format!("{common}local\n")).unwrap();
        r.start(drop_commits(std::slice::from_ref(&selected)))
            .await
            .unwrap();
        let state = merge::state(&r.0).await.unwrap();
        assert_eq!(state.kind, "dropRestore");
        assert_eq!(state.conflicts, ["old.txt"]);
        if abort {
            change(
                &r.0,
                &Action::Abort {
                    token: state.token,
                    confirmed: true,
                },
            )
            .await
            .unwrap();
            assert_eq!(r.git(&["rev-parse", "HEAD"]), selected);
            assert_eq!(
                fs::read_to_string(r.0.join("new.txt")).unwrap(),
                format!("{common}local\n")
            );
            assert!(!r.0.join("old.txt").exists());
        } else {
            fs::write(r.0.join("old.txt"), format!("{common}resolved\n")).unwrap();
            r.git(&["add", "old.txt"]);
            let state = merge::state(&r.0).await.unwrap();
            change(
                &r.0,
                &Action::Continue {
                    token: state.token,
                    confirmed: true,
                },
            )
            .await
            .unwrap();
            assert_eq!(
                fs::read_to_string(r.0.join("old.txt")).unwrap(),
                format!("{common}resolved\n")
            );
            assert!(!r.0.join("new.txt").exists());
        }
        assert_eq!(r.git(&["diff", "--cached"]), "");
        assert!(!r.git(&["stash", "list"]).is_empty());
        assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
    }
}

#[tokio::test]
async fn external_drop_abort_or_continue_can_clear_recovery_without_changing_git() {
    for abort in [false, true] {
        let r = Repo::new();
        r.commit("local", "committed\n", "local base");
        let selected = r.commit("file", "one\n", "drop me");
        r.commit("file", "two\n", "dependent");
        fs::write(r.0.join("local"), "uncommitted\n").unwrap();
        r.start(drop_commits(&[selected])).await.unwrap();
        assert_eq!(merge::state(&r.0).await.unwrap().kind, "rebase");
        if abort {
            r.git(&["rebase", "--abort"]);
        } else {
            fs::write(r.0.join("file"), "external resolution\n").unwrap();
            r.git(&["add", "file"]);
            r.git(&["-c", "core.editor=true", "rebase", "--continue"]);
        }
        let state = merge::state(&r.0).await.unwrap();
        assert_eq!(state.kind, "dropRestore");
        assert!(state.can_continue);
        assert!(!state.can_abort);
        let head = r.git(&["rev-parse", "HEAD"]);
        let index = r.git(&["ls-files", "--stage"]);
        let local = fs::read(r.0.join("local")).unwrap();
        let file = fs::read(r.0.join("file")).unwrap();
        change(
            &r.0,
            &Action::Continue {
                token: state.token,
                confirmed: true,
            },
        )
        .await
        .unwrap();
        assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
        assert_eq!(r.git(&["ls-files", "--stage"]), index);
        assert_eq!(fs::read(r.0.join("local")).unwrap(), local);
        assert_eq!(fs::read(r.0.join("file")).unwrap(), file);
        assert_eq!(merge::state(&r.0).await.unwrap().kind, "idle");
    }
}
#[tokio::test]
async fn failing_drop_preparation_does_not_leave_an_editor_plan() {
    let r = Repo::new();
    let selected = r.commit("selected", "selected", "drop me");
    fs::write(r.0.join("file"), "local\n").unwrap();
    fs::write(r.0.join(".git/index.lock"), "occupied").unwrap();
    assert!(
        r.start(drop_commits(std::slice::from_ref(&selected)))
            .await
            .is_err()
    );
    assert!(!r.0.join(".git").join(EDITOR_DIR).exists());
    assert!(!r.0.join(".git").join(DROP_MARKER).exists());
    assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "local\n");
    fs::remove_file(r.0.join(".git/index.lock")).unwrap();
    r.start(drop_commits(&[selected])).await.unwrap();
    assert_eq!(fs::read_to_string(r.0.join("file")).unwrap(), "local\n");
}
