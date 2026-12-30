use crate::{editor::Editors, history::check, repository::Repositories};
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{Manager, State, WebviewWindow};
use versit_git_cli::{
    GitError,
    patches::{self, Preview, Source},
};
type Result<T> = std::result::Result<T, GitError>;
#[derive(Default)]
pub struct Patches(Arc<Mutex<()>>);
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedPatch {
    pub id: String,
    pub name: String,
    pub patch: String,
    pub created: u64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchEntry {
    pub id: String,
    pub name: String,
    pub created: u64,
    pub bytes: usize,
}
fn storage_error() -> GitError {
    GitError {
        code: "patchStorage",
        message: "Could not read or save the patch library.",
    }
}
fn invalid() -> GitError {
    GitError {
        code: "invalidPatch",
        message: "Enter a patch name and UTF-8 patch text of at most 2 MiB. The library holds up to 32 patches and 8 MiB.",
    }
}
fn archive(window: &WebviewWindow) -> Result<PathBuf> {
    window
        .app_handle()
        .path()
        .app_data_dir()
        .map(|p| p.join("patches-v1.json"))
        .map_err(|_| storage_error())
}
async fn library<T: Send + 'static>(
    window: &WebviewWindow,
    state: &Patches,
    action: impl FnOnce(&mut Vec<SavedPatch>) -> Result<(T, bool)> + Send + 'static,
) -> Result<T> {
    let path = archive(window)?;
    let lock = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| storage_error())?;
        let mut entries: Vec<SavedPatch> = match std::fs::symlink_metadata(&path) {
            Ok(meta) => {
                if !meta.is_file() || meta.len() > 64 * 1024 * 1024 {
                    return Err(storage_error());
                }
                let mut options = std::fs::OpenOptions::new();
                options.read(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
                }
                let file = options.open(&path).map_err(|_| storage_error())?;
                if !file.metadata().map_err(|_| storage_error())?.is_file() {
                    return Err(storage_error());
                }
                let mut text = Vec::new();
                file.take(64 * 1024 * 1024 + 1)
                    .read_to_end(&mut text)
                    .map_err(|_| storage_error())?;
                serde_json::from_slice(&text).map_err(|_| storage_error())?
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => vec![],
            Err(_) => return Err(storage_error()),
        };
        if entries.len() > 32
            || entries
                .iter()
                .any(|entry| entry.patch.len() > patches::MAX_PATCH_BYTES || entry.name.len() > 160)
            || entries.iter().map(|entry| entry.patch.len()).sum::<usize>() > 8 * 1024 * 1024
        {
            return Err(storage_error());
        }
        let (result, changed) = action(&mut entries)?;
        if changed {
            if entries.len() > 32
                || entries.iter().map(|e| e.patch.len()).sum::<usize>() > 8 * 1024 * 1024
            {
                return Err(invalid());
            }
            let parent = path.parent().ok_or_else(storage_error)?;
            std::fs::create_dir_all(parent).map_err(|_| storage_error())?;
            let temp = path.with_extension(format!("tmp-{}", next_id()));
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&temp).map_err(|_| storage_error())?;
            let bytes = serde_json::to_vec(&entries).map_err(|_| storage_error())?;
            let result = (|| {
                file.write_all(&bytes).map_err(|_| storage_error())?;
                file.sync_all().map_err(|_| storage_error())?;
                drop(file);
                std::fs::rename(&temp, &path).map_err(|_| storage_error())
            })();
            if result.is_err() {
                let _ = std::fs::remove_file(temp);
            }
            result?;
        }
        Ok(result)
    })
    .await
    .map_err(|_| storage_error())?
}
fn next_id() -> String {
    static ID: AtomicU64 = AtomicU64::new(0);
    format!(
        "{}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
        ID.fetch_add(1, Ordering::Relaxed)
    )
}
#[tauri::command]
pub async fn list_patches(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    patches: State<'_, Patches>,
    repo_id: String,
) -> Result<Vec<PatchEntry>> {
    check(&window, &repos, &repo_id).await?;
    library(&window, &patches, |entries| {
        Ok((
            entries
                .iter()
                .map(|e| PatchEntry {
                    id: e.id.clone(),
                    name: e.name.clone(),
                    created: e.created,
                    bytes: e.patch.len(),
                })
                .collect(),
            false,
        ))
    })
    .await
}
#[tauri::command]
pub async fn read_patch(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    patches: State<'_, Patches>,
    repo_id: String,
    id: String,
) -> Result<SavedPatch> {
    check(&window, &repos, &repo_id).await?;
    library(&window, &patches, move |entries| {
        entries
            .iter()
            .find(|e| e.id == id)
            .cloned()
            .map(|entry| (entry, false))
            .ok_or_else(storage_error)
    })
    .await
}
#[tauri::command]
pub async fn save_patch(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    patches: State<'_, Patches>,
    repo_id: String,
    id: Option<String>,
    name: String,
    patch: String,
) -> Result<SavedPatch> {
    check(&window, &repos, &repo_id).await?;
    if name.trim().is_empty()
        || name.len() > 160
        || name.chars().any(char::is_control)
        || patch.is_empty()
        || patch.len() > patches::MAX_PATCH_BYTES
        || patch.contains('\0')
    {
        return Err(invalid());
    }
    library(&window, &patches, move |entries| {
        let entry = if let Some(id) = id {
            let entry = entries
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or_else(storage_error)?;
            entry.name = name.trim().to_owned();
            entry.patch = patch;
            entry.clone()
        } else {
            let entry = SavedPatch {
                id: next_id(),
                name: name.trim().to_owned(),
                patch,
                created: std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs(),
            };
            entries.insert(0, entry.clone());
            entry
        };
        Ok((entry, true))
    })
    .await
}
#[tauri::command]
pub async fn delete_patch(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    patches: State<'_, Patches>,
    repo_id: String,
    id: String,
    confirmed: bool,
) -> Result<()> {
    check(&window, &repos, &repo_id).await?;
    if !confirmed {
        return Err(invalid());
    }
    library(&window, &patches, move |entries| {
        let old = entries.len();
        entries.retain(|e| e.id != id);
        if entries.len() == old {
            return Err(storage_error());
        }
        Ok(((), true))
    })
    .await
}
#[tauri::command]
pub async fn create_patch(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    source: Source,
) -> Result<String> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            patches::create(&path, source).await
        })
        .await
}
#[tauri::command]
pub async fn preview_patch(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    patch: String,
    reverse: bool,
) -> Result<Preview> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            patches::preview(&path, &patch, reverse).await
        })
        .await
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyPatchRequest {
    pub patch: String,
    pub reverse: bool,
    pub token: String,
    pub confirmed: bool,
}
#[tauri::command]
pub async fn apply_patch(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    editors: State<'_, Editors>,
    repo_id: String,
    generation: String,
    request: ApplyPatchRequest,
) -> Result<()> {
    check(&window, &repos, &repo_id).await?;
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    repos.check_selection(&repo_id, &generation, &[]).await?;
    let project = repos.project_for_root(&repo_id).await?;
    if editors.editing(&project) {
        return Err(GitError {
            code: "editorBusy",
            message: "Save your changes and close this project's editor first.",
        });
    }
    let result = repos
        .with_root(&repo_id, |path| async move {
            patches::apply(
                &path,
                &request.patch,
                request.reverse,
                &request.token,
                request.confirmed,
            )
            .await
        })
        .await;
    let refreshed = crate::merge::refresh(&window, &repos, &project).await;
    result.and(refreshed)
}

