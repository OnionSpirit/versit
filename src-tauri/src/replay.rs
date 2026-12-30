use crate::{editor::Editors, history::check, repository::Repositories};
use tauri::{State, WebviewWindow};
use versit_git_cli::{
    GitError,
    replay::{self, Action, Preview, Request},
};
type Result<T> = std::result::Result<T, GitError>;

#[tauri::command]
pub async fn preview_replay(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    request: Request,
) -> Result<Preview> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            replay::preview(&path, &request).await
        })
        .await
}

#[tauri::command]
pub async fn change_replay(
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
            replay::change(&path, &action).await
        })
        .await;
    let refreshed = crate::merge::refresh(&window, &repos, &project).await;
    result.and(refreshed)
}
