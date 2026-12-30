//! Shared change-tree calculations. Payloads contain indices, never repeated commits.
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Context {
    repo_id: String,
    repository: String,
    oid: String,
    parent: Option<String>,
    subject: String,
    source_label: Option<String>,
    files: Vec<ChangedPath>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangedPath {
    id: String,
    path: String,
    old_path: Option<String>,
}

#[derive(Debug, Serialize)]
struct Group {
    key: String,
    label: String,
    files: Vec<(usize, usize, String)>,
}

fn repository_name(path: &str) -> &str {
    path.rsplit('/').find(|s| !s.is_empty()).unwrap_or(path)
}

fn groups(contexts: &[Context]) -> Vec<Group> {
    let multiple_repos = contexts
        .iter()
        .map(|c| &c.repo_id)
        .collect::<HashSet<_>>()
        .len()
        > 1;
    let mut seen: HashMap<(&str, &str), usize> = HashMap::new();
    let mut conflict = false;
    let mut result = Vec::with_capacity(contexts.len());
    for (context_index, context) in contexts.iter().enumerate() {
        let prefix = if multiple_repos {
            format!("{} · ", repository_name(&context.repository))
        } else {
            String::new()
        };
        let short_oid: String = context.oid.chars().take(8).collect();
        let label = [
            context.source_label.as_deref().unwrap_or(""),
            &short_oid,
            &context.subject,
        ]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
        let mut files = Vec::with_capacity(context.files.len());
        for (file_index, file) in context.files.iter().enumerate() {
            for path in [Some(file.path.as_str()), file.old_path.as_deref()]
                .into_iter()
                .flatten()
                .filter(|s| !s.is_empty())
            {
                if seen
                    .insert((&context.repo_id, path), context_index)
                    .is_some_and(|previous| previous != context_index)
                {
                    conflict = true;
                }
            }
            let key =
                serde_json::to_string(&(&context.repo_id, &context.oid, &context.parent, &file.id))
                    .expect("serializable file key");
            files.push((context_index, file_index, key));
        }
        result.push(Group {
            key: format!(
                "{}/{}/{}",
                context.repo_id,
                context.oid,
                context.parent.as_deref().unwrap_or("")
            ),
            label: prefix + &label,
            files,
        });
    }
    if conflict {
        result
    } else {
        vec![Group {
            key: "combined".into(),
            label: "Changes".into(),
            files: result.into_iter().flat_map(|g| g.files).collect(),
        }]
    }
}

#[derive(Deserialize, Debug, Serialize, PartialEq)]
struct Selection {
    keys: Vec<String>,
    anchor: String,
}

fn select(
    previous: Selection,
    key: String,
    order: &[String],
    toggle: bool,
    range: bool,
) -> Selection {
    let from = order.iter().position(|v| v == &previous.anchor);
    let to = order.iter().position(|v| v == &key);
    if let (true, Some(from), Some(to)) = (range, from, to) {
        let selected = &order[from.min(to)..=from.max(to)];
        let keys = if toggle {
            let mut unique = HashSet::new();
            let mut keys: Vec<String> = previous
                .keys
                .into_iter()
                .filter(|value| unique.insert(value.clone()))
                .collect();
            for value in selected {
                if unique.insert(value.clone()) {
                    keys.push(value.clone());
                }
            }
            keys
        } else {
            selected.to_vec()
        };
        Selection {
            keys,
            anchor: previous.anchor,
        }
    } else {
        let keys = if toggle {
            if previous.keys.contains(&key) {
                previous.keys.into_iter().filter(|k| k != &key).collect()
            } else {
                let mut keys = previous.keys;
                keys.push(key.clone());
                keys
            }
        } else {
            vec![key.clone()]
        };
        Selection { keys, anchor: key }
    }
}

#[cfg(test)]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TreeFile {
    path: String,
    repo_id: String,
    repository: String,
}
#[cfg(test)]
#[derive(Default, Debug, Serialize)]
struct Node {
    folders: Vec<Folder>,
    files: Vec<usize>,
}
#[cfg(test)]
#[derive(Debug, Serialize)]
struct Folder {
    name: String,
    node: usize,
}
#[cfg(test)]
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    repo_id: String,
    name: String,
    repository: String,
    root: usize,
}
#[cfg(test)]
#[derive(Debug, Serialize)]
struct Layout {
    nodes: Vec<Node>,
    repositories: Vec<Repository>,
    names: Vec<String>,
    order: Vec<usize>,
}

