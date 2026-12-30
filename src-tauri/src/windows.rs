use crate::repository::Repositories;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{
    Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
mod conflicts;
mod detach;
pub use conflicts::*;
pub use detach::*;
type Values = serde_json::Map<String, serde_json::Value>;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tab {
    id: String,
    project_id: String,
    title: String,
    kind: String,
    repo_id: Option<String>,
    path: Option<String>,
    oid: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Floating {
    tab: Tab,
    state: Values,
    #[serde(skip)]
    revision: u64,
}
#[derive(Default)]
pub struct Windows(
    Mutex<HashMap<String, Floating>>,
    Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>,
);

impl Windows {
    pub(crate) fn repository_labels(&self, project_id: &str, repo_id: &str) -> Vec<String> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, entry)| {
                entry.tab.project_id == project_id && entry.tab.repo_id.as_deref() == Some(repo_id)
            })
            .map(|(label, _)| label.clone())
            .collect()
    }
}

pub(crate) fn authorized_repository(
    window: &WebviewWindow,
    project_id: &str,
    repo_id: &str,
) -> bool {
    window.label() == "main"
        || window
            .state::<Windows>()
            .0
            .lock()
            .unwrap()
            .get(window.label())
            .is_some_and(|entry| repository_binding(entry, project_id, repo_id))
}

fn repository_binding(entry: &Floating, project_id: &str, repo_id: &str) -> bool {
    entry.tab.project_id == project_id
        && entry.tab.repo_id.as_deref() == Some(repo_id)
        && matches!(entry.tab.kind.as_str(), "log" | "conflict")
        && entry.tab.path.is_none()
        && entry.tab.oid.is_none()
}

pub(crate) fn working_preview(
    window: &WebviewWindow,
    repo_id: &str,
    file_id: &str,
    generation: &str,
    layer: versit_git_cli::Layer,
) -> Option<String> {
    let windows = window.state::<Windows>();
    let registry = windows.0.lock().unwrap();
    let entry = registry.get(window.label())?;
    let preview = entry.state.get("working")?;
    if entry.tab.kind != "diff"
        || entry.tab.repo_id.as_deref() != Some(repo_id)
        || preview.get("id")?.as_str()? != file_id
        || preview.get("generation")?.as_str()? != generation
        || preview.get("layer")? != &serde_json::to_value(layer).ok()?
    {
        return None;
    }
    Some(preview.get("fingerprint")?.as_str()?.to_owned())
}

// Editor access is bound to the immutable comparison files supplied on detach.
// A diff may contain files from several repositories in the same project.
pub(crate) fn editor_preview(
    window: &WebviewWindow,
    repo_id: &str,
    file_id: &str,
    generation: &str,
    oid: Option<&str>,
    parent: Option<&str>,
) -> bool {
    let windows = window.state::<Windows>();
    let registry = windows.0.lock().unwrap();
    registry
        .get(window.label())
        .is_some_and(|entry| editor_binding(entry, repo_id, file_id, generation, oid, parent))
}
fn editor_binding(
    entry: &Floating,
    repo_id: &str,
    file_id: &str,
    generation: &str,
    oid: Option<&str>,
    parent: Option<&str>,
) -> bool {
    if entry.tab.kind != "diff" {
        return false;
    }
    if let Some(working) = entry.state.get("working") {
        return oid.is_none()
            && parent.is_none()
            && working.get("repoId").and_then(|v| v.as_str()) == Some(repo_id)
            && working.get("id").and_then(|v| v.as_str()) == Some(file_id)
            && working.get("generation").and_then(|v| v.as_str()) == Some(generation);
    }
    generation.is_empty()
        && oid.is_some()
        && entry
            .state
            .get("diffFiles")
            .and_then(|v| v.as_array())
            .is_some_and(|files| {
                files.iter().any(|file| {
                    file.get("repoId").and_then(|v| v.as_str()) == Some(repo_id)
                        && file.get("id").and_then(|v| v.as_str()) == Some(file_id)
                        && file.get("oid").and_then(|v| v.as_str()) == oid
                        && file.get("parent").is_some_and(|v| match parent {
                            Some(parent) => v.as_str() == Some(parent),
                            None => v.is_null(),
                        })
                })
            })
}

pub fn authorized(window: &WebviewWindow, project_id: &str) -> bool {
    window.label() == "main"
        || window
            .state::<Windows>()
            .0
            .lock()
            .unwrap()
            .get(window.label())
            .is_some_and(|entry| entry.tab.project_id == project_id)
}

fn focus(win: &WebviewWindow) -> Result<(), String> {
    if win.is_minimized().unwrap_or(false) {
        win.unminimize().map_err(|e| e.to_string())?;
    }
    win.set_focus().map_err(|e| e.to_string())
}

