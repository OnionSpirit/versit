use crate::platform::{display_path, identity, private_file};
#[cfg(target_os = "linux")]
use gtk::prelude::*;
use serde::{Deserialize, Serialize};
#[cfg(unix)]
use std::os::unix::ffi::OsStringExt;
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::{Manager, State};
#[cfg(target_os = "linux")]
use tokio::sync::oneshot;
use tokio::sync::{Mutex, Semaphore};
use versit_git_cli::{GitError, Layer, Patch, Status};

type Result<T> = std::result::Result<T, GitError>;
fn error(code: &'static str, message: &'static str) -> GitError {
    GitError { code, message }
}
fn stale() -> GitError {
    error("stale", "The repository state changed. Refresh the list.")
}
fn missing() -> GitError {
    error(
        "missing",
        "The folder is unavailable or has been replaced. Select it again.",
    )
}
static SERIAL: AtomicU64 = AtomicU64::new(1);
fn next_id() -> String {
    SERIAL.fetch_add(1, Ordering::Relaxed).to_string()
}

mod disk_path {
    use super::*;
    use serde::{Deserializer, Serializer};
    pub fn serialize<S: Serializer>(
        path: &Path,
        serializer: S,
    ) -> std::result::Result<S::Ok, S::Error> {
        if let Some(text) = path.to_str() {
            serializer.serialize_str(text)
        } else {
            #[cfg(unix)]
            return serializer.serialize_bytes(path.as_os_str().as_encoded_bytes());
            #[cfg(windows)]
            return Err(serde::ser::Error::custom("Unsupported Windows path."));
        }
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> std::result::Result<PathBuf, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Stored {
            Text(String),
            #[cfg(unix)]
            Bytes(Vec<u8>),
        }
        Ok(match Stored::deserialize(deserializer)? {
            Stored::Text(text) => PathBuf::from(text),
            #[cfg(unix)]
            Stored::Bytes(bytes) => PathBuf::from(std::ffi::OsString::from_vec(bytes)),
        })
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
struct DiskPath(#[serde(with = "disk_path")] PathBuf);
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Root {
    #[serde(with = "disk_path")]
    path: PathBuf,
    directory: (u64, u64),
    marker: (u64, u64),
    link: Option<Vec<u8>>,
    git_directory: (DiskPath, u64, u64),
    common_directory: (DiskPath, u64, u64),
}
impl Root {
    // No Git invocations before explicit trust. Do not silently search parent directories.
    fn inspect(path: &Path) -> Result<Self> {
        let path = path.canonicalize().map_err(|_| missing())?;
        let dir = path.metadata().map_err(|_| missing())?;
        let git = path.join(".git");
        let marker = git.symlink_metadata().map_err(|_| {
            if path.join("HEAD").is_file() && path.join("objects").is_dir() {
                error(
                    "bare",
                    "Bare repositories have no working copy. Select a working folder.",
                )
            } else {
                error(
                    "noRoot",
                    "Select the root folder of a working copy containing .git.",
                )
            }
        })?;
        let marker_id = identity(&git, &marker).map_err(|_| missing())?;
        let link = if marker.is_file() && marker.len() <= 8192 {
            let mut contents = Vec::new();
            private_file()
                .read(true)
                .open(&git)
                .map_err(|_| missing())?
                .take(8193)
                .read_to_end(&mut contents)
                .map_err(|_| missing())?;
            if contents.len() > 8192 || !contents.starts_with(b"gitdir: ") {
                return Err(error("invalidMarker", "Invalid .git file format."));
            }
            Some(contents)
        } else if marker.is_dir() {
            None
        } else {
            return Err(error("invalidMarker", "Unsupported .git entry type."));
        };
        let git_path = if let Some(contents) = &link {
            path.join(path_from_marker(&contents[b"gitdir: ".len()..])?)
        } else {
            git
        };
        let git_directory = directory_identity(&git_path)?;
        let common_marker = git_directory.0.0.join("commondir");
        let common_directory = match fs::symlink_metadata(&common_marker) {
            Ok(metadata) if metadata.is_file() && metadata.len() <= 8192 => {
                let mut bytes = Vec::new();
                private_file()
                    .read(true)
                    .open(&common_marker)
                    .map_err(|_| missing())?
                    .take(8193)
                    .read_to_end(&mut bytes)
                    .map_err(|_| missing())?;
                if bytes.len() > 8192 {
                    return Err(missing());
                }
                directory_identity(&git_directory.0.0.join(path_from_marker(&bytes)?))?
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => git_directory.clone(),
            _ => return Err(missing()),
        };
        Ok(Self {
            directory: identity(&path, &dir).map_err(|_| missing())?,
            path,
            marker: marker_id,
            link,
            git_directory,
            common_directory,
        })
    }
    fn check(&self) -> Result<()> {
        if Self::inspect(&self.path)? != *self {
            return Err(missing());
        }
        Ok(())
    }
}
fn path_from_marker(bytes: &[u8]) -> Result<PathBuf> {
    let mut end = bytes.len();
    while end > 0 && matches!(bytes[end - 1], b'\r' | b'\n') {
        end -= 1;
    }
    if end == 0 || bytes[..end].contains(&0) {
        return Err(missing());
    }
    #[cfg(windows)]
    return Ok(PathBuf::from(
        std::str::from_utf8(&bytes[..end]).map_err(|_| missing())?,
    ));
    #[cfg(unix)]
    Ok(PathBuf::from(std::ffi::OsString::from_vec(
        bytes[..end].to_vec(),
    )))
}
fn directory_identity(path: &Path) -> Result<(DiskPath, u64, u64)> {
    let canonical = path.canonicalize().map_err(|_| missing())?;
    let metadata = canonical.metadata().map_err(|_| missing())?;
    if !metadata.is_dir() {
        return Err(missing());
    }
    let (volume, id) = identity(&canonical, &metadata).map_err(|_| missing())?;
    Ok((DiskPath(canonical), volume, id))
}
#[derive(Clone, Serialize)]
pub struct Choice {
    id: String,
    path: String,
    nested: Vec<String>,
    warnings: Vec<String>,
    trusted: bool,
    remembered: bool,
    #[serde(rename = "openProjectId")]
    open_project_id: Option<String>,
}
#[derive(Serialize)]
pub struct Choices {
    recent: Vec<Choice>,
    startup: Option<Choice>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub repo_id: String,
    pub generation: String,
    pub path: String,
    #[serde(flatten)]
    pub status: Status,
    pub operation: versit_git_cli::merge::State,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryMetadata {
    #[serde(default)]
    path_bytes: Vec<u8>,
    pub repo_id: String,
    pub path: String,
    pub is_root: bool,
    pub tracked: bool,
    pub available: bool,
}
#[derive(Clone, Serialize, Deserialize)]
struct ProjectMetadata {
    path: Vec<u8>,
    repositories: Vec<RepositoryMetadata>,
}
fn opaque_repository_id() -> String {
    let time = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("r-{}-{}-{}", std::process::id(), time, next_id())
}
fn project_metadata(settings: Option<&Path>, roots: &[Root]) -> Result<Vec<RepositoryMetadata>> {
    let Some(settings) = settings else {
        return Ok(roots
            .iter()
            .enumerate()
            .map(|(index, root)| RepositoryMetadata {
                path_bytes: root.path.as_os_str().as_encoded_bytes().to_vec(),
                repo_id: opaque_repository_id(),
                path: display_path(&root.path),
                is_root: index == 0,
                tracked: true,
                available: true,
            })
            .collect());
    };
    let path = settings.with_file_name("project-metadata-v1.json");
    let _lock =
        settings_lock(&path).map_err(|_| error("metadata", "Could not save the project state."))?;
    let mut stored = read_project_metadata(&path)?;
    let existing = stored
        .iter()
        .find(|entry| entry.path == roots[0].path.as_os_str().as_encoded_bytes());
    let mut repositories = existing
        .map(|entry| entry.repositories.clone())
        .unwrap_or_default();
    for repository in &mut repositories {
        repository.available = false;
        repository.is_root = false;
    }
    for (index, root) in roots.iter().enumerate() {
        let display = display_path(&root.path);
        if let Some(repository) = repositories.iter_mut().find(|entry| {
            entry.path_bytes == root.path.as_os_str().as_encoded_bytes()
                || (entry.path_bytes.is_empty()
                    && entry.path.as_bytes() == root.path.as_os_str().as_encoded_bytes())
        }) {
            repository.path_bytes = root.path.as_os_str().as_encoded_bytes().to_vec();
            repository.available = true;
            repository.is_root = index == 0;
            if index == 0 {
                repository.tracked = true;
            }
        } else {
            repositories.push(RepositoryMetadata {
                path_bytes: root.path.as_os_str().as_encoded_bytes().to_vec(),
                repo_id: opaque_repository_id(),
                path: display,
                is_root: index == 0,
                tracked: true,
                available: true,
            });
        }
    }
    repositories.sort_by_key(|entry| !entry.is_root);
    stored.retain(|entry| entry.path != roots[0].path.as_os_str().as_encoded_bytes());
    stored.push(ProjectMetadata {
        path: roots[0].path.as_os_str().as_encoded_bytes().to_vec(),
        repositories: repositories.clone(),
    });
    save_json(&path, &stored)
        .map_err(|_| error("metadata", "Could not save the project state."))?;
    Ok(repositories)
}
fn read_project_metadata(path: &Path) -> Result<Vec<ProjectMetadata>> {
    let stored: Vec<ProjectMetadata> = match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| error("metadata", "Could not read the project state."))?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(_) => return Err(error("metadata", "Could not read the project state.")),
    };
    let mut ids = std::collections::HashSet::new();
    for project in &stored {
        let mut paths = std::collections::HashSet::new();
        for repository in &project.repositories {
            if repository.repo_id.is_empty()
                || repository.repo_id.len() > 64
                || !repository
                    .repo_id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                || !ids.insert(&repository.repo_id)
                || !paths.insert(if repository.path_bytes.is_empty() {
                    repository.path.as_bytes()
                } else {
                    &repository.path_bytes
                })
            {
                return Err(error(
                    "metadata",
                    "The project state contains invalid identifiers.",
                ));
            }
        }
    }
    Ok(stored)
}

#[cfg(test)]
fn persist_project_metadata(
    settings: Option<&Path>,
    root: &Path,
    repositories: &[RepositoryMetadata],
) -> Result<()> {
    let Some(settings) = settings else {
        return Ok(());
    };
    let path = settings.with_file_name("project-metadata-v1.json");
    let _lock =
        settings_lock(&path).map_err(|_| error("metadata", "Could not save the project state."))?;
    let mut stored = read_project_metadata(&path)?;
    stored.retain(|entry| entry.path != root.as_os_str().as_encoded_bytes());
    stored.push(ProjectMetadata {
        path: root.as_os_str().as_encoded_bytes().to_vec(),
        repositories: repositories.to_vec(),
    });
    save_json(&path, &stored).map_err(|_| error("metadata", "Could not save the project state."))
}
fn persist_tracking(
    settings: Option<&Path>,
    root: &Path,
    repositories: &[RepositoryMetadata],
    targets: &std::collections::HashSet<&str>,
) -> Result<()> {
    let Some(settings) = settings else {
        return Ok(());
    };
    let path = settings.with_file_name("project-metadata-v1.json");
    let _lock =
        settings_lock(&path).map_err(|_| error("metadata", "Could not save the project state."))?;
    let mut stored = read_project_metadata(&path)?;
    if let Some(project) = stored
        .iter_mut()
        .find(|project| project.path == root.as_os_str().as_encoded_bytes())
    {
        for target in repositories
            .iter()
            .filter(|r| targets.contains(r.repo_id.as_str()))
        {
            let repository = project
                .repositories
                .iter_mut()
                .find(|r| r.repo_id == target.repo_id && r.path_bytes == target.path_bytes)
                .ok_or_else(stale)?;
            repository.tracked = target.tracked || repository.is_root;
        }
    } else {
        stored.push(ProjectMetadata {
            path: root.as_os_str().as_encoded_bytes().to_vec(),
            repositories: repositories.to_vec(),
        });
    }
    save_json(&path, &stored).map_err(|_| error("metadata", "Could not save the project state."))
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub branch_revision: u64,
    pub repo_id: String,
    pub roots: Vec<Snapshot>,
    pub repositories: Vec<RepositoryMetadata>,
    pub warnings: Vec<String>,
}
#[derive(Clone)]
struct Active {
    root: Root,
    snapshot: Snapshot,
}
struct OpenProject {
    branch_revision: u64,
    trusted: Vec<(String, Root)>,
    repositories: Vec<RepositoryMetadata>,
    discovery_warnings: Vec<String>,
    id: String,
    roots: Vec<Active>,
    warnings: Vec<String>,
}
impl OpenProject {
    fn snapshot(&self) -> Project {
        Project {
            branch_revision: self.branch_revision,
            repo_id: self.id.clone(),
            repositories: self
                .repositories
                .iter()
                .map(|repository| {
                    let mut repository = repository.clone();
                    repository.available = self
                        .trusted
                        .iter()
                        .any(|(id, root)| id == &repository.repo_id && root.check().is_ok());
                    repository
                })
                .collect(),
            roots: self
                .roots
                .iter()
                .filter(|root| {
                    self.repositories.iter().any(|repository| {
                        repository.repo_id == root.snapshot.repo_id && repository.tracked
                    })
                })
                .map(|a| a.snapshot.clone())
                .collect(),
            warnings: self.warnings.clone(),
        }
    }
}
struct Candidate {
    roots: Vec<Root>,
    warnings: Vec<String>,
}
#[derive(Default)]
struct Registry {
    pending: std::collections::HashMap<String, Candidate>,
    projects: Vec<OpenProject>,
    recent: Vec<(String, PathBuf)>,
    recent_ids: std::collections::HashMap<String, PathBuf>,
    startup: Option<PathBuf>,
    settings: Option<PathBuf>,
}
pub struct Repositories {
    registry: Mutex<Registry>,
    pub(crate) updates: Mutex<()>,
    reads: Semaphore,
}
impl Repositories {
    pub fn new(app: &tauri::AppHandle) -> Self {
        let settings = app
            .path()
            .app_data_dir()
            .ok()
            .map(|dir| dir.join("recent-v1.json"));
        let paths: Vec<DiskPath> = settings
            .as_ref()
            .and_then(|p| fs::read(p).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let startup = std::env::args_os()
            .nth(1)
            .map(PathBuf::from)
            .filter(|p| p.is_dir());
        Self {
            registry: Mutex::new(Registry {
                settings,
                startup,
                recent: paths
                    .into_iter()
                    .map(|path| path.0)
                    .filter(|p| p.is_absolute())
                    .take(8)
                    .map(|p| (next_id(), p))
                    .collect(),
                ..Registry::default()
            }),
            updates: Mutex::new(()),
            reads: Semaphore::new(3),
        }
    }
    pub async fn project_for_root(&self, repo_id: &str) -> Result<String> {
        self.registry
            .lock()
            .await
            .projects
            .iter()
            .find(|p| p.roots.iter().any(|a| a.snapshot.repo_id == repo_id))
            .map(|p| p.id.clone())
            .ok_or_else(stale)
    }
    pub async fn has_project(&self, id: &str) -> bool {
        self.registry
            .lock()
            .await
            .projects
            .iter()
            .any(|p| p.id == id)
    }
    pub(crate) async fn check_selection(
        &self,
        repo_id: &str,
        generation: &str,
        selections: &[versit_git_cli::commit::Selection],
    ) -> Result<()> {
        let registry = self.registry.lock().await;
        let active = registry
            .projects
            .iter()
            .flat_map(|p| {
                p.roots.iter().filter(|root| {
                    p.repositories.iter().any(|repository| {
                        repository.repo_id == root.snapshot.repo_id && repository.tracked
                    })
                })
            })
            .find(|a| a.snapshot.repo_id == repo_id && a.snapshot.generation == generation)
            .ok_or_else(stale)?;
        let visible: std::collections::HashSet<_> = active
            .snapshot
            .status
            .files
            .iter()
            .map(|f| f.id.as_str())
            .collect();
        if selections
            .iter()
            .any(|s| !visible.contains(s.file_id.as_str()))
        {
            return Err(stale());
        }
        Ok(())
    }

    pub(crate) async fn working_file(
        &self,
        repo_id: &str,
        generation: &str,
        file_id: &str,
    ) -> Result<(versit_git_cli::File, versit_git_cli::merge::State)> {
        let registry = self.registry.lock().await;
        registry
            .projects
            .iter()
            .flat_map(|p| &p.roots)
            .find(|a| a.snapshot.repo_id == repo_id && a.snapshot.generation == generation)
            .and_then(|a| {
                a.snapshot
                    .status
                    .files
                    .iter()
                    .find(|f| f.id == file_id)
                    .map(|file| (file.clone(), a.snapshot.operation.clone()))
            })
            .ok_or_else(stale)
    }
    pub async fn with_root<T, F, Fut>(&self, repo_id: &str, operation: F) -> Result<T>
    where
        F: FnOnce(PathBuf) -> Fut,
        Fut: std::future::Future<Output = Result<T>>,
    {
        let _permit = self.reads.acquire().await.map_err(|_| stale())?;
        let root = self
            .registry
            .lock()
            .await
            .projects
            .iter()
            .flat_map(|p| {
                p.roots.iter().filter(|root| {
                    p.repositories.iter().any(|repository| {
                        repository.repo_id == root.snapshot.repo_id && repository.tracked
                    })
                })
            })
            .find(|a| a.snapshot.repo_id == repo_id)
            .ok_or_else(stale)?
            .root
            .clone();
        root.check()?;
        let output = operation(root.path.clone()).await?;
        root.check()?;
        if !self
            .registry
            .lock()
            .await
            .projects
            .iter()
            .flat_map(|p| p.roots.iter())
            .any(|a| a.snapshot.repo_id == repo_id && a.root == root)
        {
            return Err(stale());
        }
        Ok(output)
    }
    pub(crate) async fn candidate(&self, path: PathBuf) -> Result<Choice> {
        let candidate = tokio::task::spawn_blocking(move || discover(&path))
            .await
            .map_err(|_| missing())??;
        let id = next_id();
        let settings = self.registry.lock().await.settings.clone();
        let choice = Choice {
            id: id.clone(),
            open_project_id: None,
            path: display_path(&candidate.roots[0].path),
            nested: candidate
                .roots
                .iter()
                .skip(1)
                .map(|r| display_path(&r.path))
                .collect(),
            warnings: candidate.warnings.clone(),
            remembered: settings
                .as_ref()
                .is_some_and(|settings| has_saved_trust(settings, &candidate.roots[0].path)),
            trusted: settings
                .as_ref()
                .is_some_and(|settings| remembered_trust(settings, &candidate)),
        };
        let mut registry = self.registry.lock().await;
        if registry.pending.len() > 16 {
            registry.pending.clear();
        }
        registry.pending.insert(id, candidate);
        Ok(choice)
    }
}
fn discover(path: &Path) -> Result<Candidate> {
    let main = Root::inspect(path)?;
    let mut candidate = Candidate {
        roots: vec![main.clone()],
        warnings: vec![],
    };
    let mut pending = vec![main.path];
    let mut visited = 0usize;
    while let Some(dir) = pending.pop() {
        visited += 1;
        if visited > 1000000 {
            candidate.warnings.push("Discovery stopped after one million folders. Some nested repositories may be missing.".into());
            break;
        }
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => {
                candidate
                    .warnings
                    .push(format!("Could not read {}", dir.display()));
                continue;
            }
        };
        for entry in entries {
            let Ok(entry) = entry else {
                candidate
                    .warnings
                    .push(format!("Could not read an entry in {}", dir.display()));
                continue;
            };
            #[cfg(windows)]
            if entry.file_name().eq_ignore_ascii_case(".git")
                || entry.metadata().map_or(true, |m| {
                    std::os::windows::fs::MetadataExt::file_attributes(&m) & 0x400 != 0
                })
            {
                continue;
            }
            if entry.file_name() == ".git" {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                candidate.warnings.push(format!(
                    "Could not determine the type of {}",
                    entry.path().display()
                ));
                continue;
            };
            if !kind.is_dir() || kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if path.join(".git").symlink_metadata().is_ok() {
                match Root::inspect(&path) {
                    Ok(root) => candidate.roots.push(root),
                    Err(e) => {
                        candidate
                            .warnings
                            .push(format!("{} · {}", path.display(), e.message))
                    }
                }
            }
            pending.push(path);
        }
    }
    candidate.roots[1..].sort_by(|a, b| a.path.cmp(&b.path));
    Ok(candidate)
}
impl Registry {
    fn reload_recent(&mut self) {
        let stored: Option<Vec<DiskPath>> = self
            .settings
            .as_ref()
            .and_then(|path| fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok());
        if let Some(paths) = stored {
            let mut recent = Vec::new();
            for path in paths
                .into_iter()
                .map(|path| path.0)
                .filter(|path| path.is_absolute())
                .take(8)
            {
                if recent.iter().any(|(_, existing)| existing == &path) {
                    continue;
                }
                let id = self
                    .recent
                    .iter()
                    .find(|(_, existing)| existing == &path)
                    .map(|(id, _)| id.clone())
                    .unwrap_or_else(next_id);
                recent.push((id, path));
            }
            self.recent = recent;
        }
        // Keep identifiers already issued to a displayed menu across refreshes.
        for (id, path) in &self.recent {
            self.recent_ids.insert(id.clone(), path.clone());
        }
    }
    fn remember(&mut self, path: PathBuf) {
        let id = self
            .recent
            .iter()
            .find(|(_, existing)| existing == &path)
            .map(|(id, _)| id.clone())
            .unwrap_or_else(next_id);
        self.recent.retain(|(_, existing)| existing != &path);
        self.recent.insert(0, (id, path.clone()));
        self.recent.truncate(8);
        if self
            .settings
            .as_ref()
            .is_some_and(|settings| save_recent(settings, &path).is_ok())
        {
            self.reload_recent();
        } else {
            for (id, path) in &self.recent {
                self.recent_ids.insert(id.clone(), path.clone());
            }
        }
    }
}
fn settings_lock(path: &Path) -> std::io::Result<fs::File> {
    fs::create_dir_all(path.parent().expect("settings have a parent"))?;
    let file = private_file()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path.with_extension("lock"))?;
    // The descriptor releases the cross-process lock when dropped.
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{LOCKFILE_EXCLUSIVE_LOCK, LockFileEx},
            System::IO::OVERLAPPED,
        };
        // This is a synchronous handle, so the offset lives through completion.
        let mut offset = OVERLAPPED::default();
        unsafe {
            LockFileEx(
                HANDLE(file.as_raw_handle()),
                LOCKFILE_EXCLUSIVE_LOCK,
                None,
                1,
                0,
                &mut offset,
            )
        }?;
    }
    #[cfg(unix)]
    if unsafe { libc::flock(std::os::fd::AsRawFd::as_raw_fd(&file), libc::LOCK_EX) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(file)
}
fn save_json(path: &Path, value: &impl Serialize) -> std::io::Result<()> {
    let temp = path.with_extension(format!("{}.{}.tmp", std::process::id(), next_id()));
    let result = (|| {
        let mut file = private_file().create_new(true).write(true).open(&temp)?;
        file.write_all(&serde_json::to_vec(value)?)?;
        file.sync_all()?;
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}
fn save_recent(path: &Path, opened: &Path) -> std::io::Result<()> {
    let _lock = settings_lock(path)?;
    let mut stored: Vec<DiskPath> = fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    stored.retain(|entry| entry.0 != opened);
    stored.insert(0, DiskPath(opened.to_path_buf()));
    stored.truncate(8);
    save_json(path, &stored)
}
fn has_saved_trust(settings: &Path, root: &Path) -> bool {
    let path = settings.with_file_name("trusted-v1.json");
    let stored: Vec<Vec<Root>> = fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    stored
        .iter()
        .any(|entry| entry.first().is_some_and(|entry| entry.path == root))
}
fn remembered_trust(settings: &Path, candidate: &Candidate) -> bool {
    if !candidate.warnings.is_empty() {
        return false;
    }
    let path = settings.with_file_name("trusted-v1.json");
    let stored: Vec<Vec<Root>> = fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    stored.contains(&candidate.roots)
}
fn save_trust(settings: &Path, roots: &[Root]) -> std::io::Result<()> {
    let path = settings.with_file_name("trusted-v1.json");
    let _lock = settings_lock(&path)?;
    let mut stored: Vec<Vec<Root>> = fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    stored.retain(|entry| {
        entry.first().map(|root| &root.path) != roots.first().map(|root| &root.path)
    });
    stored.push(roots.to_vec());
    save_json(&path, &stored)
}
#[tauri::command]
pub async fn open_repository_instance(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    candidate_id: String,
) -> Result<()> {
    if window.label() != "main" {
        return Err(stale());
    }
    let candidate = state
        .registry
        .lock()
        .await
        .pending
        .remove(&candidate_id)
        .ok_or_else(stale)?;
    for root in &candidate.roots {
        root.check()?;
    }
    let executable = std::env::current_exe()
        .map_err(|_| error("launch", "Could not locate the application."))?;
    let mut child = std::process::Command::new(executable)
        .arg(&candidate.roots[0].path)
        .env_remove("TAURI_WEBVIEW_AUTOMATION")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|_| error("launch", "Could not open a new application instance."))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
#[tauri::command]
pub async fn revoke_repository_trust(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    recent_id: String,
) -> Result<()> {
    if window.label() != "main" {
        return Err(stale());
    }
    let registry = state.registry.lock().await;
    let root = registry.recent_ids.get(&recent_id).ok_or_else(stale)?;
    let settings = registry.settings.as_ref().ok_or_else(missing)?;
    let path = settings.with_file_name("trusted-v1.json");
    let _lock =
        settings_lock(&path).map_err(|_| error("trustSave", "Could not change folder trust."))?;
    let mut stored: Vec<Vec<Root>> = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| error("trustSave", "Could not read trust settings."))?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(_) => {
            return Err(error("trustSave", "Could not read trust settings."));
        }
    };
    stored.retain(|entry| entry.first().is_none_or(|entry| entry.path != *root));
    save_json(&path, &stored).map_err(|_| error("trustSave", "Could not change folder trust."))
}
#[tauri::command]
pub async fn repository_choices(state: State<'_, Repositories>) -> Result<Choices> {
    let startup = state.registry.lock().await.startup.take();
    let startup = if let Some(path) = startup {
        Some(state.candidate(path).await?)
    } else {
        None
    };
    let mut registry = state.registry.lock().await;
    registry.reload_recent();
    let recent = registry
        .recent
        .iter()
        .map(|(id, p)| Choice {
            id: id.clone(),
            open_project_id: registry
                .projects
                .iter()
                .find(|project| {
                    project
                        .trusted
                        .first()
                        .is_some_and(|(_, root)| root.path == *p)
                })
                .map(|project| project.id.clone()),
            path: display_path(p),
            nested: vec![],
            warnings: vec![],
            trusted: false,
            remembered: registry
                .settings
                .as_ref()
                .is_some_and(|settings| has_saved_trust(settings, p)),
        })
        .collect();
    Ok(Choices { recent, startup })
}

#[cfg(any(windows, target_os = "macos"))]
pub(crate) async fn pick_folder(
    window: &tauri::WebviewWindow,
    title: &'static str,
) -> Result<Option<PathBuf>> {
    crate::platform::pick(window, title, true, None).await
}
#[cfg(target_os = "linux")]
pub(crate) async fn pick_folder(
    window: &tauri::WebviewWindow,
    title: &'static str,
) -> Result<Option<PathBuf>> {
    let (send, recv) = oneshot::channel();
    let parent = window.clone();
    let failed = || error("dialog", "Could not open the folder picker.");
    window
        .run_on_main_thread(move || {
            let Ok(parent) = parent.gtk_window() else {
                return;
            };
            let picker = gtk::FileChooserNative::new(
                Some(title),
                Some(&parent),
                gtk::FileChooserAction::SelectFolder,
                Some("Select"),
                Some("Cancel"),
            );
            let selected = if picker.run() == gtk::ResponseType::Accept {
                picker.filename()
            } else {
                None
            };
            let _ = send.send(selected);
        })
        .map_err(|_| failed())?;
    recv.await.map_err(|_| failed())
}
#[tauri::command]
pub async fn choose_repository(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    recent_id: Option<String>,
) -> Result<Option<Choice>> {
    let path = if let Some(id) = recent_id {
        state
            .registry
            .lock()
            .await
            .recent_ids
            .get(&id)
            .cloned()
            .ok_or_else(stale)?
    } else {
        let Some(path) = pick_folder(&window, "Open repository").await? else {
            return Ok(None);
        };
        path
    };
    state.candidate(path).await.map(Some)
}

async fn read_active(root: Root, id: String, all: &[Root]) -> Result<Active> {
    root.check()?;
    let mut status = versit_git_cli::status(&root.path).await?;
    root.check()?;
    let operation = versit_git_cli::merge::state_for_status(&root.path, &status).await
        .unwrap_or_else(|_| versit_git_cli::merge::State {
            kind: "unsupported".into(),
            head: status.head.clone(),
            other: None,
            token: String::new(),
            can_abort: false,
            can_amend: false,
            can_skip: false,
            can_continue: false,
            conflicts: vec![],
            diagnostic: Some("Could not safely determine the Git state. Check git status and lock files, then refresh the project.".into()),
        });
    root.check()?;
    // A nested repository is represented by its own snapshot.
    status.files.retain(|file| {
        if file.xy != "??" {
            return true;
        }
        !all.iter().any(|nested| {
            nested.path != root.path
                && nested
                    .path
                    .strip_prefix(&root.path)
                    .ok()
                    .is_some_and(|relative| {
                        let relative = display_path(relative);
                        file.path == relative || file.path.starts_with(&format!("{relative}/"))
                    })
        })
    });
    Ok(Active {
        snapshot: Snapshot {
            repo_id: id,
            generation: next_id(),
            path: display_path(&root.path),
            status,
            operation,
        },
        root,
    })
}
// These commands deliberately resolve only already trusted, untracked roots.
// They do not expose the generic repository readers to known repositories.
fn known_root(project: &OpenProject, repo_id: &str) -> Result<Root> {
    if !project
        .repositories
        .iter()
        .any(|entry| entry.repo_id == repo_id && !entry.tracked && !entry.is_root)
    {
        return Err(stale());
    }
    let root = project
        .trusted
        .iter()
        .find(|(id, _)| id == repo_id)
        .ok_or_else(missing)?
        .1
        .clone();
    root.check()?;
    Ok(root)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownBranches {
    root: Snapshot,
    branches: Vec<versit_git_cli::Branch>,
}

#[tauri::command]
pub async fn known_branches(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    project_id: String,
    repo_id: String,
) -> Result<KnownBranches> {
    if window.label() != "main" {
        return Err(stale());
    }
    let _guard = state.updates.lock().await;
    let (root, all, revision) = {
        let registry = state.registry.lock().await;
        let project = registry
            .projects
            .iter()
            .find(|p| p.id == project_id)
            .ok_or_else(stale)?;
        (
            known_root(project, &repo_id)?,
            project
                .trusted
                .iter()
                .map(|(_, root)| root.clone())
                .collect::<Vec<_>>(),
            project.branch_revision,
        )
    };
    let mut snapshot = read_active(root.clone(), repo_id, &all).await?.snapshot;
    snapshot.generation = revision.to_string();
    let branches = versit_git_cli::branches(&root.path).await?;
    root.check()?;
    Ok(KnownBranches {
        root: snapshot,
        branches,
    })
}

async fn checked_known_root(
    state: &Repositories,
    project_id: &str,
    repo_id: &str,
    generation: &str,
) -> Result<Root> {
    let registry = state.registry.lock().await;
    let project = registry
        .projects
        .iter()
        .find(|p| p.id == project_id)
        .ok_or_else(stale)?;
    if project.branch_revision.to_string() != generation {
        return Err(stale());
    }
    known_root(project, repo_id)
}

#[tauri::command]
pub async fn change_known_branch(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    project_id: String,
    repo_id: String,
    generation: String,
    request: versit_git_cli::branches::Request,
) -> Result<()> {
    use tauri::Emitter;
    if window.label() != "main" {
        return Err(stale());
    }
    let _guard = state.updates.lock().await;
    let root = checked_known_root(&state, &project_id, &repo_id, &generation).await?;
    let result = versit_git_cli::branches::change(&root.path, &request).await;
    root.check()?;
    // Invalidate every menu token even if a hook failed after changing HEAD.
    let mut registry = state.registry.lock().await;
    let project = registry
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or_else(stale)?;
    project.branch_revision = SERIAL.fetch_add(1, Ordering::Relaxed);
    drop(registry);
    for target in window.webview_windows().into_values() {
        if crate::windows::authorized(&target, &project_id) {
            let _ = window.emit_to(target.label(), "branches-changed", &project_id);
        }
    }
    result
}

#[derive(Serialize)]
pub struct KnownComparison {
    #[serde(flatten)]
    comparison: versit_git_cli::branches::Comparison,
    files: Vec<versit_git_cli::HistoryFile>,
}
#[tauri::command]
pub async fn compare_known_branches(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    project_id: String,
    repo_id: String,
    generation: String,
    base: String,
    tip: String,
) -> Result<KnownComparison> {
    if window.label() != "main" || base.len() > 2048 || tip.len() > 2048 {
        return Err(stale());
    }
    let _guard = state.updates.lock().await;
    let root = checked_known_root(&state, &project_id, &repo_id, &generation).await?;
    known_comparison(&root, &base, &tip).await
}

async fn known_comparison(root: &Root, base: &str, tip: &str) -> Result<KnownComparison> {
    root.check()?;
    let comparison = versit_git_cli::branches::compare(&root.path, base, tip).await?;
    let files = versit_git_cli::commit_details(
        &root.path,
        comparison.tip.clone(),
        Some(comparison.base.clone()),
    )
    .await?
    .files;
    root.check()?;
    Ok(KnownComparison { comparison, files })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownDiffRequest {
    base_ref: String,
    tip_ref: String,
    base_oid: String,
    tip_oid: String,
    file_id: String,
}
#[tauri::command]
pub async fn known_branch_diff(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    project_id: String,
    repo_id: String,
    generation: String,
    request: KnownDiffRequest,
) -> Result<tauri::ipc::Response> {
    if window.label() != "main" {
        return Err(stale());
    }
    let _guard = state.updates.lock().await;
    let root = checked_known_root(&state, &project_id, &repo_id, &generation).await?;
    let patch = known_diff(&root, request).await?;
    crate::patch_transport::response(patch, None)
}

async fn known_diff(root: &Root, request: KnownDiffRequest) -> Result<versit_git_cli::Patch> {
    // HistoryFile identifiers encode every raw path byte as two hex digits.
    // Linux permits paths up to 4096 bytes including the terminating NUL.
    let oid = |value: &str| {
        matches!(value.len(), 40 | 64) && value.bytes().all(|b| b.is_ascii_hexdigit())
    };
    if request.base_ref.len() > 2048
        || request.tip_ref.len() > 2048
        || request.file_id.is_empty()
        || request.file_id.len() > 8192
        || request.file_id.len() % 2 != 0
        || !request.file_id.bytes().all(|b| b.is_ascii_hexdigit())
        || !oid(&request.base_oid)
        || !oid(&request.tip_oid)
    {
        return Err(stale());
    }
    root.check()?;
    let comparison =
        versit_git_cli::branches::compare(&root.path, &request.base_ref, &request.tip_ref).await?;
    if comparison.base != request.base_oid || comparison.tip != request.tip_oid {
        return Err(stale());
    }
    let patch = versit_git_cli::commit_diff(
        &root.path,
        comparison.tip,
        Some(comparison.base),
        request.file_id,
    )
    .await?;
    root.check()?;
    Ok(patch)
}

#[tauri::command]
pub async fn open_repository(
    state: State<'_, Repositories>,
    candidate_id: String,
    remember: Option<bool>,
    confirmed: Option<bool>,
) -> Result<Project> {
    let _guard = state.updates.lock().await;
    let candidate = state
        .registry
        .lock()
        .await
        .pending
        .remove(&candidate_id)
        .ok_or_else(stale)?;
    for root in &candidate.roots {
        root.check()?;
    }
    if !confirmed.unwrap_or(true) {
        let path = candidate.roots[0].path.clone();
        let discovered = tokio::task::spawn_blocking(move || discover(&path))
            .await
            .map_err(|_| missing())??;
        let registry = state.registry.lock().await;
        if discovered.roots != candidate.roots
            || !registry
                .settings
                .as_ref()
                .is_some_and(|settings| remembered_trust(settings, &discovered))
        {
            return Err(error(
                "trustChanged",
                "Folder trust changed. Select the folder again.",
            ));
        }
    }
    let (previous, previous_metadata) = state
        .registry
        .lock()
        .await
        .projects
        .iter()
        .find(|p| p.roots[0].root.path == candidate.roots[0].path)
        .map(|p| (p.trusted.clone(), p.repositories.clone()))
        .unwrap_or_default();
    if previous
        .first()
        .is_some_and(|(_, root)| *root != candidate.roots[0])
    {
        return Err(error(
            "changedRoot",
            "The working copy was replaced. Close its tab and reopen the project.",
        ));
    }
    let settings = state.registry.lock().await.settings.clone();
    let mut repositories = project_metadata(settings.as_deref(), &candidate.roots)?;
    if settings.is_none() {
        for entry in &mut repositories {
            if let Some(old) = previous_metadata
                .iter()
                .find(|old| old.path_bytes == entry.path_bytes)
            {
                entry.repo_id.clone_from(&old.repo_id);
                entry.tracked = entry.is_root || old.tracked;
            }
        }
    }
    for (id, root) in &previous {
        if candidate.roots.contains(root)
            && !repositories.iter().any(|entry| {
                entry.repo_id == *id && entry.path_bytes == root.path.as_os_str().as_encoded_bytes()
            })
        {
            return Err(error(
                "metadataChanged",
                "Project metadata has changed. Close the project before reopening it.",
            ));
        }
    }
    let discovery_warnings = candidate.warnings.clone();
    let mut warnings = candidate.warnings;
    let trusted: Vec<_> = candidate
        .roots
        .iter()
        .map(|r| {
            previous
                .iter()
                .find(|(_, old)| old == r)
                .cloned()
                .unwrap_or_else(|| {
                    (
                        repositories
                            .iter()
                            .find(|entry| entry.path_bytes == r.path.as_os_str().as_encoded_bytes())
                            .expect("discovered root has metadata")
                            .repo_id
                            .clone(),
                        r.clone(),
                    )
                })
        })
        .collect();
    let mut roots = vec![];
    for (index, (id, root)) in trusted.iter().enumerate() {
        if !repositories
            .iter()
            .any(|repository| repository.repo_id == *id && repository.tracked)
        {
            continue;
        }
        match read_active(root.clone(), id.clone(), &candidate.roots).await {
            Ok(active) => roots.push(active),
            Err(e) if index == 0 => return Err(e),
            Err(e) => warnings.push(format!("{} · {}", root.path.display(), e.message)),
        }
    }
    let project = OpenProject {
        branch_revision: SERIAL.fetch_add(1, Ordering::Relaxed),
        trusted,
        repositories,
        discovery_warnings: discovery_warnings.clone(),
        id: roots.first().ok_or_else(missing)?.snapshot.repo_id.clone(),
        roots,
        warnings,
    };
    let result = project.snapshot();
    let mut registry = state.registry.lock().await;
    if remember.unwrap_or(false) && discovery_warnings.is_empty() {
        if let Some(settings) = &registry.settings {
            save_trust(settings, &candidate.roots)
                .map_err(|_| error("trustSave", "Could not save folder trust."))?;
        }
    }
    registry.remember(candidate.roots[0].path.clone());
    registry.projects.retain(|p| p.id != project.id);
    registry.projects.push(project);
    Ok(result)
}
#[tauri::command]
pub async fn set_repository_tracking(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    project_id: String,
    repo_ids: Vec<String>,
    tracked: bool,
    expected_revision: u64,
) -> Result<Project> {
    use tauri::Emitter;
    let targets: std::collections::HashSet<_> = repo_ids.iter().map(String::as_str).collect();
    if targets.is_empty()
        || targets.len() != repo_ids.len()
        || (window.label() != "main" && (tracked || targets.len() != 1))
        || repo_ids.iter().any(|id| {
            id.len() > 64 || !crate::windows::authorized_repository(&window, &project_id, id)
        })
    {
        return Err(stale());
    }
    let _guard = state.updates.lock().await;
    // Prepare all snapshots before publishing a single tracking revision.
    let mut activated = Vec::new();
    if tracked {
        let registry = state.registry.lock().await;
        let project = registry
            .projects
            .iter()
            .find(|p| p.id == project_id)
            .ok_or_else(stale)?;
        if project.branch_revision != expected_revision {
            return Err(stale());
        }
        let all: Vec<_> = project
            .trusted
            .iter()
            .map(|(_, root)| root.clone())
            .collect();
        let chosen: Vec<_> = project
            .trusted
            .iter()
            .filter(|(id, _)| targets.contains(id.as_str()))
            .cloned()
            .collect();
        if chosen.len() != targets.len() {
            return Err(missing());
        }
        drop(registry);
        for (id, root) in chosen {
            activated.push(read_active(root, id, &all).await?);
        }
    }
    let windows = window.state::<crate::windows::Windows>();
    let editors = window.state::<crate::editor::Editors>();
    let transfers = window.state::<crate::sync::Transfers>();
    let labels: Vec<_> = repo_ids
        .iter()
        .flat_map(|id| windows.repository_labels(&project_id, id))
        .collect();
    if !tracked
        && (repo_ids
            .iter()
            .any(|id| editors.editing_repo(&project_id, id))
            || transfers.busy_window("main").is_some()
            || labels.iter().any(|label| {
                transfers.busy_window(label).is_some() || editors.open_window(label).is_some()
            }))
    {
        return Err(error(
            "repositoryBusy",
            "Close the editor and wait for the running Git operation before stopping tracking.",
        ));
    }
    let mut registry = state.registry.lock().await;
    let settings = registry.settings.clone();
    let project = registry
        .projects
        .iter_mut()
        .find(|project| project.id == project_id)
        .ok_or_else(stale)?;
    if project.branch_revision != expected_revision {
        return Err(stale());
    }
    let mut metadata = project.repositories.clone();
    let mut found = 0;
    for repository in &mut metadata {
        if !targets.contains(repository.repo_id.as_str()) {
            continue;
        }
        if repository.is_root && !tracked {
            return Err(error(
                "rootTracking",
                "The root repository is always tracked.",
            ));
        }
        repository.tracked = tracked;
        found += 1;
    }
    if found != targets.len() {
        return Err(stale());
    }
    persist_tracking(
        settings.as_deref(),
        &project.trusted[0].1.path,
        &metadata,
        &targets,
    )?;
    project
        .roots
        .retain(|root| !targets.contains(root.snapshot.repo_id.as_str()));
    project.roots.extend(activated);
    // Keep the root first for existing project-level consumers.
    project
        .roots
        .sort_by_key(|root| root.snapshot.repo_id != project.id);
    project.repositories = metadata;
    project.branch_revision = SERIAL.fetch_add(1, Ordering::Relaxed);
    let snapshot = project.snapshot();
    drop(registry);
    if !tracked {
        for label in labels {
            if let Some(target) = window.get_webview_window(&label) {
                let _ = target.destroy();
            }
        }
    }
    for target in window.webview_windows().into_values() {
        if crate::windows::authorized(&target, &project_id) {
            let _ = window.emit_to(target.label(), "branches-changed", &project_id);
        }
    }
    Ok(snapshot)
}
#[tauri::command]
pub async fn project_snapshot(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    repo_id: String,
) -> Result<Project> {
    if !crate::windows::authorized(&window, &repo_id) {
        return Err(stale());
    }
    state
        .registry
        .lock()
        .await
        .projects
        .iter()
        .find(|p| p.id == repo_id)
        .map(OpenProject::snapshot)
        .ok_or_else(stale)
}
#[tauri::command]
pub async fn refresh_repository(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    repo_id: String,
) -> Result<Project> {
    if !crate::windows::authorized(&window, &repo_id) {
        return Err(stale());
    }
    let _guard = state.updates.lock().await;
    state.refresh_locked(&repo_id, false).await
}

impl Repositories {
    /// Caller holds updates across mutation and publication of the new snapshot.
    pub(crate) async fn refresh_locked(
        &self,
        repo_id: &str,
        branches_changed: bool,
    ) -> Result<Project> {
        self.refresh_scoped(repo_id, branches_changed, None).await
    }

    pub(crate) async fn refresh_scoped(
        &self,
        repo_id: &str,
        branches_changed: bool,
        changed_root: Option<&str>,
    ) -> Result<Project> {
        let (approved, active, mut warnings) = {
            let registry = self.registry.lock().await;
            let project = registry
                .projects
                .iter()
                .find(|p| p.id == repo_id)
                .ok_or_else(stale)?;
            (
                project.trusted.clone(),
                project
                    .trusted
                    .iter()
                    .filter(|(id, _)| {
                        project
                            .repositories
                            .iter()
                            .any(|repository| repository.repo_id == *id && repository.tracked)
                    })
                    .cloned()
                    .collect::<Vec<_>>(),
                project.discovery_warnings.clone(),
            )
        };
        let all: Vec<_> = approved.iter().map(|(_, root)| root.clone()).collect();
        let mut roots = vec![];
        for (index, (id, root)) in active.into_iter().enumerate() {
            match read_active(root.clone(), id, &all).await {
                Ok(root) => roots.push(root),
                Err(e) if index == 0 => return Err(e),
                Err(e) => warnings.push(format!("{} · {}", root.path.display(), e.message)),
            }
        }
        let mut registry = self.registry.lock().await;
        let project = registry
            .projects
            .iter_mut()
            .find(|p| p.id == repo_id)
            .ok_or_else(stale)?;
        if branches_changed {
            project.branch_revision = SERIAL.fetch_add(1, Ordering::Relaxed);
        }
        // A sync operation invalidates its own snapshot even on failure. Preserve
        // reviewed sibling tokens only when the working state is unchanged.
        if !branches_changed || changed_root.is_some() {
            // A detached project tab polls periodically. An unchanged scan must
            // not expire a dialog in another window. Writes still verify Git.
            for root in &mut roots {
                if changed_root == Some(root.snapshot.repo_id.as_str()) {
                    continue;
                }
                if let Some(old) = project.roots.iter().find(|old| {
                    old.root == root.root
                        && old.snapshot.status == root.snapshot.status
                        && old.snapshot.operation == root.snapshot.operation
                }) {
                    root.snapshot
                        .generation
                        .clone_from(&old.snapshot.generation);
                }
            }
        }
        project.roots = roots;
        project.warnings = warnings;
        Ok(project.snapshot())
    }
}
#[derive(Serialize)]
pub struct WorkingPatch {
    #[serde(flatten)]
    patch: Patch,
    fingerprint: String,
}
#[tauri::command]
pub async fn read_diff(
    window: tauri::WebviewWindow,
    state: State<'_, Repositories>,
    repo_id: String,
    generation: String,
    file_id: String,
    layer: Layer,
    full: Option<bool>,
) -> Result<tauri::ipc::Response> {
    let owner = state.project_for_root(&repo_id).await?;
    if !crate::windows::authorized(&window, &owner) {
        return Err(stale());
    }
    let expected = if window.label().starts_with("diff-") {
        Some(
            crate::windows::working_preview(&window, &repo_id, &file_id, &generation, layer)
                .ok_or_else(stale)?,
        )
    } else {
        None
    };
    let file = {
        let registry = state.registry.lock().await;
        let active = registry
            .projects
            .iter()
            .flat_map(|p| p.roots.iter())
            .find(|a| a.snapshot.repo_id == repo_id && a.snapshot.generation == generation)
            .ok_or_else(stale)?;
        active
            .snapshot
            .status
            .files
            .iter()
            .find(|f| f.id == file_id)
            .ok_or_else(stale)?
            .clone()
    };
    let result = state
        .with_root(&repo_id, |path| async move {
            let verify = async || {
                let patch = versit_git_cli::diff(&path, &file, layer).await?;
                if let Some(expected) = expected.as_ref()
                    && (patch.message.is_some()
                        || versit_git_cli::commit::fingerprint(patch.patch.as_bytes()) != *expected)
                {
                    return Err(stale());
                }
                Ok(patch)
            };
            let normal = verify().await?;
            // Detached previews and hunk identities always refer to the normal patch.
            let fingerprint = versit_git_cli::commit::fingerprint(normal.patch.as_bytes());
            let patch = if full.unwrap_or_default() && !matches!(layer, Layer::Untracked) {
                let expanded = versit_git_cli::diff_with_context(&path, &file, layer, true).await?;
                if verify().await?.patch != normal.patch {
                    return Err(stale());
                }
                expanded
            } else {
                normal
            };
            Ok(WorkingPatch { patch, fingerprint })
        })
        .await?;
    if !state
        .registry
        .lock()
        .await
        .projects
        .iter()
        .flat_map(|p| p.roots.iter())
        .any(|a| a.snapshot.repo_id == repo_id && a.snapshot.generation == generation)
    {
        return Err(stale());
    }
    crate::patch_transport::response(result.patch, Some(&result.fingerprint))
}
#[tauri::command]
pub async fn close_repository(state: State<'_, Repositories>, repo_id: String) -> Result<()> {
    let _guard = state.updates.lock().await;
    state
        .registry
        .lock()
        .await
        .projects
        .retain(|p| p.id != repo_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_replaced_worktree_and_bare_directory() {
        let root =
            std::env::temp_dir().join(format!("versit-root-{}-{}", std::process::id(), next_id()));
        fs::create_dir(&root).unwrap();
        fs::create_dir(root.join("objects")).unwrap();
        fs::write(root.join("HEAD"), b"ref: refs/heads/main\n").unwrap();
        assert_eq!(Root::inspect(&root).unwrap_err().code, "bare");
        fs::create_dir(root.join(".git")).unwrap();
        let approved = Root::inspect(&root).unwrap();
        fs::rename(root.join(".git"), root.join(".old")).unwrap();
        fs::create_dir(root.join(".git")).unwrap();
        assert_eq!(approved.check().unwrap_err().code, "missing");
        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod discovery_tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "versit-discovery-{}-{}",
                std::process::id(),
                next_id()
            ));
            fs::create_dir_all(path.join(".git")).unwrap();
            Self(path.canonicalize().unwrap())
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn tracking_save_merges_other_instance_changes() {
        let fixture = Fixture::new();
        fs::create_dir_all(fixture.0.join("one/.git")).unwrap();
        fs::create_dir_all(fixture.0.join("two/.git")).unwrap();
        let settings = fixture.0.join("settings/recent-v1.json");
        let roots = discover(&fixture.0).unwrap().roots;
        let initial = project_metadata(Some(&settings), &roots).unwrap();
        let mut first = initial.clone();
        let mut second = initial.clone();
        first[1].tracked = false;
        second[2].tracked = false;
        persist_tracking(
            Some(&settings),
            &fixture.0,
            &first,
            &[first[1].repo_id.as_str()].into(),
        )
        .unwrap();
        persist_tracking(
            Some(&settings),
            &fixture.0,
            &second,
            &[second[2].repo_id.as_str()].into(),
        )
        .unwrap();
        let restored = project_metadata(Some(&settings), &roots).unwrap();
        assert!(!restored[1].tracked);
        assert!(!restored[2].tracked);
    }
    #[test]
    fn tracking_batch_does_not_save_a_partial_selection_when_a_path_changed() {
        let fixture = Fixture::new();
        fs::create_dir_all(fixture.0.join("one/.git")).unwrap();
        fs::create_dir_all(fixture.0.join("two/.git")).unwrap();
        let settings = fixture.0.join("settings/recent-v1.json");
        let roots = discover(&fixture.0).unwrap().roots;
        let mut metadata = project_metadata(Some(&settings), &roots).unwrap();
        metadata[1].tracked = false;
        metadata[2].tracked = false;
        let targets = [metadata[1].repo_id.as_str(), metadata[2].repo_id.as_str()].into();
        let mut stale_selection = metadata.clone();
        stale_selection[2].path_bytes.push(b'x');
        assert!(persist_tracking(Some(&settings), &fixture.0, &stale_selection, &targets).is_err());
        assert!(
            project_metadata(Some(&settings), &roots)
                .unwrap()
                .iter()
                .all(|r| r.tracked)
        );
        persist_tracking(Some(&settings), &fixture.0, &metadata, &targets).unwrap();
        let restored = project_metadata(Some(&settings), &roots).unwrap();
        assert!(restored[0].tracked && !restored[1].tracked && !restored[2].tracked);
    }
    #[cfg(unix)]
    #[test]
    fn metadata_distinguishes_non_utf8_paths_and_rejects_duplicate_ids() {
        let fixture = Fixture::new();
        let first = fixture
            .0
            .join(std::ffi::OsString::from_vec(vec![b'x', 0x80]));
        let second = fixture
            .0
            .join(std::ffi::OsString::from_vec(vec![b'x', 0x81]));
        fs::create_dir_all(first.join(".git")).unwrap();
        fs::create_dir_all(second.join(".git")).unwrap();
        let roots = discover(&fixture.0).unwrap().roots;
        let settings = fixture.0.join("settings/recent-v1.json");
        let metadata = project_metadata(Some(&settings), &roots).unwrap();
        assert_eq!(metadata.len(), 3);
        assert_eq!(metadata[1].path, metadata[2].path);
        assert_ne!(metadata[1].repo_id, metadata[2].repo_id);
        let restored = project_metadata(Some(&settings), &roots).unwrap();
        assert_eq!(metadata[1].repo_id, restored[1].repo_id);
        assert_eq!(metadata[2].repo_id, restored[2].repo_id);
        let mut corrupt = restored;
        corrupt[1].repo_id = corrupt[0].repo_id.clone();
        persist_project_metadata(Some(&settings), &fixture.0, &corrupt).unwrap();
        assert!(project_metadata(Some(&settings), &roots).is_err());
    }
    #[test]
    fn repository_metadata_restores_ids_tracking_and_missing_roots() {
        let fixture = Fixture::new();
        fs::create_dir_all(fixture.0.join("child/.git")).unwrap();
        let settings = fixture.0.join("settings/recent-v1.json");
        let roots = discover(&fixture.0).unwrap().roots;
        let mut metadata = project_metadata(Some(&settings), &roots).unwrap();
        assert_eq!(metadata.len(), 2);
        assert!(metadata[0].is_root && metadata[0].tracked);
        let ids: Vec<_> = metadata.iter().map(|entry| entry.repo_id.clone()).collect();
        metadata[0].tracked = false;
        metadata[1].tracked = false;
        persist_project_metadata(Some(&settings), &fixture.0, &metadata).unwrap();
        let restored = project_metadata(Some(&settings), &roots).unwrap();
        assert!(restored[0].tracked);
        assert!(!restored[1].tracked);
        assert_eq!(
            restored
                .iter()
                .map(|entry| entry.repo_id.clone())
                .collect::<Vec<_>>(),
            ids
        );
        fs::remove_dir_all(fixture.0.join("child")).unwrap();
        let available = discover(&fixture.0).unwrap().roots;
        let missing = project_metadata(Some(&settings), &available).unwrap();
        assert_eq!(missing.len(), 2);
        assert!(!missing[1].available);
        assert!(!missing[1].tracked);
    }
    #[test]
    fn recent_reload_preserves_identifiers_and_other_instance_paths() {
        let fixture = Fixture::new();
        let settings = fixture.0.join("settings/recent-v1.json");
        let first = fixture.0.join("first");
        let second = fixture.0.join("second");
        let mut registry = Registry {
            settings: Some(settings.clone()),
            ..Registry::default()
        };
        registry.remember(first.clone());
        let first_id = registry.recent[0].0.clone();
        save_recent(&settings, &second).unwrap();
        registry.reload_recent();
        assert_eq!(registry.recent[0].1, second);
        assert_eq!(registry.recent[1].0, first_id);
        fs::remove_file(&settings).unwrap();
        registry.reload_recent();
        assert_eq!(registry.recent.len(), 2);
        save_recent(&settings, &fixture.0.join("other")).unwrap();
        registry.reload_recent();
        assert_eq!(registry.recent_ids[&first_id], first);
    }
    #[test]
    fn persistent_trust_requires_same_complete_discovery() {
        let fixture = Fixture::new();
        let settings = fixture.0.join("settings/recent-v1.json");
        let first = discover(&fixture.0).unwrap();
        assert!(!remembered_trust(&settings, &first));
        save_trust(&settings, &first.roots).unwrap();
        assert!(remembered_trust(&settings, &discover(&fixture.0).unwrap()));
        fs::create_dir_all(fixture.0.join("child/.git")).unwrap();
        let nested = discover(&fixture.0).unwrap();
        assert!(!remembered_trust(&settings, &nested));
        save_trust(&settings, &nested.roots).unwrap();
        assert!(remembered_trust(&settings, &nested));
        let mut warning = discover(&fixture.0).unwrap();
        warning.warnings.push("Incomplete discovery".into());
        assert!(!remembered_trust(&settings, &warning));
        fs::rename(fixture.0.join("child/.git"), fixture.0.join("child/old")).unwrap();
        fs::create_dir(fixture.0.join("child/.git")).unwrap();
        assert!(!remembered_trust(&settings, &discover(&fixture.0).unwrap()));
    }
    #[cfg(unix)]
    #[test]
    fn raw_paths_roundtrip_in_trust_and_recents() {
        let fixture = Fixture::new();
        let raw = fixture
            .0
            .join(std::ffi::OsString::from_vec(b"repo-\xff".to_vec()));
        fs::create_dir_all(raw.join(".git")).unwrap();
        let settings = fixture.0.join("settings/recent-v1.json");
        let candidate = discover(&raw).unwrap();
        save_trust(&settings, &candidate.roots).unwrap();
        assert!(remembered_trust(&settings, &candidate));
        save_recent(&settings, &raw).unwrap();
        let stored: Vec<DiskPath> = serde_json::from_slice(&fs::read(&settings).unwrap()).unwrap();
        assert_eq!(stored[0].0, raw);
    }
    #[test]
    fn recent_updates_do_not_overwrite_newer_entries_from_another_instance() {
        let fixture = Fixture::new();
        let settings = fixture.0.join("settings/recent-v1.json");
        for i in 0..8 {
            save_recent(&settings, &fixture.0.join(format!("old-{i}"))).unwrap();
        }
        let mut stale_instance = Registry {
            settings: Some(settings.clone()),
            ..Registry::default()
        };
        stale_instance.reload_recent();
        let other = fixture.0.join("other-instance");
        let opened = fixture.0.join("opened");
        save_recent(&settings, &other).unwrap();
        stale_instance.remember(opened.clone());
        assert_eq!(stale_instance.recent[0].1, opened);
        assert_eq!(stale_instance.recent[1].1, other);
    }
    #[test]
    fn remembered_linked_repository_rejects_replaced_git_directory() {
        let fixture = Fixture::new();
        let linked = fixture.0.join("linked");
        let git_directory = fixture.0.join(".git/worktrees/linked");
        fs::create_dir_all(&linked).unwrap();
        fs::create_dir_all(&git_directory).unwrap();
        fs::write(linked.join(".git"), "gitdir: ../.git/worktrees/linked\n").unwrap();
        let settings = fixture.0.join("settings/recent-v1.json");
        let approved = discover(&linked).unwrap();
        save_trust(&settings, &approved.roots).unwrap();
        assert!(remembered_trust(&settings, &approved));
        fs::rename(&git_directory, git_directory.with_extension("old")).unwrap();
        fs::create_dir_all(&git_directory).unwrap();
        assert!(!remembered_trust(&settings, &discover(&linked).unwrap()));
    }
    #[test]
    fn independently_saved_settings_merge_other_instances() {
        let first = Fixture::new();
        let second = Fixture::new();
        let settings = first.0.join("settings/recent-v1.json");
        save_recent(&settings, &first.0).unwrap();
        save_recent(&settings, &second.0).unwrap();
        let paths: Vec<PathBuf> = serde_json::from_slice(&fs::read(&settings).unwrap()).unwrap();
        assert_eq!(paths, [second.0.as_path(), first.0.as_path()]);
        let one = discover(&first.0).unwrap();
        let two = discover(&second.0).unwrap();
        save_trust(&settings, &one.roots).unwrap();
        save_trust(&settings, &two.roots).unwrap();
        assert!(remembered_trust(&settings, &one));
        assert!(remembered_trust(&settings, &two));
    }
    #[cfg(unix)]
    #[test]
    fn discovers_deep_ignored_and_linked_roots_without_following_symlinks() {
        let fixture = Fixture::new();
        fs::write(fixture.0.join(".gitignore"), "ignored/\n").unwrap();
        fs::create_dir_all(fixture.0.join("ignored/deep/repo/.git")).unwrap();
        fs::create_dir_all(fixture.0.join(".git/hidden/.git")).unwrap();
        fs::create_dir_all(fixture.0.join("linked")).unwrap();
        fs::create_dir_all(fixture.0.join(".git/worktrees/linked")).unwrap();
        fs::write(fixture.0.join(".git/worktrees/linked/commondir"), "../..\n").unwrap();
        fs::write(
            fixture.0.join("linked/.git"),
            "gitdir: ../.git/worktrees/linked\n",
        )
        .unwrap();
        let other = Fixture::new();
        std::os::unix::fs::symlink(&other.0, fixture.0.join("shortcut")).unwrap();
        let candidate = discover(&fixture.0).unwrap();
        assert_eq!(candidate.roots.len(), 3);
        assert!(
            candidate
                .roots
                .iter()
                .any(|r| r.path.ends_with("ignored/deep/repo"))
        );
        assert!(candidate.roots.iter().any(|r| r.path.ends_with("linked")));
        assert!(candidate.warnings.is_empty());
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn filters_nested_untracked_entries_and_preserves_parent_files() {
        let fixture = Fixture::new();
        fs::remove_dir(fixture.0.join(".git")).unwrap();
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(&fixture.0)
                .args(args)
                .env("HOME", &fixture.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .output()
                .unwrap();
            assert!(output.status.success());
        };
        git(&["init", "-q", "-b", "main"]);
        fs::write(fixture.0.join("parent"), "parent").unwrap();
        fs::create_dir_all(fixture.0.join("nested/.git")).unwrap();
        let candidate = discover(&fixture.0).unwrap();
        let active = read_active(candidate.roots[0].clone(), "root".into(), &candidate.roots)
            .await
            .unwrap();
        assert_eq!(active.snapshot.status.files.len(), 1);
        assert_eq!(active.snapshot.status.files[0].path, "parent");
        let mut metadata = project_metadata(None, &candidate.roots).unwrap();
        metadata[0].repo_id = "root".into();
        metadata[1].tracked = false;
        let known_id = metadata[1].repo_id.clone();
        let project = OpenProject {
            branch_revision: 1,
            trusted: vec![
                ("root".into(), candidate.roots[0].clone()),
                (known_id.clone(), candidate.roots[1].clone()),
            ],
            repositories: metadata,
            discovery_warnings: vec![],
            id: "root".into(),
            roots: vec![active],
            warnings: vec![],
        };
        let repos = Repositories {
            registry: Mutex::new(Registry {
                projects: vec![project],
                ..Registry::default()
            }),
            updates: Mutex::new(()),
            reads: Semaphore::new(3),
        };
        let refreshed = repos.refresh_locked("root", false).await.unwrap();
        // A Git read of the deliberately invalid Known .git would add a warning.
        assert!(refreshed.warnings.is_empty());
        assert_eq!(refreshed.roots.len(), 1);
        assert!(
            refreshed
                .repositories
                .iter()
                .any(|entry| entry.repo_id == known_id && entry.available && !entry.tracked)
        );
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn known_branch_access_preserves_tracking_and_rejects_stale_or_replaced_roots() {
        let fixture = Fixture::new();
        fs::remove_dir(fixture.0.join(".git")).unwrap();
        let child = fixture.0.join("child");
        fs::create_dir(&child).unwrap();
        let git = |path: &Path, args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(path)
                .args(args)
                .env_clear()
                .env("PATH", std::env::var_os("PATH").unwrap_or_default())
                .env("HOME", &fixture.0)
                .env("XDG_CONFIG_HOME", &fixture.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_AUTHOR_NAME", "Test")
                .env("GIT_COMMITTER_NAME", "Test")
                .env("GIT_AUTHOR_EMAIL", "test@example.invalid")
                .env("GIT_COMMITTER_EMAIL", "test@example.invalid")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            output.stdout
        };
        for path in [&fixture.0, &child] {
            git(path, &["init", "-q", "-b", "main"]);
            git(
                path,
                &[
                    "-c",
                    "commit.gpgsign=false",
                    "commit",
                    "--allow-empty",
                    "-qm",
                    "initial",
                ],
            );
        }
        git(&child, &["branch", "topic"]);
        fs::write(child.join("work"), "keep this file").unwrap();
        let root = Root::inspect(&fixture.0).unwrap();
        let known = Root::inspect(&child).unwrap();
        let mut metadata = project_metadata(None, &[root.clone(), known.clone()]).unwrap();
        metadata[0].repo_id = "root".into();
        metadata[1].repo_id = "known".into();
        metadata[1].tracked = false;
        let active = read_active(root.clone(), "root".into(), &[root.clone(), known.clone()])
            .await
            .unwrap();
        let project = OpenProject {
            branch_revision: 7,
            trusted: vec![("root".into(), root), ("known".into(), known)],
            repositories: metadata,
            discovery_warnings: vec![],
            id: "root".into(),
            roots: vec![active],
            warnings: vec![],
        };
        assert!(known_root(&project, "root").is_err());
        assert!(known_root(&project, "unknown").is_err());
        let repos = Repositories {
            registry: Mutex::new(Registry {
                projects: vec![project],
                ..Registry::default()
            }),
            updates: Mutex::new(()),
            reads: Semaphore::new(3),
        };
        assert!(
            checked_known_root(&repos, "root", "known", "6")
                .await
                .is_err()
        );
        assert!(
            checked_known_root(&repos, "other", "known", "7")
                .await
                .is_err()
        );
        let checkout = checked_known_root(&repos, "root", "known", "7")
            .await
            .unwrap();
        let before = git(&child, &["ls-files", "--stage", "-z"]);
        let status = versit_git_cli::status(&child).await.unwrap();
        let request = versit_git_cli::branches::Request {
            head: status.head.clone(),
            branch: status.branch.clone(),
            action: versit_git_cli::branches::Action::Switch {
                name: "topic".into(),
                oid: status.head.unwrap(),
            },
        };
        versit_git_cli::branches::change(&checkout.path, &request)
            .await
            .unwrap();
        assert_eq!(git(&child, &["branch", "--show-current"]), b"topic\n");
        assert_eq!(git(&child, &["ls-files", "--stage", "-z"]), before);
        assert_eq!(fs::read(child.join("work")).unwrap(), b"keep this file");
        assert!(
            versit_git_cli::branches::change(&checkout.path, &request)
                .await
                .is_err()
        );
        // A 180-byte file name produces a 360-byte HistoryFile ID.
        let long_path = "a".repeat(180);
        fs::write(child.join(&long_path), "long-path contents\n").unwrap();
        git(&child, &["add", "--", &long_path]);
        git(
            &child,
            &["-c", "commit.gpgsign=false", "commit", "-qm", "long path"],
        );
        let comparison = known_comparison(&checkout, "refs/heads/main", "refs/heads/topic")
            .await
            .unwrap();
        let file = comparison
            .files
            .iter()
            .find(|f| f.path == long_path)
            .unwrap();
        assert_eq!(file.id.len(), 360);
        let request = KnownDiffRequest {
            base_ref: "refs/heads/main".into(),
            tip_ref: "refs/heads/topic".into(),
            base_oid: comparison.comparison.base,
            tip_oid: comparison.comparison.tip,
            file_id: file.id.clone(),
        };
        let patch = known_diff(&checkout, request).await.unwrap();
        assert!(patch.patch.contains("+long-path contents"));
        let registry = repos.registry.lock().await;
        assert!(!registry.projects[0].snapshot().repositories[1].tracked);
        assert_eq!(registry.projects[0].snapshot().roots.len(), 1);
        fs::rename(&child, fixture.0.join("moved")).unwrap();
        fs::create_dir(&child).unwrap();
        assert!(known_root(&registry.projects[0], "known").is_err());
    }
}