#[cfg(test)]
fn layout(files: &[TreeFile], mut compare: impl FnMut(&str, &str) -> std::cmp::Ordering) -> Layout {
    let mut nodes = Vec::<Node>::new();
    let mut children = Vec::<HashMap<String, usize>>::new();
    let mut repositories = Vec::<Repository>::new();
    let mut repos = HashMap::<&str, usize>::new();
    let mut names = Vec::with_capacity(files.len());
    for (index, file) in files.iter().enumerate() {
        let mut node = *repos.entry(&file.repo_id).or_insert_with(|| {
            let node = nodes.len();
            nodes.push(Node::default());
            children.push(HashMap::new());
            repositories.push(Repository {
                repo_id: file.repo_id.clone(),
                name: repository_name(&file.repository).into(),
                repository: file.repository.clone(),
                root: node,
            });
            node
        });
        let mut parts = file.path.split('/').peekable();
        while let Some(part) = parts.next() {
            if parts.peek().is_none() {
                names.push(part.to_string());
                break;
            }
            let next = if let Some(&next) = children[node].get(part) {
                next
            } else {
                let next = nodes.len();
                nodes.push(Node::default());
                children.push(HashMap::new());
                children[node].insert(part.into(), next);
                nodes[node].folders.push(Folder {
                    name: part.into(),
                    node: next,
                });
                next
            };
            node = next;
        }
        nodes[node].files.push(index);
    }
    for node in &mut nodes {
        node.folders.sort_by(|a, b| compare(&a.name, &b.name));
    }
    // Iterative traversal avoids a stack proportional to the path depth.
    let mut order = Vec::with_capacity(files.len());
    for repository in &repositories {
        let mut stack = vec![(repository.root, false)];
        while let Some((index, visited)) = stack.pop() {
            if visited {
                order.extend_from_slice(&nodes[index].files);
            } else {
                stack.push((index, true));
                for folder in nodes[index].folders.iter().rev() {
                    stack.push((folder.node, false));
                }
            }
        }
    }
    Layout {
        nodes,
        repositories,
        names,
        order,
    }
}