// A child comparison may only narrow its parent's original file list.
fn can_detach_file(source: &Floating, child: &Floating) -> bool {
    let Some([selected]) = child
        .state
        .get("diffFiles")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
    else {
        return false;
    };
    source.tab.kind == "diff"
        && child.tab.kind == "diff"
        && !source.state.contains_key("working")
        && !child.state.contains_key("working")
        && source.tab.project_id == child.tab.project_id
        && selected.get("repoId").and_then(|v| v.as_str()) == child.tab.repo_id.as_deref()
        && source
            .state
            .get("diffFiles")
            .and_then(|v| v.as_array())
            .is_some_and(|files| files.contains(selected))
}

#[tauri::command]
pub async fn detach_tab(
    app: tauri::AppHandle,
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    windows: State<'_, Windows>,
    entry: Floating,
) -> Result<(), String> {
    let tab = &entry.tab;
    if !authorized(&window, &tab.project_id)
        || (window.label() != "main" && (tab.kind != "diff" || entry.state.contains_key("working")))
        || !matches!(tab.kind.as_str(), "project" | "log" | "file" | "diff")
        || serde_json::to_vec(&entry.state).map_or(true, |bytes| bytes.len() > 2 * 1024 * 1024)
        || tab.id.starts_with("editor-")
        || tab.id.len() > 96
        || !tab
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
        || !repos.has_project(&tab.project_id).await
    {
        return Err("The project is already closed.".into());
    }
    if window.label().starts_with("diff-")
        && !windows
            .0
            .lock()
            .unwrap()
            .get(window.label())
            .is_some_and(|source| can_detach_file(source, &entry))
    {
        return Err("File is outside the current comparison.".into());
    }
    if let Some(repo_id) = &tab.repo_id {
        if repos.project_for_root(repo_id).await.ok().as_deref() != Some(tab.project_id.as_str()) {
            return Err("Repository unavailable in this project.".into());
        }
    }
    let label = format!(
        "{}-{}",
        if tab.kind == "diff" { "diff" } else { "tab" },
        tab.id
    );
    if let Some(win) = app.get_webview_window(&label) {
        return focus(&win);
    }
    let title = format!("{} · Versit", tab.title);
    // Give the compositor an activation parent while mapping the new window.
    // Once loaded it becomes independent, like any other repository window.
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()));
    #[cfg(target_os = "linux")]
    let builder = builder
        .transient_for(&window)
        .map_err(|error| error.to_string())?;
    windows.0.lock().unwrap().insert(label.clone(), entry);
    let result = builder
        .title(title)
        .decorations(false)
        .focused(true)
        .inner_size(1180., 760.)
        .min_inner_size(780., 530.)
        .build();
    match result {
        Ok(win) => {
            // A compositor may decline activation. The new window still exists.
            let _ = focus(&win);
            Ok(())
        }
        Err(e) => {
            windows.0.lock().unwrap().remove(&label);
            Err(e.to_string())
        }
    }
}

