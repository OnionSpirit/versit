use crate::repository::Repositories;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{
    Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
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
pub struct Windows(Mutex<HashMap<String, Floating>>);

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

#[tauri::command]
pub async fn detach_tab(
    app: tauri::AppHandle,
    repos: State<'_, Repositories>,
    windows: State<'_, Windows>,
    entry: Floating,
) -> Result<(), String> {
    let tab = &entry.tab;
    if tab.id.len() > 96
        || !tab
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
        || !repos.has_project(&tab.project_id).await
    {
        return Err("Проект уже закрыт.".into());
    }
    let label = format!("tab-{}", tab.id);
    if let Some(win) = app.get_webview_window(&label) {
        return focus(&win);
    }
    let title = format!("{} · Versit", tab.title);
    windows.0.lock().unwrap().insert(label.clone(), entry);
    let result = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(title)
        .decorations(false)
        .inner_size(1180., 760.)
        .min_inner_size(780., 530.)
        .build();
    if let Err(e) = result {
        windows.0.lock().unwrap().remove(&label);
        return Err(e.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn window_tab(window: WebviewWindow, windows: State<'_, Windows>) -> Option<Floating> {
    windows.0.lock().unwrap().get(window.label()).cloned()
}
#[tauri::command]
pub fn floating_tabs(windows: State<'_, Windows>) -> Vec<Tab> {
    windows
        .0
        .lock()
        .unwrap()
        .values()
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
pub async fn focus_tab(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let target = app
        .get_webview_window(&format!("tab-{id}"))
        .ok_or("Вкладка уже возвращена")?;
    focus(&target)
}
#[tauri::command]
pub async fn open_main_tab(window: WebviewWindow, tab: Tab) -> Result<(), String> {
    if !authorized(&window, &tab.project_id) {
        return Err("Проект недоступен".into());
    }
    let main = window
        .get_webview_window("main")
        .ok_or("Главное окно недоступно")?;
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
        return Err("Закройте редактор файла перед закрытием проекта.".into());
    }
    let labels: Vec<_> = windows
        .0
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, entry)| entry.tab.project_id == project_id)
        .map(|(label, _)| label.clone())
        .collect();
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
        .state::<crate::editor::Editors>()
        .forget(window.label());
    if window.label() == "main" {
        window.app_handle().exit(0);
        return;
    }
    let entry = window
        .state::<Windows>()
        .0
        .lock()
        .unwrap()
        .remove(window.label());
    if let (Some(entry), Some(main)) = (entry, window.get_webview_window("main")) {
        let _ = main.emit("tab-returned", entry);
        let _ = focus(&main);
    }
}
