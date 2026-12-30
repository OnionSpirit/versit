use crate::GitError;
use serde::{Deserialize, Serialize};
#[cfg(unix)]
use std::os::unix::ffi::OsStrExt;
use std::{ffi::OsString, path::Path, process::Stdio, time::Duration};
use tokio::{io::AsyncReadExt, process::Command};

const LIMIT: u64 = 2 * 1024 * 1024;
fn error(code: &'static str, message: &'static str) -> GitError {
    GitError { code, message }
}
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct File {
    pub id: String,
    pub path: String,
    pub old_path: Option<String>,
    pub xy: String,
    #[serde(skip)]
    pub(crate) raw: Vec<u8>,
    #[serde(skip)]
    pub(crate) old: Option<Vec<u8>>,
}
impl File {
    pub fn relative_path(&self) -> &Path {
        #[cfg(unix)]
        {
            Path::new(std::ffi::OsStr::from_bytes(&self.raw))
        }
        #[cfg(windows)]
        {
            Path::new(&self.path)
        }
    }
}
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub branch: String,
    pub head: Option<String>,
    pub files: Vec<File>,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Layer {
    Staged,
    Unstaged,
    Untracked,
}
#[derive(Debug, Serialize)]
pub struct Patch {
    pub patch: String,
    pub message: Option<String>,
}
fn note(message: &str) -> Patch {
    Patch {
        patch: String::new(),
        message: Some(message.into()),
    }
}
pub(crate) fn command(root: &Path) -> Command {
    let mut c = Command::new(crate::git_program());
    #[cfg(windows)]
    c.creation_flags(0x08000000);
    c.current_dir(root).args([
        "--no-pager",
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "color.ui=false",
    ]);
    for (name, _) in std::env::vars_os() {
        if name
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("GIT_")
        {
            c.env_remove(name);
        }
    }
    #[cfg(test)]
    c.env("HOME", root)
        .env("XDG_CONFIG_HOME", root)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null");
    c.env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    c
}
pub(crate) async fn run(root: &Path, args: Vec<OsString>) -> Result<Vec<u8>, GitError> {
    let mut child = command(root)
        .args(args)
        .spawn()
        .map_err(|_| error("gitFailed", "Could not start Git."))?;
    let result = tokio::time::timeout(Duration::from_secs(15), async {
        let mut output = Vec::new();
        child
            .stdout
            .take()
            .expect("piped stdout")
            .take(LIMIT + 1)
            .read_to_end(&mut output)
            .await
            .map_err(|_| error("gitFailed", "Could not read the Git response."))?;
        if output.len() as u64 > LIMIT {
            return Err(error(
                "outputTooLarge",
                "Git response exceeds the 2 MiB preview limit.",
            ));
        }
        let status = child
            .wait()
            .await
            .map_err(|_| error("gitFailed", "Could not wait for Git to finish."))?;
        if !status.success() {
            return Err(error(
                "gitFailed",
                "Git could not read the repository. Check permissions and safe.directory settings.",
            ));
        }
        Ok(output)
    })
    .await;
    match result {
        Ok(Ok(bytes)) => {
            #[cfg(windows)]
            if std::str::from_utf8(&bytes).is_err() {
                return Err(error("invalidGitOutput", "Git returned non-UTF-8 output."));
            }
            Ok(bytes)
        }
        Ok(Err(e)) => {
            let _ = child.kill().await;
            Err(e)
        }
        Err(_) => {
            let _ = child.kill().await;
            Err(error(
                "gitTimeout",
                "Git did not respond within fifteen seconds.",
            ))
        }
    }
}
pub(crate) fn args(values: &[&str]) -> Vec<OsString> {
    values.iter().map(OsString::from).collect()
}
pub(crate) async fn validate(root: &Path) -> Result<(), GitError> {
    // Reject parent discovery: the requested root must itself be a worktree root.
    if !root.join(".git").exists() {
        return Err(error(
            "notRepository",
            "Select the root of a Git working copy.",
        ));
    }
    let bytes = run(
        root,
        args(&["rev-parse", "--is-inside-work-tree", "--show-prefix"]),
    )
    .await?;
    if bytes != b"true\n\n" {
        return Err(error(
            "notRepository",
            "Select the root of a Git working copy.",
        ));
    }
    Ok(())
}
fn file(raw: &[u8], old: Option<&[u8]>, xy: &[u8]) -> Result<File, GitError> {
    #[cfg(windows)]
    if std::str::from_utf8(raw).is_err() || old.is_some_and(|p| std::str::from_utf8(p).is_err()) {
        return Err(error("invalidGitOutput", "Git returned a non-UTF-8 path."));
    }
    if raw.is_empty()
        || Path::new(crate::platform::path_bytes(raw)?)
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err(error("invalidGitOutput", "Git returned an invalid path."));
    }
    Ok(File {
        id: format!(
            "{}:{}",
            if xy == b"??" { "untracked" } else { "tracked" },
            raw.iter().map(|b| format!("{b:02x}")).collect::<String>()
        ),
        path: String::from_utf8_lossy(raw).into_owned(),
        old_path: old.map(|p| String::from_utf8_lossy(p).into_owned()),
        xy: String::from_utf8_lossy(xy).into_owned(),
        raw: raw.to_vec(),
        old: old.map(Vec::from),
    })
}
fn parse(bytes: &[u8]) -> Result<Status, GitError> {
    let mut result = Status {
        branch: String::new(),
        head: None,
        files: vec![],
    };
    let mut records = bytes.split(|b| *b == 0);
    while let Some(record) = records.next() {
        if record.is_empty() {
            continue;
        }
        if let Some(value) = record.strip_prefix(b"# branch.head ") {
            result.branch = String::from_utf8_lossy(value).into_owned();
            continue;
        }
        if let Some(value) = record.strip_prefix(b"# branch.oid ") {
            if value != b"(initial)" {
                result.head = Some(String::from_utf8_lossy(value).into_owned());
            }
            continue;
        }
        let (count, rename) = match record[0] {
            b'1' => (9, false),
            b'2' => (10, true),
            b'u' => (11, false),
            b'?' if record.starts_with(b"? ") => {
                result.files.push(file(&record[2..], None, b"??")?);
                continue;
            }
            b'#' | b'!' => continue,
            _ => {
                return Err(error("invalidGitOutput", "Unsupported Git status entry."));
            }
        };
        let parts: Vec<_> = record.splitn(count, |b| *b == b' ').collect();
        if parts.len() != count || parts[1].len() != 2 {
            return Err(error("invalidGitOutput", "Invalid Git status entry."));
        }
        let old = if rename {
            Some(
                records
                    .next()
                    .ok_or_else(|| error("invalidGitOutput", "Rename source path is missing."))?,
            )
        } else {
            None
        };
        result.files.push(file(parts[count - 1], old, parts[1])?);
    }
    if result.branch == "(detached)" {
        result.branch = format!(
            "detached {}",
            result
                .head
                .as_deref()
                .unwrap_or("")
                .chars()
                .take(10)
                .collect::<String>()
        );
    }
    Ok(result)
}
pub async fn status(root: &Path) -> Result<Status, GitError> {
    validate(root).await?;
    parse(
        &run(
            root,
            args(&[
                "status",
                "--porcelain=v2",
                "-z",
                "--branch",
                "--untracked-files=all",
                "--ignore-submodules=all",
            ]),
        )
        .await?,
    )
}
pub async fn diff(root: &Path, file: &File, layer: Layer) -> Result<Patch, GitError> {
    diff_with_context(root, file, layer, false).await
}
pub async fn diff_with_context(
    root: &Path,
    file: &File,
    layer: Layer,
    full: bool,
) -> Result<Patch, GitError> {
    validate(root).await?;
    let valid_layer = match layer {
        Layer::Untracked => file.xy == "??",
        Layer::Staged => file.xy != "??" && file.xy.as_bytes()[0] != b'.',
        Layer::Unstaged => file.xy != "??" && file.xy.as_bytes()[1] != b'.',
    };
    if !valid_layer {
        return Err(error(
            "invalidLayer",
            "The selected change layer is unavailable.",
        ));
    }
    if file.xy.contains('U') || matches!(file.xy.as_str(), "AA" | "DD") {
        return Ok(note(
            "Unresolved conflict. Conflict resolution is unavailable for this preview.",
        ));
    }
    if matches!(layer, Layer::Untracked) {
        let path = root.to_path_buf();
        let raw = file.raw.clone();
        return tokio::task::spawn_blocking(move || untracked(&path, &raw))
            .await
            .map_err(|_| error("fileUnavailable", "Could not read the file."))?;
    }
    let mut values = args(&[
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-relative",
        "--ignore-submodules=all",
        "--find-renames",
        if full {
            "--unified=2147483647"
        } else {
            "--unified=3"
        },
    ]);
    if matches!(layer, Layer::Staged) {
        values.push("--cached".into());
    }
    values.push("--".into());
    values.push(crate::platform::owned_path_bytes(file.raw.clone())?);
    if matches!(layer, Layer::Staged) {
        if let Some(old) = &file.old {
            values.push(crate::platform::owned_path_bytes(old.clone())?);
        }
    }
    match run(root, values).await {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(patch) => Ok(Patch {
                patch,
                message: None,
            }),
            Err(_) => Ok(note("Diff contains non-UTF-8 text. Preview unavailable.")),
        },
        Err(e) if e.code == "outputTooLarge" => Ok(note("Diff exceeds the 2 MiB limit.")),
        Err(e) => Err(e),
    }
}

