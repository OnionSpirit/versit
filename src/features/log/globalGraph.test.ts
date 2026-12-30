import { expect, it } from "vitest";
import type { Commit } from "../../ipc/history";
import { globalGraph, repositoryColor, repositoryColors } from "./globalGraph";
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
  expect(result.rows.map((row) => row.laneRepos)).toEqual([
    ["a", "b"],
    ["a", "b"],
  ]);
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
  const ids = [..."abcdefghi"];
  const colors = repositoryColors(ids);
  expect(new Set(colors.values()).size).toBe(ids.length);
  expect(repositoryColors([...ids].reverse())).toEqual(colors);
  expect(repositoryColor("a")).toBe(repositoryColor("a"));
  expect(repositoryColor("a")).toMatch(
    /^var\(--(blue|mauve|green|peach|teal|red)\)$/,
  );
  expect(globalGraph([])).toEqual({
    rows: [],
    lanes: 0,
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
  expect(result.rows[0].laneRepos).toEqual(["a", "b"]);
  expect(result.rows[1].laneRepos).toEqual(["a", "a", "b"]);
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
      expect(row.laneRepos[edge.from]).toBe(
        JSON.parse(row.graph.after[edge.to])[0],
      );
});

it("keeps neighboring repositories adjacent before and after a temporary merge lane", () => {
  const result = globalGraph([
    {
      repoId: "a",
      commits: [
        commit("tip", 110, ["merge"]),
        commit("merge", 70, ["left", "right"]),
        commit("left", 50, ["base"]),
        commit("right", 40, ["base"]),
        commit("base", 30),
      ],
      hasMore: false,
    },
    {
      repoId: "b",
      commits: [
        commit("other-tip", 120, ["before-merge"]),
        commit("before-merge", 100, ["during-merge"]),
        commit("during-merge", 60, ["after-merge"]),
        commit("after-merge", 5),
      ],
      hasMore: false,
    },
  ]);
  const byId = (oid: string) =>
    result.rows.find((row) => row.commit.oid === oid)!;
  expect(byId("other-tip").graph.lane).toBe(1);
  expect(byId("before-merge").graph.lane).toBe(1);
  expect(byId("during-merge").graph.lane).toBe(2);
  expect(byId("after-merge").graph.lane).toBe(1);
  expect(byId("merge").graph.edges).toContainEqual({ from: 1, to: 2 });
  expect(byId("right").graph.edges).toContainEqual({ from: 2, to: 1 });
  expect(result.lanes).toBe(3);
  for (const [index, row] of result.rows.entries()) {
    for (const edge of row.graph.edges) {
      expect(row.laneRepos[edge.from]).toBe(
        JSON.parse(row.graph.after[edge.to])[0],
      );
    }
    row.graph.after.forEach((value, lane) => {
      if (result.rows[index + 1])
        expect(result.rows[index + 1].graph.before[lane]).toBe(value);
    });
  }
});

it("does not reserve primary lanes for empty repositories", () => {
  const result = globalGraph([
    { repoId: "a", commits: [], hasMore: false },
    { repoId: "b", commits: [commit("b-tip", 20)], hasMore: false },
    { repoId: "c", commits: [], hasMore: false },
    { repoId: "d", commits: [commit("d-tip", 10)], hasMore: false },
  ]);
  expect(result.lanes).toBe(2);
  expect(result.rows.map((row) => row.graph.lane)).toEqual([0, 1]);
  expect(result.rows.every((row) => row.laneRepos.join() === "b,d")).toBe(true);
});

it("makes room for introduced branch tips without breaking other repository lines", () => {
  const result = globalGraph([
    {
      repoId: "a",
      commits: [
        commit("first-tip", 100, ["first-parent"]),
        commit("second-tip", 80, ["second-parent"]),
        commit("first-parent", 60),
        commit("second-parent", 40),
      ],
      hasMore: false,
    },
    {
      repoId: "b",
      commits: [
        commit("b-first", 110, ["b-middle"]),
        commit("b-middle", 90, ["b-last"]),
        commit("b-last", 30),
      ],
      hasMore: false,
    },
  ]);
  for (const [index, row] of result.rows.entries()) {
    for (const edge of row.graph.edges)
      expect(row.laneRepos[edge.from]).toBe(
        JSON.parse(row.graph.after[edge.to])[0],
      );
    row.graph.after.forEach((value, lane) => {
      if (result.rows[index + 1])
        expect(result.rows[index + 1].graph.before[lane]).toBe(value);
    });
  }
  const introduced = result.rows.find(
    (row) => row.commit.oid === "second-tip",
  )!;
  expect(introduced.graph.introduced).toBe(true);
  expect(introduced.graph.lane).toBe(1);
  expect(introduced.laneRepos).toEqual(["a", "a", "b"]);
});