#[tauri::command]
pub async fn export_patch(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    name: String,
    patch: String,
) -> Result<bool> {
    check(&window, &repos, &repo_id).await?;
    if patch.is_empty()
        || patch.len() > patches::MAX_PATCH_BYTES
        || name.is_empty()
        || name.len() > 160
    {
        return Err(invalid());
    }
    let filename: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let filename = filename.trim_matches([' ', '.']);
    if filename.is_empty() {
        return Err(invalid());
    }
    let filename = format!("{filename}.patch");
    let Some(folder) = crate::repository::pick_folder(&window, "Export patch to folder").await?
    else {
        return Ok(false);
    };
    check(&window, &repos, &repo_id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = folder.join(filename);
        let mut options = crate::platform::private_file();
        options.write(true).create_new(true);
        let mut file = options.open(&path).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                GitError {
                    code: "patchExists",
                    message: "A patch with this name already exists in this folder. Change the patch name or choose another folder.",
                }
            } else {
                storage_error()
            }
        })?;
        if file.write_all(patch.as_bytes()).and_then(|_| file.sync_all()).is_err() {
            drop(file);
            let _ = std::fs::remove_file(path);
            return Err(storage_error());
        }
        Ok(true)
    })
    .await
    .map_err(|_| storage_error())?
}
