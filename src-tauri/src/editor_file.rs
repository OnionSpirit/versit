use serde::Serialize;
use std::{
    ffi::CString,
    fs::{File, OpenOptions},
    io::Read,
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, OpenOptionsExt},
        },
    },
    path::{Component, Path},
    process::{Command, Stdio},
};
#[cfg(target_os = "linux")]
use std::{
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    sync::atomic::{AtomicU64, Ordering},
};
use versit_git_cli::{GitError, commit::fingerprint};
type Result<T> = std::result::Result<T, GitError>;
const LIMIT: usize = 2 * 1024 * 1024;
fn failure() -> GitError {
    GitError {
        code: "editorFile",
        message: "The file cannot be edited safely. Check its path, permissions and type.",
    }
}
fn stale() -> GitError {
    GitError {
        code: "staleFile",
        message: "The file changed externally. Reload it and compare it with the buffer before saving.",
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Buffer {
    pub text: String,
    pub version: String,
    pub read_only: Option<String>,
    pub can_stage: bool,
    pub bom: bool,
    pub eol: String,
}
struct Opened {
    #[cfg(target_os = "linux")]
    parent: File,
    #[cfg(target_os = "linux")]
    name: CString,
    file: File,
    bytes: Vec<u8>,
}
fn at(parent: &File, name: &CString, flags: i32) -> Result<File> {
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK,
        )
    };
    if fd < 0 {
        return Err(failure());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}
fn open(root: &Path, relative: &Path) -> Result<Opened> {
    if !root.is_absolute() {
        return Err(failure());
    }
    let names: Vec<_> = relative
        .components()
        .map(|c| match c {
            Component::Normal(s) if s != ".git" => {
                CString::new(s.as_bytes()).map_err(|_| failure())
            }
            _ => Err(failure()),
        })
        .collect::<Result<_>>()?;
    if names.is_empty() {
        return Err(failure());
    }
    let mut parent = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(root)
        .map_err(|_| failure())?;
    for name in &names[..names.len() - 1] {
        parent = at(&parent, name, libc::O_RDONLY | libc::O_DIRECTORY)?;
    }
    let name = names.last().unwrap().clone();
    let mut file = at(&parent, &name, libc::O_RDONLY)?;
    let meta = file.metadata().map_err(|_| failure())?;
    if !meta.is_file() || meta.nlink() != 1 || meta.len() > LIMIT as u64 {
        return Err(failure());
    }
    let mut bytes = Vec::new();
    Read::by_ref(&mut file)
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| failure())?;
    if bytes.len() > LIMIT {
        return Err(failure());
    }
    Ok(Opened {
        #[cfg(target_os = "linux")]
        parent,
        #[cfg(target_os = "linux")]
        name,
        file,
        bytes,
    })
}
fn version(open: &Opened) -> Result<String> {
    let m = open.file.metadata().map_err(|_| failure())?;
    Ok(fingerprint(
        format!(
            "{}:{}:{}:{}:{}:{}:{}:{}:{}",
            m.dev(),
            m.ino(),
            m.mode(),
            m.uid(),
            m.gid(),
            m.nlink(),
            m.mtime(),
            m.mtime_nsec(),
            fingerprint(&open.bytes)
        )
        .as_bytes(),
    ))
}
fn buffer(open: &Opened) -> Result<Buffer> {
    let bom = open.bytes.starts_with(b"\xef\xbb\xbf");
    let data = if bom { &open.bytes[3..] } else { &open.bytes };
    let crlf = data.windows(2).filter(|b| *b == b"\r\n").count();
    let lf = data.iter().filter(|b| **b == b'\n').count();
    let cr = data.iter().filter(|b| **b == b'\r').count();
    let mixed = cr != crlf || (crlf > 0 && crlf != lf);
    let valid = std::str::from_utf8(data).ok().filter(|s| !s.contains('\0'));
    let meta = open.file.metadata().map_err(|_| failure())?;
    let read_only = if meta.mode() & 0o200 == 0
        || meta.mode() & 0o6000 != 0
        || meta.uid() != unsafe { libc::geteuid() }
        || !plain_metadata(&open.file)
    {
        Some("The file permissions or ownership prevent safe saving.".into())
    } else if valid.is_none() {
        Some("Unsupported encoding or binary format.".into())
    } else if mixed {
        Some("Mixed line endings. Saving is disabled.".into())
    } else {
        None
    };
    let can_stage = read_only.is_none() && cfg!(any(target_os = "linux", target_os = "macos"));
    #[cfg(not(target_os = "linux"))]
    let read_only = read_only
        .or_else(|| Some("Saving this file requires an external editor on this platform.".into()));
    Ok(Buffer {
        text: String::from_utf8_lossy(data).replace("\r\n", "\n"),
        version: version(open)?,
        read_only,
        can_stage,
        bom,
        eol: if mixed {
            "mixed"
        } else if crlf > 0 {
            "CRLF"
        } else {
            "LF"
        }
        .into(),
    })
}
// Replacing an inode would discard ACLs and other extended metadata.
fn plain_metadata(file: &File) -> bool {
    #[cfg(not(target_os = "macos"))]
    let count = unsafe { libc::flistxattr(file.as_raw_fd(), std::ptr::null_mut(), 0) };
    #[cfg(target_os = "macos")]
    let count = unsafe { libc::flistxattr(file.as_raw_fd(), std::ptr::null_mut(), 0, 0) };
    count == 0
        || (count < 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ENOTSUP))
}
// Linux leases reject an already-open writer. SIGURG is ignored by default,
// avoiding process-wide handlers and the terminating default action of SIGIO.
#[cfg(target_os = "linux")]
struct ReadLease<'a>(&'a File);
#[cfg(target_os = "linux")]
impl<'a> ReadLease<'a> {
    fn acquire(file: &'a File) -> Result<Self> {
        const F_SETSIG: libc::c_int = 10;
        if unsafe { libc::fcntl(file.as_raw_fd(), F_SETSIG, libc::SIGURG) } < 0
            || unsafe { libc::fcntl(file.as_raw_fd(), libc::F_SETLEASE, libc::F_RDLCK) } < 0
        {
            return Err(stale());
        }
        Ok(Self(file))
    }
    fn intact(&self) -> bool {
        unsafe { libc::fcntl(self.0.as_raw_fd(), libc::F_GETLEASE) == libc::F_RDLCK }
    }
}
#[cfg(target_os = "linux")]
impl Drop for ReadLease<'_> {
    fn drop(&mut self) {
        unsafe {
            libc::fcntl(self.0.as_raw_fd(), libc::F_SETLEASE, libc::F_UNLCK);
        }
    }
}
pub fn verified_bytes(root: &Path, relative: &Path, expected: &str) -> Result<Vec<u8>> {
    let source = open(root, relative)?;
    if version(&source)? != expected {
        return Err(stale());
    }
    if !buffer(&source)?.can_stage {
        return Err(failure());
    }
    Ok(source.bytes)
}

