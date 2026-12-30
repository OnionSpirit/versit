import { expect, it } from "vitest";
import { changeTree, reconcilePaths, workingGroups } from "./treeEngine";
import {
  changeGroups,
  selectCommit,
  type ChangeFile,
  type CommitContext,
} from "./model";
import type { Entry } from "../../ipc/repository";
import type { Model } from "../changelists/model";

function file(path: string, index = 0, repoId = "repo"): ChangeFile {
  return {
    path,
    id: String(index),
    key: String(index),
    repoId,
    repository: "/tmp/" + repoId,
    oid: "head",
    parent: null,
    oldPath: null,
    status: "M",
  };
}
it("preserves WebView locale collation and input file order with repository separation", () => {
  const names = [
    "z",
    "é",
    "E",
    "e",
    "Ä",
    "ä",
    "A",
    "a",
    "2",
    "10",
    "__proto__",
    "constructor",
    "日本語",
    "ветка",
  ];
  const files = names.flatMap((name, index) => [
    file(name + "/second", index * 2),
    file(name + "/first", index * 2 + 1),
  ]);
  files.push(file("a/other", files.length, "other"));
  const tree = changeTree(files);
  const root = tree.nodes[tree.repositories[0].root];
  expect(root.folders.map((f) => f.name)).toEqual(
    [...names].sort((a, b) => a.localeCompare(b)),
  );
  expect(tree.order.map((i) => files[i].path)).toEqual(
    [...names]
      .sort((a, b) => a.localeCompare(b))
      .flatMap((name) => [name + "/second", name + "/first"])
      .concat("a/other"),
  );
  expect(tree.repositories.map((r) => r.repoId)).toEqual(["repo", "other"]);
  expect(changeTree(files)).toBe(tree);
});
it("represents every large-tree file once and caches across active-row changes", () => {
  const files = Array.from({ length: 20000 }, (_, i) =>
    file(`directory-${i % 100}/sub-${i % 9}/file-${i}`, i),
  );
  const tree = changeTree(files);
  expect(tree.nodes).toHaveLength(1001);
  expect(new Set(tree.order).size).toBe(20000);
  expect(tree.names).toHaveLength(files.length);
  expect(changeTree(files)).toBe(tree);
});
it("groups context collisions by original paths while keeping commit objects in the caller", () => {
  const commit = {
    oid: "aaaaaaaa",
    subject: "subject",
    parents: [],
    author: "author",
    email: "email",
    timestamp: 1,
    refs: [],
  };
  const context: CommitContext = {
    repoId: "repo",
    repository: "/tmp/repo",
    oid: "aaa",
    parent: null,
    subject: "subject",
    commit,
    files: [{ id: "id", path: "name", oldPath: null, status: "M" }],
  };
  const grouped = changeGroups([context]);
  expect(grouped[0].files[0].commit).toBe(commit);
  expect(grouped[0].files[0].key).toBe(
    JSON.stringify([context.repoId, context.oid, null, "id"]),
  );
  expect(
    changeGroups([
      context,
      {
        ...context,
        oid: "bbb",
        files: [{ ...context.files[0], path: "new", oldPath: "name" }],
      },
    ]),
  ).toHaveLength(2);
});
it("keeps independent selections and reverse ranges identical to Set insertion order", () => {
  const previous = { keys: ["last", "first", "last"], anchor: "last" };
  expect(
    selectCommit(previous, "first", ["first", "middle", "last"], true, true),
  ).toEqual({ keys: ["last", "first", "middle"], anchor: "last" });
  expect(
    selectCommit(
      { keys: ["middle"], anchor: "gone" },
      "first",
      ["first", "middle"],
      false,
      true,
    ),
  ).toEqual({ keys: ["first"], anchor: "first" });
});
it("computes changelist membership, full and partial selection, eligibility and rename reconciliation", () => {
  const files = [
    { id: "one", path: "one", oldPath: "old", xy: ".M" },
    { id: "two", path: "two", oldPath: null, xy: "UU" },
    { id: "new", path: "new", oldPath: null, xy: "??" },
  ] as Entry[];
  const model: Model = {
    version: 1,
    lists: [
      { id: "default", name: "Changes" },
      { id: "other", name: "Other" },
    ],
    active: "default",
    paths: { old: "other", gone: "other" },
  };
  const paths = reconcilePaths(model, files);
  expect(paths).toEqual({ one: "other", two: "default" });
  expect(
    workingGroups(
      files,
      { ...model, paths },
      {
        one: "all",
        two: { layer: "unstaged", indices: [0], patch: "patch" },
        new: "all",
      },
    ),
  ).toEqual([
    { files: [1], eligible: [], count: 1, all: false },
    { files: [0], eligible: ["one"], count: 1, all: true },
    { files: [2], eligible: ["new"], count: 1, all: true },
  ]);
});
it("returns source indices without repository metadata duplicated per nested row", () => {
  const files = [file("x/y"), file("root", 1)];
  const tree = changeTree(files);
  expect(tree.repositories).toEqual([
    { repoId: "repo", name: "repo", repository: "/tmp/repo", root: 0 },
  ]);
  expect(tree.nodes.flatMap((n) => n.files)).toEqual([1, 0]);
  expect(tree.order).toEqual([0, 1]);
});

it("uses UTF-16 offsets for Unicode names and keeps empty path segments", () => {
  const files = [
    file("😀/é/файл"),
    file("😀/a//", 1),
    file("/a", 2),
    file("a", 3, "other"),
    file("", 4),
  ];
  const tree = changeTree(files);
  expect(tree.names).toEqual(["файл", "", "a", "a", ""]);
  expect(tree.order).toEqual([2, 1, 0, 4, 3]);
  expect(
    tree.nodes[tree.repositories[0].root].folders.map((f) => f.name),
  ).toEqual(["", "😀"]);
  expect(changeTree([])).toEqual({
    nodes: [],
    repositories: [],
    names: [],
    order: [],
  });
  expect(changeTree([file("", 0, "")]).names).toEqual([""]);
});

it("keeps stable locale collation for wide sets of canonically equivalent folder names", () => {
  const names = [
    "é",
    "e\u0301",
    ...Array.from({ length: 60 }, (_, i) => `d-${60 - i}`),
  ];
  const files = names.map((name, i) => file(name + "/file", i));
  const reversed = [...names].reverse();
  files.push(
    ...reversed.map((name, i) =>
      file(name + "/other", i + names.length, "other"),
    ),
  );
  const tree = changeTree(files);
  expect(
    tree.nodes[tree.repositories[0].root].folders.map((f) => f.name),
  ).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  expect(
    tree.nodes[tree.repositories[1].root].folders.map((f) => f.name),
  ).toEqual([...reversed].sort((a, b) => a.localeCompare(b)));
});
