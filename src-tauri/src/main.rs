mod merge;
use merge::*;
mod editor;
mod editor_file;
mod stash;
use editor::*;
use stash::*;
mod commits;
use commits::*;
mod history;
mod windows;
use history::*;
use windows::*;
mod repository;
use repository::*;
use tauri::Manager;
#[tauri::command]
async fn get_git_version() -> Result<String, versit_git_cli::GitError> {
    versit_git_cli::git_version().await
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(Repositories::new(app.handle()));
            Ok(())
        })
        .manage(Windows::default())
        .manage(Editors::default())
        .manage(CommitState::default())
        .on_window_event(windows::handle)
        .invoke_handler(tauri::generate_handler![
            commit_info,
            commit_drafts,
            save_commit_drafts,
            preview_commit,
            create_commit,
            repository_choices,
            choose_repository,
            open_repository,
            close_repository,
            detach_tab,
            focus_tab,
            dock_project,
            floating_tabs,
            get_git_version,
            refresh_repository,
            project_snapshot,
            read_diff,
            open_working_file,
            reload_working_file,
            save_working_file,
            external_editor,
            close_working_file,
            list_stashes,
            stash_diff,
            change_stash,
            preview_merge,
            change_merge,
            stage_conflict,
            list_branches,
            change_branch,
            compare_branches,
            git_log,
            commit_details,
            commit_diff,
            file_version,
            window_tab,
            save_window_state,
            open_main_tab
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Versit");
}
