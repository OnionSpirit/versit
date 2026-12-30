mod platform;
#[cfg(windows)]
pub mod windows_file;
use std::{process::Stdio, time::Duration};

use serde::Serialize;
use tokio::{io::AsyncReadExt, process::Command};

const MAX_VERSION_BYTES: u64 = 512;

#[derive(Debug, thiserror::Error, Serialize)]
#[error("{message}")]
#[serde(rename_all = "camelCase")]
pub struct GitError {
    pub code: &'static str,
    pub message: &'static str,
}

fn parse_version(output: &[u8]) -> Result<String, GitError> {
    let value = std::str::from_utf8(output)
        .map_err(|_| invalid_output())?
        .trim();
    if !value.starts_with("git version ")
        || value.len() <= "git version ".len()
        || value.chars().any(char::is_control)
    {
        return Err(invalid_output());
    }
    Ok(value.to_owned())
}

fn invalid_output() -> GitError {
    GitError {
        code: "invalidGitOutput",
        message: "Git returned an unsupported version response.",
    }
}

/// Query Git without opening a repository or reading project configuration.
pub async fn git_version() -> Result<String, GitError> {
    let mut command = Command::new(git_program());
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command
        .arg("--version")
        .env_remove("GIT_TRACE")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| GitError {
            code: if error.kind() == std::io::ErrorKind::NotFound {
                "gitNotFound"
            } else {
                "gitFailed"
            },
            message: "Could not start Git. Install Git and make it available in PATH.",
        })?;
    let result = tokio::time::timeout(Duration::from_secs(5), async {
        let mut bytes = Vec::new();
        child
            .stdout
            .take()
            .expect("piped stdout")
            .take(MAX_VERSION_BYTES + 1)
            .read_to_end(&mut bytes)
            .await?;
        if bytes.len() as u64 > MAX_VERSION_BYTES {
            child.kill().await?;
            return Ok(None);
        }
        let status = child.wait().await?;
        Ok::<_, std::io::Error>(status.success().then_some(bytes))
    })
    .await;
    match result {
        Ok(Ok(Some(bytes))) => parse_version(&bytes),
        Ok(Ok(None)) => Err(invalid_output()),
        Ok(Err(_)) => {
            let _ = child.kill().await;
            Err(GitError {
                code: "gitFailed",
                message: "Could not read the Git version.",
            })
        }
        Err(_) => {
            let _ = child.kill().await;
            Err(GitError {
                code: "gitTimeout",
                message: "Git did not respond within five seconds.",
            })
        }
    }
}

fn git_program() -> std::ffi::OsString {
    #[cfg(windows)]
    for key in ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(base) = std::env::var_os(key) {
            let path = std::path::PathBuf::from(base).join("Git/cmd/git.exe");
            if path.is_absolute() && path.is_file() {
                return path.into_os_string();
            }
        }
    }
    #[cfg(windows)]
    {
        if let Some(paths) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&paths).filter(|p| p.is_absolute()) {
                let git = dir.join("git.exe");
                if git.is_file() {
                    return git.into_os_string();
                }
            }
        }
        std::path::PathBuf::from(r"C:\Program Files\Git\cmd\git.exe").into_os_string()
    }
    #[cfg(unix)]
    "git".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_git_versions_without_pinning_a_release() {
        assert_eq!(
            parse_version(b"git version 2.56.1\n").unwrap(),
            "git version 2.56.1"
        );
        assert!(parse_version(b"git version 2.50.1 (Apple Git-155)\n").is_ok());
    }

    #[test]
    fn rejects_unexpected_or_multiline_output() {
        for bytes in [
            b"unexpected".as_slice(),
            b"git version ",
            b"git version 2\nextra",
            b"\xff",
        ] {
            assert!(parse_version(bytes).is_err());
        }
    }

    #[tokio::test]
    async fn queries_installed_git() {
        assert!(git_version().await.unwrap().starts_with("git version "));
    }
}

mod repository;
pub use repository::{File, Layer, Patch, Status, diff, diff_with_context, status};

mod history;
pub use history::*;

pub mod branches;
pub mod commit;
pub mod conflicts;
pub mod merge;
pub mod patches;
mod prepare;
pub mod replay;
pub mod stash;
pub mod sync;
pub mod transport;

#[cfg(test)]
mod commit_tests;