#[derive(Deserialize)]
struct WorkingFile {
    id: String,
    path: String,
    xy: String,
}
#[derive(Deserialize)]
struct WorkingInput {
    files: Vec<WorkingFile>,
    lists: Vec<String>,
    active: String,
    paths: HashMap<String, String>,
    selected: HashMap<String, u8>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkingGroup {
    files: Vec<usize>,
    eligible: Vec<String>,
    count: usize,
    all: bool,
}

fn working_groups(input: WorkingInput) -> Vec<WorkingGroup> {
    let mut groups: Vec<_> = (0..=input.lists.len())
        .map(|_| WorkingGroup {
            files: vec![],
            eligible: vec![],
            count: 0,
            all: true,
        })
        .collect();
    let indices: HashMap<_, _> = input
        .lists
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();
    for (index, file) in input.files.iter().enumerate() {
        let group = if file.xy == "??" {
            Some(input.lists.len())
        } else {
            indices
                .get(
                    input
                        .paths
                        .get(&file.path)
                        .unwrap_or(&input.active)
                        .as_str(),
                )
                .copied()
        };
        let Some(group) = group else { continue };
        let target = &mut groups[group];
        target.files.push(index);
        let selected = input.selected.get(&file.id).copied().unwrap_or(0);
        target.count += usize::from(selected > 0);
        target.all &= selected == 1;
        if !file.xy.contains('U') && file.xy != "AA" && file.xy != "DD" {
            target.eligible.push(file.id.clone());
        }
    }
    for group in &mut groups {
        group.all &= !group.files.is_empty();
    }
    groups
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReconcileFile {
    path: String,
    old_path: Option<String>,
    xy: String,
}
fn reconcile(
    mut paths: HashMap<String, String>,
    active: &str,
    files: &[ReconcileFile],
) -> HashMap<String, String> {
    let mut tracked = HashSet::with_capacity(files.len());
    for file in files.iter().filter(|file| file.xy != "??") {
        tracked.insert(file.path.as_str());
        if !paths.contains_key(&file.path) {
            let target = file
                .old_path
                .as_deref()
                .and_then(|path| paths.get(path))
                .map(String::as_str)
                .unwrap_or(active)
                .to_string();
            paths.insert(file.path.clone(), target);
        }
    }
    paths.retain(|path, _| tracked.contains(path.as_str()));
    paths
}

// All strings borrow the two input buffers. The wire format refers back to
// the caller's original path strings using file indices and UTF-16 offsets.
#[derive(Default)]
struct PackedNode<'a> {
    children: HashMap<&'a str, usize>,
    folders: Vec<usize>,
    first_file: Option<u32>,
    last_file: u32,
    file_count: u32,
    source: u32,
    start: u32,
    end: u32,
    name: &'a str,
}
struct PackedLayout<'a> {
    nodes: Vec<PackedNode<'a>>,
    repositories: Vec<(u32, u32)>,
    names: Vec<u32>,
    order: Vec<u32>,
    next_files: Vec<u32>,
}
fn packed_layout<'a>(
    paths: &[&'a str],
    repo_ids: &[&'a str],
    mut sort: impl FnMut(&mut [usize], &[PackedNode<'a>]),
) -> PackedLayout<'a> {
    fn utf16_len(value: &str) -> u32 {
        if value.is_ascii() {
            value.len() as u32
        } else {
            value.encode_utf16().count() as u32
        }
    }
    let mut nodes = Vec::<PackedNode>::new();
    let mut repositories = Vec::new();
    let mut repos = HashMap::<&str, usize>::new();
    let mut directories = HashMap::<(usize, &str), usize>::new();
    let mut names = Vec::with_capacity(paths.len());
    let mut next_files = vec![u32::MAX; paths.len()];
    for (index, (&path, &repo)) in paths.iter().zip(repo_ids).enumerate() {
        let root = *repos.entry(repo).or_insert_with(|| {
            let root = nodes.len();
            nodes.push(PackedNode::default());
            repositories.push((index as u32, root as u32));
            root
        });
        let directory = path.rfind('/').map(|at| &path[..at]);
        let base = directory.map_or(0, |dir| dir.len() + 1);
        names.push(utf16_len(&path[..base]));
        let node = if let Some(directory) = directory {
            if let Some(&node) = directories.get(&(root, directory)) {
                node
            } else {
                let mut node = root;
                let mut offset = 0;
                for part in directory.split('/') {
                    let next = if let Some(&next) = nodes[node].children.get(part) {
                        next
                    } else {
                        let next = nodes.len();
                        let start = utf16_len(&path[..offset]);
                        let end = start + utf16_len(part);
                        nodes.push(PackedNode {
                            source: index as u32,
                            start,
                            end,
                            name: part,
                            ..Default::default()
                        });
                        nodes[node].children.insert(part, next);
                        nodes[node].folders.push(next);
                        next
                    };
                    offset += part.len() + 1;
                    node = next;
                }
                if directory.contains('/') {
                    directories.insert((root, directory), node);
                }
                node
            }
        } else {
            root
        };
        let node = &mut nodes[node];
        if node.first_file.is_some() {
            next_files[node.last_file as usize] = index as u32;
        } else {
            node.first_file = Some(index as u32);
        }
        node.last_file = index as u32;
        node.file_count += 1;
    }
    for index in 0..nodes.len() {
        let mut children = std::mem::take(&mut nodes[index].folders);
        sort(&mut children, &nodes);
        nodes[index].folders = children;
    }
    let mut order = Vec::with_capacity(paths.len());
    for &(_, root) in &repositories {
        let mut stack = vec![(root as usize, false)];
        while let Some((index, visited)) = stack.pop() {
            if visited {
                if let Some(mut file) = nodes[index].first_file {
                    loop {
                        order.push(file);
                        file = next_files[file as usize];
                        if file == u32::MAX {
                            break;
                        }
                    }
                }
            } else {
                stack.push((index, true));
                for &folder in nodes[index].folders.iter().rev() {
                    stack.push((folder, false));
                }
            }
        }
    }
    PackedLayout {
        nodes,
        repositories,
        names,
        order,
        next_files,
    }
}

// Header: node/repository/file counts. Each node has seven words:
// child offset/count, file offset/count, source file, UTF-16 start/end.
// Then come child indices, file indices, repository source/root pairs,
// basename offsets, and depth-first file order. Trees have nodes-roots edges.
fn pack(layout: PackedLayout) -> Vec<u32> {
    let mut result = Vec::with_capacity(
        3 + layout.nodes.len() * 9 + layout.names.len() * 3 + layout.repositories.len() * 2,
    );
    result.extend_from_slice(&[
        layout.nodes.len() as u32,
        layout.repositories.len() as u32,
        layout.names.len() as u32,
    ]);
    let mut folder_offset = 0;
    let mut file_offset = 0;
    for node in &layout.nodes {
        result.extend_from_slice(&[
            folder_offset,
            node.folders.len() as u32,
            file_offset,
            node.file_count,
            node.source,
            node.start,
            node.end,
        ]);
        folder_offset += node.folders.len() as u32;
        file_offset += node.file_count;
    }
    for node in &layout.nodes {
        result.extend(node.folders.iter().map(|&n| n as u32));
    }
    for node in &layout.nodes {
        if let Some(mut file) = node.first_file {
            loop {
                result.push(file);
                file = layout.next_files[file as usize];
                if file == u32::MAX {
                    break;
                }
            }
        }
    }
    for &(source, root) in &layout.repositories {
        result.extend_from_slice(&[source, root]);
    }
    result.extend_from_slice(&layout.names);
    result.extend_from_slice(&layout.order);
    result
}

#[cfg(target_arch = "wasm32")]
mod exports {
    use super::*;
    use wasm_bindgen::{JsCast, prelude::*};
    #[wasm_bindgen]
    extern "C" {
        type Text;
        #[wasm_bindgen(method,js_name=localeCompare)]
        fn compare(this: &Text, other: &str) -> i32;
        type SortableArray;
        #[wasm_bindgen(method, js_name = sort)]
        fn locale_sort(this: &SortableArray, compare: &js_sys::Function) -> JsValue;

    }
    fn error(error: serde_json::Error) -> JsValue {
        JsValue::from_str(&format!("Invalid change tree data: {error}"))
    }
    #[wasm_bindgen]
    pub fn change_tree_packed(
        paths: &str,
        repositories: &str,
        file_count: u32,
        compare: &js_sys::Function,
    ) -> Result<Vec<u32>, JsValue> {
        let paths = if file_count == 0 && paths.is_empty() {
            vec![]
        } else {
            paths.split('\0').collect::<Vec<_>>()
        };
        let repositories = if file_count == 0 && repositories.is_empty() {
            vec![]
        } else {
            repositories.split('\0').collect::<Vec<_>>()
        };
        if paths.len() != file_count as usize || paths.len() != repositories.len() {
            return Err(JsValue::from_str("Mismatched change tree inputs"));
        }
        let mut names = HashMap::<String, Text>::new();
        let result = packed_layout(&paths, &repositories, |children, nodes| {
            if children.len() < 32 {
                children.sort_by(|&a, &b| {
                    let a = nodes[a].name;
                    if !names.contains_key(a) {
                        names.insert(a.into(), JsValue::from_str(a).unchecked_into());
                    }
                    names[a].compare(nodes[b].name).cmp(&0)
                });
            } else {
                let words = js_sys::Array::new();
                let indices = children
                    .iter()
                    .map(|&index| (nodes[index].name, index))
                    .collect::<HashMap<_, _>>();
                for &index in children.iter() {
                    words.push(&JsValue::from_str(nodes[index].name));
                }
                words.unchecked_ref::<SortableArray>().locale_sort(compare);
                for (offset, word) in words.iter().enumerate() {
                    children[offset] = indices[word.as_string().expect("directory name").as_str()];
                }
            }
        });
        Ok(pack(result))
    }
    #[wasm_bindgen]
    pub fn change_groups(input: &str) -> Result<String, JsValue> {
        let input: Vec<Context> = serde_json::from_str(input).map_err(error)?;
        serde_json::to_string(&groups(&input)).map_err(error)
    }
    #[wasm_bindgen]
    pub fn select_commit(
        previous: &str,
        key: String,
        order: &str,
        toggle: bool,
        range: bool,
    ) -> Result<String, JsValue> {
        let previous = serde_json::from_str(previous).map_err(error)?;
        let order: Vec<String> = serde_json::from_str(order).map_err(error)?;
        serde_json::to_string(&select(previous, key, &order, toggle, range)).map_err(error)
    }
    #[wasm_bindgen]
    pub fn changelist_groups(input: &str) -> Result<String, JsValue> {
        serde_json::to_string(&working_groups(serde_json::from_str(input).map_err(error)?))
            .map_err(error)
    }
    #[wasm_bindgen]
    pub fn reconcile_changelists(
        paths: &str,
        active: &str,
        files: &str,
    ) -> Result<String, JsValue> {
        let paths = serde_json::from_str(paths).map_err(error)?;
        let files: Vec<ReconcileFile> = serde_json::from_str(files).map_err(error)?;
        serde_json::to_string(&reconcile(paths, active, &files)).map_err(error)
    }
}

#[cfg(test)]
#[path = "tree/tests.rs"]
mod tests;
