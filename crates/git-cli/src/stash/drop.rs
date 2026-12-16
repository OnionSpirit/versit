// Git's positional stash drop cannot compare the selected OID under lock.
// A ref deletion is safe only when the entire reflog is the selected entry.
use super::{Entry, Result, failed, list, stale, valid_oid};
use crate::{
    GitError,
    repository::{args, command, run},
};
use std::{
    ffi::OsString,
    fs::OpenOptions,
    io::Read,
    os::unix::{ffi::OsStringExt, fs::OpenOptionsExt},
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Child,
};

fn unknown() -> GitError {
    GitError {
        code: "outcomeUnknown",
        message: "Не удалось подтвердить результат удаления. Сверьте список stash перед повтором.",
    }
}

fn read_regular(path: &Path) -> Option<Vec<u8>> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(131073).read_to_end(&mut bytes).ok()?;
    (bytes.len() <= 131072).then_some(bytes)
}

// Inspect raw records too: Git's formatted list may skip missing objects.
// Only support a direct loose ref, never a symref or a reftable repository.
fn single_record(dir: &Path, oid: &str) -> bool {
    let Some(tip) = read_regular(&dir.join("refs/stash")) else {
        return false;
    };
    let Some(log) = read_regular(&dir.join("logs/refs/stash")) else {
        return false;
    };
    tip == format!("{oid}\n").as_bytes()
        && log.starts_with(format!("{} {oid} ", "0".repeat(oid.len())).as_bytes())
        && log.ends_with(b"\n")
        && !log[..log.len() - 1].contains(&b'\n')
}

pub(super) async fn supported(root: &Path, oid: &str) -> bool {
    // Before Git 2.45 rev-parse echoed the unknown option and only the
    // files backend existed. Reftable may coexist with stale loose files.
    if !matches!(run(root, args(&["rev-parse","--show-ref-format"])).await, Ok(format) if format == b"files\n" || format == b"--show-ref-format\n")
    {
        return false;
    }
    let Ok(mut path) = run(
        root,
        args(&["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    )
    .await
    else {
        return false;
    };
    if path.pop() != Some(b'\n') || !path.starts_with(b"/") {
        return false;
    }
    let dir = PathBuf::from(OsString::from_vec(path));
    let oid = oid.to_owned();
    tokio::task::spawn_blocking(move || single_record(&dir, &oid))
        .await
        .unwrap_or(false)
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
    if entries.len() != 1 || index != 0 || entries[0].oid != oid || !entries[0].can_drop {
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
