// Git's positional stash drop cannot compare the selected OID under lock.
// A ref deletion is safe only when the entire reflog is the selected entry.
use super::{Entry, Result, failed, list, stale, valid_oid};
use crate::{GitError, repository::command};
use std::{path::Path, process::Stdio};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Child,
};

pub(super) fn unknown() -> GitError {
    GitError {
        code: "outcomeUnknown",
        message: "Could not confirm deletion. Check the stash list before retrying.",
    }
}

pub(super) async fn prepare(root: &Path, oid: &str) -> Result<Child> {
    if !valid_oid(oid) || oid.bytes().all(|b| b == b'0') {
        return Err(stale());
    }
    let mut git = command(root)
        .args(["update-ref", "--no-deref", "--stdin"])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|_| failed())?;
    let request = format!("start\ndelete refs/stash {oid}\nprepare\n");
    const EXPECTED: &[u8] = b"start: ok\nprepare: ok\n";
    let mut reply = [0; EXPECTED.len()];
    let prepared = git
        .stdin
        .as_mut()
        .unwrap()
        .write_all(request.as_bytes())
        .await
        .is_ok()
        && git
            .stdout
            .as_mut()
            .unwrap()
            .read_exact(&mut reply)
            .await
            .is_ok()
        && reply == EXPECTED;
    if !prepared {
        drop(git.stdin.take());
        let _ = git.wait().await;
        return Err(stale());
    }
    Ok(git)
}

pub(super) async fn remove(
    root: &Path,
    entries: &[Entry],
    index: usize,
    oid: &str,
) -> Result<super::Outcome> {
    if entries.len() != 1 || index != 0 || entries[0].oid != oid || entries[0].pop_token.is_none() {
        return Err(stale());
    }
    let mut git = prepare(root, oid).await?;
    // The prepared delete holds Git's ref lock. Recheck the whole stack:
    // another client may have inserted records and restored the original tip.
    if !matches!(list(root).await, Ok(now) if now == entries) {
        drop(git.stdin.take()); // EOF aborts the prepared transaction.
        let _ = git.wait().await;
        return Err(stale());
    }
    let sent = git
        .stdin
        .take()
        .unwrap()
        .write_all(b"commit\n")
        .await
        .is_ok();
    let output = git.wait_with_output().await.map_err(|_| unknown())?;
    if !sent
        || !output.status.success()
        || output.stdout != b"commit: ok\n"
        || !matches!(list(root).await, Ok(now) if now.is_empty())
    {
        return Err(unknown());
    }
    Ok(super::Outcome {
        conflicts: vec![],
        oid: Some(oid.to_owned()),
    })
}