pub fn read(root: &Path, relative: &Path) -> Result<Buffer> {
    buffer(&open(root, relative)?)
}
#[cfg(target_os = "linux")]
fn same(a: &File, b: &File) -> bool {
    matches!((a.metadata(), b.metadata()), (Ok(a), Ok(b)) if a.dev()==b.dev() && a.ino()==b.ino())
}
#[cfg(target_os = "linux")]
fn exchange(parent: &File, a: &CString, b: &CString) -> bool {
    unsafe {
        libc::renameat2(
            parent.as_raw_fd(),
            a.as_ptr(),
            parent.as_raw_fd(),
            b.as_ptr(),
            libc::RENAME_EXCHANGE,
        ) == 0
    }
}
#[cfg(target_os = "linux")]
pub fn save(root: &Path, relative: &Path, expected: &str, text: &str) -> Result<Buffer> {
    if text.len() > LIMIT || text.contains(['\0', '\r']) {
        return Err(failure());
    }
    let original = open(root, relative)?;
    let lease = ReadLease::acquire(&original.file)?;
    let before = buffer(&original)?;
    if before.version != expected {
        return Err(stale());
    }
    if before.read_only.is_some() {
        return Err(failure());
    }
    let mut bytes = if before.bom {
        b"\xef\xbb\xbf".to_vec()
    } else {
        vec![]
    };
    bytes.extend_from_slice(
        if before.eol == "CRLF" {
            text.replace('\n', "\r\n").into_bytes()
        } else {
            text.as_bytes().to_vec()
        }
        .as_slice(),
    );
    if bytes.len() > LIMIT {
        return Err(failure());
    }
    static ID: AtomicU64 = AtomicU64::new(0);
    let name = CString::new(format!(
        ".versit-save-{}-{}",
        std::process::id(),
        ID.fetch_add(1, Ordering::Relaxed)
    ))
    .unwrap();
    let fd = unsafe {
        libc::openat(
            original.parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_CLOEXEC | libc::O_NOFOLLOW,
            0o600,
        )
    };
    if fd < 0 {
        return Err(failure());
    }
    let mut temp = unsafe { File::from_raw_fd(fd) };
    let result = (|| {
        temp.write_all(&bytes).map_err(|_| failure())?;
        let metadata = original.file.metadata().map_err(|_| failure())?;
        if unsafe { libc::fchown(temp.as_raw_fd(), metadata.uid(), metadata.gid()) } < 0 {
            return Err(failure());
        }
        if !plain_metadata(&temp) {
            return Err(failure());
        }
        let mode = metadata.permissions().mode();
        temp.set_permissions(fs::Permissions::from_mode(mode))
            .map_err(|_| failure())?;
        temp.sync_all().map_err(|_| failure())?;
        let current = open(root, relative)?;
        if version(&current)? != expected
            || !same(&current.parent, &original.parent)
            || !same(&current.file, &original.file)
            || !plain_metadata(&current.file)
            || !lease.intact()
            || !same(&at(&original.parent, &name, libc::O_RDONLY)?, &temp)
        {
            return Err(stale());
        }
        if !exchange(&original.parent, &name, &original.name) {
            return Err(failure());
        }
        let mut moved = at(&original.parent, &name, libc::O_RDONLY)?;
        let mut displaced = Vec::new();
        Read::by_ref(&mut moved)
            .take((LIMIT + 1) as u64)
            .read_to_end(&mut displaced)
            .map_err(|_| failure())?;
        let displaced = Opened {
            parent: original.parent.try_clone().map_err(|_| failure())?,
            name: name.clone(),
            file: moved,
            bytes: displaced,
        };
        if version(&displaced)? != expected || !lease.intact() {
            if let Ok(target) = at(&original.parent, &original.name, libc::O_RDONLY)
                && same(&target, &temp)
            {
                exchange(&original.parent, &name, &original.name);
            }
            return Err(stale());
        }
        original.parent.sync_all().map_err(|_| failure())?;
        let installed = open(root, relative)?;
        if !same(&installed.file, &temp) || installed.bytes != bytes || !lease.intact() {
            return Err(stale());
        }
        buffer(&installed)
    })();
    // Only delete a verified original or our own replacement. Uncertain
    // displaced files remain beside the destination for recovery.
    if let Ok(moved) = at(&original.parent, &name, libc::O_RDONLY)
        && (same(&moved, &temp)
            || (result.is_ok() && lease.intact() && same(&moved, &original.file)))
    {
        unsafe {
            libc::unlinkat(original.parent.as_raw_fd(), name.as_ptr(), 0);
        }
    }
    result
}
#[cfg(not(target_os = "linux"))]
pub fn save(_: &Path, _: &Path, _: &str, _: &str) -> Result<Buffer> {
    Err(GitError {
        code: "safeSaveUnavailable",
        message: "This platform does not yet support verified atomic replacement. Use an external editor to save this file.",
    })
}
pub fn launch(root: &Path, relative: &Path, executable: &Path) -> Result<()> {
    let _verified = open(root, relative)?;
    if !executable.is_absolute()
        || !executable
            .metadata()
            .is_ok_and(|m| m.is_file() && m.mode() & 0o111 != 0)
    {
        return Err(failure());
    }
    let mut child = Command::new(executable)
        .arg(root.join(relative))
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| failure())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::{os::unix::fs::symlink, path::PathBuf};
    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "versit-file-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn preserves_bom_crlf_mode_and_no_final_newline() {
        let d = Dir::new();
        let file = d.0.join("with space.rs");
        fs::write(&file, b"\xef\xbb\xbflet a = 1;\r\nlast").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o751)).unwrap();
        let before = read(&d.0, Path::new("with space.rs")).unwrap();
        assert_eq!(before.text, "let a = 1;\nlast");
        assert!(before.bom);
        assert_eq!(before.eol, "CRLF");
        let after = save(
            &d.0,
            Path::new("with space.rs"),
            &before.version,
            "let a = 2;\nlast",
        )
        .unwrap();
        assert_ne!(before.version, after.version);
        assert_eq!(fs::read(&file).unwrap(), b"\xef\xbb\xbflet a = 2;\r\nlast");
        assert_eq!(file.metadata().unwrap().mode() & 0o777, 0o751);
        assert_eq!(fs::read_dir(&d.0).unwrap().count(), 1);
    }
    #[test]
    fn rejects_external_write_replacement_and_unsafe_paths() {
        let d = Dir::new();
        let p = d.0.join("a");
        fs::write(&p, "base").unwrap();
        let first = read(&d.0, Path::new("a")).unwrap();
        fs::write(&p, "external").unwrap();
        assert_eq!(
            save(&d.0, Path::new("a"), &first.version, "ours")
                .unwrap_err()
                .code,
            "staleFile"
        );
        assert_eq!(fs::read(&p).unwrap(), b"external");
        let before = read(&d.0, Path::new("a")).unwrap();
        fs::rename(&p, d.0.join("old")).unwrap();
        fs::write(&p, "external").unwrap();
        assert!(save(&d.0, Path::new("a"), &before.version, "ours").is_err());
        symlink("old", d.0.join("link")).unwrap();
        fs::hard_link(&p, d.0.join("hard")).unwrap();
        fs::create_dir(d.0.join(".git")).unwrap();
        fs::write(d.0.join(".git/config"), "private").unwrap();
        for path in [
            "link",
            "a",
            "hard",
            ".git/config",
            "../outside",
            "/etc/passwd",
        ] {
            assert!(read(&d.0, Path::new(path)).is_err(), "{path}");
        }
        let other = Dir::new();
        fs::write(other.0.join("file"), "outside").unwrap();
        symlink(&other.0, d.0.join("ancestor")).unwrap();
        assert!(read(&d.0, Path::new("ancestor/file")).is_err());
    }
    #[test]
    fn open_writer_prevents_replacement_and_keeps_its_inode() {
        let d = Dir::new();
        let p = d.0.join("file");
        fs::write(&p, "base").unwrap();
        let before = read(&d.0, Path::new("file")).unwrap();
        let mut writer = OpenOptions::new().write(true).open(&p).unwrap();
        assert_eq!(
            save(&d.0, Path::new("file"), &before.version, "ours")
                .unwrap_err()
                .code,
            "staleFile"
        );
        writer.write_all(b"external").unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"external");
        assert_eq!(fs::read_dir(&d.0).unwrap().count(), 1);
    }
    #[test]
    fn extended_metadata_and_owner_read_only_are_preserved() {
        let d = Dir::new();
        let p = d.0.join("file");
        fs::write(&p, "base").unwrap();
        let file = File::open(&p).unwrap();
        let name = CString::new("user.versit-test").unwrap();
        let value = b"keep";
        let result = unsafe {
            libc::fsetxattr(
                file.as_raw_fd(),
                name.as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
            )
        };
        if result == 0 {
            let b = read(&d.0, Path::new("file")).unwrap();
            assert!(b.read_only.is_some());
            assert!(save(&d.0, Path::new("file"), &b.version, "ours").is_err());
            let mut actual = [0; 4];
            assert_eq!(
                unsafe {
                    libc::fgetxattr(
                        file.as_raw_fd(),
                        name.as_ptr(),
                        actual.as_mut_ptr().cast(),
                        actual.len(),
                    )
                },
                4
            );
            assert_eq!(&actual, value);
        } else {
            assert_eq!(
                std::io::Error::last_os_error().raw_os_error(),
                Some(libc::ENOTSUP)
            );
        }
        fs::set_permissions(&p, fs::Permissions::from_mode(0o460)).unwrap();
        assert!(read(&d.0, Path::new("file")).unwrap().read_only.is_some());
        assert_eq!(fs::read(&p).unwrap(), b"base");
    }
    #[test]
    fn binary_and_mixed_endings_are_read_only() {
        let d = Dir::new();
        for bytes in [b"one\r\ntwo\n".as_slice(), b"bad\xff", b"binary\0"] {
            fs::write(d.0.join("file"), bytes).unwrap();
            let b = read(&d.0, Path::new("file")).unwrap();
            assert!(b.read_only.is_some());
            assert!(save(&d.0, Path::new("file"), &b.version, "new").is_err());
            assert_eq!(fs::read(d.0.join("file")).unwrap(), bytes);
        }
    }
    #[test]
    fn external_editor_receives_one_absolute_argument() {
        let d = Dir::new();
        fs::write(d.0.join("with spaces ; $name.rs"), "source").unwrap();
        let executable = d.0.join("fake editor");
        fs::write(
            &executable,
            b"#!/bin/sh\nprintf '%s\\n' \"$#\" \"$1\" > captured\n",
        )
        .unwrap();
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o700)).unwrap();
        launch(&d.0, Path::new("with spaces ; $name.rs"), &executable).unwrap();
        let captured = d.0.join("captured");
        for _ in 0..100 {
            if fs::read(&captured).is_ok_and(|b| b.ends_with(b".rs\n")) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert_eq!(
            fs::read_to_string(captured).unwrap(),
            format!("1\n{}\n", d.0.join("with spaces ; $name.rs").display())
        );
    }
}

