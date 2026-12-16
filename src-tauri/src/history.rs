use crate::{repository::Repositories, windows::authorized};
use tauri::{State, WebviewWindow};
use versit_git_cli::{Branch, Details, GitError, LogPage, LogQuery, Patch};
type Result<T> = std::result::Result<T, GitError>;

pub(crate) async fn check(window: &WebviewWindow, repos: &Repositories, id: &str) -> Result<()> {
    let owner = repos.project_for_root(id).await?;
    if !authorized(window, &owner) {
        return Err(GitError {
            code: "wrongWindow",
            message: "Проект недоступен в этом окне.",
        });
    }
    Ok(())
}
#[tauri::command]
pub async fn list_branches(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
) -> Result<Vec<Branch>> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            versit_git_cli::branches(&path).await
        })
        .await
}
#[tauri::command]
pub async fn git_log(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    query: LogQuery,
) -> Result<LogPage> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            versit_git_cli::log(&path, query).await
        })
        .await
}
#[tauri::command]
pub async fn commit_details(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    oid: String,
    parent: Option<String>,
) -> Result<Details> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            versit_git_cli::commit_details(&path, oid, parent).await
        })
        .await
}
#[tauri::command]
pub async fn commit_diff(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    oid: String,
    parent: Option<String>,
    file_id: String,
) -> Result<Patch> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            versit_git_cli::commit_diff(&path, oid, parent, file_id).await
        })
        .await
}

#[tauri::command]
pub async fn file_version(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    oid: String,
    parent: Option<String>,
    file_id: String,
) -> Result<String> {
    check(&window, &repos, &repo_id).await?;
    repos
        .with_root(&repo_id, |path| async move {
            versit_git_cli::file_version(&path, oid, parent, file_id).await
        })
        .await
}

#[tauri::command]
pub async fn compare_branches(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    base: String,
    tip: String,
) -> Result<versit_git_cli::branches::Comparison> {
    check(&window, &repos, &repo_id).await?;
    if base.len() > 4096 || tip.len() > 4096 {
        return Err(GitError {
            code: "invalidBranch",
            message: "Слишком длинное имя ветки.",
        });
    }
    repos
        .with_root(&repo_id, |root| async move {
            versit_git_cli::branches::compare(&root, &base, &tip).await
        })
        .await
}

#[tauri::command]
pub async fn change_branch(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    repo_id: String,
    generation: String,
    request: versit_git_cli::branches::Request,
) -> Result<()> {
    use tauri::{Emitter, Manager};
    check(&window, &repos, &repo_id).await?;
    let _guard = repos.updates.lock().await;
    check(&window, &repos, &repo_id).await?;
    repos.check_selection(&repo_id, &generation, &[]).await?;
    let project = repos.project_for_root(&repo_id).await?;
    let result = repos
        .with_root(&repo_id, |root| async move {
            versit_git_cli::branches::change(&root, &request).await
        })
        .await;
    // A hook can fail after HEAD has changed. Always re-read, never retry.
    let refreshed = repos.refresh_locked(&project, true).await;
    if refreshed.is_ok() {
        for target in window.webview_windows().into_values() {
            if authorized(&target, &project) {
                let _ = window.emit_to(target.label(), "branches-changed", &project);
            }
        }
    }
    result?;
    refreshed.map(|_| ()).map_err(|_| GitError {
        code: "branchRefresh",
        message: "Git завершил операцию, но обновить проект не удалось. Проверьте ветку перед повтором.",
    })
}
