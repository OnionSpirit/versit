//! Bounded text patches applied to the working tree without staging changes.
use crate::{
    GitError, commit,
    repository::{args, command, run},
};
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    path::{Component, Path},
    process::Stdio,
    time::Duration,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
type Result<T> = std::result::Result<T, GitError>;
pub const MAX_PATCH_BYTES: usize = 2 * 1024 * 1024;
fn error(code: &'static str, message: &'static str) -> GitError {
    GitError { code, message }
}
fn invalid() -> GitError {
    error(
        "invalidPatch",
        "Use a UTF-8 text patch for regular files within this repository. Binary patches, links and nested repositories are unavailable.",
    )
}
fn stale() -> GitError {
    error(
        "stalePatch",
        "The patch or repository changed. Preview the patch again before applying it.",
    )
}
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    WorkingTree,
    Staged,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub paths: Vec<String>,
    pub additions: u64,
    pub deletions: u64,
    pub token: String,
}

async fn apply_git(root: &Path, patch: &str, values: &[&str], writing: bool) -> Result<Vec<u8>> {
    let mut child = command(root)
        .args(values)
        .stdin(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| error("patchFailed", "Could not start Git for this patch."))?;
    let mut input = child.stdin.take().unwrap();
    let mut stdout = child
        .stdout
        .take()
        .unwrap()
        .take(MAX_PATCH_BYTES as u64 + 1);
    let mut stderr = child.stderr.take().unwrap().take(65537);
    let mut out = Vec::new();
    let mut err = Vec::new();
    let action = async {
        tokio::try_join!(
            async {
                let result = input.write_all(patch.as_bytes()).await;
                drop(input);
                result
            },
            stdout.read_to_end(&mut out),
            stderr.read_to_end(&mut err)
        )
        .map_err(|_| error("patchFailed", "Could not exchange patch data with Git."))?;
        if out.len() > MAX_PATCH_BYTES || err.len() > 65536 {
            return Err(invalid());
        }
        let status = child
            .wait()
            .await
            .map_err(|_| error("patchFailed", "Could not wait for Git to finish."))?;
        if !status.success() {
            return Err(error(
                "patchRejected",
                "The patch does not apply to the current working tree. Review its paths and context.",
            ));
        }
        Ok(out)
    };
    match tokio::time::timeout(Duration::from_secs(30), action).await {
        Ok(Ok(out)) => Ok(out),
        failure => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            if writing {
                return Err(error(
                    "outcomeUnknown",
                    "Git did not confirm the patch result. Refresh and check the working files before retrying.",
                ));
            }
            match failure {
                Ok(Err(err)) => Err(err),
                _ => Err(error("patchTimeout", "Patch preview timed out.")),
            }
        }
    }
}
fn validate_text(patch: &str) -> Result<()> {
    if patch.is_empty() || patch.len() > MAX_PATCH_BYTES || patch.contains('\0') {
        return Err(invalid());
    }
    for line in patch.lines() {
        if line == "GIT binary patch"
            || line.starts_with("Binary files ")
            || line.starts_with("rename from ")
            || line.starts_with("rename to ")
            || line.starts_with("copy from ")
            || line.starts_with("copy to ")
        {
            return Err(invalid());
        }
        for prefix in [
            "old mode ",
            "new mode ",
            "new file mode ",
            "deleted file mode ",
            "index ",
        ] {
            if let Some(value) = line.strip_prefix(prefix) {
                let mode = if prefix == "index " {
                    value.split_whitespace().nth(1)
                } else {
                    Some(value)
                };
                if mode.is_some_and(|mode| !matches!(mode, "100644" | "100755")) {
                    return Err(invalid());
                }
            }
        }
    }
    Ok(())
}
fn safe_relative(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['\\', ':'])
        && Path::new(path).components().all(|part| {
            let Component::Normal(value) = part else {
                return false;
            };
            let value = value.to_string_lossy();
            let name = value.trim_end_matches(['.', ' ']);
            !name.eq_ignore_ascii_case(".git")
                && !name.eq_ignore_ascii_case(".gitmodules")
                && !name.eq_ignore_ascii_case("git~1")
        })
}
async fn inspect(root: &Path, patch: &str, reverse: bool) -> Result<Preview> {
    validate_text(patch)?;
    let mut values = vec!["apply", "--numstat", "-z"];
    if reverse {
        values.push("--reverse");
    }
    let stats = apply_git(root, patch, &values, false).await?;
    let mut paths = Vec::new();
    let mut additions = 0;
    let mut deletions = 0;
    for record in stats.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let record = std::str::from_utf8(record).map_err(|_| invalid())?;
        let mut fields = record.splitn(3, '\t');
        additions += fields
            .next()
            .ok_or_else(invalid)?
            .parse::<u64>()
            .map_err(|_| invalid())?;
        deletions += fields
            .next()
            .ok_or_else(invalid)?
            .parse::<u64>()
            .map_err(|_| invalid())?;
        let path = fields.next().ok_or_else(invalid)?;
        if !safe_relative(path) || paths.len() == 256 {
            return Err(invalid());
        }
        paths.push(path.to_owned());
    }
    if paths.is_empty() {
        return Err(invalid());
    }
    Ok(Preview {
        paths,
        additions,
        deletions,
        token: String::new(),
    })
}
fn checked_read(root: &Path, relative: &str) -> Result<Vec<u8>> {
    let mut path = root.to_path_buf();
    let components: Vec<_> = Path::new(relative).components().collect();
    for (index, component) in components.iter().enumerate() {
        path.push(component.as_os_str());
        let metadata = match std::fs::symlink_metadata(&path) {
            Ok(value) => value,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err(invalid()),
        };
        if metadata.file_type().is_symlink() {
            return Err(invalid());
        }
        if index + 1 < components.len() {
            if !metadata.is_dir()
                || path.join(".git").try_exists().map_err(|_| invalid())?
                || (path.join("HEAD").try_exists().map_err(|_| invalid())?
                    && path.join("objects").try_exists().map_err(|_| invalid())?)
            {
                return Err(invalid());
            }
        } else {
            if !metadata.is_file() || metadata.len() > MAX_PATCH_BYTES as u64 {
                return Err(invalid());
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if metadata.nlink() != 1 {
                    return Err(invalid());
                }
            }
            let mut options = std::fs::OpenOptions::new();
            options.read(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
            }
            let file = options.open(&path).map_err(|_| invalid())?;
            if !file.metadata().map_err(|_| invalid())?.is_file() {
                return Err(invalid());
            }
            let mut bytes = Vec::new();
            file.take(MAX_PATCH_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| invalid())?;
            if bytes.len() > MAX_PATCH_BYTES {
                return Err(invalid());
            }
            // Include the mode so a concurrent permission change invalidates review.
            return Ok([format!("{:?}", metadata.permissions()).into_bytes(), bytes].concat());
        }
    }
    Err(invalid())
}
async fn token(root: &Path, patch: &str, reverse: bool, paths: &[String]) -> Result<String> {
    let dir = commit::git_dir(root).await?;
    commit::check_operation(&dir)?;
    let status = crate::status(root).await?;
    if status
        .files
        .iter()
        .any(|f| f.xy.contains('U') || matches!(f.xy.as_str(), "AA" | "DD"))
    {
        return Err(invalid());
    }
    let mut data = format!(
        "{:?}/{reverse}/{}",
        status,
        commit::fingerprint(patch.as_bytes())
    )
    .into_bytes();
    let index = read_index(&dir.join("index"))?;
    data.extend_from_slice(commit::fingerprint(&index).as_bytes());
    for path in paths {
        data.extend_from_slice(path.as_bytes());
        data.extend_from_slice(commit::fingerprint(&checked_read(root, path)?).as_bytes());
        let flags = run(
            root,
            [args(&["ls-files", "-v", "-z", "--"]), args(&[path])].concat(),
        )
        .await?;
        if flags
            .split(|b| *b == 0)
            .any(|line| !line.is_empty() && line[0] != b'H')
        {
            return Err(invalid());
        }
    }
    Ok(commit::fingerprint(&data))
}
fn read_index(path: &Path) -> Result<Vec<u8>> {
    let metadata = match std::fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(stale()),
    };
    if !metadata.is_file() || metadata.len() > 64 * 1024 * 1024 {
        return Err(invalid());
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path).map_err(|_| stale())?;
    if !file.metadata().map_err(|_| stale())?.is_file() {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    file.take(64 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| stale())?;
    if bytes.len() > 64 * 1024 * 1024 {
        return Err(invalid());
    }
    Ok(bytes)
}
pub async fn create(root: &Path, source: Source) -> Result<String> {
    let dir = commit::git_dir(root).await?;
    commit::check_operation(&dir)?;
    let mut values = args(&[
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-renames",
        "--full-index",
    ]);
    if matches!(source, Source::Staged) {
        values.push("--cached".into());
    }
    // HEAD makes WorkingTree include staged and unstaged tracked edits together.
    if crate::status(root).await?.head.is_some() {
        values.push("HEAD".into());
    } else if matches!(source, Source::WorkingTree) {
        return Err(error(
            "unbornPatch",
            "Create the first commit or choose Staged changes to capture an initial patch.",
        ));
    }
    values.push("--".into());
    let patch = String::from_utf8(run(root, values).await?).map_err(|_| invalid())?;
    inspect(root, &patch, false).await?;
    Ok(patch)
}
pub async fn preview(root: &Path, patch: &str, reverse: bool) -> Result<Preview> {
    let mut result = inspect(root, patch, reverse).await?;
    result.token = token(root, patch, reverse, &result.paths).await?;
    let mut values = vec!["apply", "--check", "--whitespace=nowarn"];
    if reverse {
        values.push("--reverse");
    }
    apply_git(root, patch, &values, false).await?;
    if token(root, patch, reverse, &result.paths).await? != result.token {
        return Err(stale());
    }
    Ok(result)
}
pub async fn apply(
    root: &Path,
    patch: &str,
    reverse: bool,
    expected: &str,
    confirmed: bool,
) -> Result<()> {
    if !confirmed {
        return Err(error(
            "confirmationRequired",
            "Review and confirm this patch before applying it.",
        ));
    }
    let before = preview(root, patch, reverse).await?;
    if before.token != expected {
        return Err(stale());
    }
    let mut values = vec!["apply", "--whitespace=nowarn"];
    if reverse {
        values.push("--reverse");
    }
    apply_git(root, patch, &values, true).await?;
    Ok(())
}
#[cfg(test)]
mod tests;
