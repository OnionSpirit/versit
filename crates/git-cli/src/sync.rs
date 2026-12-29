mod update;
use crate::{
    GitError, commit,
    repository::{args, command, run},
    transport::{self, Control},
};
use serde::{Deserialize, Serialize};
use std::{path::Path, process::Stdio};
type Result<T> = std::result::Result<T, GitError>;
fn stale() -> GitError {
    GitError {
        code: "staleSync",
        message: "The destination or Git state changed. Refresh the list and preview.",
    }
}
fn failed() -> GitError {
    GitError {
        code: "syncFailed",
        message: "Git did not complete synchronization. Check the connection, access and SSH or credential helper settings.",
    }
}
fn nonff() -> GitError {
    GitError {
        code: "nonFastForward",
        message: "The remote branch contains other commits. Fetch and integrate the changes before previewing Push again.",
    }
}
fn denied() -> GitError {
    GitError {
        code: "accessDenied",
        message: "The server denied access. Check the system SSH agent or credential helper. Do not provide secrets to the application.",
    }
}
fn unknown() -> GitError {
    GitError {
        code: "outcomeUnknown",
        message: "The push result is unconfirmed. Refresh the remote state with a new preview first. Do not retry the push automatically.",
    }
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Remote {
    pub name: String,
    pub url: String,
    pub push_url: String,
    pub token: String,
    pub usable: bool,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub remote: String,
    pub branch: String,
    pub url: String,
    pub head: String,
    pub previous: Option<String>,
    pub commits: Vec<crate::Commit>,
    pub truncated: bool,
    pub force: bool,
    pub token: String,
    pub up_to_date: bool,
}
#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    Update {
        remote: String,
        branch: String,
        token: String,
        head: String,
        local_branch: String,
    },
    Add {
        name: String,
        url: String,
    },
    Edit {
        name: String,
        url: String,
        token: String,
    },
    Rename {
        name: String,
        new_name: String,
        token: String,
    },
    Remove {
        name: String,
        token: String,
        confirmed: bool,
    },
    Fetch {
        remote: String,
        token: String,
    },
    Pull {
        remote: String,
        branch: String,
        token: String,
        head: String,
        strategy: String,
    },
    Push {
        source: Option<String>,
        force: bool,
        lease: Option<String>,
        remote: String,
        branch: String,
        token: String,
        confirmed: bool,
    },
}
fn valid_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() < 256
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        && !s.starts_with('-')
        && s != "."
        && s != ".."
        && !s.contains("..")
}
fn oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}
async fn config(root: &Path, key: &str) -> Result<Vec<Vec<u8>>> {
    let out = command(root)
        .args(["config", "--null", "--get-all", key])
        .stdout(Stdio::piped())
        .output()
        .await
        .map_err(|_| failed())?;
    if !out.status.success() && out.status.code() != Some(1) {
        return Err(failed());
    }
    if out.stdout.len() > 65536 {
        return Err(stale());
    }
    Ok(out
        .stdout
        .split(|b| *b == 0)
        .filter(|b| !b.is_empty())
        .map(Vec::from)
        .collect())
}
async fn remote(root: &Path, name: &str) -> Result<Remote> {
    if !valid_name(name) {
        return Err(stale());
    }
    let raw = config(root, &format!("remote.{name}.url")).await?;
    let push = config(root, &format!("remote.{name}.pushurl")).await?;
    let fetch = run(root, args(&["remote", "get-url", "--all", name])).await?;
    let send = run(root, args(&["remote", "get-url", "--push", "--all", name])).await?;
    let mut all = vec![];
    for data in [&raw, &push] {
        for item in data {
            all.extend_from_slice(item);
            all.push(0)
        }
    }
    all.extend_from_slice(&fetch);
    all.push(0);
    all.extend_from_slice(&send);
    all.extend_from_slice(name.as_bytes());
    let specs = config(root, &format!("remote.{name}.fetch")).await?;
    for spec in &specs {
        all.extend_from_slice(spec);
        all.push(0);
    }
    let safe_specs = specs.is_empty()
        || specs == vec![format!("+refs/heads/*:refs/remotes/{name}/*").into_bytes()];
    let mirror = config(root, &format!("remote.{name}.mirror")).await?;
    all.extend(mirror.iter().flatten());
    let rewrites = command(root)
        .args([
            "config",
            "--get-regexp",
            r"^url\..*\.(insteadof|pushinsteadof)$",
        ])
        .stdout(Stdio::null())
        .status()
        .await
        .map_err(|_| failed())?;
    let usable = raw.len() == 1
        && push.len() <= 1
        && mirror.is_empty()
        && safe_specs
        && rewrites.code() == Some(1);
    let f = String::from_utf8(fetch)
        .ok()
        .and_then(|s| s.strip_suffix('\n').map(str::to_owned));
    let p = String::from_utf8(send)
        .ok()
        .and_then(|s| s.strip_suffix('\n').map(str::to_owned));
    let valid = |s: &Option<String>| {
        s.as_ref()
            .is_some_and(|s| transport::validate_url(s).is_ok() && !s.contains('\n'))
    };
    let usable = usable
        && valid(&f)
        && valid(&p)
        && raw
            .iter()
            .chain(&push)
            .all(|s| std::str::from_utf8(s).is_ok_and(|s| transport::validate_url(s).is_ok()));
    Ok(Remote {
        name: name.into(),
        url: if usable {
            f.unwrap()
        } else {
            "Hidden — unsupported configuration".into()
        },
        push_url: if usable {
            p.unwrap()
        } else {
            "Hidden — unsupported configuration".into()
        },
        token: commit::fingerprint(&all),
        usable,
    })
}
pub async fn list(root: &Path) -> Result<Vec<Remote>> {
    let names = run(root, args(&["remote"])).await?;
    let mut result = vec![];
    for name in names.split(|b| *b == b'\n').filter(|s| !s.is_empty()) {
        let Ok(name) = std::str::from_utf8(name) else {
            continue;
        };
        if valid_name(name) {
            result.push(remote(root, name).await?)
        }
    }
    Ok(result)
}
async fn checked(root: &Path, name: &str, token: &str) -> Result<Remote> {
    let r = remote(root, name).await?;
    if !r.usable || r.token != token {
        return Err(stale());
    }
    Ok(r)
}
async fn branch(root: &Path, b: &str) -> Result<String> {
    if b.len() > 1024 || b.starts_with('-') || b.starts_with("refs/") || b.contains('\0') {
        return Err(stale());
    }
    let full = format!("refs/heads/{b}");
    run(root, args(&["check-ref-format", &full])).await?;
    Ok(full)
}
async fn tip(root: &Path, url: &str, full: &str, c: &Control) -> Result<Option<String>> {
    let out = transport::execute(root, args(&["ls-remote", "--refs", "--", url, full]), c).await?;
    if !out.success {
        return Err(if out.denied { denied() } else { failed() });
    }
    if out.stdout.is_empty() {
        return Ok(None);
    }
    let text = std::str::from_utf8(&out.stdout).map_err(|_| stale())?;
    let parts = text
        .trim_end_matches('\n')
        .split_once('\t')
        .ok_or_else(stale)?;
    if parts.1 != full || !oid(parts.0) {
        return Err(stale());
    }
    Ok(Some(parts.0.into()))
}
async fn ancestor(root: &Path, a: &str, b: &str) -> bool {
    command(root)
        .args(["merge-base", "--is-ancestor", a, b])
        .stdout(Stdio::null())
        .status()
        .await
        .is_ok_and(|s| s.success())
}
pub async fn preview(
    root: &Path,
    name: &str,
    destination: &str,
    token: &str,
    force: bool,
    c: &Control,
) -> Result<Preview> {
    preview_source(root, name, destination, None, token, force, c).await
}

