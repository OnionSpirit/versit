use crate::{
    File, GitError, Layer,
    commit::{Selection, fingerprint, indexed},
};
use std::{
    ffi::OsString,
    path::{Component, Path},
};

fn invalid() -> GitError {
    GitError {
        code: "selectionConflict",
        message: "Selected changes overlap staged changes or are stale. Reload the diff and revise your selection.",
    }
}
fn args(values: &[&str]) -> Vec<OsString> {
    values.iter().map(OsString::from).collect()
}
fn paths(file: &File) -> Result<Vec<OsString>, GitError> {
    let mut values = vec![OsString::from(crate::platform::path_bytes(&file.raw)?)];
    if let Some(old) = &file.old {
        values.push(OsString::from(crate::platform::path_bytes(old)?));
    }
    Ok(values)
}
fn safe_working_path(root: &Path, raw: &[u8]) -> Result<(), GitError> {
    let mut path = root.to_path_buf();
    let components: Vec<_> = Path::new(crate::platform::path_bytes(raw)?)
        .components()
        .collect();
    for (i, c) in components.iter().enumerate() {
        if !matches!(c, Component::Normal(_)) {
            return Err(invalid());
        }
        path.push(c.as_os_str());
        match path.symlink_metadata() {
            Ok(meta) if i + 1 < components.len() => {
                if !meta.is_dir() || meta.is_symlink() {
                    return Err(invalid());
                }
            }
            Ok(meta) => {
                if !meta.is_file() && !meta.is_symlink() {
                    return Err(invalid());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(invalid()),
        }
    }
    Ok(())
}
/// Keep complete Git hunks. Never accept patch text supplied by the frontend.
fn subset(patch: &str, indices: &[usize]) -> Result<String, GitError> {
    if indices.is_empty() {
        return Err(invalid());
    }
    let mut header = String::new();
    let mut hunks: Vec<String> = vec![];
    for line in patch.split_inclusive('\n') {
        if line.starts_with("@@ ") {
            hunks.push(String::new())
        }
        if let Some(hunk) = hunks.last_mut() {
            hunk.push_str(line)
        } else {
            header.push_str(line)
        }
    }
    if header.lines().any(|l| {
        l.starts_with("old mode ")
            || l.starts_with("new mode ")
            || l.starts_with("new file mode ")
            || l.starts_with("deleted file mode ")
            || l.starts_with("rename ")
            || l.starts_with("copy ")
    }) {
        return Err(invalid());
    }
    let mut unique = std::collections::BTreeSet::new();
    for index in indices {
        if *index >= hunks.len() || !unique.insert(*index) {
            return Err(invalid());
        }
    }
    for index in unique {
        header.push_str(&hunks[index]);
    }
    Ok(header)
}
/// Coordinates are zero-based, including empty ranges between lines.
fn range(field: &str) -> Result<(usize, usize), GitError> {
    let (start, count) = field.split_once(',').unwrap_or((field, "1"));
    let start: usize = start.parse().map_err(|_| invalid())?;
    let count: usize = count.parse().map_err(|_| invalid())?;
    Ok((
        start
            .checked_sub(usize::from(count > 0))
            .ok_or_else(invalid)?,
        count,
    ))
}
type LineRange = (usize, usize);
fn coordinates(header: &str) -> Result<(LineRange, LineRange), GitError> {
    let (old, rest) = header
        .strip_prefix("@@ -")
        .and_then(|s| s.split_once(" +"))
        .ok_or_else(invalid)?;
    let (new, _) = rest.split_once(" @@").ok_or_else(invalid)?;
    Ok((range(old)?, range(new)?))
}

/// Recompute target offsets after omitting hunks. When applying worktree
/// hunks to HEAD, first undo earlier staged line shifts. Never relocate
/// through a staged change, even if other lines have identical context.
fn reposition(patch: &str, staged: &str) -> Result<String, GitError> {
    let mut changes = staged
        .lines()
        .filter(|l| l.starts_with("@@ "))
        .map(coordinates)
        .peekable();
    let mut delta = 0isize;
    let mut selected = 0isize;
    let mut out = String::new();
    for line in patch.split_inclusive('\n') {
        if !line.starts_with("@@ ") {
            out.push_str(line);
            continue;
        }
        let ((start, old), (_, new)) = coordinates(line)?;
        while let Some(change) = changes.peek() {
            let ((_, removed), (at, added)) = (*change).as_ref().map_err(|_| invalid())?;
            if *at >= start + old {
                break;
            }
            if at + added > start {
                return Err(invalid());
            }
            delta += *removed as isize - *added as isize;
            changes.next();
        }
        let base = start.checked_add_signed(delta).ok_or_else(invalid)?;
        let target = base.checked_add_signed(selected).ok_or_else(invalid)?;
        out.push_str(&format!(
            "@@ -{},{old} +{},{new} @@\n",
            base + usize::from(old > 0),
            target + usize::from(new > 0)
        ));
        selected += new as isize - old as isize;
    }
    Ok(out)
}

/// Reject Git's context relocation when a partial index has a different base.
fn exact_context(patch: &str, base: &[u8]) -> Result<(), GitError> {
    let text = std::str::from_utf8(base).map_err(|_| invalid())?;
    let lines: Vec<_> = text.split_inclusive('\n').collect();
    let mut position = 0;
    let mut in_hunk = false;
    for line in patch.split_inclusive('\n') {
        if let Some(header) = line.strip_prefix("@@ -") {
            in_hunk = true;
            let start = header
                .split([',', ' '])
                .next()
                .ok_or_else(invalid)?
                .parse::<usize>()
                .map_err(|_| invalid())?;
            position = start.saturating_sub(1);
        } else if !in_hunk {
            continue;
        } else if line.starts_with(' ') || line.starts_with('-') {
            let expected = &line[1..];
            let actual = *lines.get(position).ok_or_else(invalid)?;
            // Git appends an artificial LF before the missing-final-newline marker.
            if actual != expected
                && !(position + 1 == lines.len()
                    && !actual.ends_with('\n')
                    && expected.strip_suffix('\n') == Some(actual))
            {
                return Err(invalid());
            }
            position += 1;
        }
    }
    Ok(())
}
async fn apply(root: &Path, index: &Path, patch: &str, file: &File) -> Result<(), GitError> {
    let mut show = args(&["show"]);
    let mut object = vec![b':'];
    object.extend_from_slice(&file.raw);
    show.push(OsString::from(crate::platform::path_bytes(&object)?));
    let base = indexed(root, index, show, &[]).await?;
    exact_context(patch, &base)?;
    indexed(
        root,
        index,
        args(&["apply", "--cached", "--check", "--whitespace=nowarn"]),
        patch.as_bytes(),
    )
    .await?;
    indexed(
        root,
        index,
        args(&["apply", "--cached", "--whitespace=nowarn"]),
        patch.as_bytes(),
    )
    .await?;
    Ok(())
}

pub(crate) async fn prepare(
    root: &Path,
    commit_index: &Path,
    future_index: &Path,
    files: &[File],
    selections: &[Selection],
) -> Result<(), GitError> {
    let mut seen = std::collections::HashSet::new();
    // Apply staged removals/renames before independently selected new files
    // that reuse the same name, regardless of the order of UI clicks.
    let mut ordered: Vec<_> = selections.iter().collect();
    ordered.sort_by_key(|s| s.file_id.starts_with("untracked:"));
    for selection in ordered {
        if !seen.insert(&selection.file_id) {
            return Err(invalid());
        }
        let file = files
            .iter()
            .find(|f| f.id == selection.file_id)
            .ok_or_else(invalid)?;
        if file.xy.contains('U') || matches!(file.xy.as_str(), "AA" | "DD") {
            return Err(invalid());
        }
        if let Some(partial) = &selection.partial {
            if file.old.is_some() || file.xy == "??" || matches!(partial.layer, Layer::Untracked) {
                return Err(invalid());
            }
            let mut attr = args(&[
                "check-attr",
                "filter",
                "working-tree-encoding",
                "diff",
                "--",
            ]);
            attr.extend(paths(file)?);
            let attrs = indexed(root, commit_index, attr, &[]).await?;
            if String::from_utf8_lossy(&attrs)
                .lines()
                .any(|l| !l.ends_with(": unspecified"))
            {
                return Err(invalid());
            }
            let patch = crate::diff(root, file, partial.layer).await?;
            if patch.message.is_some() || fingerprint(patch.patch.as_bytes()) != partial.patch {
                return Err(invalid());
            }
            let patch = subset(&patch.patch, &partial.indices)?;
            let staged = if matches!(partial.layer, Layer::Unstaged) && file.xy == "MM" {
                let mut args = args(&[
                    "diff",
                    "--cached",
                    "--no-renames",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-relative",
                    "--unified=0",
                    "--inter-hunk-context=0",
                    "--",
                ]);
                args.extend(paths(file)?);
                String::from_utf8(indexed(root, future_index, args, &[]).await?)
                    .map_err(|_| invalid())?
            } else {
                String::new()
            };
            apply(root, commit_index, &reposition(&patch, &staged)?, file).await?;
            if matches!(partial.layer, Layer::Unstaged) {
                apply(root, future_index, &reposition(&patch, "")?, file).await?;
            }
        } else {
            let path = OsString::from(crate::platform::path_bytes(&file.raw)?);
            if file.xy == "??"
                && files.iter().any(|f| {
                    f.xy != "??"
                        && (f.raw == file.raw || f.old.as_ref() == Some(&file.raw))
                        && !seen.contains(&f.id)
                })
            {
                return Err(invalid());
            }
            if file.xy.as_bytes()[1] != b'.' {
                // Add only the destination once. The original name of a
                // rename may now be a completely unrelated untracked file.
                safe_working_path(root, &file.raw)?;
                let mut add = args(&["add", "-A", "--"]);
                add.push(path.clone());
                indexed(root, future_index, add, &[]).await?;
            }
            let mut ls = args(&["ls-files", "--stage", "-z", "--"]);
            ls.push(path.clone());
            let entries = indexed(root, future_index, ls, &[]).await?;
            if !entries.is_empty()
                && entries
                    .splitn(2, |b| *b == b'\t')
                    .nth(1)
                    .and_then(|b| b.strip_suffix(&[0]))
                    != Some(&file.raw)
            {
                return Err(invalid());
            }
            let mut rm = args(&["update-index", "--force-remove", "--"]);
            rm.push(path);
            if file.xy.starts_with('R') {
                let old = file.old.as_ref().ok_or_else(invalid)?;
                rm.push(OsString::from(crate::platform::path_bytes(old)?));
            }
            indexed(root, commit_index, rm, &[]).await?;
            if !entries.is_empty() {
                indexed(
                    root,
                    commit_index,
                    args(&["update-index", "-z", "--index-info"]),
                    &entries,
                )
                .await?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checks_hunks_and_rejects_relocated_context() {
        let patch =
            "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-a\n+b\n@@ -8 +8 @@\n-x\n+y\n";
        let selected = subset(patch, &[0]).unwrap();
        assert!(!selected.contains("-x"));
        assert!(exact_context(&selected, b"a\n").is_ok());
        assert!(exact_context(&selected, b"other\na\n").is_err());
        assert!(subset(patch, &[2]).is_err());
        assert!(subset(patch, &[0, 0]).is_err());
    }
    #[test]
    fn refuses_partial_mode_changes() {
        assert!(
            subset(
                "old mode 100644\nnew mode 100755\n@@ -1 +1 @@\n-a\n+b\n",
                &[0]
            )
            .is_err()
        );
    }
}
