use crate::{
    editor_file::{self, Buffer},
    history::check,
    repository::Repositories,
};
use gtk::prelude::*;
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{State, WebviewWindow};
use tokio::sync::oneshot;
use versit_git_cli::{GitError, conflicts, merge};
type Result<T> = std::result::Result<T, GitError>;
fn unavailable() -> GitError {
    GitError {
        code: "editorUnavailable",
        message: "Файл или окно редактора недоступны. Откройте файл заново.",
    }
}
fn outside() -> GitError {
    GitError {
        code: "outside",
        message: "Выберите обычный файл в указанной рабочей копии вне служебных каталогов и вложенных репозиториев.",
    }
}
#[derive(Clone)]
struct Resolution {
    file: versit_git_cli::File,
    operation: merge::State,
    token: Option<String>,
}
impl Resolution {
    async fn checked(&self, root: &Path) -> Result<conflicts::Conflict> {
        let now = merge::state(root).await?;
        if now.kind != self.operation.kind
            || now.head != self.operation.head
            || now.other != self.operation.other
            || matches!(now.kind.as_str(), "unsupported" | "idle")
            || (self.token.is_none() && now.token != self.operation.token)
        {
            return Err(changed());
        }
        let sides = conflicts::read(root, &self.file).await?;
        if self
            .token
            .as_ref()
            .is_some_and(|token| token != &sides.token)
        {
            return Err(changed());
        }
        if let Some(message) = sides.diagnostic {
            return Err(GitError {
                code: "externalResolution",
                message,
            });
        }
        Ok(sides)
    }
}
fn changed() -> GitError {
    GitError {
        code: "staleConflict",
        message: "Состояние операции или стороны конфликта изменились. Скопируйте нужные правки и откройте конфликт заново.",
    }
}
#[derive(Clone)]
struct Session {
    id: String,
    project: String,
    repo: String,
    relative: PathBuf,
    resolution: Option<Resolution>,
}
#[derive(Default)]
pub struct Editors(Mutex<HashMap<String, Session>>);
impl Editors {
    fn get(&self, window: &WebviewWindow, repo: &str, id: &str) -> Result<Session> {
        self.0
            .lock()
            .unwrap()
            .get(window.label())
            .filter(|s| s.id == id && s.repo == repo)
            .cloned()
            .ok_or_else(unavailable)
    }
    pub fn forget(&self, label: &str) {
        self.0.lock().unwrap().remove(label);
    }
    pub fn open_window(&self, label: &str) -> Option<String> {
        self.0
            .lock()
            .unwrap()
            .keys()
            .find(|k| label == "main" || k.as_str() == label)
            .cloned()
    }
    pub fn editing(&self, project: &str) -> bool {
        self.0
            .lock()
            .unwrap()
            .values()
            .any(|s| s.project == project)
    }
}
#[derive(Serialize)]
pub struct Document {
    id: String,
    path: String,
    #[serde(flatten)]
    buffer: Buffer,
    conflict: Option<conflicts::Conflict>,
}
async fn choose(window: &WebviewWindow, folder: &Path, program: bool) -> Result<Option<PathBuf>> {
    let (send, recv) = oneshot::channel();
    let parent = window.clone();
    let folder = folder.to_path_buf();
    window
        .run_on_main_thread(move || {
            let Ok(parent) = parent.gtk_window() else {
                return;
            };
            let title = if program {
                "Выберите исполняемый файл доверенного редактора"
            } else {
                "Открыть файл рабочей копии"
            };
            let picker = gtk::FileChooserNative::new(
                Some(title),
                Some(&parent),
                gtk::FileChooserAction::Open,
                Some(if program {
                    "Запустить"
                } else {
                    "Открыть"
                }),
                Some("Отмена"),
            );
            picker.set_current_folder(folder);
            let selected = if picker.run() == gtk::ResponseType::Accept {
                picker.filename()
            } else {
                None
            };
            let _ = send.send(selected);
        })
        .map_err(|_| unavailable())?;
    recv.await.map_err(|_| unavailable())
}

