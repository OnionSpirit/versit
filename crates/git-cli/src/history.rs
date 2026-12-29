use crate::{
    GitError, Patch,
    repository::{args, run, validate},
};
use serde::{Deserialize, Serialize};
#[cfg(unix)]
use std::os::unix::ffi::OsStrExt;
use std::{ffi::OsString, path::Path};
fn err() -> GitError {
    GitError {
        code: "invalidHistoryQuery",
        message: "Invalid history query or revision.",
    }
}
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    pub ref_name: String,
    pub oid: String,
    pub kind: String,
    pub current: bool,
    pub upstream: Option<String>,
    pub worktree: Option<String>,
    pub read_only: bool,
    #[serde(skip)]
    raw_ref: Vec<u8>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LogQuery {
    pub branch: String,
    pub search: String,
    pub author: String,
    pub since: String,
    pub until: String,
    pub path: String,
    pub skip: usize,
    pub cursor: Option<String>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub oid: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub timestamp: i64,
    pub subject: String,
    pub refs: Vec<String>,
    pub matched_path: Option<String>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogPage {
    pub commits: Vec<Commit>,
    pub has_more: bool,
    pub cursor: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRange {
    pub ahead: u64,
    pub behind: u64,
    pub commits: Vec<Commit>,
    pub truncated: bool,
}

/// Compare two locally known tips. This never contacts the remote or authorizes a push.
pub async fn sync_range(
    root: &Path,
    local: &str,
    upstream: &str,
    incoming: bool,
) -> Result<SyncRange, GitError> {
    if !oid(local) || !oid(upstream) || local.len() != upstream.len() {
        return Err(err());
    }
    validate(root).await?;
    let counts = run(
        root,
        args(&[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{local}...{upstream}"),
            "--",
        ]),
    )
    .await?;
    let (ahead, behind) = std::str::from_utf8(&counts)
        .map_err(|_| err())?
        .trim()
        .split_once('\t')
        .ok_or_else(err)?;
    let ahead = ahead.parse().map_err(|_| err())?;
    let behind = behind.parse().map_err(|_| err())?;
    let (count, from, to) = if incoming {
        (behind, local, upstream)
    } else {
        (ahead, upstream, local)
    };
    let (commits, truncated) = if count == 0 {
        (vec![], false)
    } else {
        crate::sync::range_commits(root, &format!("{from}..{to}")).await?
    };
    Ok(SyncRange {
        ahead,
        behind,
        commits,
        truncated,
    })
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryFile {
    pub id: String,
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    #[serde(skip)]
    raw: Vec<u8>,
    #[serde(skip)]
    old_raw: Option<Vec<u8>>,
}
impl HistoryFile {
    /// Original Git path bytes, for operations on the current working copy.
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
#[derive(Debug, Serialize)]
pub struct Details {
    pub message: String,
    pub files: Vec<HistoryFile>,
}
fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}
fn oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub async fn branches(root: &Path) -> Result<Vec<Branch>, GitError> {
    branches_containing(root, None).await
}

pub async fn branches_containing(
    root: &Path,
    contains: Option<&str>,
) -> Result<Vec<Branch>, GitError> {
    validate(root).await?;
    let mut command = args(&[
        "for-each-ref",
        "--format=%(refname)%00%(objectname)%00%(HEAD)%00%(upstream)%00%(worktreepath)%00%(symref)%00",
    ]);
    if let Some(hash) = contains {
        if !oid(hash) {
            return Err(err());
        }
        command.push(format!("--contains={hash}").into());
    }
    command.extend(args(&["refs/heads", "refs/remotes", "refs/tags"]));
    let bytes = run(root, command).await?;
    let mut out = vec![];
    let mut fields = bytes.split(|b| *b == 0);
    while let Some(first) = fields.next() {
        let first = first.strip_prefix(b"\n").unwrap_or(first);
        if first.is_empty() {
            break;
        }
        let mut row = vec![first];
        for _ in 0..5 {
            row.push(fields.next().ok_or_else(err)?);
        }
        let fields = row;
        if contains.is_some() && !fields[5].is_empty() {
            continue;
        }
        // A colon is forbidden in a Git ref. Use it to distinguish opaque
        // byte names from every possible UTF-8 ref, including literal U+FFFD.
        let ref_name = |raw: &[u8]| match std::str::from_utf8(raw) {
            Ok(value) => value.to_owned(),
            Err(_) => format!("{}:{}", text(raw), hex(raw)),
        };
        let full = ref_name(fields[0]);
        let (kind, name) = if let Some(v) = full.strip_prefix("refs/heads/") {
            ("local", v)
        } else if let Some(v) = full.strip_prefix("refs/remotes/") {
            ("remote", v)
        } else {
            ("tag", full.strip_prefix("refs/tags/").unwrap_or(&full))
        };
        out.push(Branch {
            name: name.into(),
            ref_name: full.clone(),
            oid: text(fields[1]),
            kind: kind.into(),
            current: fields[2] == b"*",
            upstream: (!fields[3].is_empty()).then(|| ref_name(fields[3])),
            raw_ref: fields[0].to_vec(),
            read_only: full.contains(':') || !fields[5].is_empty() || name == "@",
            worktree: (!fields[4].is_empty()).then(|| text(fields[4])),
        });
    }
    Ok(out)
}
pub async fn log(root: &Path, q: LogQuery) -> Result<LogPage, GitError> {
    validate(root).await?;
    if q.skip > 1_000_000
        || [&q.search, &q.author, &q.path]
            .iter()
            .any(|s| s.len() > 4096 || s.contains('\0'))
    {
        return Err(err());
    }
    let refs = branches(root).await?;
    let mut a = args(&[
        "log",
        "--topo-order",
        "--no-show-signature",
        "--no-color",
        "--format=%x00%H%x00%P%x00%an%x00%ae%x00%at%x00%s%x00%D%x00",
        "-z",
        "--max-count=101",
    ]);
    a.push(format!("--skip={}", q.skip).into());
    let head = text(&run(root, args(&["rev-parse", "--revs-only", "HEAD"])).await?)
        .trim()
        .to_owned();
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut stamp = DefaultHasher::new();
    head.hash(&mut stamp);
    for branch in &refs {
        (&branch.ref_name, &branch.oid).hash(&mut stamp);
    }
    let cursor = format!("{:x}", stamp.finish());
    if q.skip > 0 && q.cursor.as_deref() != Some(&cursor) {
        return Err(GitError {
            code: "staleLog",
            message: "Git refs changed. Refresh history before loading the next page.",
        });
    }
    let mut revisions: Vec<OsString> = vec![];
    if q.branch.is_empty() {
        if refs.is_empty() && head.is_empty() {
            return Ok(LogPage {
                commits: vec![],
                has_more: false,
                cursor,
            });
        }
        // Walk exactly the tips used to compute this page's cursor.
        revisions.extend(refs.iter().map(|r| OsString::from(&r.oid)));
        if !head.is_empty() {
            revisions.push(head.into());
        }
    } else {
        let branch = refs
            .iter()
            .find(|r| r.ref_name == q.branch)
            .ok_or_else(err)?;
        revisions.push(branch.oid.clone().into())
    }
    if !q.search.is_empty() {
        // A hexadecimal prefix searches commit IDs. Other text uses Git's literal message matcher.
        if q.search.len() >= 7 && q.search.bytes().all(|b| b.is_ascii_hexdigit()) {
            let resolved = run(
                root,
                args(&[
                    "rev-parse",
                    "--verify",
                    "--end-of-options",
                    &format!("{}^{{commit}}", q.search),
                ]),
            )
            .await?;
            let resolved_oid = text(&resolved).trim().to_owned();
            if !oid(&resolved_oid) {
                return Err(err());
            }
            if !q.branch.is_empty() {
                let raw = &refs
                    .iter()
                    .find(|r| r.ref_name == q.branch)
                    .ok_or_else(err)?
                    .raw_ref;
                let mut filter = args(&[
                    "for-each-ref",
                    "--format=%(refname)",
                    "--contains",
                    &resolved_oid,
                ]);
                filter.push(crate::platform::owned_path_bytes(raw.clone())?);
                let matching = run(root, filter).await?;
                if !matching.split(|b| *b == b'\n').any(|name| name == raw) {
                    return Ok(LogPage {
                        commits: vec![],
                        has_more: false,
                        cursor,
                    });
                }
            }
            revisions.clear();
            revisions.push(text(&resolved).trim().into());
            a.push("--no-walk".into());
        } else {
            a.push("--fixed-strings".into());
            a.push("--regexp-ignore-case".into());
            a.push(format!("--grep={}", q.search).into());
        }
    }
    if !q.author.is_empty() {
        a.push("--fixed-strings".into());
        a.push(format!("--author={}", q.author).into());
    }
    for (value, flag) in [(&q.since, "--since"), (&q.until, "--until")] {
        if !value.is_empty() {
            if value.len() != 10
                || !value.bytes().enumerate().all(|(i, b)| {
                    if i == 4 || i == 7 {
                        b == b'-'
                    } else {
                        b.is_ascii_digit()
                    }
                })
            {
                return Err(err());
            }
            a.push(
                format!(
                    "{flag}={value} {}",
                    if flag == "--until" {
                        "23:59:59"
                    } else {
                        "00:00:00"
                    }
                )
                .into(),
            );
        }
    }
    if !q.path.is_empty() {
        a.extend(args(&["--follow", "--name-only"]))
    }
    let file_history = !q.path.is_empty();
    a.extend(revisions);
    a.push("--".into());
    if !q.path.is_empty() {
        a.push(q.path.into())
    }
    let bytes = run(root, a).await?;
    let fields: Vec<_> = bytes.split(|b| *b == 0).collect();
    let mut commits = vec![];
    let mut pos = 0;
    while pos < fields.len() {
        while pos < fields.len() && fields[pos].is_empty() {
            pos += 1
        }
        if pos == fields.len() {
            break;
        }
        if pos + 7 > fields.len() {
            return Err(err());
        }
        let f = &fields[pos..pos + 7];
        pos += 7;
        let hash = text(f[0]);
        if !oid(&hash) {
            return Err(err());
        }
        // With --name-only -z the first name after a format record is prefixed by LF.
        let mut matched_path = None;
        if file_history {
            if fields.get(pos) == Some(&&b""[..]) {
                pos += 1;
            }
            if let Some(path) = fields.get(pos).and_then(|v| v.strip_prefix(b"\n")) {
                matched_path = Some(text(path));
                // A directory filter can match several paths in the same commit.
                while pos < fields.len() && !fields[pos].is_empty() {
                    pos += 1;
                }
            }
        }
        commits.push(Commit {
            matched_path,
            oid: hash,
            parents: text(f[1]).split_whitespace().map(str::to_owned).collect(),
            author: text(f[2]),
            email: text(f[3]),
            timestamp: text(f[4]).parse().map_err(|_| err())?,
            subject: text(f[5]),
            refs: text(f[6])
                .split(", ")
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect(),
        });
    }
    let has_more = commits.len() > 100;
    commits.truncate(100);
    Ok(LogPage {
        commits,
        has_more,
        cursor,
    })
}
async fn base(root: &Path, hash: &str, parent: Option<&str>) -> Result<Option<String>, GitError> {
    if !oid(hash) {
        return Err(err());
    }
    let bytes = run(
        root,
        args(&[
            "show",
            "--no-patch",
            "--format=%P",
            "--no-show-signature",
            hash,
            "--",
        ]),
    )
    .await?;
    let parents: Vec<_> = text(&bytes).split_whitespace().map(str::to_owned).collect();
    match parent {
        Some(p) if parents.iter().any(|v| v == p) => Ok(Some(p.into())),
        // An explicitly pinned comparison revision may be outside the parent list.
        Some(p) if oid(p) => {
            if run(root, args(&["cat-file", "-t", p])).await? == b"commit\n" {
                Ok(Some(p.into()))
            } else {
                Err(err())
            }
        }
        Some(_) => Err(err()),
        None => Ok(parents.first().cloned()),
    }
}
pub(crate) async fn changed(
    root: &Path,
    hash: &str,
    parent: Option<&str>,
) -> Result<Vec<HistoryFile>, GitError> {
    let parent = base(root, hash, parent).await?;
    let mut a = args(&[
        "diff-tree",
        "--no-commit-id",
        "--name-status",
        "-r",
        "-z",
        "--find-renames",
        "--root",
    ]);
    if let Some(p) = parent {
        a.push(p.into())
    }
    a.push(hash.into());
    a.push("--".into());
    let bytes = run(root, a).await?;
    let mut records = bytes.split(|b| *b == 0);
    let mut out = vec![];
    while let Some(status) = records.next() {
        if status.is_empty() {
            continue;
        }
        let first = records.next().ok_or_else(err)?;
        let rename = matches!(status.first(), Some(b'R' | b'C'));
        let raw = if rename {
            records.next().ok_or_else(err)?
        } else {
            first
        };
        out.push(HistoryFile {
            id: hex(raw),
            path: text(raw),
            old_path: rename.then(|| text(first)),
            status: text(status),
            raw: raw.to_vec(),
            old_raw: rename.then(|| first.to_vec()),
        });
    }
    Ok(out)
}
pub async fn commit_details(
    root: &Path,
    hash: String,
    parent: Option<String>,
) -> Result<Details, GitError> {
    validate(root).await?;
    let files = changed(root, &hash, parent.as_deref()).await?;
    let bytes = run(
        root,
        args(&[
            "show",
            "--no-patch",
            "--format=%B",
            "--no-show-signature",
            &hash,
            "--",
        ]),
    )
    .await?;
    Ok(Details {
        message: text(&bytes),
        files,
    })
}
pub async fn commit_diff(
    root: &Path,
    hash: String,
    parent: Option<String>,
    file_id: String,
) -> Result<Patch, GitError> {
    commit_diff_with_context(root, hash, parent, file_id, false).await
}
pub async fn commit_diff_with_context(
    root: &Path,
    hash: String,
    parent: Option<String>,
    file_id: String,
    full: bool,
) -> Result<Patch, GitError> {
    validate(root).await?;
    let files = changed(root, &hash, parent.as_deref()).await?;
    let file = files.iter().find(|f| f.id == file_id).ok_or_else(err)?;
    let parent = base(root, &hash, parent.as_deref()).await?;
    let mut a = args(&[
        "diff-tree",
        "-p",
        "--no-commit-id",
        "-r",
        "--root",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-relative",
        "--find-renames",
    ]);
    if full {
        a.push("--unified=2147483647".into());
    }
    if let Some(p) = parent {
        a.push(p.into())
    }
    a.push(hash.into());
    a.push("--".into());
    a.push(crate::platform::owned_path_bytes(file.raw.clone())?);
    if let Some(old) = &file.old_raw {
        a.push(crate::platform::owned_path_bytes(old.clone())?)
    }
    match run(root, a).await {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(patch) => Ok(Patch {
                patch,
                message: None,
            }),
            Err(_) => Ok(Patch {
                patch: String::new(),
                message: Some("Text is not UTF-8. Preview unavailable.".into()),
            }),
        },
        Err(e) if e.code == "outputTooLarge" => Ok(Patch {
            patch: String::new(),
            message: Some("Diff exceeds the 2 MiB limit.".into()),
        }),
        Err(e) => Err(e),
    }
}

/// Only materialize a blob chosen from the verified comparison, never a path supplied by JS.
pub async fn file_version(
    root: &Path,
    hash: String,
    parent: Option<String>,
    file_id: String,
) -> Result<String, GitError> {
    validate(root).await?;
    let files = changed(root, &hash, parent.as_deref()).await?;
    let file = files.iter().find(|f| f.id == file_id).ok_or_else(err)?;
    let revision = if file.status == "D" {
        base(root, &hash, parent.as_deref())
            .await?
            .ok_or_else(err)?
    } else {
        hash
    };
    let mut object = revision.into_bytes();
    object.push(b':');
    object.extend_from_slice(&file.raw);
    let mut a = args(&["cat-file", "blob"]);
    a.push(crate::platform::owned_path_bytes(object)?);
    let bytes = run(root, a).await?;
    if bytes.contains(&0) {
        return Err(GitError {
            code: "binary",
            message: "Binary file. Text preview unavailable.",
        });
    }
    String::from_utf8(bytes).map_err(|_| GitError {
        code: "encoding",
        message: "File encoding is not UTF-8.",
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        process::Command,
        sync::atomic::{AtomicU64, Ordering},
    };
    static NEXT: AtomicU64 = AtomicU64::new(1);
    struct Repo(std::path::PathBuf);
    impl Repo {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!(
                "versit-history-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir(&p).unwrap();
            let r = Self(p);
            r.git(&["init", "-q", "-b", "main"]);
            r
        }
        fn git(&self, a: &[&str]) -> String {
            let o = Command::new("git")
                .args(a)
                .current_dir(&self.0)
                .env("HOME", &self.0)
                .env("XDG_CONFIG_HOME", &self.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_AUTHOR_NAME", "Test")
                .env("GIT_AUTHOR_EMAIL", "test@example.invalid")
                .env("GIT_COMMITTER_NAME", "Test")
                .env("GIT_COMMITTER_EMAIL", "test@example.invalid")
                .output()
                .unwrap();
            assert!(o.status.success(), "{}", text(&o.stderr));
            text(&o.stdout).trim().into()
        }
        fn write(&self, path: &str, data: &str) {
            std::fs::write(self.0.join(path), data).unwrap();
        }
        fn commit(&self, msg: &str) -> String {
            self.git(&["add", "."]);
            self.git(&["commit", "-qm", msg]);
            self.git(&["rev-parse", "HEAD"])
        }
    }
    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    #[tokio::test]
    async fn sync_range_reads_each_side_without_changing_the_checkout() {
        let r = Repo::new();
        r.write("note", "base");
        r.commit("base");
        r.git(&["switch", "-qc", "peer"]);
        r.write("note", "remote");
        let upstream = r.commit("incoming");
        r.git(&["switch", "-q", "main"]);
        r.write("note", "local");
        let local = r.commit("outgoing");
        r.write("note", "staged");
        r.git(&["add", "note"]);
        r.write("note", "unstaged");
        let index = std::fs::read(r.0.join(".git/index")).unwrap();
        for incoming in [true, false] {
            let range = sync_range(&r.0, &local, &upstream, incoming).await.unwrap();
            assert_eq!((range.ahead, range.behind), (1, 1));
            assert!(!range.truncated);
            assert_eq!(range.commits.len(), 1);
            assert_eq!(
                range.commits[0].oid,
                if incoming { &upstream } else { &local }.as_str()
            );
        }
        let same = sync_range(&r.0, &local, &local, true).await.unwrap();
        assert!(same.commits.is_empty());
        assert_eq!((same.ahead, same.behind), (0, 0));
        assert!(sync_range(&r.0, "--all", &local, false).await.is_err());
        assert!(sync_range(&r.0, &local, "HEAD", true).await.is_err());
        assert_eq!(r.git(&["rev-parse", "HEAD"]), local);
        assert_eq!(std::fs::read(r.0.join(".git/index")).unwrap(), index);
        assert_eq!(std::fs::read(r.0.join("note")).unwrap(), b"unstaged");
    }

    #[tokio::test]
    async fn history_root_merge_filters_and_selected_diff() {
        let r = Repo::new();
        assert!(
            log(&r.0, LogQuery::default())
                .await
                .unwrap()
                .commits
                .is_empty()
        );
        r.write("first", "one\n");
        let initial = r.commit("initial");
        r.git(&["checkout", "-qb", "side"]);
        r.write("side", "branch\n");
        let side = r.commit("side work");
        r.git(&["checkout", "-q", "main"]);
        r.write("main", "main\n");
        let main = r.commit("main work");
        r.git(&["merge", "--no-ff", "-qm", "merge work", "side"]);
        let head = r.git(&["rev-parse", "HEAD"]);
        r.git(&["tag", "-a", "release", "-m", "Published"]);
        r.git(&["update-ref", "refs/remotes/origin/main", &head]);
        let containing = branches_containing(&r.0, Some(&main)).await.unwrap();
        assert_eq!(
            containing
                .iter()
                .map(|b| b.name.as_str())
                .collect::<Vec<_>>(),
            ["main", "origin/main", "release"]
        );
        assert!(branches_containing(&r.0, Some("--help")).await.is_err());
        let page = log(&r.0, LogQuery::default()).await.unwrap();
        assert_eq!(page.commits.len(), 4);
        assert_eq!(page.commits[0].parents, vec![main.clone(), side.clone()]);
        assert!(
            branches(&r.0)
                .await
                .unwrap()
                .iter()
                .any(|b| b.current && b.name == "main")
        );
        let details = commit_details(&r.0, initial.clone(), None).await.unwrap();
        assert_eq!(details.files[0].path, "first");
        assert_eq!(
            file_version(&r.0, initial.clone(), None, details.files[0].id.clone())
                .await
                .unwrap(),
            "one\n"
        );
        let comparison = commit_details(&r.0, head.clone(), Some(initial.clone()))
            .await
            .unwrap();
        assert_eq!(comparison.files.len(), 2);
        let patch = commit_diff(&r.0, initial, None, details.files[0].id.clone())
            .await
            .unwrap();
        assert!(patch.patch.contains("+one"));
        let details = commit_details(&r.0, head.clone(), Some(side.clone()))
            .await
            .unwrap();
        assert_eq!(details.files[0].path, "main");
        assert!(
            commit_details(&r.0, head, Some("0".repeat(40)))
                .await
                .is_err()
        );
        let q = LogQuery {
            search: "side work".into(),
            ..Default::default()
        };
        assert_eq!(log(&r.0, q).await.unwrap().commits.len(), 1);
        let q = LogQuery {
            branch: "refs/heads/side".into(),
            ..Default::default()
        };
        assert_eq!(log(&r.0, q).await.unwrap().commits.len(), 2);
        let q = LogQuery {
            search: side[..9].into(),
            ..Default::default()
        };
        assert_eq!(log(&r.0, q).await.unwrap().commits[0].oid, side);
        assert!(
            log(
                &r.0,
                LogQuery {
                    branch: "--all".into(),
                    ..Default::default()
                }
            )
            .await
            .is_err()
        );
    }
    #[tokio::test]
    async fn historical_editor_path_keeps_non_utf8_bytes() {
        let r = Repo::new();
        let raw = b"file-\xff";
        let path = Path::new(std::ffi::OsStr::from_bytes(raw));
        std::fs::write(r.0.join(path), b"content").unwrap();
        let head = r.commit("base");
        let details = commit_details(&r.0, head, None).await.unwrap();
        assert_eq!(details.files[0].relative_path().as_os_str().as_bytes(), raw);
        assert_ne!(details.files[0].path.as_bytes(), raw);
    }
    #[tokio::test]
    async fn full_commit_diff_keeps_unchanged_lines() {
        let r = Repo::new();
        let text = (0..20).map(|i| format!("line {i}\n")).collect::<String>();
        r.write("file", &text);
        let initial = r.commit("base");
        r.write("file", &text.replace("line 10\n", "changed line\n"));
        let head = r.commit("change");
        let details = commit_details(&r.0, head.clone(), Some(initial.clone()))
            .await
            .unwrap();
        let id = details.files[0].id.clone();
        let short = commit_diff(&r.0, head.clone(), Some(initial.clone()), id.clone())
            .await
            .unwrap();
        let full = commit_diff_with_context(&r.0, head, Some(initial), id, true)
            .await
            .unwrap();
        assert!(!short.patch.contains("line 0\n"));
        assert!(
            full.patch.contains(" line 0\n")
                && full.patch.contains(" line 19\n")
                && full.patch.contains("+changed line\n")
                && full.patch.contains("-line 10\n")
        );
    }
    #[tokio::test]
    async fn rename_file_history_and_pagination() {
        let r = Repo::new();
        r.write("before", "value\n");
        r.commit("initial");
        r.git(&["mv", "before", "after"]);
        let renamed = r.commit("rename");
        let q = LogQuery {
            path: "after".into(),
            ..Default::default()
        };
        assert_eq!(log(&r.0, q).await.unwrap().commits.len(), 2);
        let page = log(
            &r.0,
            LogQuery {
                path: "after".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(page.commits[1].matched_path.as_deref(), Some("before"));
        let d = commit_details(&r.0, renamed.clone(), None).await.unwrap();
        assert_eq!(d.files[0].old_path.as_deref(), Some("before"));
        assert!(
            commit_diff(&r.0, renamed, None, d.files[0].id.clone())
                .await
                .unwrap()
                .patch
                .contains("rename to after")
        );
        for i in 0..103 {
            r.git(&["commit", "--allow-empty", "-qm", &format!("empty {i}")]);
        }
        let page = log(&r.0, LogQuery::default()).await.unwrap();
        assert_eq!(page.commits.len(), 100);
        assert!(page.has_more);
        let page2 = log(
            &r.0,
            LogQuery {
                skip: 100,
                cursor: Some(page.cursor.clone()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(page2.commits.len(), 5);
        assert!(!page2.has_more);
        assert_ne!(page.commits[99].oid, page2.commits[0].oid);
        r.git(&["commit", "--allow-empty", "-qm", "external"]);
        assert_eq!(
            log(
                &r.0,
                LogQuery {
                    skip: 100,
                    cursor: Some(page.cursor),
                    ..Default::default()
                }
            )
            .await
            .unwrap_err()
            .code,
            "staleLog"
        );
    }
    #[tokio::test]
    async fn detached_without_refs_and_literal_paths() {
        let r = Repo::new();
        r.write(":(glob)*", "literal\n");
        let hash = r.commit("base");
        r.git(&["checkout", "--detach", "-q"]);
        r.git(&["branch", "-D", "main"]);
        let page = log(&r.0, LogQuery::default()).await.unwrap();
        assert_eq!(page.commits[0].oid, hash);
        let q = LogQuery {
            path: ":(glob)*".into(),
            author: "Test".into(),
            since: "2000-01-01".into(),
            until: "2099-12-31".into(),
            ..Default::default()
        };
        assert_eq!(log(&r.0, q).await.unwrap().commits.len(), 1);
        assert!(
            log(
                &r.0,
                LogQuery {
                    since: "--all".into(),
                    ..Default::default()
                }
            )
            .await
            .is_err()
        );
    }
}
