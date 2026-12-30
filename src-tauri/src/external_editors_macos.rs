use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use versit_git_cli::GitError;

#[derive(Serialize)]
pub struct ExternalEditor {
    id: String,
    name: String,
}
const EDITORS: [(&str, &str, &str); 3] = [
    (
        "macos-textedit",
        "TextEdit",
        "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit",
    ),
    (
        "macos-vscode",
        "Visual Studio Code",
        "/Applications/Visual Studio Code.app/Contents/MacOS/Electron",
    ),
    (
        "macos-sublime",
        "Sublime Text",
        "/Applications/Sublime Text.app/Contents/MacOS/sublime_text",
    ),
];
fn executable(id: &str) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    let (_, _, file) = EDITORS.iter().find(|(candidate, _, _)| *candidate == id)?;
    let path = PathBuf::from(file);
    path.metadata()
        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .then_some(path)
}
pub fn list() -> Vec<ExternalEditor> {
    EDITORS
        .iter()
        .filter_map(|(id, name, _)| {
            executable(id).map(|_| ExternalEditor {
                id: (*id).into(),
                name: (*name).into(),
            })
        })
        .collect()
}
pub fn launch(id: &str, path: &Path) -> Result<(), GitError> {
    let unavailable = || GitError {
        code: "externalEditor",
        message: "The selected editor is unavailable. Choose an installed editor again.",
    };
    if !path.is_absolute() {
        return Err(unavailable());
    }
    let mut child = Command::new(executable(id).ok_or_else(unavailable)?)
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| unavailable())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_arbitrary_programs_and_relative_files() {
        assert!(executable("/bin/sh").is_none());
        assert!(launch("macos-textedit", Path::new("relative.txt")).is_err());
    }
}