it("keeps compact lane geometry when the next page extends a merge", () => {
  const first = {
    repoId: "a",
    commits: [
      commit("merge", 50, ["left", "right"]),
      commit("left", 30, ["base"]),
    ],
    hasMore: true,
  };
  const other = {
    repoId: "b",
    commits: [commit("b-tip", 40, ["b-base"]), commit("b-base", 5)],
    hasMore: false,
  };
  const partial = globalGraph([first, other]);
  expect(partial.more).toEqual(["a"]);
  const complete = {
    ...first,
    hasMore: false,
    commits: [
      ...first.commits,
      commit("right", 20, ["base"]),
      commit("base", 10),
    ],
  };
  const result = globalGraph([complete, other]);
  expect(result.rows.slice(0, partial.rows.length)).toEqual(partial.rows);
  expect(result.rows.at(-1)!.graph.lane).toBe(1);
  expect(result.more).toEqual([]);
  expect(globalGraph([other, complete])).toEqual(result);
});

it("uses repository order to break equal timestamps without rearranging either history", () => {
  const histories = ["z", "a", "m"].map((repoId) => ({
    repoId,
    hasMore: false,
    commits: [commit("tip", 10, ["base"]), commit("base", 10)],
  }));
  const result = globalGraph(histories);
  expect(result.rows.map((row) => [row.repoId, row.commit.oid])).toEqual([
    ["a", "tip"],
    ["a", "base"],
    ["m", "tip"],
    ["m", "base"],
    ["z", "tip"],
    ["z", "base"],
  ]);
  expect(globalGraph([...histories].reverse())).toEqual(result);
});

it("preserves sparse lanes and collision-free keys for arbitrary repository identifiers", () => {
  const histories = ['quoted"repo', "[a,b]", "a,b"].map((repoId, index) => ({
    repoId,
    hasMore: false,
    commits: [
      commit("tip,base", 20 + index, ['tip"base']),
      commit('tip"base', 10 + index),
    ],
  }));
  const original = JSON.stringify(histories);
  const result = globalGraph(histories);
  expect(new Set(result.rows.map((row) => row.key)).size).toBe(6);
  for (const row of result.rows) {
    expect(JSON.parse(row.key)).toEqual([row.repoId, row.commit.oid]);
    row.graph.before.forEach((value, lane) => {
      expect(JSON.parse(value)[0]).toBe(row.laneRepos[lane]);
    });
    for (const edge of row.graph.edges) {
      expect(JSON.parse(row.graph.after[edge.to])[0]).toBe(
        row.laneRepos[edge.from],
      );
    }
  }
  expect(JSON.stringify(histories)).toBe(original);
});

it("stops as soon as the first tied stream exhausts a partial page", () => {
  const result = globalGraph([
    { repoId: "b", commits: [commit("b-tip", 10)], hasMore: false },
    { repoId: "a", commits: [commit("a-tip", 10)], hasMore: true },
    { repoId: "c", commits: [commit("c-tip", 30)], hasMore: false },
  ]);
  expect(result.rows.map((row) => row.repoId)).toEqual(["c", "a"]);
  expect(result.more).toEqual(["a"]);
});

it("keeps commit object identity without passing display data into the lane engine", () => {
  const original = commit("tip", 30, ["base"]);
  original.subject = "A message with <script> and Unicode 🦀";
  original.refs = ["refs/heads/feature/one"];
  const inputs = [
    { repoId: "repo", commits: [original, commit("base", 20)], hasMore: false },
  ];
  const result = globalGraph(inputs);
  expect(result.rows[0].commit).toBe(original);
  expect(result.rows[0].key).toBe(JSON.stringify(["repo", "tip"]));
  expect(result.rows[1].graph.before).toBe(result.rows[0].graph.after);
});

it("preserves JavaScript code point hashing and UTF-16 palette order for Unicode repository IDs", () => {
  const ids = ["é", "e", "🦀", "🚀", "\ue000", "\u{10000}", "A", "a"];
  expect([...repositoryColors(ids)]).toEqual([
    ["A", "var(--blue)"],
    ["a", "var(--teal)"],
    ["e", "var(--green)"],
    ["é", "var(--yellow)"],
    ["𐀀", "var(--mauve)"],
    ["🚀", "var(--red)"],
    ["🦀", "var(--sky)"],
    ["\ue000", "var(--lavender)"],
  ]);
});

it("keeps returned geometry tied to its original topology after a source array changes", () => {
  const histories = Array.from({ length: 6 }, (_, index) => ({
    repoId: String(index),
    hasMore: false,
    commits: [commit("tip", 100 - index, ["base"]), commit("base", 10 - index)],
  }));
  const initial = globalGraph(histories);
  histories[0].commits[0].parents[0] = "different-parent";
  const changed = globalGraph(histories);
  expect(initial.rows[0].graph.after[0]).toBe(JSON.stringify(["0", "base"]));
  expect(changed.rows[0].graph.after[0]).toBe(
    JSON.stringify(["0", "different-parent"]),
  );
  expect(changed.rows[0].commit).toBe(histories[0].commits[0]);
});
