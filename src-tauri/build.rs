fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "repository_choices",
            "choose_repository",
            "open_repository",
            "close_repository",
            "detach_tab",
            "focus_tab",
            "dock_project",
            "floating_tabs",
            "get_git_version",
            "refresh_repository",
            "project_snapshot",
            "read_diff",
            "list_branches",
            "git_log",
            "commit_details",
            "commit_diff",
            "file_version",
            "window_tab",
            "save_window_state",
            "open_main_tab",
        ]),
    ))
    .expect("failed to build Tauri application metadata");
}