fn check_path(root: &Path, relative: &Path) -> Result<()> {
    use std::path::Component;
    let mut dir = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(name) = component else {
            return Err(outside());
        };
        if name == ".git" {
            return Err(outside());
        }
        dir.push(name);
        let info = dir.symlink_metadata().map_err(|_| outside())?;
        if info.is_symlink()
            || (info.is_dir()
                && (dir.join(".git").try_exists().map_err(|_| outside())?
                    || dir.join("HEAD").is_file() && dir.join("objects").is_dir()))
        {
            return Err(outside());
        }
    }
    Ok(())
}
async fn document(
    repos: &Repositories,
    session: Session,
    save: Option<(String, String)>,
) -> Result<Document> {
    repos
        .with_root(&session.repo, |root| async move {
            let conflict = match &session.resolution {
                Some(resolution) => Some(resolution.checked(&root).await?),
                None => None,
            };
            tokio::task::spawn_blocking(move || {
                check_path(&root, &session.relative)?;
                let buffer = match save {
                    Some((version, text)) => {
                        editor_file::save(&root, &session.relative, &version, &text)?
                    }
                    None => editor_file::read(&root, &session.relative)?,
                };
                Ok(Document {
                    id: session.id,
                    path: session.relative.to_string_lossy().into_owned(),
                    buffer,
                    conflict,
                })
            })
            .await
            .map_err(|_| unavailable())?
        })
        .await
}
#[tauri::command]
pub async fn open_working_file(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    editors: State<'_, Editors>,
    repo_id: String,
    generation: String,
    file_id: Option<String>,
) -> Result<Option<Document>> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    check(&window, &repos, &repo_id).await?;
    let mut resolution = None;
    let relative = if let Some(file) = file_id {
        let (file, operation) = repos.working_file(&repo_id, &generation, &file).await?;
        let relative = file.relative_path().to_path_buf();
        if file.xy.contains('U') || matches!(file.xy.as_str(), "AA" | "DD") {
            resolution = Some(Resolution {
                file,
                operation,
                token: None,
            });
        }
        relative
    } else {
        let root = repos
            .with_root(&repo_id, |path| async move { Ok(path) })
            .await?;
        let Some(chosen) = choose(&window, &root, false).await? else {
            return Ok(None);
        };
        chosen
            .strip_prefix(root)
            .map_err(|_| outside())?
            .to_path_buf()
    };
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    let mut session = Session {
        resolution,
        id: NEXT.fetch_add(1, Ordering::Relaxed).to_string(),
        project: repos.project_for_root(&repo_id).await?,
        repo: repo_id,
        relative,
    };
    let result = document(&repos, session.clone(), None).await?;
    if let (Some(resolution), Some(sides)) = (&mut session.resolution, &result.conflict) {
        resolution.token = Some(sides.token.clone());
    }
    let mut active = editors.0.lock().unwrap();
    if active.contains_key(window.label()) {
        return Err(unavailable());
    }
    active.insert(window.label().to_owned(), session);
    Ok(Some(result))
}
#[tauri::command]
pub async fn reload_working_file(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    editors: State<'_, Editors>,
    repo_id: String,
    id: String,
) -> Result<Document> {
    check(&window, &repos, &repo_id).await?;
    document(&repos, editors.get(&window, &repo_id, &id)?, None).await
}
#[tauri::command]
pub async fn save_working_file(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    editors: State<'_, Editors>,
    repo_id: String,
    id: String,
    version: String,
    text: String,
) -> Result<Document> {
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    if version.len() > 1024 || text.len() > 2 * 1024 * 1024 {
        return Err(GitError {
            code: "fileSize",
            message: "Размер файла превышает 2 МиБ.",
        });
    }
    let session = editors.get(&window, &repo_id, &id)?;
    document(&repos, session, Some((version, text))).await
}
#[tauri::command]
pub async fn external_editor(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    editors: State<'_, Editors>,
    repo_id: String,
    id: String,
) -> Result<bool> {
    check(&window, &repos, &repo_id).await?;
    editors.get(&window, &repo_id, &id)?;
    let Some(program) = choose(&window, Path::new("/usr/bin"), true).await? else {
        return Ok(false);
    };
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    let session = editors.get(&window, &repo_id, &id)?;
    repos
        .with_root(&repo_id, |root| async move {
            tokio::task::spawn_blocking(move || {
                check_path(&root, &session.relative)?;
                editor_file::launch(&root, &session.relative, &program)
            })
            .await
            .map_err(|_| unavailable())?
        })
        .await?;
    Ok(true)
}
#[tauri::command]
pub fn close_working_file(
    window: WebviewWindow,
    editors: State<'_, Editors>,
    repo_id: String,
    id: String,
) -> Result<()> {
    let mut active = editors.0.lock().unwrap();
    if !active
        .get(window.label())
        .is_some_and(|s| s.repo == repo_id && s.id == id)
    {
        return Err(unavailable());
    }
    active.remove(window.label());
    Ok(())
}

#[tauri::command]
pub async fn stage_conflict(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    editors: State<'_, Editors>,
    repo_id: String,
    id: String,
    version: String,
) -> Result<()> {
    check(&window, &repos, &repo_id).await?;
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    let session = editors.get(&window, &repo_id, &id)?;
    let resolution = session.resolution.ok_or_else(unavailable)?;
    let result = repos
        .with_root(&repo_id, |path| async move {
            let sides = resolution.checked(&path).await?;
            let root = path.clone();
            let bytes = tokio::task::spawn_blocking(move || {
                check_path(&root, &session.relative)?;
                editor_file::verified_bytes(&root, &session.relative, &version)
            })
            .await
            .map_err(|_| unavailable())??;
            conflicts::stage(&path, &resolution.file, &sides.token, &bytes).await
        })
        .await;
    let refreshed = crate::merge::refresh(&window, &repos, &session.project).await;
    result.and(refreshed)
}
