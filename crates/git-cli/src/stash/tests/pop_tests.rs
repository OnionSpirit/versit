use super::*;

fn stash_file(repo: &Repo, name: &str, content: &str, message: &str) {
    fs::write(repo.0.join(name), content).unwrap();
    repo.git(&["stash", "push", "-u", "-m", message]);
}

fn records(repo: &Repo) -> Vec<Vec<u8>> {
    repo.git(&["stash", "list", "--format=%H%x00%gs"])
        .split(|byte| *byte == b'\n')
        .filter(|line| !line.is_empty())
        .map(<[u8]>::to_vec)
        .collect()
}

fn pop(entry: &Entry) -> Action {
    Action::Pop {
        index: entry.index,
        oid: entry.oid.clone(),
        token: entry.pop_token.clone().expect("supported stash stack"),
        confirmed: true,
    }
}

#[tokio::test]
async fn pop_each_position_preserves_other_records_and_checkout() {
    for packed in [false, true] {
        for selected in 0..3 {
            let repo = Repo::new();
            for index in 0..3 {
                stash_file(
                    &repo,
                    &format!("saved-{index}"),
                    &format!("contents {index}\n"),
                    &format!("entry {index}"),
                );
            }
            if packed {
                repo.git(&["pack-refs", "--all"]);
            }
            let entries = list(&repo.0).await.unwrap();
            assert_eq!(entries.len(), 3);
            assert!(entries.iter().all(|entry| entry.pop_token.is_some()));
            assert!(
                entries
                    .iter()
                    .all(|entry| entry.pop_token == entries[0].pop_token)
            );
            let before = records(&repo);
            let head = repo.git(&["rev-parse", "HEAD"]);
            let index = repo.git(&["ls-files", "--stage", "-z"]);
            let result = repo.change(pop(&entries[selected])).await.unwrap();
            assert!(result.conflicts.is_empty());
            assert_eq!(result.oid.as_deref(), Some(entries[selected].oid.as_str()));
            let expected: Vec<_> = before
                .into_iter()
                .enumerate()
                .filter_map(|(position, record)| (position != selected).then_some(record))
                .collect();
            assert_eq!(records(&repo), expected);
            let remaining = list(&repo.0).await.unwrap();
            assert_eq!(remaining.len(), 2);
            for (position, entry) in remaining.iter().enumerate() {
                assert_eq!(entry.index, position);
                assert_eq!(
                    repo.git(&["rev-parse", &format!("stash@{{{position}}}")]),
                    format!("{}\n", entry.oid).as_bytes(),
                );
            }
            assert_eq!(
                repo.git(&["rev-parse", "refs/stash"]),
                format!("{}\n", remaining[0].oid).as_bytes(),
            );
            for saved in 0..3 {
                let path = repo.0.join(format!("saved-{saved}"));
                if saved == 2 - selected {
                    assert_eq!(
                        fs::read(path).unwrap(),
                        format!("contents {saved}\n").as_bytes()
                    );
                } else {
                    assert!(!path.exists());
                }
            }
            assert_eq!(fs::read(repo.0.join("file")).unwrap(), b"base\n");
            assert_eq!(repo.git(&["rev-parse", "HEAD"]), head);
            assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), index);
        }
    }
}

#[tokio::test]
async fn middle_pop_keeps_the_complete_stack_after_conflict_or_failed_apply() {
    for conflict in [false, true] {
        let repo = Repo::new();
        for name in ["oldest", "middle", "newest"] {
            fs::write(repo.0.join("file"), format!("{name}\n")).unwrap();
            repo.git(&["stash", "push", "-m", name]);
        }
        let entries = list(&repo.0).await.unwrap();
        let reflog = fs::read(repo.0.join(".git/logs/refs/stash")).unwrap();
        fs::write(repo.0.join("file"), "current tree\n").unwrap();
        if conflict {
            repo.git(&["commit", "-qam", "Advance current tree"]);
        }
        let head = repo.git(&["rev-parse", "HEAD"]);
        let index = repo.git(&["ls-files", "--stage", "-z"]);
        let result = repo.change(pop(&entries[1])).await;
        if conflict {
            assert_eq!(result.unwrap().conflicts, ["file"]);
            assert!(!repo.git(&["ls-files", "-u"]).is_empty());
        } else {
            assert_eq!(result.unwrap_err().code, "stashPopFailed");
            assert_eq!(fs::read(repo.0.join("file")).unwrap(), b"current tree\n");
            assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), index);
        }
        assert_eq!(list(&repo.0).await.unwrap(), entries);
        assert_eq!(
            fs::read(repo.0.join(".git/logs/refs/stash")).unwrap(),
            reflog
        );
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), head);
    }
}

