use crate::GitError;
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsString,
    os::unix::ffi::{OsStrExt, OsStringExt},
    path::Path,
    process::Stdio,
    time::Duration,
};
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
        Path::new(std::ffi::OsStr::from_bytes(&self.raw))
    }
}
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub branch: String,
    pub head: Option<String>,
    pub files: Vec<File>,
}
#[derive(Clone, Copy, Debug, Deserialize)]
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
    let mut c = Command::new("git");
    c.current_dir(root).args([
        "--no-pager",
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "color.ui=false",
    ]);
    for (name, _) in std::env::vars_os() {
        if name.as_bytes().starts_with(b"GIT_") {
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
        .map_err(|_| error("gitFailed", "Не удалось запустить Git."))?;
    let result = tokio::time::timeout(Duration::from_secs(15), async {
        let mut output = Vec::new();
        child.stdout.take().expect("piped stdout").take(LIMIT+1)
            .read_to_end(&mut output).await
            .map_err(|_| error("gitFailed","Не удалось прочитать ответ Git."))?;
        if output.len() as u64 > LIMIT {
            return Err(error("outputTooLarge","Ответ Git превышает лимит просмотра 2 МиБ."));
        }
        let status = child.wait().await.map_err(|_| error("gitFailed","Не удалось дождаться Git."))?;
        if !status.success() {
            return Err(error("gitFailed","Git не смог прочитать репозиторий. Проверьте права доступа и настройку safe.directory."));
        }
        Ok(output)
    }).await;
    match result {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(e)) => {
            let _ = child.kill().await;
            Err(e)
        }
        Err(_) => {
            let _ = child.kill().await;
            Err(error("gitTimeout", "Git не ответил за пятнадцать секунд."))
        }
    }
}
pub(crate) fn args(values: &[&str]) -> Vec<OsString> {
    values.iter().map(OsString::from).collect()
}
pub(crate) async fn validate(root: &Path) -> Result<(), GitError> {
    // Reject parent discovery: the requested root must itself be a worktree root.
    if !root.join(".git").exists() {
        return Err(error("notRepository", "Выберите корень рабочей копии Git."));
    }
    let bytes = run(
        root,
        args(&["rev-parse", "--is-inside-work-tree", "--show-prefix"]),
    )
    .await?;
    if bytes != b"true\n\n" {
        return Err(error("notRepository", "Выберите корень рабочей копии Git."));
    }
    Ok(())
}
fn file(raw: &[u8], old: Option<&[u8]>, xy: &[u8]) -> Result<File, GitError> {
    if raw.is_empty()
        || Path::new(std::ffi::OsStr::from_bytes(raw))
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err(error("invalidGitOutput", "Git вернул некорректный путь."));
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
                return Err(error(
                    "invalidGitOutput",
                    "Неподдерживаемая запись статуса Git.",
                ));
            }
        };
        let parts: Vec<_> = record.splitn(count, |b| *b == b' ').collect();
        if parts.len() != count || parts[1].len() != 2 {
            return Err(error(
                "invalidGitOutput",
                "Некорректная запись статуса Git.",
            ));
        }
        let old = if rename {
            Some(records.next().ok_or_else(|| {
                error(
                    "invalidGitOutput",
                    "Отсутствует исходный путь переименования.",
                )
            })?)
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
    validate(root).await?;
    let valid_layer = match layer {
        Layer::Untracked => file.xy == "??",
        Layer::Staged => file.xy != "??" && file.xy.as_bytes()[0] != b'.',
        Layer::Unstaged => file.xy != "??" && file.xy.as_bytes()[1] != b'.',
    };
    if !valid_layer {
        return Err(error(
            "invalidLayer",
            "Выбранный слой изменений недоступен.",
        ));
    }
    if file.xy.contains('U') || matches!(file.xy.as_str(), "AA" | "DD") {
        return Ok(note(
            "Неразрешённый конфликт. Разрешение конфликтов пока недоступно.",
        ));
    }
    if matches!(layer, Layer::Untracked) {
        let path = root.to_path_buf();
        let raw = file.raw.clone();
        return tokio::task::spawn_blocking(move || untracked(&path, &raw))
            .await
            .map_err(|_| error("fileUnavailable", "Не удалось прочитать файл."))?;
    }
    let mut values = args(&[
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-relative",
        "--ignore-submodules=all",
        "--find-renames",
        "--unified=3",
    ]);
    if matches!(layer, Layer::Staged) {
        values.push("--cached".into());
    }
    values.push("--".into());
    values.push(OsString::from_vec(file.raw.clone()));
    if matches!(layer, Layer::Staged) {
        if let Some(old) = &file.old {
            values.push(OsString::from_vec(old.clone()));
        }
    }
    match run(root, values).await {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(patch) => Ok(Patch {
                patch,
                message: None,
            }),
            Err(_) => Ok(note(
                "Diff содержит текст в кодировке, отличной от UTF-8. Просмотр недоступен.",
            )),
        },
        Err(e) if e.code == "outputTooLarge" => Ok(note("Diff превышает лимит 2 МиБ.")),
        Err(e) => Err(e),
    }
}

fn untracked(root: &Path, raw: &[u8]) -> Result<Patch, GitError> {
    // Open every component through an already opened directory. No ancestor
    // symlink is followed, and O_NONBLOCK prevents waiting on a replaced FIFO.
    use std::os::{fd::AsRawFd, unix::fs::OpenOptionsExt};
    let open = |path: &Path, directory: bool| {
        std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(
                libc::O_NOFOLLOW | libc::O_NONBLOCK | if directory { libc::O_DIRECTORY } else { 0 },
            )
            .open(path)
            .map_err(|_| error("fileUnavailable", "Не удалось безопасно прочитать файл."))
    };
    let mut directory = open(root, true)?;
    let components: Vec<_> = raw.split(|b| *b == b'/').collect();
    for component in &components[..components.len() - 1] {
        directory = open(
            &Path::new(&format!("/proc/self/fd/{}", directory.as_raw_fd()))
                .join(OsString::from_vec(component.to_vec())),
            true,
        )?;
    }
    let mut input = open(
        &Path::new(&format!("/proc/self/fd/{}", directory.as_raw_fd()))
            .join(OsString::from_vec(components.last().unwrap().to_vec())),
        false,
    )?;
    let meta = input
        .metadata()
        .map_err(|_| error("fileUnavailable", "Не удалось прочитать свойства файла."))?;
    if !meta.is_file() {
        return Ok(note("Просмотр доступен только для обычных файлов."));
    }
    if meta.len() > LIMIT {
        return Ok(note("Размер файла превышает 2 МиБ."));
    }
    let mut bytes = Vec::new();
    std::io::Read::read_to_end(&mut std::io::Read::take(&mut input, LIMIT + 1), &mut bytes)
        .map_err(|_| error("fileUnavailable", "Не удалось прочитать файл."))?;
    if bytes.len() as u64 > LIMIT {
        return Ok(note("Размер файла превышает 2 МиБ."));
    }
    let text = match std::str::from_utf8(&bytes) {
        Ok(t) if !bytes.contains(&0) => t,
        _ => {
            return Ok(note(
                "Бинарный файл или кодировка отличается от UTF-8. Текстовый просмотр недоступен.",
            ));
        }
    };
    if bytes.is_empty() {
        return Ok(note("Новый пустой файл."));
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
            let o = SyncCommand::new("git")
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
}
