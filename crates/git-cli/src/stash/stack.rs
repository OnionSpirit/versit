// Git's files backend numbers stash entries newest first. The reflog stores
// them oldest first. A positional "stash drop" would resolve that number again
// after our last check, so protect the checked bytes with Git's two file locks.
use super::{Entry, Result, stale};
use crate::{
    GitError,
    commit::fingerprint,
    repository::{args, run},
};
use std::{
    ffi::{CStr, OsString},
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{
            ffi::OsStringExt,
            fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
        },
    },
    path::{Path, PathBuf},
};

const LIMIT: u64 = 8 * 1024 * 1024;
const NAME: &CStr = c"stash";
const LOCK: &CStr = c"stash.lock";

async fn common_dir(root: &Path) -> Result<PathBuf> {
    // Older Git echoes the unknown option and only supports the files backend.
    let format = run(root, args(&["rev-parse", "--show-ref-format"])).await?;
    if format != b"files\n" && format != b"--show-ref-format\n" {
        return Err(stale());
    }
    let mut path = run(
        root,
        args(&["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    )
    .await?;
    if path.pop() != Some(b'\n') || !path.starts_with(b"/") {
        return Err(stale());
    }
    Ok(PathBuf::from(OsString::from_vec(path)))
}

// Keep each directory pinned across the operation. Only fixed single-component
// names are opened relative to these descriptors, without following symlinks.
fn open_at(dir: &File, name: &CStr, flags: i32) -> io::Result<File> {
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
            0o600,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

fn directories(dir: &Path) -> io::Result<(File, File)> {
    let common = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(dir)?;
    let logs = open_at(&common, c"logs", libc::O_DIRECTORY)?;
    Ok((
        open_at(&common, c"refs", libc::O_DIRECTORY)?,
        open_at(&logs, c"refs", libc::O_DIRECTORY)?,
    ))
}

fn read(file: &File, limit: u64) -> Result<Vec<u8>> {
    let meta = file.metadata().map_err(|_| stale())?;
    if !meta.is_file() || meta.nlink() != 1 || meta.len() > limit {
        return Err(stale());
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| stale())?;
    if bytes.len() as u64 > limit {
        return Err(stale());
    }
    Ok(bytes)
}

fn tip(refs: &File, oid: &str) -> Result<Option<File>> {
    match open_at(refs, NAME, libc::O_RDONLY) {
        Ok(file) if read(&file, 128)? == format!("{oid}\n").as_bytes() => Ok(Some(file)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        _ => Err(stale()),
    }
}

// Git's formatted list may skip broken reflog records. Check every record,
// before offering Pop. The previous OID may identify an expired record if
// Git pruned the log without --rewrite.
fn checked_log(log: &[u8], oids: &[String]) -> Result<String> {
    if !log.ends_with(b"\n") || log.contains(&0) {
        return Err(stale());
    }
    let mut lines = log.split_inclusive(|&byte| byte == b'\n');
    for oid in oids.iter().rev() {
        let line = lines.next().ok_or_else(stale)?;
        let mut fields = line.splitn(3, |&b| b == b' ');
        let old = fields.next().ok_or_else(stale)?;
        if old.len() != oid.len()
            || !old.iter().all(u8::is_ascii_hexdigit)
            || fields.next() != Some(oid.as_bytes())
            || fields.next().is_none()
        {
            return Err(stale());
        }
    }
    if lines.next().is_some() {
        return Err(stale());
    }
    Ok(fingerprint(log))
}

fn mismatch(locked: bool) -> GitError {
    if locked {
        GitError {
            code: "stashRecovery",
            message: "The locked stash ref and log disagree. Wait for any Git operation to finish and refresh. If this persists, preserve refs/stash.lock and logs/refs/stash.lock for recovery. Check the working tree before retrying.",
        }
    } else {
        stale()
    }
}

pub(super) async fn authorize(root: &Path, entries: &mut [Entry]) -> Result<()> {
    if entries.is_empty() {
        return Ok(());
    }
    let dir = common_dir(root).await?;
    let oids: Vec<_> = entries.iter().map(|e| e.oid.clone()).collect();
    let (token, loose, can_drop, locked) = tokio::task::spawn_blocking(move || {
        let (refs, logs) = directories(&dir).map_err(|_| stale())?;
        let locked = open_at(&refs, LOCK, libc::O_RDONLY).is_ok()
            && open_at(&logs, LOCK, libc::O_RDONLY).is_ok();
        let loose = tip(&refs, &oids[0])
            .map_err(|_| mismatch(locked))?
            .is_some();
        let log = open_at(&logs, NAME, libc::O_RDONLY).map_err(|_| stale())?;
        let bytes = read(&log, LIMIT)?;
        let can_drop = loose
            && oids.len() == 1
            && bytes.len() <= 131072
            && bytes.starts_with("0".repeat(oids[0].len()).as_bytes());
        let token = checked_log(&bytes, &oids).map_err(|_| mismatch(locked))?;
        Ok::<_, GitError>((token, loose, can_drop, locked))
    })
    .await
    .map_err(|_| stale())??;
    // A packed tip has no loose file. Check its resolved value too.
    if !loose
        && run(root, args(&["rev-parse", "--verify", "refs/stash"])).await?
            != format!("{}\n", entries[0].oid).as_bytes()
    {
        return Err(mismatch(locked));
    }
    entries[0].can_drop = can_drop;
    for entry in entries {
        entry.pop_token = Some(token.clone());
    }
    Ok(())
}

fn same(a: &File, b: &File) -> bool {
    matches!((a.metadata(), b.metadata()), (Ok(a), Ok(b)) if a.dev()==b.dev() && a.ino()==b.ino())
}

struct Lock {
    dir: File,
    file: File,
    preserve: bool,
}

impl Lock {
    fn new(dir: File) -> Result<Self> {
        let file = open_at(&dir, LOCK, libc::O_CREAT | libc::O_EXCL | libc::O_RDWR)
            .map_err(|_| GitError {
                code: "stashLocked",
                message: "Could not lock the stash. Check permissions and wait for other Git operations to finish.",
            })?;
        Ok(Self {
            dir,
            file,
            preserve: false,
        })
    }

    fn owned(&self) -> bool {
        open_at(&self.dir, LOCK, libc::O_RDONLY).is_ok_and(|f| same(&f, &self.file))
    }

    fn stage(&mut self, data: &[u8], previous: Option<&File>) -> Result<()> {
        self.file.write_all(data).map_err(|_| stale())?;
        if let Some(previous) = previous {
            let mode = previous.metadata().map_err(|_| stale())?.mode() & 0o777;
            self.file
                .set_permissions(std::fs::Permissions::from_mode(mode))
                .map_err(|_| stale())?;
        }
        self.file.sync_all().map_err(|_| stale())
    }

    fn publish(&self, exchange: bool) -> bool {
        let dir = self.dir.as_raw_fd();
        if !self.owned() {
            return false;
        }
        #[cfg(target_os = "linux")]
        {
            let flags = if exchange { libc::RENAME_EXCHANGE } else { 0 };
            unsafe { libc::renameat2(dir, LOCK.as_ptr(), dir, NAME.as_ptr(), flags) == 0 }
        }
        #[cfg(target_os = "macos")]
        {
            let flags = if exchange { libc::RENAME_SWAP } else { 0 };
            unsafe { libc::renameatx_np(dir, LOCK.as_ptr(), dir, NAME.as_ptr(), flags) == 0 }
        }
        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
        {
            // Refuse rather than emulate an atomic exchange with two renames.
            if exchange {
                return false;
            }
            unsafe { libc::renameat(dir, LOCK.as_ptr(), dir, NAME.as_ptr()) == 0 }
        }
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        if !self.preserve && self.owned() {
            unsafe {
                libc::unlinkat(self.dir.as_raw_fd(), LOCK.as_ptr(), 0);
            }
        }
    }
}

pub(super) struct Edit {
    refs: Lock,
    logs: Lock,
    old_log: File,
    old_token: String,
    new_tip: Option<String>,
    new_log: String,
}

pub(super) async fn prepare(root: &Path, entries: &[Entry], index: usize) -> Result<Edit> {
    let dir = common_dir(root).await?;
    let token = entries[index].pop_token.clone().ok_or_else(stale)?;
    let oids: Vec<_> = entries.iter().map(|e| e.oid.clone()).collect();
    tokio::task::spawn_blocking(move || {
        let (refs, logs) = directories(&dir).map_err(|_| stale())?;
        let mut refs = Lock::new(refs)?;
        let mut logs = Lock::new(logs)?;
        let old_tip = tip(&refs.dir, &oids[0])?;
        let old_log = open_at(&logs.dir, NAME, libc::O_RDONLY).map_err(|_| stale())?;
        let bytes = read(&old_log, LIMIT)?;
        if checked_log(&bytes, &oids)? != token {
            return Err(stale());
        }
        let offset = oids.len() - 1 - index;
        let mut next = Vec::with_capacity(bytes.len());
        // Match Git's --rewrite while retaining the exact identities,
        // timestamps and message bytes of every surviving entry.
        let zero = "0".repeat(oids[0].len());
        let mut previous = zero.as_bytes();
        for (position, line) in bytes.split_inclusive(|&b| b == b'\n').enumerate() {
            if position == offset {
                continue;
            }
            next.extend_from_slice(previous);
            next.extend_from_slice(&line[previous.len()..]);
            previous = oids[oids.len() - 1 - position].as_bytes();
        }
        logs.stage(&next, Some(&old_log))?;
        let new_tip = (index == 0 && oids[0] != oids[1]).then(|| format!("{}\n", oids[1]));
        if let Some(value) = &new_tip {
            refs.stage(value.as_bytes(), old_tip.as_ref())?;
        }
        Ok(Edit {
            refs,
            logs,
            old_log,
            old_token: token,
            new_tip,
            new_log: fingerprint(&next),
        })
    })
    .await
    .map_err(|_| stale())?
}

impl Edit {
    pub(super) fn exchange_log(&mut self) -> bool {
        if !self.logs.publish(true) {
            return false;
        }
        std::mem::swap(&mut self.logs.file, &mut self.old_log);
        true
    }

    fn publish(mut self) -> Result<String> {
        // Applying can run repository filters. Check both the source log
        // and the staged contents again before publishing either file.
        let current = open_at(&self.logs.dir, NAME, libc::O_RDONLY).map_err(|_| stale())?;
        let staged = open_at(&self.logs.dir, LOCK, libc::O_RDONLY).map_err(|_| stale())?;
        let next_tip = open_at(&self.refs.dir, LOCK, libc::O_RDONLY).map_err(|_| stale())?;
        if !same(&current, &self.old_log)
            || fingerprint(&read(&current, LIMIT)?) != self.old_token
            || fingerprint(&read(&staged, LIMIT)?) != self.new_log
            || read(&next_tip, 128)? != self.new_tip.as_deref().unwrap_or("").as_bytes()
        {
            return Err(stale());
        }
        // Keep the original log at the lock path until the new tip is in
        // place. A failed tip rename can then restore the log under the lock.
        if !self.refs.owned() || !self.exchange_log() {
            return Err(stale());
        }
        if self.new_tip.is_some() && !self.refs.publish(false) {
            if self.exchange_log() {
                return Err(stale());
            }
            // Preserve the displaced log and prepared tip for manual recovery.
            self.logs.preserve = true;
            self.refs.preserve = true;
            return Err(super::drop::unknown());
        }
        Ok(self.new_log)
    }

    pub(super) async fn finish(self, root: &Path, oid: &str) -> Result<super::Outcome> {
        let token = tokio::task::spawn_blocking(move || self.publish())
            .await
            .map_err(|_| super::drop::unknown())??;
        if !matches!(super::list(root).await, Ok(now) if now.first()
            .and_then(|e| e.pop_token.as_ref()) == Some(&token))
        {
            return Err(super::drop::unknown());
        }
        Ok(super::Outcome {
            conflicts: vec![],
            oid: Some(oid.to_owned()),
        })
    }
}