/// Review a local branch without checking it out. A missing source reviews HEAD.
#[allow(clippy::too_many_arguments)]
pub async fn preview_source(
    root: &Path,
    name: &str,
    destination: &str,
    source: Option<&str>,
    token: &str,
    force: bool,
    c: &Control,
) -> Result<Preview> {
    let r = checked(root, name, token).await?;
    let full = branch(root, destination).await?;
    let status = crate::status(root).await?;
    let checkout_head = status.head.ok_or_else(stale)?;
    let head = if let Some(source) = source {
        let full = branch(root, source).await?;
        let revision = format!("{full}^{{commit}}");
        let value = run(root, args(&["rev-parse", "--verify", &revision])).await?;
        let value = std::str::from_utf8(&value).map_err(|_| stale())?.trim();
        if !oid(value) {
            return Err(stale());
        }
        value.to_owned()
    } else {
        checkout_head.clone()
    };
    if status.branch.starts_with("detached ") {
        return Err(stale());
    }
    let previous = tip(root, &r.push_url, &full, c).await?;
    if force && previous.is_none() {
        return Err(stale());
    }
    if let Some(old) = &previous {
        if !force && old != &head && !ancestor(root, old, &head).await {
            return Err(nonff());
        }
    }
    let range = previous
        .as_ref()
        .map(|old| format!("{old}..{head}"))
        .unwrap_or(head.clone());
    let (commits, truncated) = range_commits(root, &range).await?;
    let stamp = commit::fingerprint(
        format!(
            "{:?}",
            (
                &r.token,
                destination,
                source,
                &status.branch,
                checkout_head,
                &head,
                &previous,
                force
            )
        )
        .as_bytes(),
    );
    Ok(Preview {
        remote: name.into(),
        branch: destination.into(),
        url: r.push_url,
        up_to_date: previous.as_ref() == Some(&head),
        head,
        previous,
        commits,
        truncated,
        force,
        token: stamp,
    })
}
pub(crate) async fn range_commits(root: &Path, range: &str) -> Result<(Vec<crate::Commit>, bool)> {
    let bytes = run(
        root,
        args(&[
            "log",
            "--topo-order",
            "--no-show-signature",
            "--no-color",
            "--max-count=201",
            "--format=%x00%H%x00%P%x00%an%x00%ae%x00%at%x00%s%x00%D%x00",
            "-z",
            range,
            "--",
        ]),
    )
    .await?;
    let fields: Vec<_> = bytes.split(|b| *b == 0).collect();
    let mut pos = 0;
    let mut commits = Vec::new();
    while pos < fields.len() {
        while pos < fields.len() && fields[pos].is_empty() {
            pos += 1;
        }
        if pos == fields.len() {
            break;
        }
        if pos + 7 > fields.len() {
            return Err(stale());
        }
        let f = &fields[pos..pos + 7];
        pos += 7;
        let text = |v: &[u8]| String::from_utf8_lossy(v).into_owned();
        if !oid(&text(f[0])) {
            return Err(stale());
        }
        commits.push(crate::Commit {
            oid: text(f[0]),
            parents: text(f[1]).split_whitespace().map(str::to_owned).collect(),
            author: text(f[2]),
            email: text(f[3]),
            timestamp: text(f[4]).parse().map_err(|_| stale())?,
            subject: text(f[5]),
            refs: text(f[6])
                .split(", ")
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect(),
            matched_path: None,
        });
    }
    let truncated = commits.len() > 200;
    commits.truncate(200);
    Ok((commits, truncated))
}