#[tokio::test]
async fn pop_duplicate_oid_removes_only_the_selected_occurrence() {
    let repo = Repo::new();
    fs::write(repo.0.join("file"), "saved duplicate\n").unwrap();
    repo.git(&["stash", "push", "-m", "original occurrence"]);
    let oid = list(&repo.0).await.unwrap().remove(0).oid;
    // Git skips a no-op ref update. Interleave different tips so the
    // selected occurrence shares its OID with an older one.
    stash_file(&repo, "before", "left alone", "before duplicate");
    repo.git(&["stash", "store", "-m", "second occurrence", &oid]);
    stash_file(&repo, "after", "left alone", "after duplicate");
    let entries = list(&repo.0).await.unwrap();
    assert_eq!(entries.len(), 4);
    assert_eq!(entries[1].oid, entries[3].oid);
    let mut before = records(&repo);
    before.remove(1);
    repo.change(pop(&entries[1])).await.unwrap();
    assert_eq!(records(&repo), before);
    assert_eq!(fs::read(repo.0.join("file")).unwrap(), b"saved duplicate\n");
    assert_eq!(repo.git(&["show", ":file"]), b"base\n");
}

#[tokio::test]
async fn pop_rejects_changed_stack_even_when_position_and_oid_still_match() {
    let repo = Repo::new();
    fs::write(repo.0.join("file"), "saved duplicate\n").unwrap();
    repo.git(&["stash", "push", "-m", "original occurrence"]);
    stash_file(&repo, "middle", "middle", "selected");
    stash_file(&repo, "newest", "newest", "newest");
    let entries = list(&repo.0).await.unwrap();
    let request = pop(&entries[1]);
    repo.git(&[
        "reflog",
        "delete",
        "--rewrite",
        "--updateref",
        "refs/stash@{2}",
    ]);
    let changed = list(&repo.0).await.unwrap();
    assert_eq!(changed[1].index, entries[1].index);
    assert_eq!(changed[1].oid, entries[1].oid);
    assert_ne!(changed[1].pop_token, entries[1].pop_token);
    let before = records(&repo);
    let result = repo.change(request).await;
    assert_eq!(result.unwrap_err().code, "staleStash");
    assert_eq!(records(&repo), before);
    assert_eq!(fs::read(repo.0.join("file")).unwrap(), b"base\n");
    assert!(repo.git(&["status", "--porcelain"]).is_empty());
}

#[tokio::test]
async fn linked_worktree_pops_a_middle_entry_into_its_own_tree() {
    let repo = Repo::new();
    for index in 0..3 {
        stash_file(
            &repo,
            &format!("saved-{index}"),
            &format!("{index}\n"),
            &format!("entry {index}"),
        );
    }
    let linked = repo.0.join("linked space");
    repo.git(&[
        "worktree",
        "add",
        "-q",
        "-b",
        "linked",
        linked.to_str().unwrap(),
    ]);
    let entries = list(&linked).await.unwrap();
    let primary_index = repo.git(&["ls-files", "--stage", "-z"]);
    let primary_head = repo.git(&["rev-parse", "HEAD"]);
    let state = crate::status(&linked).await.unwrap();
    change(
        &linked,
        &Request {
            head: state.head.clone(),
            branch: state.branch.clone(),
            action: pop(&entries[1]),
        },
    )
    .await
    .unwrap();
    assert_eq!(fs::read(linked.join("saved-1")).unwrap(), b"1\n");
    assert!(!repo.0.join("saved-1").exists());
    assert_eq!(repo.git(&["rev-parse", "HEAD"]), primary_head);
    assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), primary_index);
    let after = crate::status(&linked).await.unwrap();
    assert_eq!(after.head, state.head);
    assert_eq!(after.branch, state.branch);
    assert_eq!(list(&linked).await.unwrap(), list(&repo.0).await.unwrap());
    assert_eq!(records(&repo).len(), 2);
}

#[tokio::test]
async fn pop_last_packed_entry_deletes_both_ref_and_log() {
    let repo = Repo::new();
    stash_file(&repo, "only", "one", "only stash");
    repo.git(&["pack-refs", "--all"]);
    let entries = list(&repo.0).await.unwrap();
    assert!(!entries[0].can_drop);
    repo.change(pop(&entries[0])).await.unwrap();
    assert!(repo.git(&["stash", "list"]).is_empty());
    assert!(
        !repo
            .external(&["rev-parse", "--verify", "refs/stash"])
            .status
            .success()
    );
    assert!(!repo.0.join(".git/logs/refs/stash").exists());
    assert_eq!(fs::read(repo.0.join("only")).unwrap(), b"one");
}

