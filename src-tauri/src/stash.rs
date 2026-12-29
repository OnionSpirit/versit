use crate::{history::check, repository::Repositories, windows::authorized};
use tauri::{Emitter, Manager, State, WebviewWindow};
use versit_git_cli::{
    GitError,
    stash::{self, Entry, Outcome, Request},
};
type Result<T> = std::result::Result<T, GitError>;
#[tauri::command]
pub async fn list_stashes(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
) -> Result<Vec<Entry>> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move { stash::list(&path).await })
        .await
}
#[tauri::command]
pub async fn stash_diff(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    index: usize,
    oid: String,
) -> Result<Vec<stash::StashFiles>> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            stash::diff(&path, index, &oid).await
        })
        .await
}
#[tauri::command]
pub async fn change_stash(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    generation: String,
    request: Request,
) -> Result<Outcome> {
    check(&window, &repos, &repo_id).await?;
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    let project = repos.project_for_root(&repo_id).await?;
    // The modal pauses polling. Do not sweep newly appeared paths into stash.
    if matches!(request.action, stash::Action::Push { .. }) {
        repos.refresh_locked(&project, false).await?;
    }
    repos.check_selection(&repo_id, &generation, &[]).await?;
    let result = repos
        .with_root(&repo_id, |path| async move {
            stash::change(&path, &request).await
        })
        .await;
    if repos.refresh_locked(&project, true).await.is_ok() {
        for target in window.webview_windows().into_values() {
            if authorized(&target, &project) {
                let _ = window.emit_to(target.label(), "branches-changed", &project);
            }
        }
    }
    result
}
