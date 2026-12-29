use crate::{history::check, repository::Repositories};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};
use tauri::{Manager, State, WebviewWindow};
use tokio::sync::Mutex;
use versit_git_cli::{
    GitError,
    commit::{self, Info, Preview, Request, Selection},
};
type Result<T> = std::result::Result<T, GitError>;
fn failure() -> GitError {
    GitError {
        code: "commitPreviewExpired",
        message: "The preview is unavailable. Review the changes and request a new preview.",
    }
}
fn storage() -> GitError {
    GitError {
        code: "draftStorage",
        message: "Could not read or save the commit draft.",
    }
}
struct Pending {
    local_draft: bool,
    window: String,
    repo: String,
    generation: String,
    request: Request,
    digest: String,
    created: Instant,
}
#[derive(Default)]
pub struct CommitState {
    previews: Mutex<HashMap<String, Pending>>,
    drafts: Mutex<()>,
}
static SERIAL: AtomicU64 = AtomicU64::new(1);
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Drafts {
    branch: Option<String>,
    message: String,
    amend: String,
    head: Option<String>,
}
impl Drafts {
    fn validate(&self) -> Result<()> {
        if self.branch.as_ref().is_some_and(|s| s.len() > 4096)
            || self.message.len() > 65536
            || self.amend.len() > 65536
            || self.head.as_ref().is_some_and(|s| s.len() > 128)
        {
            Err(storage())
        } else {
            Ok(())
        }
    }
}
fn draft_path(app: &tauri::AppHandle, root: &Path) -> Result<PathBuf> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| storage())?
        .join("drafts-v1");
    if !dir.exists() {
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder
            .recursive(true)
            .create(&dir)
            .map_err(|_| storage())?;
    }
    if dir
        .symlink_metadata()
        .map_err(|_| storage())?
        .file_type()
        .is_symlink()
    {
        return Err(storage());
    }
    Ok(dir.join(format!(
        "{}.json",
        commit::fingerprint(root.as_os_str().as_encoded_bytes())
    )))
}
fn read_draft(path: &Path) -> Result<Drafts> {
    let mut file = match crate::platform::private_file().read(true).open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Drafts::default()),
        Err(_) => return Err(storage()),
    };
    let meta = file.metadata().map_err(|_| storage())?;
    if !meta.is_file() || meta.len() > 140000 {
        return Err(storage());
    }
    let mut data = Vec::new();
    Read::by_ref(&mut file)
        .take(140001)
        .read_to_end(&mut data)
        .map_err(|_| storage())?;
    let drafts: Drafts = serde_json::from_slice(&data).map_err(|_| storage())?;
    drafts.validate()?;
    Ok(drafts)
}
fn write_draft(path: &Path, drafts: &Drafts) -> Result<()> {
    drafts.validate()?;
    if drafts.message.is_empty() && drafts.amend.is_empty() {
        return match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(storage()),
        };
    }
    let temp = path.with_extension(format!(
        "{}-{}.tmp",
        std::process::id(),
        SERIAL.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| {
        let mut f = crate::platform::private_file()
            .create_new(true)
            .write(true)
            .open(&temp)
            .map_err(|_| storage())?;
        f.write_all(&serde_json::to_vec(drafts).map_err(|_| storage())?)
            .map_err(|_| storage())?;
        f.sync_all().map_err(|_| storage())?;
        fs::rename(&temp, path).map_err(|_| storage())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}
#[tauri::command]
pub async fn commit_info(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    head: Option<String>,
    branch: String,
) -> Result<Info> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            commit::info(&path, &head, &branch).await
        })
        .await
}
#[tauri::command]
pub async fn commit_drafts(
    app: tauri::AppHandle,
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    state: State<'_, CommitState>,
    repo_id: String,
) -> Result<Drafts> {
    check(&window, &repos, &repo_id).await?;
    let _guard = state.drafts.lock().await;
    repos
        .with_root(&repo_id, |root| async move {
            tokio::task::spawn_blocking(move || read_draft(&draft_path(&app, &root)?))
                .await
                .map_err(|_| storage())?
        })
        .await
}
#[tauri::command]
pub async fn save_commit_drafts(
    app: tauri::AppHandle,
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    state: State<'_, CommitState>,
    repo_id: String,
    drafts: Drafts,
) -> Result<()> {
    check(&window, &repos, &repo_id).await?;
    drafts.validate()?;
    let _guard = state.drafts.lock().await;
    repos
        .with_root(&repo_id, |root| async move {
            tokio::task::spawn_blocking(move || write_draft(&draft_path(&app, &root)?, &drafts))
                .await
                .map_err(|_| storage())?
        })
        .await
}
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn preview_commit(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    state: State<'_, CommitState>,
    repo_id: String,
    head: Option<String>,
    branch: String,
    generation: String,
    amend: bool,
    message: String,
    selections: Vec<Selection>,
    local_draft: Option<bool>,
) -> Result<Preview> {
    check(&window, &repos, &repo_id).await?;
    if message.len() > 65536
        || branch.len() > 1024
        || head.as_ref().is_some_and(|s| s.len() > 128)
        || selections.len() > 4096
        || selections
            .iter()
            .map(|s| {
                s.file_id.len()
                    + s.partial
                        .as_ref()
                        .map_or(0, |p| p.indices.len() * 8 + p.patch.len())
            })
            .sum::<usize>()
            > 2 * 1024 * 1024
        || selections.iter().any(|s| {
            s.file_id.len() > 65536
                || s.partial
                    .as_ref()
                    .is_some_and(|p| p.patch.len() != 64 || p.indices.len() > 10000)
        })
    {
        return Err(failure());
    }
    let request = Request {
        head,
        branch,
        amend,
        message,
        selections,
    };
    let cloned = request.clone();
    let _guard = repos.updates.lock().await;
    repos
        .check_selection(&repo_id, &generation, &request.selections)
        .await?;
    let mut preview = repos
        .with_root(&repo_id, |path| async move {
            commit::preview(&path, &cloned).await
        })
        .await?;
    check(&window, &repos, &repo_id).await?;
    let mut pending = state.previews.lock().await;
    pending.retain(|_, p| {
        p.created.elapsed() < Duration::from_secs(900)
            && !(p.repo == repo_id && p.window == window.label())
    });
    if pending.len() >= 64 {
        return Err(failure());
    }
    let token = commit::fingerprint(
        format!(
            "{}:{}:{}:{:?}:{}",
            std::process::id(),
            SERIAL.fetch_add(1, Ordering::Relaxed),
            preview.token,
            Instant::now(),
            window.label()
        )
        .as_bytes(),
    );
    let digest = std::mem::replace(&mut preview.token, token.clone());
    pending.insert(
        token,
        Pending {
            local_draft: local_draft.unwrap_or(false),
            window: window.label().to_owned(),
            repo: repo_id,
            generation,
            request,
            digest,
            created: Instant::now(),
        },
    );
    Ok(preview)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitError {
    code: &'static str,
    message: String,
    oid: Option<String>,
    recovery_path: Option<String>,
}
impl From<GitError> for CommitError {
    fn from(e: GitError) -> Self {
        Self {
            code: e.code,
            message: e.message.to_owned(),
            oid: None,
            recovery_path: None,
        }
    }
}
#[tauri::command]
pub async fn create_commit(
    app: tauri::AppHandle,
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    state: State<'_, CommitState>,
    repo_id: String,
    token: String,
) -> std::result::Result<String, CommitError> {
    check(&window, &repos, &repo_id).await?;
    let mut pending = state.previews.lock().await;
    let entry = pending.get(&token).ok_or_else(failure)?;
    if entry.window != window.label()
        || entry.repo != repo_id
        || entry.created.elapsed() >= Duration::from_secs(900)
    {
        return Err(failure().into());
    }
    let entry = pending.remove(&token).ok_or_else(failure)?;
    drop(pending);
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    repos
        .check_selection(&repo_id, &entry.generation, &entry.request.selections)
        .await?;
    let local_draft = entry.local_draft;
    let was_amend = entry.request.amend;
    let result = repos
        .with_root(&repo_id, |root| async move {
            let result = commit::create(&root, &entry.request, &entry.digest).await;
            let diagnostic = if result.as_ref().is_err_and(|e| e.code == "recovery") {
                let oid = versit_git_cli::status(&root)
                    .await
                    .ok()
                    .and_then(|s| s.head);
                let path = commit::git_dir(&root)
                    .await
                    .ok()
                    .map(|p| p.join("versit-pending").to_string_lossy().into_owned());
                Some((oid, path))
            } else {
                None
            };
            Ok((result, diagnostic))
        })
        .await?;
    let oid = match result {
        (Ok(oid), _) => oid,
        (Err(e), diagnostic) => {
            let mut error = CommitError::from(e);
            if let Some((oid, path)) = diagnostic {
                error.message = format!(
                    "{} Current HEAD {}. Recovery data {}.",
                    error.message,
                    oid.as_deref().unwrap_or("unavailable"),
                    path.as_deref().unwrap_or("versit-pending")
                );
                error.oid = oid;
                error.recovery_path = path;
            }
            return Err(error);
        }
    };
    if local_draft {
        return Ok(oid);
    }
    // A committed HEAD must be reported even if clearing the private draft fails.
    let _draft_guard = state.drafts.lock().await;
    let _ = repos
        .with_root(&repo_id, |root| async move {
            tokio::task::spawn_blocking(move || {
                let path = draft_path(&app, &root)?;
                let mut drafts = read_draft(&path)?;
                if was_amend {
                    drafts.amend.clear();
                    drafts.head = None;
                } else {
                    drafts = Drafts::default();
                }
                write_draft(&path, &drafts)
            })
            .await
            .map_err(|_| storage())?
        })
        .await;
    Ok(oid)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    #[test]
    fn drafts_private_atomic_roundtrip_and_clear() {
        let dir = std::env::temp_dir().join(format!(
            "versit-draft-{}-{}",
            std::process::id(),
            SERIAL.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("draft.json");
        let draft = Drafts {
            branch: Some("main".into()),
            message: "normal".into(),
            amend: "amended".into(),
            head: Some("abc".into()),
        };
        write_draft(&path, &draft).unwrap();
        assert_eq!(read_draft(&path).unwrap().message, "normal");
        assert_eq!(path.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        let mut restored = read_draft(&path).unwrap();
        assert_eq!(restored.branch.as_deref(), Some("main"));
        restored.amend.clear();
        restored.head = None;
        write_draft(&path, &restored).unwrap();
        assert_eq!(read_draft(&path).unwrap().message, "normal");
        write_draft(&path, &Drafts::default()).unwrap();
        assert!(!path.exists());
        fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn drafts_reject_symlink_and_oversize() {
        let dir = std::env::temp_dir().join(format!(
            "versit-draft-{}-{}",
            std::process::id(),
            SERIAL.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        let target = dir.join("target");
        fs::write(&target, b"sensitive").unwrap();
        let path = dir.join("link");
        std::os::unix::fs::symlink(&target, &path).unwrap();
        assert!(read_draft(&path).is_err());
        let draft = Drafts {
            message: "x".repeat(65537),
            ..Default::default()
        };
        assert!(write_draft(&target, &draft).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"sensitive");
        fs::remove_dir_all(dir).unwrap();
    }
}