#[tokio::test]
async fn pop_handles_gaps_left_by_native_reflog_expiration() {
    let repo = Repo::new();
    for index in 0..5 {
        stash_file(
            &repo,
            &format!("note-{index}"),
            "saved",
            &format!("save {index}"),
        );
    }
    // Git permits the previous-OID column to still name an expired record.
    repo.git(&["reflog", "delete", "refs/stash@{4}"]);
    repo.git(&["reflog", "delete", "refs/stash@{1}"]);
    let mut before = records(&repo);
    let entries = list(&repo.0).await.unwrap();
    assert_eq!(entries.len(), 3);
    before.remove(1);
    repo.change(pop(&entries[1])).await.unwrap();
    assert_eq!(records(&repo), before);
    assert_eq!(fs::read(repo.0.join("note-2")).unwrap(), b"saved");
    assert_eq!(
        repo.git(&["rev-parse", "stash@{1}"]),
        format!("{}\n", entries[2].oid).as_bytes()
    );
}

#[tokio::test]
async fn multi_entry_pop_holds_git_locks_and_aborts_cleanly() {
    let repo = Repo::new();
    stash_file(&repo, "one", "first", "one");
    stash_file(&repo, "two", "second", "two");
    let entries = list(&repo.0).await.unwrap();
    let edit = stack::prepare(&repo.0, &entries, 1).await.unwrap();
    assert!(
        !repo
            .external(&["stash", "drop", "stash@{0}"])
            .status
            .success()
    );
    assert!(
        !repo
            .external(&["update-ref", "refs/stash", "HEAD"])
            .status
            .success()
    );
    assert_eq!(entries, list(&repo.0).await.unwrap());
    drop(edit);
    assert!(!repo.0.join(".git/refs/stash.lock").exists());
    assert!(!repo.0.join(".git/logs/refs/stash.lock").exists());
    assert_eq!(entries, list(&repo.0).await.unwrap());
}

#[tokio::test]
async fn interrupted_top_pop_reports_recovery_and_preserves_both_locks() {
    for packed in [false, true] {
        let repo = Repo::new();
        for name in ["first", "second", "third"] {
            stash_file(&repo, name, name, name);
        }
        if packed {
            repo.git(&["pack-refs", "--all"]);
        }
        let entries = list(&repo.0).await.unwrap();
        let original = fs::read(repo.0.join(".git/logs/refs/stash")).unwrap();
        let mut edit = stack::prepare(&repo.0, &entries, 0).await.unwrap();
        // Simulate process interruption after the journal swap, before the tip rename.
        assert!(edit.exchange_log());
        assert_eq!(records(&repo).len(), 2);
        assert_eq!(
            repo.git(&["rev-parse", "refs/stash"]),
            format!("{}\n", entries[0].oid).as_bytes()
        );
        assert_eq!(list(&repo.0).await.unwrap_err().code, "stashRecovery");
        assert_eq!(
            repo.change(pop(&entries[1])).await.unwrap_err().code,
            "stashRecovery"
        );
        assert_eq!(
            fs::read(repo.0.join(".git/logs/refs/stash.lock")).unwrap(),
            original
        );
        assert_eq!(
            fs::read(repo.0.join(".git/refs/stash.lock")).unwrap(),
            format!("{}\n", entries[1].oid).as_bytes()
        );
        assert!(!repo.0.join("second").exists());
        assert!(edit.exchange_log());
        drop(edit);
        assert_eq!(list(&repo.0).await.unwrap(), entries);
    }
}

#[tokio::test]
async fn changing_staged_metadata_cannot_publish_an_unchecked_stash_list() {
    for name in [".git/logs/refs/stash.lock", ".git/refs/stash.lock"] {
        let repo = Repo::new();
        stash_file(&repo, "one", "first", "one");
        stash_file(&repo, "two", "second", "two");
        let entries = list(&repo.0).await.unwrap();
        let edit = stack::prepare(&repo.0, &entries, 0).await.unwrap();
        fs::write(repo.0.join(name), "changed after preparation").unwrap();
        assert!(edit.finish(&repo.0, &entries[0].oid).await.is_err());
        assert_eq!(list(&repo.0).await.unwrap(), entries);
        assert_eq!(
            repo.git(&["rev-parse", "refs/stash"]),
            format!("{}\n", entries[0].oid).as_bytes()
        );
    }
}