#[cfg(windows)]
fn untracked(root: &Path, raw: &[u8]) -> Result<Patch, GitError> {
    let relative = Path::new(crate::platform::path_bytes(raw)?);
    let (_parents, input) = crate::windows_file::open(root, relative, LIMIT)?;
    untracked_patch(input)
}
#[cfg(unix)]
fn untracked(root: &Path, raw: &[u8]) -> Result<Patch, GitError> {
    // Open every component through an already opened directory. No ancestor
    // symlink is followed, and O_NONBLOCK prevents waiting on a replaced FIFO.
    use std::{
        ffi::CString,
        fs::File,
        os::{
            fd::{AsRawFd, FromRawFd},
            unix::fs::OpenOptionsExt,
        },
    };
    let unavailable = || error("fileUnavailable", "Could not safely read the file.");
    let components = raw.split(|b| *b == b'/').collect::<Vec<_>>();
    if components
        .iter()
        .any(|part| part.is_empty() || *part == b"." || *part == b".." || part.contains(&0))
    {
        return Err(unavailable());
    }
    let mut directory = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY | libc::O_CLOEXEC)
        .open(root)
        .map_err(|_| unavailable())?;
    let mut input = None;
    for (index, component) in components.iter().enumerate() {
        let last = index + 1 == components.len();
        let name = CString::new(*component).map_err(|_| unavailable())?;
        let flags = libc::O_RDONLY
            | libc::O_NOFOLLOW
            | libc::O_NONBLOCK
            | libc::O_CLOEXEC
            | if last { 0 } else { libc::O_DIRECTORY };
        // openat keeps every ancestor pinned and works on Linux and macOS.
        // O_NOFOLLOW applies to the actual component opened, including the file.
        let fd = unsafe { libc::openat(directory.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return Err(unavailable());
        }
        let file = unsafe { File::from_raw_fd(fd) };
        if last {
            input = Some(file);
        } else {
            directory = file;
        }
    }
    let input = input.ok_or_else(unavailable)?;
    let meta = input
        .metadata()
        .map_err(|_| error("fileUnavailable", "Could not read file properties."))?;
    if !meta.is_file() {
        return Ok(note("Preview is available for regular files only."));
    }
    if meta.len() > LIMIT {
        return Ok(note("File exceeds 2 MiB."));
    }
    untracked_patch(input)
}

