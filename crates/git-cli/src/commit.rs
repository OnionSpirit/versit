use crate::{
    GitError, Layer,
    repository::{args, command, run},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsString,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
#[cfg(unix)]
use std::{
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    sync::atomic::{AtomicU64, Ordering},
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
type Result<T> = std::result::Result<T, GitError>;
fn error(code: &'static str, message: &'static str) -> GitError {
    GitError { code, message }
}
fn io_error(_: std::io::Error) -> GitError {
    error(
        "indexIo",
        "Cannot access the Git index or save temporary data.",
    )
}
fn stale() -> GitError {
    error(
        "stale",
        "The branch, index or selected changes have changed. Refresh and review your selection.",
    )
}
fn recovery() -> GitError {
    error(
        "recovery",
        "Check HEAD and the reflog before retrying. Index recovery data is saved in versit-pending inside this working copy's Git directory.",
    )
}
pub fn fingerprint(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub file_id: String,
    pub partial: Option<Partial>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Partial {
    pub layer: Layer,
    pub indices: Vec<usize>,
    pub patch: String,
}

pub(crate) async fn indexed(
    root: &Path,
    index: &Path,
    values: Vec<OsString>,
    stdin: &[u8],
) -> Result<Vec<u8>> {
    let writing = values.first().is_some_and(|arg| arg == "commit");
    let mut child = command(root)
        .env("GIT_INDEX_FILE", index)
        .args(values)
        .stdin(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(io_error)?;
    let mut input = child.stdin.take().unwrap();
    let mut out = child.stdout.take().unwrap().take(2 * 1024 * 1024 + 1);
    let mut err = child.stderr.take().unwrap().take(65537);
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let task = async {
        let send = async {
            let result = input.write_all(stdin).await;
            drop(input);
            result
        };
        let receive = async {
            out.read_to_end(&mut stdout).await.map_err(io_error)?;
            if stdout.len() > 2 * 1024 * 1024 {
                return Err(error(
                    "tooLarge",
                    "Preview exceeds 2 MiB. Select fewer files.",
                ));
            }
            Ok(())
        };
        let diagnostic = async {
            err.read_to_end(&mut stderr).await.map_err(io_error)?;
            if stderr.len() > 65536 {
                return Err(error("tooLarge", "Git diagnostics exceed the size limit."));
            }
            Ok(())
        };
        tokio::try_join!(async { send.await.map_err(io_error) }, receive, diagnostic)?;
        let status = child.wait().await.map_err(io_error)?;
        if !status.success() {
            return Err(if writing {
                error(
                    "commitFailed",
                    "Git rejected the commit. Check the author name and email, hooks and signing settings.",
                )
            } else {
                error(
                    "prepareFailed",
                    "Git could not prepare the selected changes. Check overlaps with the index and file state.",
                )
            });
        }
        Ok(())
    };
    let result =
        tokio::time::timeout(Duration::from_secs(if writing { 180 } else { 30 }), task).await;
    match result {
        Ok(Ok(())) => Ok(stdout),
        Ok(Err(e)) => {
            let _ = child.kill().await;
            Err(e)
        }
        Err(_) => {
            let _ = child.kill().await;
            Err(error(
                "timeout",
                "Git did not finish the operation in time.",
            ))
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub head: Option<String>,
    pub branch: String,
    pub amend: bool,
    pub message: String,
    pub selections: Vec<Selection>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub can_commit: bool,
    pub reason: Option<&'static str>,
    pub message: String,
    pub files: Vec<String>,
    pub published: bool,
}

#[derive(Debug, Serialize)]
pub struct Preview {
    pub mixed: Vec<String>,
    pub token: String,
    pub patch: String,
    pub files: Vec<String>,
    pub published: bool,
}

pub async fn git_dir(root: &Path) -> Result<PathBuf> {
    crate::repository::validate(root).await?;
    let mut bytes = run(root, args(&["rev-parse", "--absolute-git-dir"])).await?;
    if bytes.pop() != Some(b'\n') {
        return Err(stale());
    }
    let path = PathBuf::from(crate::platform::owned_path_bytes(bytes)?);
    if !path.is_absolute() {
        return Err(stale());
    }
    Ok(path)
}

pub(crate) fn check_operation(dir: &Path) -> Result<()> {
    if dir.join("versit-pending").try_exists().map_err(io_error)? {
        return Err(recovery());
    }
    for marker in [
        crate::replay::DROP_MARKER,
        "MERGE_HEAD",
        "MERGE_AUTOSTASH",
        "REBASE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-apply",
        "rebase-merge",
        "sequencer",
    ] {
        if dir.join(marker).try_exists().map_err(io_error)? {
            return Err(error(
                "operation",
                "Finish the current Git operation first.",
            ));
        }
    }
    Ok(())
}

async fn checked(root: &Path, head: &Option<String>, branch: &str) -> Result<crate::Status> {
    let status = crate::status(root).await?;
    if &status.head != head || status.branch != branch {
        return Err(stale());
    }
    if status
        .files
        .iter()
        .any(|f| f.xy.contains('U') || matches!(f.xy.as_str(), "AA" | "DD"))
    {
        return Err(error("unmerged", "Resolve Git conflicts first."));
    }
    Ok(status)
}

async fn published(root: &Path, oid: &str) -> Result<bool> {
    Ok(!run(
        root,
        args(&[
            "for-each-ref",
            "--count=1",
            "--contains",
            oid,
            "--format=%(refname)",
            "refs/remotes",
        ]),
    )
    .await?
    .is_empty())
}

pub async fn info(root: &Path, head: &Option<String>, branch: &str) -> Result<Info> {
    let dir = git_dir(root).await?;
    let mut result = Info {
        can_commit: cfg!(unix),
        reason: if cfg!(windows) {
            Some("Commit and Amend are not yet available on Windows.")
        } else {
            None
        },
        message: String::new(),
        files: vec![],
        published: false,
    };
    if let Err(e) = check_operation(&dir).and(checked(root, head, branch).await.map(|_| ())) {
        result.can_commit = false;
        result.reason = Some(e.message);
        return Ok(result);
    }
    if let Some(oid) = head {
        let details = crate::commit_details(root, oid.clone(), None).await?;
        result.message = details.message.trim_end_matches('\n').to_owned();
        result.files = details.files.into_iter().map(|f| f.path).collect();
        result.published = published(root, oid).await?;
    }
    Ok(result)
}

struct Temporary(PathBuf);
impl Temporary {
    #[cfg(windows)]
    fn new(_: &Path) -> Result<Self> {
        Err(crate::platform::unsupported())
    }
    #[cfg(unix)]
    fn new(dir: &Path) -> Result<Self> {
        static ID: AtomicU64 = AtomicU64::new(0);
        let path = dir.join(format!(
            "versit-{}-{}",
            std::process::id(),
            ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&path)
            .map_err(io_error)?;
        Ok(Self(path))
    }
}
impl Drop for Temporary {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn read_index(dir: &Path) -> Result<Option<Vec<u8>>> {
    let path = dir.join("index");
    match path.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Ok(m) if m.is_file() && m.len() <= 256 * 1024 * 1024 => {
            fs::read(path).map(Some).map_err(io_error)
        }
        _ => Err(error(
            "index",
            "A regular Git index file up to 256 MiB is required.",
        )),
    }
}

struct Plan {
    _temporary: Temporary,
    index: PathBuf,
    original: Option<Vec<u8>>,
    future: Vec<u8>,
    tree: String,
    preview: Preview,
}

async fn tree(root: &Path, index: &Path) -> Result<String> {
    let output = indexed(root, index, args(&["write-tree"]), &[]).await?;
    Ok(String::from_utf8_lossy(&output).trim().to_owned())
}

async fn plan(root: &Path, dir: &Path, r: &Request) -> Result<Plan> {
    if r.message.trim().is_empty()
        || r.message.contains('\0')
        || r.message.len() > 65536
        || r.selections.len() > 4096
        || (r.amend && r.head.is_none())
        || (!r.amend && r.selections.is_empty())
    {
        return Err(error(
            "invalidRequest",
            "Check the file selection and commit message (up to 64 KiB).",
        ));
    }
    check_operation(dir)?;
    let status = checked(root, &r.head, &r.branch).await?;
    for var in ["GIT_COMMITTER_IDENT", "GIT_AUTHOR_IDENT"] {
        run(root, args(&["var", var])).await.map_err(|_| {
            error(
                "identity",
                "Set your name and email in Git settings (user.name and user.email).",
            )
        })?;
    }
    let published = match &r.head {
        Some(h) if r.amend => published(root, h).await?,
        _ => false,
    };
    let original = read_index(dir)?;
    let temporary = Temporary::new(dir)?;
    let index = temporary.0.join("commit");
    let future = temporary.0.join("future");
    indexed(
        root,
        &index,
        args(&["read-tree", r.head.as_deref().unwrap_or("--empty")]),
        &[],
    )
    .await?;
    if let Some(bytes) = &original {
        fs::write(&future, bytes).map_err(io_error)?
    } else {
        indexed(root, &future, args(&["read-tree", "--empty"]), &[]).await?;
    }
    let initial_tree = tree(root, &future).await?;
    crate::prepare::prepare(root, &index, &future, &status.files, &r.selections).await?;
    let candidate = tree(root, &index).await?;
    let next = tree(root, &future).await?;
    let diff = args(&[
        "diff",
        "--cached",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-relative",
        "--ignore-submodules=none",
        "--",
    ]);
    let patch = indexed(root, &index, diff, &[]).await?;
    if patch.is_empty() && !r.selections.is_empty() {
        return Err(error(
            "empty",
            "The selection does not change the commit tree.",
        ));
    }
    let files = indexed(
        root,
        &index,
        args(&[
            "diff",
            "--cached",
            "--name-only",
            "--no-renames",
            "--no-relative",
            "--ignore-submodules=none",
            "-z",
            "--",
        ]),
        &[],
    )
    .await?;
    // A directory/file replacement can remove entries outside the supplied
    // pathspec. Check both indexes, including entries absent from HEAD.
    let index_changes = run(
        root,
        args(&[
            "diff-tree",
            "-r",
            "--no-renames",
            "--name-only",
            "--no-relative",
            "--ignore-submodules=none",
            "-z",
            &initial_tree,
            &next,
            "--",
        ]),
    )
    .await?;
    let selected: std::collections::HashMap<_, _> = r
        .selections
        .iter()
        .map(|s| (s.file_id.as_str(), s.partial.is_none()))
        .collect();
    let mut mixed = Vec::new();
    let mut allowed = std::collections::HashSet::new();
    for file in &status.files {
        if let Some(whole) = selected.get(file.id.as_str()) {
            if *whole && file.xy != "??" && !file.xy.contains('.') {
                mixed.push(file.path.clone());
            }
            allowed.insert(file.raw.as_slice());
            if file.xy.starts_with('R') {
                if let Some(old) = &file.old {
                    allowed.insert(old.as_slice());
                }
            }
        }
    }
    let mut names = vec![];
    for (paths, preview) in [(&files, true), (&index_changes, false)] {
        for path in paths.split(|b| *b == 0).filter(|p| !p.is_empty()) {
            if !allowed.contains(path) {
                return Err(stale());
            }
            if preview {
                names.push(String::from_utf8_lossy(path).into_owned());
            }
        }
    }
    let before = original.as_deref().map(fingerprint);
    let token = fingerprint(
        format!(
            "{r:?}/{before:?}/{candidate}/{next}/{published}/{mixed:?}/{}",
            fingerprint(&patch)
        )
        .as_bytes(),
    );
    Ok(Plan {
        _temporary: temporary,
        index,
        original,
        future: fs::read(future).map_err(io_error)?,
        tree: candidate,
        preview: Preview {
            token,
            patch: String::from_utf8_lossy(&patch).into_owned(),
            files: names,
            mixed,
            published,
        },
    })
}

pub async fn preview(root: &Path, request: &Request) -> Result<Preview> {
    if cfg!(windows) {
        return Err(crate::platform::unsupported());
    }
    let dir = git_dir(root).await?;
    Ok(plan(root, &dir, request).await?.preview)
}

pub(crate) struct Lock {
    pub(crate) path: PathBuf,
    pub(crate) file: fs::File,
}
impl Lock {
    #[cfg(windows)]
    pub(crate) fn new(_: &Path) -> Result<Self> {
        Err(crate::platform::unsupported())
    }
    #[cfg(unix)]
    pub(crate) fn new(dir: &Path) -> Result<Self> {
        let path = dir.join("index.lock");
        let file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::AlreadyExists {
                    error(
                        "locked",
                        "The index is locked. Wait for the other Git operation to finish.",
                    )
                } else {
                    io_error(e)
                }
            })?;
        Ok(Self { path, file })
    }
    #[cfg(windows)]
    pub(crate) fn owned(&self) -> bool {
        false
    }
    #[cfg(unix)]
    pub(crate) fn owned(&self) -> bool {
        matches!((self.path.symlink_metadata(),self.file.metadata()),(Ok(a),Ok(b)) if a.dev()==b.dev() && a.ino()==b.ino())
    }
}
impl Drop for Lock {
    fn drop(&mut self) {
        if self.owned() {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[cfg(windows)]
fn save_pending(_: &Path, _: &Plan, _: &Request) -> Result<PathBuf> {
    Err(crate::platform::unsupported())
}
#[cfg(unix)]
fn save_pending(dir: &Path, p: &Plan, r: &Request) -> Result<PathBuf> {
    let pending = dir.join("versit-pending");
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&pending)
        .map_err(io_error)?;
    let write = |name: &str, data: &[u8]| -> std::io::Result<()> {
        let mut file = fs::File::create_new(pending.join(name))?;
        file.write_all(data)?;
        file.sync_all()
    };
    let save = || -> std::io::Result<()> {
        if let Some(bytes) = &p.original {
            write("original", bytes)?;
        }
        write("future", &p.future)?;
        write(
            "plan",
            format!(
                "HEAD {}\ntree {}\namend {}\n",
                r.head.as_deref().unwrap_or("unborn"),
                p.tree,
                r.amend
            )
            .as_bytes(),
        )?;
        fs::File::open(&pending)?.sync_all()?;
        fs::File::open(dir)?.sync_all()
    };
    if let Err(e) = save() {
        let _ = fs::remove_dir_all(&pending);
        return Err(io_error(e));
    }
    Ok(pending)
}

async fn revision(root: &Path, oid: &str) -> Result<(String, String)> {
    let data = run(
        root,
        args(&[
            "show",
            "--no-patch",
            "--no-show-signature",
            "--format=%T %P",
            oid,
            "--",
        ]),
    )
    .await?;
    let output = String::from_utf8_lossy(&data);
    let (tree, parents) = output
        .trim_end_matches('\n')
        .split_once(' ')
        .ok_or_else(stale)?;
    Ok((tree.to_owned(), parents.to_owned()))
}

pub async fn create(root: &Path, r: &Request, token: &str) -> Result<String> {
    if cfg!(windows) {
        return Err(crate::platform::unsupported());
    }
    let dir = git_dir(root).await?;
    check_operation(&dir)?;
    let mut lock = Lock::new(&dir)?;
    let p = plan(root, &dir, r).await?;
    if token != p.preview.token {
        return Err(stale());
    }
    let parents = if r.amend {
        revision(root, r.head.as_deref().ok_or_else(stale)?)
            .await?
            .1
    } else {
        r.head.clone().unwrap_or_default()
    };
    lock.file.write_all(&p.future).map_err(io_error)?;
    lock.file.sync_all().map_err(io_error)?;
    checked(root, &r.head, &r.branch).await?;
    check_operation(&dir)?;
    if !lock.owned() || read_index(&dir)? != p.original {
        return Err(stale());
    }
    let pending = save_pending(&dir, &p, r)?;
    let mut command = args(&["commit", "-F", "-"]);
    if r.amend {
        command.push("--amend".into());
    }
    let result = indexed(root, &p.index, command, r.message.as_bytes()).await;
    // From this point on the ref may have changed, even on a failed subprocess.
    let after = crate::status(root).await.map_err(|_| recovery())?;
    let detached = r.branch.starts_with("detached ") && after.branch.starts_with("detached ");
    if (!detached && after.branch != r.branch)
        || !lock.owned()
        || read_index(&dir).map_err(|_| recovery())? != p.original
    {
        return Err(recovery());
    }
    if let Err(e) = result {
        if after.head != r.head || e.code != "commitFailed" {
            return Err(recovery());
        }
        fs::remove_dir_all(pending).map_err(|_| recovery())?;
        return Err(e);
    }
    let oid = after.head.ok_or_else(recovery)?;
    if revision(root, &oid).await.map_err(|_| recovery())? != (p.tree, parents) {
        return Err(recovery());
    }
    if !r.selections.is_empty() {
        fs::rename(&lock.path, dir.join("index")).map_err(|_| recovery())?;
        fs::File::open(&dir)
            .and_then(|d| d.sync_all())
            .map_err(|_| recovery())?;
    }
    fs::remove_dir_all(pending).map_err(|_| recovery())?;
    Ok(oid)
}
