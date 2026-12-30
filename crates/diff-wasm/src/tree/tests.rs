use super::*;

fn context(repo: &str, oid: &str, paths: &[(&str, Option<&str>)]) -> Context {
    Context {
        repo_id: repo.into(),
        repository: format!("/tmp/{repo}/"),
        oid: oid.into(),
        parent: None,
        subject: oid.into(),
        source_label: None,
        files: paths
            .iter()
            .map(|(path, old)| ChangedPath {
                id: path.to_string(),
                path: path.to_string(),
                old_path: old.map(str::to_string),
            })
            .collect(),
    }
}
#[test]
fn independent_repositories_combine_in_source_order() {
    let input = vec![
        context("a", "one", &[("file", None)]),
        context("b", "two", &[("file", None)]),
    ];
    let output = groups(&input);
    assert_eq!(output.len(), 1);
    assert_eq!(output[0].key, "combined");
    assert_eq!(
        output[0]
            .files
            .iter()
            .map(|f| (f.0, f.1))
            .collect::<Vec<_>>(),
        [(0, 0), (1, 0)]
    );
}
#[test]
fn repeated_paths_and_renames_keep_contexts_separate() {
    let mut input = vec![
        context("a", "one", &[("new", Some("file"))]),
        context("a", "two", &[("file", None)]),
    ];
    input[0].source_label = Some("Working tree".into());
    let output = groups(&input);
    assert_eq!(output.len(), 2);
    assert_eq!(output[0].label, "Working tree · one · one");
    assert_eq!(output[0].files[0].2, r#"["a","one",null,"new"]"#);
}
#[test]
fn labels_include_repository_only_for_multiple_repositories() {
    let input = vec![
        context("a", "one", &[("file", None)]),
        context("b", "two", &[("file", None)]),
        context("a", "three", &[("file", None)]),
    ];
    let output = groups(&input);
    assert_eq!(output[1].label, "b · two · two");
    assert_eq!(groups(&[])[0].files.len(), 0);
}
#[test]
fn file_keys_are_unambiguous_json_with_control_characters() {
    let input = vec![context("a/\n", "o\"id", &[("tab\tfile", None)])];
    let key = &groups(&input)[0].files[0].2;
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(key).unwrap(),
        serde_json::json!(["a/\n", "o\"id", null, "tab\tfile"])
    );
}
#[test]
fn selection_range_toggle_and_missing_anchor_match_order() {
    let order = ["A", "B", "C", "D"].map(str::to_string);
    let initial = Selection {
        keys: vec![],
        anchor: String::new(),
    };
    let value = select(initial, "B".into(), &order, false, false);
    let value = select(value, "D".into(), &order, false, true);
    assert_eq!(value.keys, ["B", "C", "D"]);
    let value = select(value, "C".into(), &order, true, false);
    assert_eq!(value.keys, ["B", "D"]);
    let value = select(value, "A".into(), &order, true, true);
    assert_eq!(value.keys, ["B", "D", "A", "C"]);
    assert_eq!(value.anchor, "C");
    let value = select(value, "missing".into(), &order, true, true);
    assert_eq!(value.anchor, "missing");
}
fn file(repo: &str, path: &str) -> TreeFile {
    TreeFile {
        repo_id: repo.into(),
        repository: format!("/repos/{repo}"),
        path: path.into(),
    }
}
#[test]
fn folders_precede_files_without_sorting_the_files() {
    let input = vec![
        file("repo", "root-b"),
        file("repo", "z/last"),
        file("repo", "a/nested/item"),
        file("repo", "root-a"),
        file("repo", "a/second"),
    ];
    let tree = layout(&input, str::cmp);
    assert_eq!(tree.order, [2, 4, 1, 0, 3]);
    assert_eq!(
        tree.nodes[0]
            .folders
            .iter()
            .map(|f| f.name.as_str())
            .collect::<Vec<_>>(),
        ["a", "z"]
    );
    assert_eq!(tree.names, ["root-b", "last", "item", "root-a", "second"]);
}
#[test]
fn same_path_keeps_repositories_in_first_seen_order() {
    let tree = layout(
        &[file("b", "src/x"), file("a", "src/x"), file("b", "src/y")],
        str::cmp,
    );
    assert_eq!(
        tree.repositories
            .iter()
            .map(|r| r.repo_id.as_str())
            .collect::<Vec<_>>(),
        ["b", "a"]
    );
    assert_eq!(tree.order, [0, 2, 1]);
    assert_eq!(tree.repositories[0].name, "b");
}
#[test]
fn empty_segments_are_preserved_and_prototype_names_are_ordinary() {
    let tree = layout(
        &[
            file("repo", "/__proto__//x"),
            file("repo", "constructor/a"),
            file("repo", "src/"),
        ],
        str::cmp,
    );
    assert_eq!(tree.names, ["x", "a", ""]);
    assert_eq!(tree.order, [0, 1, 2]);
    assert!(tree.nodes[0].folders.iter().any(|f| f.name.is_empty()));
}
#[test]
fn custom_collation_is_applied_stably_to_folders_only() {
    let input = [
        file("repo", "b/one"),
        file("repo", "a/two"),
        file("repo", "B/three"),
    ];
    let tree = layout(&input, |a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    assert_eq!(tree.order, [1, 0, 2]);
}
#[test]
fn large_tree_has_one_reference_per_file_and_linear_traversal() {
    let input: Vec<_> = (0..20000)
        .map(|i| file("repo", &format!("dir-{}/sub-{}/file-{i}", i % 100, i % 9)))
        .collect();
    let tree = layout(&input, str::cmp);
    assert_eq!(tree.order.len(), input.len());
    assert_eq!(tree.nodes.len(), 1001);
    assert_eq!(
        tree.order.iter().copied().collect::<HashSet<_>>().len(),
        input.len()
    );
}
#[test]
fn working_groups_keep_untracked_separate_and_conflicts_ineligible() {
    let input:WorkingInput=serde_json::from_value(serde_json::json!({"files":[{"id":"a","path":"a","xy":".M"},{"id":"b","path":"b","xy":"UU"},{"id":"new","path":"new","xy":"??"},{"id":"c","path":"c","xy":".M"}],"lists":["default","other"],"active":"default","paths":{"c":"other"},"selected":{"a":1,"b":2,"new":1}})).unwrap();
    let groups = working_groups(input);
    assert_eq!(groups[0].files, [0, 1]);
    assert_eq!(groups[0].eligible, ["a"]);
    assert_eq!(groups[0].count, 2);
    assert!(!groups[0].all);
    assert_eq!(groups[1].files, [3]);
    assert_eq!(groups[2].files, [2]);
    assert!(groups[2].all);
}
#[test]
fn reconcile_inherits_rename_assignment_and_drops_deleted_paths() {
    let paths = HashMap::from([
        ("old".into(), "other".into()),
        ("deleted".into(), "default".into()),
    ]);
    let files = [
        ReconcileFile {
            path: "new".into(),
            old_path: Some("old".into()),
            xy: "R.".into(),
        },
        ReconcileFile {
            path: "fresh".into(),
            old_path: None,
            xy: ".M".into(),
        },
        ReconcileFile {
            path: "untracked".into(),
            old_path: None,
            xy: "??".into(),
        },
    ];
    assert_eq!(
        reconcile(paths, "default", &files),
        HashMap::from([
            ("new".into(), "other".into()),
            ("fresh".into(), "default".into())
        ])
    );
}

fn unpack_tree(files: &[TreeFile], packed: &[u32]) -> Layout {
    let node_count = packed[0] as usize;
    let repository_count = packed[1] as usize;
    let file_count = packed[2] as usize;
    let children_start = 3 + node_count * 7;
    let files_start = children_start + node_count - repository_count;
    let repositories_start = files_start + file_count;
    let names_start = repositories_start + repository_count * 2;
    let order_start = names_start + file_count;
    let slice = |file: usize, start: u32, end: u32| {
        let source: Vec<_> = files[file].path.encode_utf16().collect();
        String::from_utf16(&source[start as usize..end as usize]).unwrap()
    };
    let nodes = (0..node_count)
        .map(|node| {
            let at = 3 + node * 7;
            let folders = (0..packed[at + 1] as usize)
                .map(|offset| {
                    let child = packed[children_start + packed[at] as usize + offset] as usize;
                    let source = 3 + child * 7;
                    Folder {
                        name: slice(
                            packed[source + 4] as usize,
                            packed[source + 5],
                            packed[source + 6],
                        ),
                        node: child,
                    }
                })
                .collect();
            let at_files = files_start + packed[at + 2] as usize;
            Node {
                folders,
                files: packed[at_files..at_files + packed[at + 3] as usize]
                    .iter()
                    .map(|&i| i as usize)
                    .collect(),
            }
        })
        .collect();
    let repositories = (0..repository_count)
        .map(|index| {
            let at = repositories_start + index * 2;
            let file = &files[packed[at] as usize];
            Repository {
                repo_id: file.repo_id.clone(),
                name: repository_name(&file.repository).into(),
                repository: file.repository.clone(),
                root: packed[at + 1] as usize,
            }
        })
        .collect();
    let names = files
        .iter()
        .enumerate()
        .map(|(index, file)| {
            slice(
                index,
                packed[names_start + index],
                file.path.encode_utf16().count() as u32,
            )
        })
        .collect();
    Layout {
        nodes,
        repositories,
        names,
        order: packed[order_start..].iter().map(|&i| i as usize).collect(),
    }
}

fn assert_packed_tree(files: &[TreeFile]) {
    let paths = files
        .iter()
        .map(|file| file.path.as_str())
        .collect::<Vec<_>>();
    let repositories = files
        .iter()
        .map(|file| file.repo_id.as_str())
        .collect::<Vec<_>>();
    let packed = pack(packed_layout(&paths, &repositories, |children, nodes| {
        children.sort_by(|&a, &b| nodes[a].name.cmp(nodes[b].name))
    }));
    let decoded = unpack_tree(files, &packed);
    assert_eq!(
        serde_json::to_value(decoded).unwrap(),
        serde_json::to_value(layout(files, str::cmp)).unwrap()
    );
}

#[test]
fn packed_tree_matches_json_oracle_for_empty_and_unicode_paths() {
    assert_packed_tree(&[]);
    assert_packed_tree(&[file("", "")]);
    assert_packed_tree(&[
        file("repo", "😀/é/файл"),
        file("repo", "😀/a//"),
        file("repo", "/a"),
        file("other", "a"),
        file("repo", "__proto__/constructor/a"),
        file("repo", "a//second"),
        file("repo", "a//first"),
        file("other", "😀/second"),
        file("repo", "a/"),
        file("repo", ""),
    ]);
}
#[test]
fn packed_tree_matches_json_oracle_for_twenty_thousand_files() {
    let files = (0..20000)
        .map(|index| {
            file(
                &format!("repo-{}", index % 3),
                &format!("directory-{}/sub-{}/file-{index}", index % 100, index % 9),
            )
        })
        .collect::<Vec<_>>();
    assert_packed_tree(&files);
}
#[test]
fn packed_tree_matches_json_oracle_for_wide_and_deep_directories() {
    let files = (0..1500)
        .map(|index| file("repo", &format!("directory-{index}/file-{index}")))
        .collect::<Vec<_>>();
    assert_packed_tree(&files);
    let prefix = "😀/deep/".repeat(80);
    assert_packed_tree(&[file("repo", &(prefix + "file"))]);
}