async fn fetched(root: &Path, r: &Remote, selected: Option<&str>, c: &Control) -> Result<()> {
    let spec = if let Some(b) = selected {
        let full = branch(root, b).await?;
        format!("{full}:refs/remotes/{}/{b}", r.name)
    } else {
        format!("refs/heads/*:refs/remotes/{}/*", r.name)
    };
    let out = transport::execute(
        root,
        args(&[
            "-c",
            "fetch.prune=false",
            "fetch",
            "--progress",
            "--no-tags",
            "--no-recurse-submodules",
            "--",
            &r.url,
            &spec,
        ]),
        c,
    )
    .await?;
    if !out.success {
        return Err(if out.denied { denied() } else { failed() });
    }
    Ok(())
}
pub async fn change(root: &Path, action: &Action, c: &Control) -> Result<()> {
    match action {
        Action::Add { name, url } => {
            if !valid_name(name) || list(root).await?.iter().any(|r| r.name == *name) {
                return Err(stale());
            }
            transport::validate_url(url)?;
            run(root, args(&["remote", "add", "--", name, url])).await?;
        }
        Action::Edit { name, url, token } => {
            let r = checked(root, name, token).await?;
            if r.url != r.push_url
                || !config(root, &format!("remote.{name}.pushurl"))
                    .await?
                    .is_empty()
            {
                return Err(stale());
            }
            transport::validate_url(url)?;
            run(root, args(&["remote", "set-url", "--", name, url])).await?;
        }
        Action::Rename {
            name,
            new_name,
            token,
        } => {
            checked(root, name, token).await?;
            if !valid_name(new_name) || list(root).await?.iter().any(|r| r.name == *new_name) {
                return Err(stale());
            }
            run(root, args(&["remote", "rename", "--", name, new_name])).await?;
        }
        Action::Remove {
            name,
            token,
            confirmed,
        } => {
            if !confirmed {
                return Err(stale());
            }
            checked(root, name, token).await?;
            run(root, args(&["remote", "remove", "--", name])).await?;
        }
        Action::Fetch {
            remote: name,
            token,
        } => {
            let r = checked(root, name, token).await?;
            fetched(root, &r, None, c).await?;
        }
        Action::Pull {
            remote: name,
            branch: destination,
            token,
            head,
            strategy,
        } => {
            let r = checked(root, name, token).await?;
            let before = crate::status(root).await?;
            if before.head.as_ref() != Some(head)
                || !before.files.is_empty()
                || crate::merge::state(root).await?.kind != "idle"
                || !matches!(strategy.as_str(), "ffOnly" | "merge")
            {
                return Err(stale());
            }
            fetched(root, &r, Some(destination), c).await?;
            checked(root, name, token).await?;
            if c.cancelled() {
                return Err(GitError {
                    code: "transportCancelled",
                    message: "Fetch cancelled. The merge was not started.",
                });
            }
            if crate::status(root).await? != before {
                return Err(stale());
            }
            let p =
                crate::merge::preview(root, &format!("refs/remotes/{name}/{destination}")).await?;
            if strategy == "ffOnly" && p.mode == "merge" {
                return Err(nonff());
            }
            crate::merge::change(
                root,
                &crate::merge::Action::Start {
                    source: p.source,
                    token: p.token,
                },
            )
            .await?;
        }
        Action::Update {
            remote,
            branch,
            token,
            head,
            local_branch,
        } => {
            update::update(root, remote, branch, token, head, local_branch, c).await?;
        }
        Action::Push {
            source,
            remote: name,
            branch: destination,
            token,
            confirmed,
            force,
            lease,
        } => {
            if !confirmed {
                return Err(stale());
            }
            let r = remote(root, name).await?;
            if !r.usable {
                return Err(stale());
            }
            let p = preview_source(
                root,
                name,
                destination,
                source.as_deref(),
                &r.token,
                *force,
                c,
            )
            .await?;
            if p.token != *token
                || (*force && (lease.is_none() || lease != &p.previous))
                || (!force && lease.is_some())
            {
                return Err(stale());
            }
            if p.up_to_date {
                return Ok(());
            }
            let full = branch(root, destination).await?;
            let spec = format!("{}:{full}", p.head);
            let mode = if *force {
                format!(
                    "--force-with-lease={full}:{}",
                    lease.as_deref().ok_or_else(stale)?
                )
            } else {
                "--no-force".into()
            };
            let result = transport::execute(
                root,
                args(&[
                    "-c",
                    "push.followTags=false",
                    "-c",
                    "push.recurseSubmodules=no",
                    "push",
                    "--porcelain",
                    "--progress",
                    &mode,
                    "--no-follow-tags",
                    "--no-recurse-submodules",
                    "--",
                    &r.push_url,
                    &spec,
                ]),
                c,
            )
            .await;
            // A disconnect can occur after receive-pack committed the update. Always
            // query the same endpoint with a fresh control before permitting a retry.
            let now = tip(root, &r.push_url, &full, &Control::default()).await;
            match now {
                Ok(Some(ref actual)) if actual == &p.head => return Ok(()),
                Err(_) => return Err(unknown()),
                _ => {}
            }
            match result {
                Ok(out) if !out.success => {
                    if out.denied {
                        return Err(denied());
                    }
                    return Err(failed());
                }
                Ok(_) => return Err(unknown()),
                Err(e) => return Err(e),
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests;
