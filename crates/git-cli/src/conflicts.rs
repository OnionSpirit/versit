use crate::{
    File, GitError,
    commit::fingerprint,
    repository::{args, run},
};
use serde::Serialize;
#[cfg(unix)]
use std::os::{
    fd::{AsRawFd, FromRawFd},
    unix::{
        ffi::OsStrExt,
        fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    },
};
#[cfg(unix)]
use std::{ffi::CString, io::Read, path::Component};
use std::{ffi::OsString, path::Path};
type Result<T> = std::result::Result<T, GitError>;
const LIMIT: usize = 2 * 1024 * 1024;
fn stale() -> GitError {
    GitError {
        code: "staleConflict",
        message: "The conflict or file changed. Refresh before retrying.",
    }
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Side {
    pub oid: String,
    pub text: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub base: Option<Side>,
    pub ours: Option<Side>,
    pub theirs: Option<Side>,
    pub diagnostic: Option<&'static str>,
    pub token: String,
}
async fn stages(root: &Path, file: &File) -> Result<Vec<u8>> {
    let mut a = args(&["ls-files", "-u", "-z", "--"]);
    a.push(OsString::from(crate::platform::path_bytes(&file.raw)?));
    run(root, a).await
}
pub async fn read(root: &Path, file: &File) -> Result<Conflict> {
    let bytes = stages(root, file).await?;
    if bytes.is_empty() {
        return Err(stale());
    }
    let mut sides: [Option<Side>; 3] = [None, None, None];
    let mut diagnostic = None;
    for record in bytes.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let tab = record.iter().position(|b| *b == b'\t').ok_or_else(stale)?;
        if record[tab + 1..] != file.raw {
            return Err(stale());
        }
        let header = std::str::from_utf8(&record[..tab]).map_err(|_| stale())?;
        let fields = header.split(' ').collect::<Vec<_>>();
        if fields.len() != 3 {
            return Err(stale());
        }
        let n = fields[2].parse::<usize>().map_err(|_| stale())?;
        if !(1..=3).contains(&n) || sides[n - 1].is_some() {
            return Err(stale());
        }
        let oid = fields[1];
        if !matches!(oid.len(), 40 | 64) || !oid.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(stale());
        }
        if !matches!(fields[0], "100644" | "100755") {
            diagnostic = Some(
                "Symlink, submodule or special file mode. Resolve the conflict using Git and refresh.",
            );
            continue;
        }
        let size = run(root, args(&["cat-file", "-s", oid])).await?;
        if std::str::from_utf8(&size)
            .ok()
            .and_then(|s| s.trim().parse::<usize>().ok())
            .is_none_or(|n| n > LIMIT)
        {
            diagnostic = Some("A conflict side exceeds 2 MiB. Use an external tool.");
            continue;
        }
        let content = run(root, args(&["cat-file", "blob", oid])).await?;
        match String::from_utf8(content) {
            Ok(text) if !text.contains('\0') => {
                sides[n - 1] = Some(Side {
                    oid: oid.into(),
                    text,
                })
            }
            _ => diagnostic = Some("Binary file or unsupported encoding. Use an external tool."),
        }
    }
    if sides.iter().any(Option::is_none) && diagnostic.is_none() {
        diagnostic = Some(
            "The base or a conflict side is missing (add/add, modify/delete or rename). Resolve the entire conflict using Git and refresh.",
        );
    }
    let [base, ours, theirs] = sides;
    Ok(Conflict {
        base,
        ours,
        theirs,
        diagnostic,
        token: fingerprint(&bytes),
    })
}
#[cfg(unix)]
fn working_info(root: &Path, file: &File) -> Result<(Vec<u8>, u32)> {
    if !root.is_absolute() {
        return Err(stale());
    }
    let mut parent = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY | libc::O_CLOEXEC)
        .open(root)
        .map_err(|_| stale())?;
    let components = file.relative_path().components().collect::<Vec<_>>();
    if components.is_empty() {
        return Err(stale());
    }
    for (index, part) in components.iter().enumerate() {
        let Component::Normal(name) = part else {
            return Err(stale());
        };
        if *name == ".git" {
            return Err(stale());
        }
        let name = CString::new(name.as_bytes()).map_err(|_| stale())?;
        let final_part = index + 1 == components.len();
        let flags = libc::O_RDONLY
            | libc::O_NOFOLLOW
            | libc::O_NONBLOCK
            | libc::O_CLOEXEC
            | if final_part { 0 } else { libc::O_DIRECTORY };
        let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return Err(stale());
        }
        parent = unsafe { std::fs::File::from_raw_fd(fd) };
    }
    let meta = parent.metadata().map_err(|_| stale())?;
    if !meta.is_file() || meta.nlink() != 1 || meta.len() > LIMIT as u64 {
        return Err(stale());
    }
    let mut bytes = Vec::new();
    parent
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| stale())?;
    if bytes.len() > LIMIT {
        return Err(stale());
    }
    Ok((bytes, meta.mode()))
}
#[cfg(unix)]
fn working(root: &Path, file: &File) -> Result<Vec<u8>> {
    Ok(working_info(root, file)?.0)
}
#[cfg(unix)]
fn indexed_mode(stages: &[u8]) -> Result<&'static str> {
    let mut selected = None;
    for record in stages.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let mode = match record.get(..6) {
            Some(b"100644") => "100644",
            Some(b"100755") => "100755",
            _ => return Err(stale()),
        };
        if selected.is_some_and(|previous| previous != mode) {
            return Err(GitError {
                code: "conflictMode",
                message: "The sides have different file modes. Check permissions and resolve the conflict using Git.",
            });
        }
        selected = Some(mode);
    }
    selected.ok_or_else(stale)
}
#[cfg(windows)]
pub async fn stage(_: &Path, _: &File, _: &str, _: &[u8]) -> Result<()> {
    Err(crate::platform::unsupported())
}
#[cfg(unix)]
pub async fn stage(root: &Path, file: &File, token: &str, expected: &[u8]) -> Result<()> {
    let dir = crate::commit::git_dir(root).await?;
    let mut lock = crate::commit::Lock::new(&dir)?;
    let conflict = read(root, file).await?;
    if conflict.token != token || conflict.diagnostic.is_some() {
        return Err(stale());
    }
    let (bytes, working_mode) = working_info(root, file)?;
    let stage_bytes = stages(root, file).await?;
    let original_mode = indexed_mode(&stage_bytes)?;
    if bytes != expected {
        return Err(stale());
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| stale())?;
    if text.contains('\0')
        || text.lines().any(|line| {
            ["<<<<<<<", "=======", ">>>>>>>", "|||||||"]
                .iter()
                .any(|m| line.starts_with(m))
        })
    {
        return Err(GitError {
            code: "conflictMarkers",
            message: "The file still contains conflict markers. Save the result without markers before marking it resolved.",
        });
    }
    if fingerprint(&stages(root, file).await?) != token || working(root, file)? != bytes {
        return Err(stale());
    }
    // Build the resolved blob without consulting the pathname again. Git add
    // filters can execute arbitrary programs or reread a replaced path.
    let attributes = run(root, {
        let mut a = args(&[
            "check-attr",
            "-z",
            "filter",
            "working-tree-encoding",
            "conflict-marker-size",
            "--",
        ]);
        a.push(OsString::from(crate::platform::path_bytes(&file.raw)?));
        a
    })
    .await?;
    if attributes
        .split(|b| *b == 0)
        .collect::<Vec<_>>()
        .chunks(3)
        .any(|fields| fields.len() == 3 && fields[2] != b"unspecified" && fields[2] != b"unset")
    {
        return Err(GitError {
            code: "conflictAttributes",
            message: "The path has special Git attributes. Check the file and mark it resolved using Git, then refresh the project.",
        });
    }
    let oid = crate::commit::indexed(
        root,
        &dir.join("index"),
        {
            let mut a = args(&["hash-object", "-w", "--stdin", "--path"]);
            a.push(OsString::from(crate::platform::path_bytes(&file.raw)?));
            a
        },
        &bytes,
    )
    .await?;
    let oid = std::str::from_utf8(&oid).map_err(|_| stale())?.trim();
    if !matches!(oid.len(), 40 | 64) || !oid.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(stale());
    }
    // Feed the update into a private copy while holding the real index lock.
    // The alternate index lives in a private directory.
    let index = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(dir.join("index"))
        .map_err(|_| stale())?;
    let metadata = index.metadata().map_err(|_| stale())?;
    if !metadata.is_file() || metadata.nlink() != 1 {
        return Err(stale());
    }
    let mut original = Vec::new();
    index
        .take(64 * 1024 * 1024 + 1)
        .read_to_end(&mut original)
        .map_err(|_| stale())?;
    if original.len() > 64 * 1024 * 1024 {
        return Err(stale());
    }
    use std::io::Write;
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let scratch = dir.join(format!(
        "versit-resolve-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    std::fs::DirBuilder::new()
        .mode(0o700)
        .create(&scratch)
        .map_err(|_| stale())?;
    struct Scratch(std::path::PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let scratch = Scratch(scratch);
    let index_path = scratch.0.join("index");
    std::fs::write(&index_path, &original).map_err(|_| stale())?;
    let filemode = run(
        root,
        args(&[
            "config",
            "--type=bool",
            "--default=true",
            "--get",
            "core.filemode",
        ]),
    )
    .await?;
    let mode = match filemode.as_slice() {
        b"false\n" => original_mode,
        b"true\n" => {
            if working_mode & 0o111 != 0 {
                "100755"
            } else {
                "100644"
            }
        }
        _ => return Err(stale()),
    };
    let mut record = format!("{mode} {oid}\t").into_bytes();
    record.extend_from_slice(&file.raw);
    record.push(0);
    // Copy the completed private index into the owned real lock before installing it.
    crate::commit::indexed(
        root,
        &index_path,
        args(&["update-index", "-z", "--index-info"]),
        &record,
    )
    .await?;
    let prepared = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(&index_path)
        .map_err(|_| stale())?;
    if working_info(root, file)? != (bytes.clone(), working_mode)
        || fingerprint(&stages(root, file).await?) != token
    {
        return Err(stale());
    }
    let current = std::fs::read(dir.join("index")).map_err(|_| stale())?;
    if current != original {
        return Err(stale());
    }
    let mut prepared_bytes = Vec::new();
    prepared
        .take(64 * 1024 * 1024 + 1)
        .read_to_end(&mut prepared_bytes)
        .map_err(|_| stale())?;
    if prepared_bytes.len() > 64 * 1024 * 1024 || !lock.owned() {
        return Err(stale());
    }
    lock.file.write_all(&prepared_bytes).map_err(|_| stale())?;
    lock.file
        .set_permissions(metadata.permissions())
        .map_err(|_| stale())?;
    lock.file.sync_all().map_err(|_| stale())?;
    if !lock.owned() {
        return Err(stale());
    }
    std::fs::rename(&lock.path, dir.join("index")).map_err(|_| stale())?;
    if !stages(root, file).await?.is_empty() {
        return Err(stale());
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
    struct Repo(PathBuf);
    impl Repo {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let r = Self(std::env::temp_dir().join(format!(
                "versit-conflict-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            )));
            fs::create_dir(&r.0).unwrap();
            r.git(&["init", "-q", "-b", "main"]);
            r.git(&["config", "user.name", "Test"]);
            r.git(&["config", "user.email", "test@example.invalid"]);
            r.git(&["config", "commit.gpgsign", "false"]);
            r
        }
        fn git(&self, a: &[&str]) -> Vec<u8> {
            let o = std::process::Command::new("git")
                .args(a)
                .current_dir(&self.0)
                .env("HOME", &self.0)
                .env("XDG_CONFIG_HOME", &self.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .output()
                .unwrap();
            assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
            o.stdout
        }
        fn commit(&self, text: &[u8]) {
            fs::write(self.0.join("with space"), text).unwrap();
            self.git(&["add", "."]);
            self.git(&["commit", "-qm", "test"]);
        }
        fn merge(&self) {
            let o = std::process::Command::new("git")
                .args(["merge", "side"])
                .current_dir(&self.0)
                .env("HOME", &self.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .output()
                .unwrap();
            assert!(!o.status.success());
        }
        fn conflict() -> Self {
            let r = Self::new();
            r.commit(b"base\n");
            r.git(&["switch", "-qc", "side"]);
            r.commit(b"theirs\n");
            r.git(&["switch", "-q", "main"]);
            r.commit(b"ours\n");
            r.merge();
            r
        }
    }
    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[tokio::test]
    async fn reads_exact_stages_and_saving_does_not_change_token() {
        let r = Repo::conflict();
        let f = crate::status(&r.0).await.unwrap().files.remove(0);
        let c = read(&r.0, &f).await.unwrap();
        assert!(c.diagnostic.is_none());
        assert_eq!(c.base.unwrap().text, "base\n");
        assert_eq!(c.ours.unwrap().text, "ours\n");
        assert_eq!(c.theirs.unwrap().text, "theirs\n");
        assert!(
            stage(&r.0, &f, &c.token, &working(&r.0, &f).unwrap())
                .await
                .is_err()
        );
        fs::write(r.0.join("unrelated"), "keep staged").unwrap();
        r.git(&["add", "unrelated"]);
        fs::write(r.0.join("with space"), "resolved\n").unwrap();
        assert_eq!(read(&r.0, &f).await.unwrap().token, c.token);
        stage(&r.0, &f, &c.token, &working(&r.0, &f).unwrap())
            .await
            .unwrap();
        assert!(r.git(&["ls-files", "-u"]).is_empty());
        assert_eq!(r.git(&["show", ":with space"]), b"resolved\n");
        assert_eq!(r.git(&["show", ":unrelated"]), b"keep staged");
    }
    #[tokio::test]
    async fn ignores_worktree_exec_bit_when_core_filemode_is_false() {
        use std::{io::Write, os::unix::fs::PermissionsExt, process::Stdio};
        let r = Repo::conflict();
        let f = crate::status(&r.0).await.unwrap().files.remove(0);
        let records = r.git(&["ls-files", "-u"]);
        let records = String::from_utf8(records)
            .unwrap()
            .replace("100644 ", "100755 ");
        let mut child = std::process::Command::new("git")
            .args(["update-index", "--index-info"])
            .current_dir(&r.0)
            .env("HOME", &r.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(records.as_bytes())
            .unwrap();
        assert!(child.wait().unwrap().success());
        r.git(&["config", "core.filemode", "false"]);
        fs::write(r.0.join("with space"), "resolved\n").unwrap();
        fs::set_permissions(r.0.join("with space"), fs::Permissions::from_mode(0o644)).unwrap();
        let c = read(&r.0, &f).await.unwrap();
        stage(&r.0, &f, &c.token, b"resolved\n").await.unwrap();
        assert!(r.git(&["ls-files", "--stage"]).starts_with(b"100755 "));
    }
    #[tokio::test]
    async fn rejects_custom_markers_and_symlink_ancestors() {
        use std::os::unix::fs::symlink;
        let r = Repo::conflict();
        let f = crate::status(&r.0).await.unwrap().files.remove(0);
        let c = read(&r.0, &f).await.unwrap();
        fs::write(r.0.join("with space"), "resolved\n").unwrap();
        fs::write(r.0.join(".gitattributes"), "* conflict-marker-size=3\n").unwrap();
        let before = r.git(&["ls-files", "-u"]);
        assert!(stage(&r.0, &f, &c.token, b"resolved\n").await.is_err());
        assert_eq!(r.git(&["ls-files", "-u"]), before);
        fs::remove_file(r.0.join(".gitattributes")).unwrap();
        let other = Repo::new();
        fs::write(other.0.join("with space"), "outside").unwrap();
        symlink(&other.0, r.0.join("ancestor")).unwrap();
        let mut unsafe_file = f.clone();
        unsafe_file.raw = b"ancestor/with space".to_vec();
        assert!(working(&r.0, &unsafe_file).is_err());
        assert!(
            indexed_mode(
                b"100644 a 1\tx\0"
                    .iter()
                    .chain(b"100755 b 2\tx\0")
                    .copied()
                    .collect::<Vec<_>>()
                    .as_slice()
            )
            .is_err()
        );
    }
    #[tokio::test]
    async fn missing_base_and_binary_are_diagnosed() {
        let r = Repo::new();
        fs::write(r.0.join("unrelated"), "base").unwrap();
        r.git(&["add", "."]);
        r.git(&["commit", "-qm", "base"]);
        r.git(&["switch", "-qc", "side"]);
        r.commit(b"theirs\n");
        r.git(&["switch", "-q", "main"]);
        r.commit(b"ours\n");
        r.merge();
        let f = crate::status(&r.0).await.unwrap().files.remove(0);
        let c = read(&r.0, &f).await.unwrap();
        assert!(c.base.is_none());
        assert!(c.diagnostic.is_some());
        assert!(
            stage(&r.0, &f, &c.token, &working(&r.0, &f).unwrap())
                .await
                .is_err()
        );
        let b = Repo::new();
        b.commit(b"base\0");
        b.git(&["switch", "-qc", "side"]);
        b.commit(b"theirs\0");
        b.git(&["switch", "-q", "main"]);
        b.commit(b"ours\0");
        b.merge();
        let f = crate::status(&b.0).await.unwrap().files.remove(0);
        assert!(read(&b.0, &f).await.unwrap().diagnostic.is_some());
    }
}
