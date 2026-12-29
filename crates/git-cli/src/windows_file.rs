use crate::GitError;
use std::{
    fs::{File, OpenOptions},
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Component, Path},
};
use windows::Win32::{
    Foundation::HANDLE,
    Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE,
        GetFileInformationByHandle,
    },
};
type Result<T> = std::result::Result<T, GitError>;
fn failure() -> GitError {
    GitError {
        code: "fileUnavailable",
        message: "The file cannot be opened safely. Check its path, permissions and type.",
    }
}
fn component(name: &std::ffi::OsStr) -> Result<()> {
    let name = name.to_str().ok_or_else(failure)?;
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if name.is_empty()
        || name.contains([':', '~'])
        || name.ends_with(['.', ' '])
        || name.eq_ignore_ascii_case(".git")
        || name.chars().any(char::is_control)
        || matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
    {
        return Err(failure());
    }
    Ok(())
}
pub fn information(file: &File) -> Result<BY_HANDLE_FILE_INFORMATION> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
        .map_err(|_| failure())?;
    if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return Err(failure());
    }
    Ok(info)
}
pub fn open(root: &Path, relative: &Path, limit: u64) -> Result<(Vec<File>, File)> {
    if !root.is_absolute() {
        return Err(failure());
    }
    let names = relative
        .components()
        .map(|part| match part {
            Component::Normal(name) => {
                component(name)?;
                Ok(name)
            }
            _ => Err(failure()),
        })
        .collect::<Result<Vec<_>>>()?;
    if names.is_empty() {
        return Err(failure());
    }
    let mut path = root.to_path_buf();
    let mut parents = Vec::new();
    // Keep every directory open without delete sharing until the read finishes.
    for name in names {
        let parent = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
            .open(&path)
            .map_err(|_| failure())?;
        information(&parent)?;
        if !parent.metadata().map_err(|_| failure())?.is_dir() {
            return Err(failure());
        }
        parents.push(parent);
        path.push(name);
    }
    let file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ.0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(path)
        .map_err(|_| failure())?;
    let info = information(&file)?;
    let meta = file.metadata().map_err(|_| failure())?;
    if !meta.is_file() || meta.len() > limit || info.nNumberOfLinks != 1 {
        return Err(failure());
    }
    Ok((parents, file))
}
