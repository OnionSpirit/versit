#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod patch_transport;
mod platform;
mod sync;
use sync::*;
mod patches;
use patches::*;
mod replay;
use replay::*;
mod merge;
use merge::*;
mod editor;
#[cfg_attr(windows, path = "editor_file_windows.rs")]
mod editor_file;
#[cfg_attr(windows, path = "external_editors_windows.rs")]
#[cfg_attr(target_os = "macos", path = "external_editors_macos.rs")]
mod external_editors;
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
    if let Some(code) = versit_git_cli::replay::editor_helper() {
        std::process::exit(code);
    }
    tauri::Builder::default()
        .setup(|app| {
            app.manage(Repositories::new(app.handle()));
            Ok(())
        })
        .manage(Patches::default())
        .manage(Windows::default())
        .manage(Transfers::default())
        .manage(Editors::default())
        .manage(CommitState::default())
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                // A window can be mapped before WebKit has a focusable document.
                let _ = view.window().set_focus();
                let _ = view.set_focus();
                #[cfg(target_os = "linux")]
                if view.label() != "main" {
                    let window = view.window();
                    let _ = view.run_on_main_thread(move || {
                        use gtk::prelude::GtkWindowExt;
                        if let Ok(native) = window.gtk_window() {
                            native.set_transient_for(None::<&gtk::Window>);
                        }
                    });
                }
            }
        })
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
            open_repository_instance,
            set_repository_tracking,
            known_branches,
            change_known_branch,
            compare_known_branches,
            known_branch_diff,
            revoke_repository_trust,
            close_repository,
            detach_tab,
            detach_editor,
            accept_editor,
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
            list_external_editors,
            close_working_file,
            list_stashes,
            stash_diff,
            change_stash,
            list_remotes,
            sync_range,
            preview_push,
            change_sync,
            cancel_transfer,
            choose_destination,
            create_repository,
            preview_replay,
            change_replay,
            list_patches,
            export_patch,
            read_patch,
            save_patch,
            delete_patch,
            create_patch,
            preview_patch,
            apply_patch,
            open_conflict_window,
            conflict_windows,
            request_conflict_abort,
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
