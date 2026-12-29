import { expect, it } from "vitest";
import type { Commit } from "../../ipc/history";
import { globalGraph, repositoryColor } from "./globalGraph";
const commit = (
  oid: string,
  timestamp: number,
  parents: string[] = [],
): Commit => ({
  oid,
  timestamp,
  parents,
  author: "A",
  email: "a@example.org",
  subject: oid,
  refs: [],
});
it("keeps identical hashes in separate repository lanes", () => {
  const result = globalGraph([
    { repoId: "b", commits: [commit("same", 3)], hasMore: false },
    { repoId: "a", commits: [commit("same", 2)], hasMore: false },
  ]);
  expect(result.rows.map((row) => row.repoId)).toEqual(["b", "a"]);
  expect(new Set(result.rows.map((row) => row.key)).size).toBe(2);
  expect(result.rows.map((row) => row.graph.lane)).toEqual([1, 0]);
  expect(result.laneRepos).toEqual(["a", "b"]);
});
it("preserves within-repository order even when a parent clock is newer", () => {
  const result = globalGraph([
    {
      repoId: "a",
      commits: [commit("child", 10, ["parent"]), commit("parent", 100)],
      hasMore: false,
    },
    { repoId: "b", commits: [commit("other", 20)], hasMore: false },
  ]);
  expect(result.rows.map((row) => row.commit.oid)).toEqual([
    "other",
    "child",
    "parent",
  ]);
});
it("carries independent lines through intervening repository commits", () => {
  const result = globalGraph([
    {
      repoId: "a",
      commits: [commit("child", 30, ["parent"]), commit("parent", 10)],
      hasMore: false,
    },
    { repoId: "b", commits: [commit("other", 20)], hasMore: false },
  ]);
  expect(result.rows[1].graph.edges).toContainEqual({ from: 0, to: 0 });
  expect(result.rows[1].graph.before[0]).toBe(JSON.stringify(["a", "parent"]));
  expect(result.rows[1].graph.after[0]).toBe(JSON.stringify(["a", "parent"]));
  expect(result.rows[2].graph.lane).toBe(0);
});
it("stops at partial page boundaries before emitting unverifiable chronology", () => {
  const inputs = [
    { repoId: "a", commits: [commit("child", 30, ["parent"])], hasMore: true },
    { repoId: "b", commits: [commit("other", 20)], hasMore: false },
  ];
  expect(globalGraph(inputs).rows.map((row) => row.commit.oid)).toEqual([
    "child",
  ]);
  expect(globalGraph(inputs).more).toEqual(["a"]);
  expect(globalGraph([{ ...inputs[0], commits: [] }, inputs[1]]).rows).toEqual(
    [],
  );
});
it("continues after appending the next page, including a skewed parent", () => {
  const result = globalGraph([
    {
      repoId: "a",
      commits: [commit("child", 30, ["parent"]), commit("parent", 40)],
      hasMore: false,
    },
    { repoId: "b", commits: [commit("other", 20)], hasMore: false },
  ]);
  expect(result.rows.map((row) => row.commit.oid)).toEqual([
    "child",
    "parent",
    "other",
  ]);
  expect(result.more).toEqual([]);
});
it("assigns colors independently of filtering and input order", () => {
  expect(repositoryColor("a")).toBe(repositoryColor("a"));
  expect(repositoryColor("a")).toMatch(
    /^var\(--(blue|mauve|green|peach|teal|red)\)$/,
  );
  expect(globalGraph([])).toEqual({
    rows: [],
    lanes: 0,
    laneRepos: [],
    more: [],
  });
});
it("reserves all lanes of a merge without crossing repositories", () => {
  const result = globalGraph([
    {
      repoId: "a",
      commits: [
        commit("merge", 50, ["left", "right"]),
        commit("left", 30, ["base"]),
        commit("right", 20, ["base"]),
        commit("base", 10),
      ],
      hasMore: false,
    },
    {
      repoId: "b",
      commits: [commit("other", 40, ["unloaded"])],
      hasMore: false,
    },
  ]);
  expect(result.laneRepos).toEqual(["a", "a", "b"]);
  expect(result.rows[1].graph.lane).toBe(2);
  expect(result.rows[1].graph.edges).toEqual(
    expect.arrayContaining([
      { from: 0, to: 0 },
      { from: 1, to: 1 },
      { from: 2, to: 2 },
    ]),
  );
  for (const row of result.rows)
    for (const edge of row.graph.edges)
      expect(result.laneRepos[edge.from]).toBe(result.laneRepos[edge.to]);
});
