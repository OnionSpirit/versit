use crate::{editor::Editors, history::check, repository::Repositories, windows::authorized};
use tauri::{Emitter, Manager, State, WebviewWindow};
use versit_git_cli::{
    GitError,
    merge::{self, Action, Preview},
};
type Result<T> = std::result::Result<T, GitError>;

#[tauri::command]
pub async fn preview_merge(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    source: String,
) -> Result<Preview> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            merge::preview(&path, &source).await
        })
        .await
}

pub(crate) async fn refresh(
    window: &WebviewWindow,
    repos: &Repositories,
    project: &str,
) -> Result<()> {
    refresh_after_change(window, repos, project, None).await
}

pub(crate) async fn refresh_after_change(
    window: &WebviewWindow,
    repos: &Repositories,
    project: &str,
    changed_root: Option<&str>,
) -> Result<()> {
    repos.refresh_scoped(project, true,changed_root).await.map_err(|_| GitError {
        code: "outcomeUnknown",
        message: "Could not refresh the project after the operation. Check HEAD, the index and working files before retrying.",
    })?;
    for target in window.webview_windows().into_values() {
        if authorized(&target, project) {
            let _ = window.emit_to(target.label(), "branches-changed", project);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn change_merge(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    editors: State<'_, Editors>,
    repo_id: String,
    generation: String,
    action: Action,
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
            merge::change(&path, &action).await
        })
        .await;
    let refreshed = refresh(&window, &repos, &project).await;
    result.and(refreshed)
}
