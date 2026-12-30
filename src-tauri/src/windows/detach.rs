use super::{Floating, Tab, Windows, focus};
use crate::editor::Editors;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::{
    sync::oneshot,
    time::{Duration, timeout},
};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorBase {
    id: String,
    text: String,
    version: String,
    bom: bool,
    eol: String,
    read_only: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub struct EditorDraft {
    text: String,
    history: String,
}

const FAILED: &str = "Could not move the editor. Your edits are still in this window.";

#[tauri::command]
pub async fn detach_editor(
    window: WebviewWindow,
    windows: State<'_, Windows>,
    editors: State<'_, Editors>,
    repo_id: String,
    repository: String,
    file: EditorBase,
    draft: EditorDraft,
) -> Result<(), String> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    const LIMIT: usize = 2 * 1024 * 1024;
    if !window.label().starts_with("diff-")
        || window.label().starts_with("diff-editor-")
        || file.text.len() > LIMIT
        || draft.text.len() > LIMIT
        || draft.history.len() > 16 * 1024 * 1024
        || file.version.len() > 1024
        || file.eol.len() > 32
        || file.read_only.as_ref().is_some_and(|s| s.len() > 4096)
        || repository.len() > 16384
    {
        return Err(FAILED.into());
    }
    let (project_id, path) = editors
        .detach_target(&window, &repo_id, &file.id)
        .map_err(|_| FAILED)?;
    let id = format!("editor-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let label = format!("diff-{id}");
    let title = format!("{path} · Versit");
    let builder = WebviewWindowBuilder::new(
        window.app_handle(),
        &label,
        WebviewUrl::App("index.html".into()),
    );
    #[cfg(target_os = "linux")]
    let builder = builder.transient_for(&window).map_err(|_| FAILED)?;
    let builder = builder
        .title(title)
        .decorations(false)
        .visible(false)
        .inner_size(1180., 760.)
        .min_inner_size(780., 530.);
    let mut base = serde_json::to_value(&file).map_err(|_| FAILED)?;
    base["path"] = path.clone().into();
    let mut state = serde_json::Map::new();
    state.insert(
        "detachedEditor".into(),
        serde_json::json!({
            "root":{"repoId":repo_id,"path":repository},"file":base,"draft":draft
        }),
    );
    let entry = Floating {
        tab: Tab {
            id,
            project_id,
            repo_id: Some(repo_id),
            title: path,
            kind: "diff".into(),
            path: None,
            oid: None,
        },
        state,
        revision: 0,
    };
    let (tx, rx) = oneshot::channel();
    windows.0.lock().unwrap().insert(label.clone(), entry);
    windows.1.lock().unwrap().insert(label.clone(), tx);
    let Ok(child) = builder.build() else {
        windows.1.lock().unwrap().remove(&label);
        windows.0.lock().unwrap().remove(&label);
        return Err(FAILED.into());
    };
    // Only the source owns the session until CodeMirror has mounted the draft.
    let ready = matches!(timeout(Duration::from_secs(15), rx).await, Ok(Ok(())));
    windows.1.lock().unwrap().remove(&label);
    if ready && editors.transfer(window.label(), &label, &file.id) {
        if child.show().is_ok() {
            let _ = focus(&child);
            return Ok(());
        }
        editors.transfer(&label, window.label(), &file.id);
    }
    let _ = child.destroy();
    Err(FAILED.into())
}

#[tauri::command]
pub fn accept_editor(window: WebviewWindow, windows: State<'_, Windows>) -> Result<(), String> {
    windows
        .1
        .lock()
        .unwrap()
        .remove(window.label())
        .ok_or(FAILED)?
        .send(())
        .map_err(|_| FAILED.into())
}
