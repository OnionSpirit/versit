use crate::GitError;
#[cfg(unix)]
use crate::repository::command;
use std::{
    ffi::OsString,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
#[cfg(unix)]
use std::{process::Stdio, time::Duration};
#[cfg(unix)]
use tokio::io::AsyncReadExt;
type Result<T> = std::result::Result<T, GitError>;
#[derive(Clone)]
pub struct Control {
    cancelled: Arc<AtomicBool>,
    #[cfg(unix)]
    progress: Arc<dyn Fn(u8) + Send + Sync>,
}
impl Default for Control {
    fn default() -> Self {
        Self::new(|_| {})
    }
}
impl Control {
    pub fn new(progress: impl Fn(u8) + Send + Sync + 'static) -> Self {
        #[cfg(windows)]
        let _ = progress;
        Self {
            cancelled: Arc::new(AtomicBool::new(false)),
            #[cfg(unix)]
            progress: Arc::new(progress),
        }
    }
    pub fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }
}
#[derive(Debug)]
pub struct Output {
    pub success: bool,
    pub stdout: Vec<u8>,
    pub denied: bool,
}
fn error(code: &'static str) -> GitError {
    GitError {
        code,
        message: match code {
            "transportCancelled" => {
                "Operation cancelled. Check the remote branch before retrying a push."
            }
            "transportTimeout" => {
                "The server timed out. Check the remote branch before retrying a push."
            }
            "transportOutput" => "Git response exceeds the limit. Check the state before retrying.",
            "transportDenied" => {
                "Access denied. Check the SSH agent, host key and credential helper using system Git."
            }
            "invalidUrl" => {
                "Use SSH, HTTPS without embedded credentials, or an absolute local path. Check the address."
            }
            "destination" => {
                "Select an accessible regular directory. It must be empty for cloning."
            }
            _ => {
                "Git did not complete the network operation. Check access, the SSH agent and credential helper using Git."
            }
        },
    }
}
pub fn validate_url(url: &str) -> Result<()> {
    if url.is_empty()
        || url.len() > 4096
        || url.chars().any(|c| c.is_control())
        || url.starts_with('-')
        || url.contains(['?', '#', '\\'])
        || url.contains("::")
    {
        return Err(error("invalidUrl"));
    }
    if url.starts_with('/') {
        return Ok(());
    }
    let (authority, path, ssh) = if let Some(rest) = url.strip_prefix("https://") {
        let (a, p) = rest.split_once('/').ok_or_else(|| error("invalidUrl"))?;
        (a, p, false)
    } else if let Some(rest) = url.strip_prefix("ssh://") {
        let (a, p) = rest.split_once('/').ok_or_else(|| error("invalidUrl"))?;
        (a, p, true)
    } else {
        let (a, p) = url.split_once(':').ok_or_else(|| error("invalidUrl"))?;
        if a.contains('/') || !a.contains('@') {
            return Err(error("invalidUrl"));
        }
        (a, p, true)
    };
    if authority.is_empty()
        || path.is_empty()
        || authority.contains(char::is_whitespace)
        || authority.starts_with('-')
    {
        return Err(error("invalidUrl"));
    }
    let host = if let Some((user, host)) = authority.split_once('@') {
        if !ssh
            || user.is_empty()
            || user.starts_with('-')
            || !user
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return Err(error("invalidUrl"));
        }
        host
    } else {
        authority
    };
    if host.is_empty()
        || host.starts_with('-')
        || !host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".:-[]".contains(&b))
    {
        return Err(error("invalidUrl"));
    }
    Ok(())
}
#[cfg(unix)]
fn denied_line(line: &[u8]) -> bool {
    let lower = String::from_utf8_lossy(line).to_ascii_lowercase();
    [
        "permission denied",
        "authentication failed",
        "could not read username",
        "host key verification failed",
        "repository not found",
        "access denied",
    ]
    .iter()
    .any(|s| lower.contains(s))
}
#[cfg(unix)]
fn percent(line: &[u8]) -> Option<u8> {
    let at = line.iter().position(|b| *b == b'%')?;
    let start = line[..at]
        .iter()
        .rposition(|b| !b.is_ascii_digit())
        .map_or(0, |i| i + 1);
    if at - start > 3 {
        return None;
    }
    std::str::from_utf8(&line[start..at])
        .ok()?
        .parse::<u8>()
        .ok()
        .filter(|v| *v <= 100)
}
#[cfg(unix)]
async fn execute_with_timeout(
    root: &Path,
    args: Vec<OsString>,
    control: &Control,
    timeout: Duration,
) -> Result<Output> {
    if control.cancelled.load(Ordering::Relaxed) {
        return Err(error("transportCancelled"));
    }
    let mut process = command(root);
    process
        .args([
            "-c",
            "protocol.allow=never",
            "-c",
            "protocol.ssh.allow=always",
            "-c",
            "protocol.https.allow=always",
            "-c",
            "protocol.file.allow=always",
            "-c",
            "http.sslVerify=true",
            "-c",
            "credential.interactive=false",
        ])
        .args(args)
        .env("GIT_CEILING_DIRECTORIES", root.parent().unwrap_or(root))
        .env("GIT_ALLOW_PROTOCOL", "ssh:https:file")
        .env(
            "GIT_SSH_COMMAND",
            "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes",
        )
        .env("GIT_SSH_VARIANT", "ssh")
        .env("GIT_ASKPASS", "/bin/false")
        .env("SSH_ASKPASS", "/bin/false")
        .env("SSH_ASKPASS_REQUIRE", "never")
        .stderr(Stdio::piped());
    process.process_group(0);
    let mut child = process.spawn().map_err(|_| error("transportFailed"))?;
    let pid = child.id().ok_or_else(|| error("transportFailed"))?;
    struct Group(u32);
    impl Drop for Group {
        fn drop(&mut self) {
            unsafe {
                if self.0 != 0 {
                    libc::kill(-(self.0 as i32), libc::SIGKILL);
                }
            }
        }
    }
    let mut group = Group(pid);
    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let read_out = async {
        let mut bytes = Vec::new();
        stdout
            .take(2 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .await
            .map_err(|_| error("transportFailed"))?;
        if bytes.len() > 2 * 1024 * 1024 {
            return Err(error("transportOutput"));
        }
        Ok(bytes)
    };
    let read_err = async {
        let mut chunk = [0; 4096];
        let mut line = Vec::new();
        let mut denied = false;
        let mut total = 0usize;
        loop {
            let n = stderr
                .read(&mut chunk)
                .await
                .map_err(|_| error("transportFailed"))?;
            if n == 0 {
                break;
            }
            total += n;
            if total > 4 * 1024 * 1024 {
                return Err(error("transportOutput"));
            }
            for b in &chunk[..n] {
                if matches!(*b, b'\r' | b'\n') {
                    if let Some(p) = percent(&line) {
                        (control.progress)(p);
                    }
                    denied |= denied_line(&line);
                    line.clear();
                } else if line.len() < 16384 {
                    line.push(*b);
                }
            }
        }
        Ok(denied || denied_line(&line))
    };
    let stopped = async {
        loop {
            if control.cancelled.load(Ordering::Relaxed) {
                return error("transportCancelled");
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    };
    let result = tokio::select! {
        result=async {let (stdout,denied)=tokio::try_join!(read_out,read_err)?;let status=child.wait().await.map_err(|_|error("transportFailed"))?;Ok(Output{success:status.success(),stdout,denied})}=>result,
        cause=stopped=>Err(cause),
        _=tokio::time::sleep(timeout)=>Err(error("transportTimeout")),
    };
    if result.is_err() {
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
        let _ = child.wait().await;
    }
    group.0 = 0;
    result
}
// Cancellation must stop the entire Git process tree before releasing the mutation
// queue. Until a Windows Job Object owns that tree, refuse before spawning Git.
#[cfg(windows)]
pub async fn execute(_: &Path, _: Vec<OsString>, _: &Control) -> Result<Output> {
    Err(crate::platform::unsupported())
}
#[cfg(unix)]
pub async fn execute(root: &Path, args: Vec<OsString>, control: &Control) -> Result<Output> {
    execute_with_timeout(root, args, control, Duration::from_secs(180)).await
}
#[cfg(unix)]
async fn checked_clone_url(root: &Path, url: &str, control: &Control) -> Result<()> {
    let resolved = execute(
        root,
        vec![
            "ls-remote".into(),
            "--get-url".into(),
            "--".into(),
            url.into(),
        ],
        control,
    )
    .await?;
    if !resolved.success || resolved.stdout != format!("{url}\n").as_bytes() {
        return Err(error("invalidUrl"));
    }
    Ok(())
}
#[cfg(windows)]
pub async fn create(_: &Path, _: Option<&str>, _: &Control) -> Result<()> {
    Err(crate::platform::unsupported())
}
#[cfg(unix)]
pub async fn create(destination: &Path, url: Option<&str>, control: &Control) -> Result<()> {
    use std::os::unix::fs::MetadataExt;
    if !destination.is_absolute() {
        return Err(error("destination"));
    }
    let meta = destination
        .symlink_metadata()
        .map_err(|_| error("destination"))?;
    if !meta.is_dir()
        || destination
            .canonicalize()
            .map_err(|_| error("destination"))?
            != destination
    {
        return Err(error("destination"));
    }
    if destination.join(".git").symlink_metadata().is_ok() {
        return Err(error("destination"));
    }
    if destination.components().any(|c| c.as_os_str() == ".git")
        || (destination.join("HEAD").is_file() && destination.join("objects").is_dir())
    {
        return Err(error("destination"));
    }
    let args = if let Some(url) = url {
        validate_url(url)?;
        checked_clone_url(destination, url, control).await?;
        if std::fs::read_dir(destination)
            .map_err(|_| error("destination"))?
            .next()
            .is_some()
        {
            return Err(error("destination"));
        }
        vec![
            "clone",
            "--no-local",
            "--no-recurse-submodules",
            "--progress",
            "--",
            url,
            ".",
        ]
    } else {
        vec!["init", "--initial-branch=main", "--", "."]
    };
    let output = execute(
        destination,
        args.into_iter().map(OsString::from).collect(),
        control,
    )
    .await?;
    let now = destination
        .symlink_metadata()
        .map_err(|_| error("destination"))?;
    if now.dev() != meta.dev() || now.ino() != meta.ino() {
        return Err(error("destination"));
    }
    if !output.success {
        return Err(error(if output.denied {
            "transportDenied"
        } else {
            "transportFailed"
        }));
    }
    Ok(())
}
#[cfg(test)]
mod tests;
