use gtk::{gio, prelude::*};
use serde::Serialize;
use std::{collections::HashSet, path::Path};
use versit_git_cli::GitError;

#[derive(Serialize)]
pub struct ExternalEditor {
    id: String,
    name: String,
}

fn text_editor(categories: &str) -> bool {
    categories.split(';').any(|value| value == "TextEditor")
}

fn applications() -> Vec<gio::AppInfo> {
    let associated: HashSet<_> = gio::AppInfo::all_for_type("text/plain")
        .into_iter()
        .filter_map(|app| app.id().map(|id| id.to_string()))
        .collect();
    gio::AppInfo::all()
        .into_iter()
        .filter(|app| {
            app.should_show()
                && (app.supports_files() || app.supports_uris())
                && app.id().is_some_and(|id| {
                    associated.contains(id.as_str())
                        || app
                            .downcast_ref::<gio::DesktopAppInfo>()
                            .and_then(|desktop| desktop.categories())
                            .is_some_and(|categories| text_editor(&categories))
                })
        })
        .collect()
}

pub fn list() -> Vec<ExternalEditor> {
    let mut editors: Vec<_> = applications()
        .into_iter()
        .filter_map(|app| {
            Some(ExternalEditor {
                id: app.id()?.to_string(),
                name: app.display_name().to_string(),
            })
        })
        .collect();
    editors.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then(a.id.cmp(&b.id))
    });
    editors.dedup_by(|a, b| a.id == b.id);
    editors
}

pub fn launch(id: &str, path: &Path) -> Result<(), GitError> {
    let unavailable = || GitError {
        code: "externalEditor",
        message: "The selected editor is unavailable. Choose an installed editor again.",
    };
    if id.len() > 1024 || !path.is_absolute() {
        return Err(unavailable());
    }
    let app = applications()
        .into_iter()
        .find(|app| app.id().is_some_and(|installed| installed == id))
        .ok_or_else(unavailable)?;
    app.launch(&[gio::File::for_path(path)], None::<&gio::AppLaunchContext>)
        .map_err(|_| unavailable())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_the_exact_text_editor_category() {
        assert!(text_editor("Utility;TextEditor;Development;"));
        assert!(!text_editor("Utility;NotTextEditor;"));
        assert!(!text_editor(""));
    }

    #[test]
    fn rejects_relative_paths_before_discovery_or_launch() {
        assert!(launch("editor.desktop", Path::new("file.txt")).is_err());
    }

    #[test]
    fn rejects_unregistered_ids_and_arbitrary_commands() {
        assert!(launch("/bin/sh -c echo test", Path::new("/tmp/file.txt")).is_err());
    }
}
