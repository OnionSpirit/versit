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
