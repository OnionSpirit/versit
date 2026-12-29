import { expect, it } from "vitest";
import { changeGroups, selectCommit, type CommitContext } from "./model";
const context = (
  oid: string,
  path: string,
  status: string,
  repoId = "repo",
  oldPath: string | null = null,
): CommitContext => ({
  repoId,
  repository: repoId,
  oid,
  parent: null,
  subject: oid,
  files: [{ id: path, path, status, oldPath }],
});
it("preserves additions, modifications and deletions as separate contexts when the same path occurs", () => {
  const groups = changeGroups([
    context("A", "file", "A"),
    context("B", "file", "M"),
    context("C", "file", "D"),
  ]);
  expect(groups.map((group) => group.files[0].status)).toEqual(["A", "M", "D"]);
  expect(
    changeGroups([context("A", "file", "A"), context("C", "file", "D")]),
  ).toHaveLength(2);
});
it("combines independent files and distinguishes repositories; rename collision remains separate", () => {
  expect(
    changeGroups([
      context("A", "file", "A"),
      context("B", "file", "D", "other"),
    ])[0].files,
  ).toHaveLength(2);
  expect(
    changeGroups([
      context("A", "other", "R100", "repo", "file"),
      context("B", "file", "M"),
    ]),
  ).toHaveLength(2);
});
it("uses an anchor for range and independent toggle selection", () => {
  const order = ["A", "B", "C", "D"];
  let selected = selectCommit(
    { keys: [], anchor: "" },
    "B",
    order,
    false,
    false,
  );
  selected = selectCommit(selected, "D", order, false, true);
  expect(selected.keys).toEqual(["B", "C", "D"]);
  selected = selectCommit(selected, "C", order, true, false);
  expect(selected.keys).toEqual(["B", "D"]);
  expect(selectCommit(selected, "A", order, true, true).keys).toEqual([
    "B",
    "D",
    "A",
    "C",
  ]);
});
