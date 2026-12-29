use serde::Serialize;
use std::{
    io::Read,
    os::windows::process::CommandExt,
    path::Path,
    process::{Command, Stdio},
};
use versit_git_cli::{
    GitError,
    commit::fingerprint,
    windows_file::{information, open},
};
type Result<T> = std::result::Result<T, GitError>;
const LIMIT: usize = 2 * 1024 * 1024;
fn failure() -> GitError {
    GitError {
        code: "editorFile",
        message: "The file cannot be opened safely. Check its path, permissions and type.",
    }
}
fn unsupported() -> GitError {
    GitError {
        code: "unsupportedPlatform",
        message: "Saving and staging edited files are not yet available in the Windows preview. Use an external editor.",
    }
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Buffer {
    pub text: String,
    pub version: String,
    pub read_only: Option<String>,
    pub bom: bool,
    pub eol: String,
}
pub fn read(root: &Path, relative: &Path) -> Result<Buffer> {
    let (_parents, file) = open(root, relative, LIMIT as u64)?;
    let info = information(&file)?;
    let mut bytes = Vec::new();
    file.take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| failure())?;
    if bytes.len() > LIMIT {
        return Err(failure());
    }
    let bom = bytes.starts_with(b"\xef\xbb\xbf");
    let data = if bom { &bytes[3..] } else { &bytes };
    let crlf = data.windows(2).filter(|pair| *pair == b"\r\n").count();
    let lf = data.iter().filter(|b| **b == b'\n').count();
    let cr = data.iter().filter(|b| **b == b'\r').count();
    let mixed = cr != crlf || (crlf > 0 && crlf != lf);
    Ok(Buffer {
        text: String::from_utf8_lossy(data).replace("\r\n", "\n"),
        version: fingerprint(format!("{}:{}:{}:{}", info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow, fingerprint(&bytes)).as_bytes()),
        read_only: Some("The Windows preview opens working files read-only. Use an external editor to save changes.".into()),
        bom,
        eol: if mixed { "mixed" } else if crlf > 0 { "CRLF" } else { "LF" }.into(),
    })
}
pub fn save(_: &Path, _: &Path, _: &str, _: &str) -> Result<Buffer> {
    Err(unsupported())
}
pub fn verified_bytes(_: &Path, _: &Path, _: &str) -> Result<Vec<u8>> {
    Err(unsupported())
}
pub fn launch(root: &Path, relative: &Path, executable: &Path) -> Result<()> {
    let (_parents, _file) = open(root, relative, LIMIT as u64)?;
    if !executable.is_absolute()
        || !executable
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        || !executable.metadata().is_ok_and(|meta| meta.is_file())
    {
        return Err(failure());
    }
    let mut child = Command::new(executable)
        .arg(root.join(relative))
        .current_dir(root)
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| failure())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
