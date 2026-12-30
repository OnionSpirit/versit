use super::{Floating, Tab, Windows, authorized, focus};
use crate::repository::Repositories;
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[tauri::command]
pub async fn open_conflict_window(
    window: WebviewWindow,
    repos: State<'_, Repositories>,
    windows: State<'_, Windows>,
    repo_id: String,
    file_id: Option<String>,
) -> Result<(), String> {
    let project = repos
        .project_for_root(&repo_id)
        .await
        .map_err(|e| e.message.to_owned())?;
    if !authorized(&window, &project)
        || repo_id.len() > 96
        || !repo_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
        || file_id.as_ref().is_some_and(|id| id.len() > 1024)
    {
        return Err("The repository is unavailable in this window.".into());
    }
    let label = format!("conflict-{repo_id}");
    if let Some(target) = window.get_webview_window(&label) {
        if let Some(id) = &file_id {
            target
                .emit("conflict-file-requested", id)
                .map_err(|error| error.to_string())?;
        }
        return focus(&target);
    }
    repos
        .with_root(&repo_id, |root| async move {
            let state = versit_git_cli::merge::state(&root).await?;
            if state.conflicts.is_empty() {
                return Err(versit_git_cli::GitError {
                    code: "noConflicts",
                    message: "There are no unresolved files. Refresh the operation.",
                });
            }
            Ok(())
        })
        .await
        .map_err(|e| e.message.to_owned())?;
    let requested = file_id.clone();
    let mut state = serde_json::Map::new();
    if let Some(file_id) = file_id {
        state.insert("conflictFileId".into(), file_id.into());
    }
    let entry = Floating {
        tab: Tab {
            id: label.clone(),
            project_id: project,
            title: "Resolve conflicts".into(),
            kind: "conflict".into(),
            repo_id: Some(repo_id),
            path: None,
            oid: None,
        },
        state,
        revision: 0,
    };
    let builder = WebviewWindowBuilder::new(
        window.app_handle(),
        &label,
        WebviewUrl::App("index.html".into()),
    );
    #[cfg(unix)]
    let builder = builder.transient_for(&window).map_err(|e| e.to_string())?;
    // Reserving the label and installing authorization is one operation.
    // A second caller must never replace a live resolver's registration.
    if !reserve(&mut windows.0.lock().unwrap(), label.clone(), entry) {
        if let Some(target) = window.get_webview_window(&label) {
            if let Some(id) = requested {
                target
                    .emit("conflict-file-requested", id)
                    .map_err(|error| error.to_string())?;
            }
            return focus(&target);
        }
        return Ok(());
    }
    let created = builder
        .title("Resolve conflicts · Versit")
        .decorations(false)
        .focused(true)
        .inner_size(1320., 800.)
        .min_inner_size(880., 580.)
        .build();
    match created {
        Ok(target) => {
            let _ = focus(&target);
            Ok(())
        }
        Err(error) => {
            windows.0.lock().unwrap().remove(&label);
            Err(error.to_string())
        }
    }
}

fn reserve(
    registry: &mut std::collections::HashMap<String, Floating>,
    label: String,
    entry: Floating,
) -> bool {
    use std::collections::hash_map::Entry;
    if let Entry::Vacant(slot) = registry.entry(label) {
        slot.insert(entry);
        true
    } else {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn entry(repo: &str) -> Floating {
        serde_json::from_value(serde_json::json!({"tab":{"id":"conflict", "projectId":"project", "title":"Resolve conflicts", "kind":"conflict", "repoId":repo}, "state": {}})).unwrap()
    }
    #[test]
    fn reservation_never_replaces_a_live_resolver() {
        let mut registry = std::collections::HashMap::new();
        assert!(reserve(&mut registry, "conflict-a".into(), entry("a")));
        assert!(!reserve(&mut registry, "conflict-a".into(), entry("b")));
        assert_eq!(registry["conflict-a"].tab.repo_id.as_deref(), Some("a"));
        assert!(reserve(&mut registry, "conflict-b".into(), entry("b")));
    }
}
