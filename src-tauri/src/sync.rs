use crate::{
    editor::Editors,
    history::check,
    repository::{Choice, Repositories, pick_folder},
};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{Emitter, Manager, State, WebviewWindow};
use versit_git_cli::{
    GitError,
    sync::{self, Action, Preview, Remote},
    transport::{self, Control},
};
type Result<T> = std::result::Result<T, GitError>;

fn unavailable() -> GitError {
    GitError {
        code: "transferUnavailable",
        message: "Check the selected folder, window and operation state.",
    }
}

#[derive(Clone, Serialize)]
struct Progress {
    id: String,
    percent: u8,
}

#[derive(Default)]
pub struct Transfers {
    active: Mutex<HashMap<String, (String, Control)>>,
    destination: Mutex<Option<Destination>>,
    repositories: Mutex<HashSet<String>>,
}

struct Running<'a> {
    transfers: &'a Transfers,
    label: String,
    control: Control,
}
impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.transfers.active.lock().unwrap().remove(&self.label);
    }
}
struct RepositoryTransfer<'a> {
    transfers: &'a Transfers,
    repo_id: String,
}
impl Drop for RepositoryTransfer<'_> {
    fn drop(&mut self) {
        self.transfers
            .repositories
            .lock()
            .unwrap()
            .remove(&self.repo_id);
    }
}
impl Transfers {
    fn start_repository(&self, repo_id: &str) -> Result<RepositoryTransfer<'_>> {
        if !self.repositories.lock().unwrap().insert(repo_id.into()) {
            return Err(unavailable());
        }
        Ok(RepositoryTransfer {
            transfers: self,
            repo_id: repo_id.into(),
        })
    }

    fn start(&self, window: &WebviewWindow, id: String) -> Result<Running<'_>> {
        let mut active = self.active.lock().unwrap();
        let label = window.label().to_owned();
        if active.contains_key(&label)
            || id.is_empty()
            || id.len() > 90
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err(unavailable());
        }
        let target = window.clone();
        let key = id.clone();
        let control = Control::new(move |percent| {
            let _ = target.emit_to(
                target.label(),
                "transfer-progress",
                Progress {
                    id: key.clone(),
                    percent,
                },
            );
        });
        active.insert(label.clone(), (id, control.clone()));
        Ok(Running {
            transfers: self,
            label,
            control,
        })
    }
    pub fn busy_window(&self, label: &str) -> Option<String> {
        self.active
            .lock()
            .unwrap()
            .keys()
            .find(|k| label == "main" || k.as_str() == label)
            .cloned()
    }
}
#[tauri::command]
pub fn cancel_transfer(
    window: WebviewWindow,
    transfers: State<'_, Transfers>,
    operation_id: String,
) -> Result<()> {
    let active = transfers.active.lock().unwrap();
    let (_, control) = active
        .get(window.label())
        .filter(|(id, _)| id == &operation_id)
        .ok_or_else(unavailable)?;
    control.cancel();
    Ok(())
}
#[tauri::command]
pub async fn list_remotes(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
) -> Result<Vec<Remote>> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move { sync::list(&path).await })
        .await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn preview_push(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    transfers: State<'_, Transfers>,
    repo_id: String,
    generation: String,
    remote: String,
    branch: String,
    source: Option<String>,
    token: String,
    operation_id: String,
    force: bool,
) -> Result<Preview> {
    check(&window, &repos, &repo_id).await?;
    let task = transfers.start(&window, operation_id)?;
    repos.check_selection(&repo_id, &generation, &[]).await?;
    repos
        .with_root(&repo_id, |path| async move {
            sync::preview_source(
                &path,
                &remote,
                &branch,
                source.as_deref(),
                &token,
                force,
                &task.control,
            )
            .await
        })
        .await
}
#[tauri::command]
pub async fn change_sync(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    transfers: State<'_, Transfers>,
    repo_id: String,
    generation: String,
    action: Action,
    operation_id: String,
) -> Result<()> {
    check(&window, &repos, &repo_id).await?;
    let _repository = transfers.start_repository(&repo_id)?;
    let task = transfers.start(&window, operation_id)?;
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    repos.check_selection(&repo_id, &generation, &[]).await?;
    let project = repos.project_for_root(&repo_id).await?;
    if window.state::<Editors>().editing(&project)
        && matches!(action, Action::Pull { .. } | Action::Update { .. })
    {
        return Err(GitError {
            code: "editorBusy",
            message: "Save your changes and close the project editor before Pull or Update.",
        });
    }
    if task.control.cancelled() {
        return Err(cancelled());
    }
    let result = repos
        .with_root(&repo_id, |path| async move {
            sync::change(&path, &action, &task.control).await
        })
        .await;
    let refreshed =
        crate::merge::refresh_after_change(&window, &repos, &project, Some(&repo_id)).await;
    result.and(refreshed)
}

fn cancelled() -> GitError {
    GitError {
        code: "transportCancelled",
        message: "The operation was cancelled before Git started.",
    }
}
#[derive(Serialize, Clone)]
pub struct Destination {
    id: String,
    path: PathBuf,
    #[serde(skip)]
    identity: (u64, u64),
}
impl Destination {
    fn inspect(path: PathBuf) -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let path = path.canonicalize().map_err(|_| unavailable())?;
        let meta = path.metadata().map_err(|_| unavailable())?;
        if !meta.is_dir()
            || path.parent().is_none()
            || path.to_str().is_none()
            || path.components().any(|c| c.as_os_str() == ".git")
            || !matches!(path.join(".git").symlink_metadata(),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
            || path.join("HEAD").exists() && path.join("objects").is_dir()
        {
            return Err(GitError {
                code: "destination",
                message: "Select a regular folder outside Git internal folders, without an existing repository.",
            });
        }
        Ok(Self {
            id: NEXT.fetch_add(1, Ordering::Relaxed).to_string(),
            identity: crate::platform::identity(&path, &meta).map_err(|_| unavailable())?,
            path,
        })
    }
    fn check(&self) -> Result<()> {
        let current = self.path.symlink_metadata().map_err(|_| unavailable())?;
        if current.is_dir()
            && crate::platform::identity(&self.path, &current).is_ok_and(|id| id == self.identity)
            && self.path.canonicalize().is_ok_and(|p| p == self.path)
        {
            Ok(())
        } else {
            Err(unavailable())
        }
    }
}
#[tauri::command]
pub async fn choose_destination(
    window: WebviewWindow,
    transfers: State<'_, Transfers>,
) -> Result<Option<Destination>> {
    if window.label() != "main" {
        return Err(unavailable());
    }
    let chosen = pick_folder(&window, "New repository folder")
        .await?
        .map(Destination::inspect)
        .transpose()?;
    transfers.destination.lock().unwrap().clone_from(&chosen);
    Ok(chosen)
}
#[tauri::command]
pub async fn create_repository(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    transfers: State<'_, Transfers>,
    destination_id: String,
    url: Option<String>,
    confirmed: bool,
    operation_id: String,
) -> Result<Choice> {
    if window.label() != "main" || !confirmed {
        return Err(unavailable());
    }
    let task = transfers.start(&window, operation_id)?;
    let dest = transfers
        .destination
        .lock()
        .unwrap()
        .take()
        .filter(|d| d.id == destination_id)
        .ok_or_else(unavailable)?;
    let _guard = repos.updates.lock().await;
    dest.check()?;
    if task.control.cancelled() {
        return Err(cancelled());
    }
    transport::create(&dest.path, url.as_deref(), &task.control).await?;
    dest.check()?;
    repos.candidate(dest.path).await
}
