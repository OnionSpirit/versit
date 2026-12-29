use std::ffi::{OsStr, OsString};

pub(crate) fn unsupported() -> crate::GitError {
    crate::GitError {
        code: "unsupportedPlatform",
        message: "This operation is not yet available on Windows.",
    }
}
pub(crate) fn path_bytes(bytes: &[u8]) -> Result<&OsStr, crate::GitError> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        Ok(OsStr::from_bytes(bytes))
    }
    #[cfg(windows)]
    {
        std::str::from_utf8(bytes)
            .map(OsStr::new)
            .map_err(|_| crate::GitError {
                code: "invalidGitOutput",
                message: "Git returned a non-UTF-8 path.",
            })
    }
}
pub(crate) fn owned_path_bytes(bytes: Vec<u8>) -> Result<OsString, crate::GitError> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        Ok(OsString::from_vec(bytes))
    }
    #[cfg(windows)]
    {
        Ok(path_bytes(&bytes)?.to_os_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_unicode_paths_exact() {
        let bytes = "folder/файл.txt".as_bytes();
        assert_eq!(path_bytes(bytes).unwrap(), OsStr::new("folder/файл.txt"));
        assert_eq!(
            owned_path_bytes(bytes.to_vec()).unwrap(),
            OsString::from("folder/файл.txt")
        );
    }
    #[cfg(windows)]
    #[test]
    fn refuses_invalid_utf8_paths() {
        assert!(path_bytes(b"bad\xff").is_err());
        assert!(owned_path_bytes(b"bad\xff".to_vec()).is_err());
    }
}
