#![cfg(windows)]
#[cfg(test)]
mod tests {
    use std::path::Path;
    use versit_git_cli::windows_file::open;
    #[test]
    fn rejects_windows_aliases_and_internal_paths() {
        for name in [
            ".GIT",
            "file:stream",
            "SHORT~1",
            "trailing.",
            "trailing ",
            "CON.txt",
            "LPT1",
            "AUX",
        ] {
            assert!(
                open(Path::new("C:\\work"), Path::new(name), 1024).is_err(),
                "{name}"
            );
        }
        assert!(open(Path::new("C:\\work"), Path::new("..\\secrets"), 1024).is_err());
    }
}

#[cfg(test)]
mod file_tests {
    use std::{fs::OpenOptions, path::Path};
    use std::{
        io::Read,
        sync::atomic::{AtomicU64, Ordering},
    };
    use versit_git_cli::windows_file::open;
    static NEXT: AtomicU64 = AtomicU64::new(1);
    #[test]
    fn bounds_read_and_rejects_hardlinks() {
        let root = std::env::temp_dir().join(format!(
            "versit-win-read-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir(&root).unwrap();
        std::fs::write(root.join("file.txt"), b"safe\r\n").unwrap();
        assert!(open(&root, Path::new("file.txt"), 3).is_err());
        let (parents, mut file) = open(&root, Path::new("file.txt"), 1024).unwrap();
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"safe\r\n");
        assert!(
            OpenOptions::new()
                .write(true)
                .open(root.join("file.txt"))
                .is_err()
        );
        drop(file);
        drop(parents);
        std::fs::hard_link(root.join("file.txt"), root.join("alias.txt")).unwrap();
        assert!(open(&root, Path::new("file.txt"), 1024).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
