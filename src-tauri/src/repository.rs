use gtk::prelude::*;
use serde::Serialize;
use std::{
    fs,
    io::{Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::{Manager, State};
use tokio::sync::{Mutex, Semaphore, oneshot};
use versit_git_cli::{GitError, Layer, Patch, Status};

type Result<T> = std::result::Result<T, GitError>;
fn error(code: &'static str, message: &'static str) -> GitError {
    GitError { code, message }
}
fn stale() -> GitError {
    error(
        "stale",
        "Состояние репозитория изменилось. Обновите список.",
    )
}
fn missing() -> GitError {
    error(
        "missing",
        "Папка недоступна или была заменена. Выберите её заново.",
    )
}
static SERIAL: AtomicU64 = AtomicU64::new(1);
fn next_id() -> String {
    SERIAL.fetch_add(1, Ordering::Relaxed).to_string()
}

#[derive(Clone, Debug, PartialEq)]
struct Root {
    path: PathBuf,
    directory: (u64, u64),
    marker: (u64, u64),
    link: Option<Vec<u8>>,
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
                    "Bare-репозитории не содержат рабочей копии. Выберите рабочую папку.",
                )
            } else {
                error("noRoot", "Выберите корневую папку рабочей копии с .git.")
            }
        })?;
        let link = if marker.is_file() && marker.len() <= 8192 {
            let mut contents = Vec::new();
            fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                .open(git)
                .map_err(|_| missing())?
                .take(8193)
                .read_to_end(&mut contents)
                .map_err(|_| missing())?;
            if contents.len() > 8192 || !contents.starts_with(b"gitdir: ") {
                return Err(error("invalidMarker", "Неверный формат файла .git."));
            }
            Some(contents)
        } else if marker.is_dir() {
            None
        } else {
            return Err(error("invalidMarker", "Неподдерживаемый тип .git."));
        };
        Ok(Self {
            path,
            directory: (dir.dev(), dir.ino()),
            marker: (marker.dev(), marker.ino()),
            link,
        })
    }
    fn check(&self) -> Result<()> {
        if Self::inspect(&self.path)? != *self {
            return Err(missing());
        }
        Ok(())
    }
}
#[derive(Clone, Serialize)]
pub struct Choice {
    id: String,
    path: String,
    nested: Vec<String>,
    warnings: Vec<String>,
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
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub branch_revision: u64,
    pub repo_id: String,
    pub roots: Vec<Snapshot>,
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
            roots: self.roots.iter().map(|a| a.snapshot.clone()).collect(),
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
        let paths: Vec<PathBuf> = settings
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
            .flat_map(|p| &p.roots)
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
            .flat_map(|p| p.roots.iter())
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
    async fn candidate(&self, path: PathBuf) -> Result<Choice> {
        let candidate = tokio::task::spawn_blocking(move || discover(&path))
            .await
            .map_err(|_| missing())??;
        let id = next_id();
        let choice = Choice {
            id: id.clone(),
            path: candidate.roots[0].path.to_string_lossy().into_owned(),
            nested: candidate
                .roots
                .iter()
                .skip(1)
                .map(|r| r.path.to_string_lossy().into_owned())
                .collect(),
            warnings: candidate.warnings.clone(),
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
            candidate.warnings.push("Поиск остановлен после миллиона каталогов. Часть вложенных репозиториев может отсутствовать.".into());
            break;
        }
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => {
                candidate
                    .warnings
                    .push(format!("Не удалось прочитать {}", dir.display()));
                continue;
            }
        };
        for entry in entries {
            let Ok(entry) = entry else { continue };
            if entry.file_name() == ".git" {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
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
    fn remember(&mut self, path: PathBuf) {
        self.recent.retain(|(_, p)| p != &path);
        self.recent.insert(0, (next_id(), path));
        self.recent.truncate(8);
        if let Some(settings) = &self.settings {
            let paths: Vec<_> = self.recent.iter().filter_map(|(_, p)| p.to_str()).collect();
            let _ = save_recent(settings, &paths);
        }
    }
}
fn save_recent(path: &Path, paths: &[&str]) -> std::io::Result<()> {
    fs::create_dir_all(path.parent().expect("settings have a parent"))?;
    let temp = path.with_extension(format!("{}.{}.tmp", std::process::id(), next_id()));
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&temp)?;
    file.write_all(&serde_json::to_vec(paths)?)?;
    fs::rename(temp, path)
}
#[tauri::command]
pub async fn repository_choices(state: State<'_, Repositories>) -> Result<Choices> {
    let startup = state.registry.lock().await.startup.take();
    let startup = if let Some(path) = startup {
        Some(state.candidate(path).await?)
    } else {
        None
    };
    let recent = state
        .registry
        .lock()
        .await
        .recent
        .iter()
        .map(|(id, p)| Choice {
            id: id.clone(),
            path: p.to_string_lossy().into_owned(),
            nested: vec![],
            warnings: vec![],
        })
        .collect();
    Ok(Choices { recent, startup })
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
            .recent
            .iter()
            .find(|(key, _)| key == &id)
            .map(|(_, path)| path.clone())
            .ok_or_else(stale)?
    } else {
        let (send, recv) = oneshot::channel();
        let parent = window.clone();
        let failed = || error("dialog", "Не удалось открыть диалог выбора папки.");
        window
            .run_on_main_thread(move || {
                let Ok(parent) = parent.gtk_window() else {
                    return;
                };
                let picker = gtk::FileChooserNative::new(
                    Some("Открыть репозиторий"),
                    Some(&parent),
                    gtk::FileChooserAction::SelectFolder,
                    Some("Выбрать"),
                    Some("Отмена"),
                );
                let selected = if picker.run() == gtk::ResponseType::Accept {
                    picker.filename()
                } else {
                    None
                };
                let _ = send.send(selected);
            })
            .map_err(|_| failed())?;
        let Some(path) = recv.await.map_err(|_| failed())? else {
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
            can_continue: false,
            conflicts: vec![],
            diagnostic: Some("Не удалось безопасно определить состояние Git. Проверьте git status и блокировки, затем обновите проект.".into()),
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
                        let relative = relative.to_string_lossy();
                        file.path == relative || file.path.starts_with(&format!("{relative}/"))
                    })
        })
    });
    Ok(Active {
        snapshot: Snapshot {
            repo_id: id,
            generation: next_id(),
            path: root.path.to_string_lossy().into_owned(),
            status,
            operation,
        },
        root,
    })
}
#[tauri::command]
pub async fn open_repository(
    state: State<'_, Repositories>,
    candidate_id: String,
) -> Result<Project> {
    let _guard = state.updates.lock().await;
    let candidate = state
        .registry
        .lock()
        .await
        .pending
        .remove(&candidate_id)
        .ok_or_else(stale)?;
    let previous = state
        .registry
        .lock()
        .await
        .projects
        .iter()
        .find(|p| p.roots[0].root.path == candidate.roots[0].path)
        .map(|p| p.trusted.clone())
        .unwrap_or_default();
    if previous
        .first()
        .is_some_and(|(_, root)| *root != candidate.roots[0])
    {
        return Err(error(
            "changedRoot",
            "Рабочая копия заменена. Закройте её вкладку и откройте проект заново.",
        ));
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
                .unwrap_or_else(|| (next_id(), r.clone()))
        })
        .collect();
    let mut roots = vec![];
    for (index, (id, root)) in trusted.iter().enumerate() {
        match read_active(root.clone(), id.clone(), &candidate.roots).await {
            Ok(active) => roots.push(active),
            Err(e) if index == 0 => return Err(e),
            Err(e) => warnings.push(format!("{} · {}", root.path.display(), e.message)),
        }
    }
    let project = OpenProject {
        branch_revision: SERIAL.fetch_add(1, Ordering::Relaxed),
        trusted,
        discovery_warnings,
        id: roots[0].snapshot.repo_id.clone(),
        roots,
        warnings,
    };
    let result = project.snapshot();
    let mut registry = state.registry.lock().await;
    registry.remember(candidate.roots[0].path.clone());
    registry.projects.retain(|p| p.id != project.id);
    registry.projects.push(project);
    Ok(result)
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
        let (active, mut warnings) = {
            let registry = self.registry.lock().await;
            let project = registry
                .projects
                .iter()
                .find(|p| p.id == repo_id)
                .ok_or_else(stale)?;
            (project.trusted.clone(), project.discovery_warnings.clone())
        };
        let all: Vec<_> = active.iter().map(|(_, root)| root.clone()).collect();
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
        } else {
            // A detached project tab polls periodically. An unchanged scan must
            // not expire a dialog in another window. Writes still verify Git.
            for root in &mut roots {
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
) -> Result<WorkingPatch> {
    let owner = state.project_for_root(&repo_id).await?;
    if !crate::windows::authorized(&window, &owner) {
        return Err(stale());
    }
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
            versit_git_cli::diff(&path, &file, layer).await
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
    Ok(WorkingPatch {
        fingerprint: versit_git_cli::commit::fingerprint(result.patch.as_bytes()),
        patch: result,
    })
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
            Self(path)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn discovers_deep_ignored_and_linked_roots_without_following_symlinks() {
        let fixture = Fixture::new();
        fs::write(fixture.0.join(".gitignore"), "ignored/\n").unwrap();
        fs::create_dir_all(fixture.0.join("ignored/deep/repo/.git")).unwrap();
        fs::create_dir_all(fixture.0.join(".git/hidden/.git")).unwrap();
        fs::create_dir_all(fixture.0.join("linked")).unwrap();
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
    }
}