#[cfg(all(test, unix))]
mod staging_tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::PermissionsExt,
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
    };
    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "versit-stage-file-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn verified_external_resolution_can_stage_without_safe_save_support() {
        let d = Dir::new();
        let relative = Path::new("resolution.rs");
        fs::write(d.0.join(relative), b"resolved\r\n").unwrap();
        let file = read(&d.0, relative).unwrap();
        assert!(file.can_stage);
        #[cfg(target_os = "macos")]
        {
            assert!(file.read_only.is_some());
            assert_eq!(
                save(&d.0, relative, &file.version, "changed")
                    .unwrap_err()
                    .code,
                "safeSaveUnavailable"
            );
        }
        assert_eq!(
            verified_bytes(&d.0, relative, &file.version).unwrap(),
            b"resolved\r\n"
        );
        fs::write(d.0.join(relative), b"changed\r\n").unwrap();
        assert_eq!(
            verified_bytes(&d.0, relative, &file.version)
                .unwrap_err()
                .code,
            "staleFile"
        );
    }
    #[test]
    fn staging_retains_content_permissions_and_path_restrictions() {
        let d = Dir::new();
        let relative = Path::new("resolution.rs");
        for bytes in [b"binary\0".as_slice(), b"bad\xff", b"mixed\r\nend\n"] {
            fs::write(d.0.join(relative), bytes).unwrap();
            let file = read(&d.0, relative).unwrap();
            assert!(!file.can_stage);
            assert!(verified_bytes(&d.0, relative, &file.version).is_err());
        }
        fs::write(d.0.join(relative), b"resolved\n").unwrap();
        fs::set_permissions(d.0.join(relative), fs::Permissions::from_mode(0o444)).unwrap();
        let file = read(&d.0, relative).unwrap();
        assert!(!file.can_stage);
        assert!(verified_bytes(&d.0, relative, &file.version).is_err());
        assert!(verified_bytes(&d.0, Path::new("../resolution.rs"), &file.version).is_err());
        std::os::unix::fs::symlink(relative, d.0.join("link")).unwrap();
        assert!(verified_bytes(&d.0, Path::new("link"), &file.version).is_err());
    }
}
