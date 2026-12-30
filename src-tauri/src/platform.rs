use std::{fs, io, path::Path};

pub fn display_path(path: &Path) -> String {
    #[cfg(unix)]
    {
        path.to_string_lossy().into_owned()
    }
    #[cfg(windows)]
    {
        let path = path.to_string_lossy();
        if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
            return format!("//{}", rest.replace('\\', "/"));
        }
        path.strip_prefix(r"\\?\")
            .unwrap_or(&path)
            .replace('\\', "/")
    }
}

pub fn private_file() -> fs::OpenOptions {
    let mut options = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(windows::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT.0);
    }
    options
}

#[cfg(unix)]
pub fn identity(_: &Path, meta: &fs::Metadata) -> io::Result<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    Ok((meta.dev(), meta.ino()))
}

#[cfg(windows)]
pub fn identity(path: &Path, _: &fs::Metadata) -> io::Result<(u64, u64)> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS,
            FILE_FLAG_OPEN_REPARSE_POINT, GetFileInformationByHandle,
        },
    };
    let file = fs::OpenOptions::new()
        .access_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // The file owns the handle for the duration of this call.
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }?;
    let id = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
    if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 || id == 0 {
        return Err(io::Error::from(io::ErrorKind::InvalidInput));
    }
    Ok((info.dwVolumeSerialNumber.into(), id))
}

#[cfg(windows)]
pub async fn pick(
    window: &tauri::WebviewWindow,
    title: &'static str,
    folder: bool,
    start: Option<&Path>,
) -> Result<Option<std::path::PathBuf>, versit_git_cli::GitError> {
    use windows::{
        Win32::{
            Foundation::ERROR_CANCELLED,
            System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoTaskMemFree},
            UI::Shell::{
                FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PICKFOLDERS,
                FileOpenDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName,
                SIGDN_FILESYSPATH,
            },
        },
        core::{HRESULT, HSTRING},
    };
    let failure = || versit_git_cli::GitError {
        code: "dialog",
        message: "Could not open the system file picker.",
    };
    let (send, recv) = tokio::sync::oneshot::channel();
    let owner = window.clone();
    let start = start.map(display_path);
    // WebView2 initializes the UI thread as a COM single-threaded apartment.
    window
        .run_on_main_thread(move || {
            let result = (|| -> windows::core::Result<Option<std::path::PathBuf>> {
                let hwnd = owner
                    .hwnd()
                    .map_err(|_| windows::core::Error::from_win32())?;
                unsafe {
                    let dialog: IFileOpenDialog =
                        CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
                    dialog.SetTitle(&HSTRING::from(title))?;
                    dialog.SetOptions(
                        dialog.GetOptions()?
                            | FOS_FORCEFILESYSTEM
                            | FOS_NOCHANGEDIR
                            | if folder {
                                FOS_PICKFOLDERS
                            } else {
                                FOS_FILEMUSTEXIST
                            },
                    )?;
                    if let Some(start) = start {
                        let item: IShellItem = SHCreateItemFromParsingName(
                            &HSTRING::from(start.replace('/', "\\")),
                            None,
                        )?;
                        dialog.SetFolder(&item)?;
                    }
                    if let Err(e) = dialog.Show(Some(hwnd)) {
                        if e.code() == HRESULT::from_win32(ERROR_CANCELLED.0) {
                            return Ok(None);
                        }
                        return Err(e);
                    }
                    let text = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
                    let path = text.to_string();
                    CoTaskMemFree(Some(text.0.cast()));
                    Ok(Some(path?.into()))
                }
            })()
            .map_err(|_| failure());
            let _ = send.send(result);
        })
        .map_err(|_| failure())?;
    recv.await.map_err(|_| failure())?
}

#[cfg(target_os = "macos")]
pub async fn pick(
    window: &tauri::WebviewWindow,
    title: &'static str,
    folder: bool,
    start: Option<&Path>,
) -> Result<Option<std::path::PathBuf>, versit_git_cli::GitError> {
    let failure = || versit_git_cli::GitError {
        code: "dialog",
        message: "Could not open the system file picker.",
    };
    let (send, recv) = tokio::sync::oneshot::channel();
    let start = start.map(Path::to_owned);
    // Cocoa panels must be opened on the application thread.
    window
        .run_on_main_thread(move || {
            let mut dialog = rfd::FileDialog::new().set_title(title);
            if let Some(start) = start {
                dialog = dialog.set_directory(start);
            }
            let selected = if folder {
                dialog.pick_folder()
            } else {
                dialog.pick_file()
            };
            let _ = send.send(selected);
        })
        .map_err(|_| failure())?;
    recv.await.map_err(|_| failure())
}