#[tauri::command]
pub fn window_tab(window: WebviewWindow, windows: State<'_, Windows>) -> Option<Floating> {
    let mut registry = windows.0.lock().unwrap();
    let entry = registry.get_mut(window.label())?;
    if window.label().starts_with("diff-editor-") {
        // The handoff is one-shot. Never keep a second copy of the draft.
        return Some(Floating {
            tab: entry.tab.clone(),
            state: std::mem::take(&mut entry.state),
            revision: 0,
        });
    }
    Some(entry.clone())
}
#[tauri::command]
pub fn floating_tabs(windows: State<'_, Windows>) -> Vec<Tab> {
    windows
        .0
        .lock()
        .unwrap()
        .values()
        .filter(|entry| entry.tab.kind != "conflict")
        .map(|entry| entry.tab.clone())
        .collect()
}
#[tauri::command]
pub fn save_window_state(
    window: WebviewWindow,
    windows: State<'_, Windows>,
    state: Values,
    revision: u64,
) {
    if let Some(entry) = windows.0.lock().unwrap().get_mut(window.label()) {
        if revision > entry.revision {
            entry.state = state;
            entry.revision = revision;
        }
    }
}
#[tauri::command]
pub async fn focus_tab(
    app: tauri::AppHandle,
    id: String,
    branches: Option<bool>,
) -> Result<(), String> {
    let target = app
        .get_webview_window(&format!("tab-{id}"))
        .ok_or("The tab has already been docked")?;
    focus(&target)?;
    if branches == Some(true) {
        target
            .emit_to(target.label(), "open-branches", ())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[tauri::command]
pub async fn open_main_tab(window: WebviewWindow, tab: Tab) -> Result<(), String> {
    if !authorized(&window, &tab.project_id) {
        return Err("The project is unavailable".into());
    }
    let main = window
        .get_webview_window("main")
        .ok_or("The main window is unavailable")?;
    main.emit("open-tab", tab).map_err(|e| e.to_string())?;
    focus(&main)
}
#[tauri::command]
pub async fn dock_project(
    app: tauri::AppHandle,
    windows: State<'_, Windows>,
    project_id: String,
) -> Result<(), String> {
    if app.state::<crate::editor::Editors>().editing(&project_id) {
        return Err("Close the file editor before closing the project.".into());
    }
    let labels: Vec<_> = windows
        .0
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, entry)| entry.tab.project_id == project_id)
        .map(|(label, _)| label.clone())
        .collect();
    if labels.iter().any(|label| {
        app.state::<crate::sync::Transfers>()
            .busy_window(label)
            .is_some()
    }) {
        return Err("Wait for synchronization to finish or cancel the operation.".into());
    }
    for label in labels {
        if let Some(win) = app.get_webview_window(&label) {
            win.destroy().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn handle(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if let Some(label) = window
            .state::<crate::sync::Transfers>()
            .busy_window(window.label())
        {
            api.prevent_close();
            if let Some(target) = window.get_webview_window(&label) {
                let _ = focus(&target);
            }
            return;
        }
        if let Some(label) = window
            .state::<crate::editor::Editors>()
            .open_window(window.label())
        {
            api.prevent_close();
            if let Some(target) = window.get_webview_window(&label) {
                let _ = focus(&target);
            }
            let _ = window.emit_to(label, "close-editor-requested", ());
        }
    }
    if !matches!(event, WindowEvent::Destroyed) {
        return;
    }
    window
        .state::<Windows>()
        .1
        .lock()
        .unwrap()
        .remove(window.label());
    // Remove authorization before forgetting the editor session. A pending
    // open rechecks this registry while holding the editor lock.
    let entry = window
        .state::<Windows>()
        .0
        .lock()
        .unwrap()
        .remove(window.label());
    window
        .state::<crate::editor::Editors>()
        .forget(window.label());
    if window.label() == "main" {
        window.app_handle().exit(0);
        return;
    }
    if let (Some(entry), Some(main)) = (entry, window.get_webview_window("main")) {
        if entry.tab.kind == "conflict" {
            let _ = main.emit("conflict-windows-changed", ());
            return;
        }
        if entry.tab.kind == "diff" {
            return;
        }
        let _ = main.emit("tab-returned", entry);
        let _ = focus(&main);
    }
}

#[cfg(test)]
mod editor_binding_tests {
    use super::*;
    fn entry(state: serde_json::Value) -> Floating {
        serde_json::from_value(serde_json::json!({"tab":{"id":"diff", "projectId":"project", "title":"file", "kind":"diff", "repoId":"root"}, "state":state})).unwrap()
    }
    #[test]
    fn conflict_authorization_is_bound_to_one_repository() {
        let mut entry = entry(serde_json::json!({}));
        entry.tab.kind = "conflict".into();
        assert!(repository_binding(&entry, "project", "root"));
        assert!(!repository_binding(&entry, "project", "sibling"));
        assert!(!repository_binding(&entry, "other-project", "root"));
        entry.tab.path = Some("file.rs".into());
        assert!(!repository_binding(&entry, "project", "root"));
    }
    #[test]
    fn detached_child_must_be_one_original_comparison() {
        let file = serde_json::json!({"repoId":"root","id":"file","oid":"hash","parent":null});
        let source = entry(serde_json::json!({"diffFiles":[file,{"repoId":"child","id":"other"}]}));
        let mut child = entry(serde_json::json!({"diffFiles":[file]}));
        assert!(can_detach_file(&source, &child));
        assert!(!can_detach_file(&source, &source));
        child.state.get_mut("diffFiles").unwrap()[0]["oid"] = serde_json::json!("unrelated");
        assert!(!can_detach_file(&source, &child));
    }
    #[test]
    fn editor_binding_limits_working_files_and_generation() {
        let e =
            entry(serde_json::json!({"working":{"repoId":"root","id":"file","generation":"2"}}));
        assert!(editor_binding(&e, "root", "file", "2", None, None));
        assert!(!editor_binding(&e, "root", "other", "2", None, None));
        assert!(!editor_binding(&e, "root", "file", "1", None, None));
        assert!(!editor_binding(&e, "other", "file", "2", None, None));
        assert!(!editor_binding(&e, "root", "file", "2", Some("hash"), None));
    }
    #[test]
    fn editor_binding_accepts_only_original_historical_comparisons_across_roots() {
        let e = entry(
            serde_json::json!({"diffFiles":[{"repoId":"root","id":"file","oid":"hash","parent":null},{"repoId":"child","id":"other","oid":"childhash","parent":"base"}]}),
        );
        assert!(editor_binding(&e, "root", "file", "", Some("hash"), None));
        assert!(editor_binding(
            &e,
            "child",
            "other",
            "",
            Some("childhash"),
            Some("base")
        ));
        assert!(!editor_binding(
            &e,
            "child",
            "other",
            "",
            Some("hash"),
            Some("base")
        ));
        assert!(!editor_binding(
            &e,
            "child",
            "other",
            "",
            Some("childhash"),
            None
        ));
        assert!(!editor_binding(
            &e,
            "root",
            "other",
            "",
            Some("childhash"),
            Some("base")
        ));
        assert!(!editor_binding(&e, "root", "file", "1", Some("hash"), None));
    }
}