fn untracked_patch(input: std::fs::File) -> Result<Patch, GitError> {
    use std::io::Read;
    let mut bytes = Vec::new();
    input
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| error("fileUnavailable", "Could not read the file."))?;
    if bytes.len() as u64 > LIMIT {
        return Ok(note("File exceeds 2 MiB."));
    }
    let text = match std::str::from_utf8(&bytes) {
        Ok(t) if !bytes.contains(&0) => t,
        _ => {
            return Ok(note(
                "Binary file or non-UTF-8 encoding. Text preview unavailable.",
            ));
        }
    };
    if bytes.is_empty() {
        return Ok(note("New empty file."));
    }
    let mut patch = format!(
        "--- /dev/null\n+++ new file\n@@ -0,0 +1,{} @@\n",
        text.lines().count()
    );
    for line in text.split_inclusive('\n') {
        patch.push('+');
        patch.push_str(line);
        if !line.ends_with('\n') {
            patch.push_str("\n\\ No newline at end of file\n");
        }
    }
    Ok(Patch {
        patch,
        message: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        process::Command as SyncCommand,
        sync::atomic::{AtomicU64, Ordering},
    };
    static NEXT: AtomicU64 = AtomicU64::new(0);
    struct Repo(std::path::PathBuf);
    impl Repo {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!(
                "versit-read-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir(&p).unwrap();
            let repo = Self(p);
            repo.git(&["init", "-q", "-b", "main"]);
            repo
        }
        fn git(&self, a: &[&str]) -> Vec<u8> {
            let o = SyncCommand::new(crate::git_program())
                .current_dir(&self.0)
                .args(a)
                .env("HOME", &self.0)
                .env("XDG_CONFIG_HOME", &self.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_AUTHOR_NAME", "Test")
                .env("GIT_AUTHOR_EMAIL", "test@example.invalid")
                .env("GIT_COMMITTER_NAME", "Test")
                .env("GIT_COMMITTER_EMAIL", "test@example.invalid")
                .output()
                .unwrap();
            assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
            o.stdout
        }
        fn write(&self, path: &str, data: &[u8]) {
            std::fs::write(self.0.join(path), data).unwrap();
        }
    }
    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    #[tokio::test]
    async fn full_working_diff_keeps_context_without_changing_the_index() {
        let r = Repo::new();
        let base = (0..35).map(|i| format!("line {i}\n")).collect::<String>();
        r.write("file", base.as_bytes());
        r.git(&["add", "file"]);
        r.git(&["commit", "-qm", "base"]);
        r.write("file", base.replace("line 0", "edited").as_bytes());
        let index = r.git(&["ls-files", "--stage"]);
        let file = &status(&r.0).await.unwrap().files[0];
        let normal = diff(&r.0, file, Layer::Unstaged).await.unwrap();
        assert!(!normal.patch.contains("line 34"));
        let full = diff_with_context(&r.0, file, Layer::Unstaged, true)
            .await
            .unwrap();
        assert!(
            full.patch.contains("line 34")
                && full.patch.contains("+edited")
                && full.patch.contains("-line 0\n")
        );
        assert_eq!(r.git(&["ls-files", "--stage"]), index);
    }
    #[tokio::test]
    async fn real_status_layers_and_read_only() {
        let r = Repo::new();
        r.write("file", b"base\n");
        r.git(&["add", "file"]);
        r.git(&["commit", "-qm", "base"]);
        r.write("file", b"staged\n");
        r.git(&["add", "file"]);
        r.write("file", b"working\n");
        r.write("-new\tline\n", b"new\n");
        let index = std::fs::read(r.0.join(".git/index")).unwrap();
        let head = r.git(&["rev-parse", "HEAD"]);
        let s = status(&r.0).await.unwrap();
        assert_eq!(s.branch, "main");
        assert_eq!(s.files.len(), 2);
        let tracked = s.files.iter().find(|f| f.xy == "MM").unwrap();
        assert!(
            diff(&r.0, tracked, Layer::Staged)
                .await
                .unwrap()
                .patch
                .contains("+staged")
        );
        assert!(
            diff(&r.0, tracked, Layer::Unstaged)
                .await
                .unwrap()
                .patch
                .contains("+working")
        );
        let new = s.files.iter().find(|f| f.xy == "??").unwrap();
        assert!(
            diff(&r.0, new, Layer::Untracked)
                .await
                .unwrap()
                .patch
                .contains("+new")
        );
        assert_eq!(std::fs::read(r.0.join(".git/index")).unwrap(), index);
        assert_eq!(r.git(&["rev-parse", "HEAD"]), head);
        assert_eq!(std::fs::read(r.0.join("file")).unwrap(), b"working\n");
    }
    #[tokio::test]
    async fn unborn_binary_rename_detached_worktree() {
        let r = Repo::new();
        let s = status(&r.0).await.unwrap();
        assert!(s.head.is_none());
        r.write("one", b"abc\n");
        r.git(&["add", "one"]);
        let s = status(&r.0).await.unwrap();
        assert!(
            diff(&r.0, &s.files[0], Layer::Staged)
                .await
                .unwrap()
                .patch
                .contains("+abc")
        );
        r.git(&["commit", "-qm", "base"]);
        r.git(&["mv", "one", "two"]);
        let s = status(&r.0).await.unwrap();
        assert_eq!(s.files[0].old_path.as_deref(), Some("one"));
        assert!(
            diff(&r.0, &s.files[0], Layer::Staged)
                .await
                .unwrap()
                .patch
                .contains("rename to two")
        );
        r.write("binary", b"a\0b");
        let s = status(&r.0).await.unwrap();
        let f = s.files.iter().find(|f| f.xy == "??").unwrap();
        assert!(
            diff(&r.0, f, Layer::Untracked)
                .await
                .unwrap()
                .message
                .is_some()
        );
        r.git(&["commit", "-qm", "rename"]);
        r.git(&["checkout", "--detach", "-q"]);
        assert!(status(&r.0).await.unwrap().branch.starts_with("detached "));
        let path = r.0.join("linked");
        r.git(&[
            "worktree",
            "add",
            "-q",
            "-b",
            "linked",
            path.to_str().unwrap(),
        ]);
        assert_eq!(status(&path).await.unwrap().branch, "linked");
    }
    #[test]
    fn parses_unmerged_and_raw_paths() {
        let s = parse(b"# branch.head main\0# branch.oid (initial)\0u UU N... 100644 100644 100644 100644 a b c conflict\0? raw\xff\0").unwrap();
        assert_eq!(s.files[0].xy, "UU");
        assert_eq!(s.files[1].id, "untracked:726177ff");
    }
    #[tokio::test]
    async fn isolates_layers_and_refuses_symlink_ancestors() {
        let r = Repo::new();
        std::fs::create_dir(r.0.join("dir")).unwrap();
        r.write("dir/file", b"original\n");
        r.git(&["add", "dir/file"]);
        r.git(&["commit", "-qm", "base"]);
        r.git(&["rm", "--cached", "dir/file"]);
        let s = status(&r.0).await.unwrap();
        assert_eq!(s.files.len(), 2);
        assert_ne!(s.files[0].id, s.files[1].id);
        let new = s.files.iter().find(|f| f.xy == "??").unwrap();
        assert_eq!(
            diff(&r.0, new, Layer::Staged).await.unwrap_err().code,
            "invalidLayer"
        );
        let other = Repo::new();
        other.write("file", b"private\n");
        std::fs::remove_file(r.0.join("dir/file")).unwrap();
        std::fs::remove_dir(r.0.join("dir")).unwrap();
        std::os::unix::fs::symlink(&other.0, r.0.join("dir")).unwrap();
        assert_eq!(
            diff(&r.0, new, Layer::Untracked).await.unwrap_err().code,
            "fileUnavailable"
        );
    }

    #[tokio::test]
    async fn rejects_parent_discovery() {
        let r = Repo::new();
        let sub = r.0.join("sub");
        std::fs::create_dir(&sub).unwrap();
        assert_eq!(status(&sub).await.unwrap_err().code, "notRepository");
    }

    #[cfg(unix)]
    #[test]
    fn descriptor_preview_preserves_raw_components_and_refuses_path_escape() {
        use std::os::unix::ffi::OsStringExt;
        let r = Repo::new();
        std::fs::create_dir(r.0.join("nested")).unwrap();
        let name = OsString::from_vec(b"raw\xff".to_vec());
        std::fs::write(r.0.join("nested").join(name), b"raw bytes\n").unwrap();
        assert!(
            untracked(&r.0, b"nested/raw\xff")
                .unwrap()
                .patch
                .contains("+raw bytes")
        );
        for invalid in [
            b"".as_slice(),
            b"../file",
            b"nested/../file",
            b"/file",
            b"nested//file",
            b"nested/./file",
            b"nested/file\0",
        ] {
            assert_eq!(
                untracked(&r.0, invalid).unwrap_err().code,
                "fileUnavailable"
            );
        }
        let other = Repo::new();
        other.write("private", b"private content\n");
        std::os::unix::fs::symlink(other.0.join("private"), r.0.join("nested/link")).unwrap();
        assert_eq!(
            untracked(&r.0, b"nested/link").unwrap_err().code,
            "fileUnavailable"
        );
    }
}
