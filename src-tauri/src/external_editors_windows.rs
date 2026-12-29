use serde::Serialize;
use std::{
    os::windows::{ffi::OsStringExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use versit_git_cli::GitError;

#[derive(Serialize)]
pub struct ExternalEditor {
    id: String,
    name: String,
}
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
}
fn notepad() -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let length = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    if length == 0 || length >= buffer.len() {
        return None;
    }
    let path = PathBuf::from(std::ffi::OsString::from_wide(&buffer[..length])).join("notepad.exe");
    (path.is_absolute() && path.is_file()).then_some(path)
}
pub fn list() -> Vec<ExternalEditor> {
    notepad()
        .map(|_| {
            vec![ExternalEditor {
                id: "windows-notepad".into(),
                name: "Notepad".into(),
            }]
        })
        .unwrap_or_default()
}
pub fn launch(id: &str, path: &Path) -> Result<(), GitError> {
    let unavailable = || GitError {
        code: "externalEditor",
        message: "The selected editor is unavailable. Choose an installed editor again.",
    };
    if id != "windows-notepad" || !path.is_absolute() {
        return Err(unavailable());
    }
    let mut child = Command::new(notepad().ok_or_else(unavailable)?)
        .arg(path)
        .creation_flags(0x08000000)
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
        assert!(launch("windows-notepad", Path::new("relative.txt")).is_err());
        assert!(launch("cmd.exe /c", Path::new("C:\\work\\file.txt")).is_err());
    }
}
