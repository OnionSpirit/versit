import { expect, it } from "vitest";
import { graph } from "./graph";
import type { Commit } from "../../ipc/history";
const commit = (oid: string, parents: string[]): Commit => ({
  oid,
  parents,
  author: "A",
  email: "a@example.org",
  timestamp: 0,
  subject: oid,
  refs: [],
});
it("keeps merge parents connected through intervening commits", () => {
  const rows = graph([
    commit("merge", ["a", "b"]),
    commit("a", ["base"]),
    commit("b", ["base"]),
    commit("base", []),
  ]);
  expect(rows[0].after).toEqual(["a", "b"]);
  expect(rows[1].after).toEqual(["base", "b"]);
  expect(rows[2].edges).toContainEqual({ from: 1, to: 0 });
  expect(rows[3].after).toEqual([]);
});
it("retains unresolved parents beyond the page boundary", () => {
  expect(graph([commit("a", ["missing"])])[0].after).toEqual(["missing"]);
});
it("retains separate lanes for unrelated histories", () => {
  const rows = graph([commit("a", ["aa"]), commit("b", ["bb"])]);
  expect(rows[1].before).toEqual(["aa", "b"]);
  expect(rows[1].after).toEqual(["aa", "bb"]);
});
it("terminates filtered parents without accumulating invisible lanes", () => {
  const rows = graph(
    Array.from({ length: 100 }, (_, i) => commit(String(i), ["hidden" + i])),
    true,
  );
  expect(Math.max(...rows.map((row) => row.before.length))).toBe(1);
  expect(rows[0].edges[0].boundary).toBe(true);
});

it("connects a shared parent once while retaining each merge edge", () => {
  const rows = graph([
    commit("tip", ["left", "right", "left"]),
    commit("left", ["base"]),
    commit("right", ["base"]),
    commit("base", []),
  ]);
  expect(rows[0].after).toEqual(["left", "right"]);
  expect(rows[0].edges).toEqual([
    { from: 0, to: 0 },
    { from: 0, to: 1 },
    { from: 0, to: 0 },
  ]);
  expect(rows[2].edges).toEqual([
    { from: 0, to: 0 },
    { from: 1, to: 0 },
  ]);
  expect(rows[3].after).toEqual([]);
});

it("reserves an introduced independent tip in the previous row's bottom", () => {
  const rows = graph([
    commit("first", []),
    commit("independent", ["base"]),
    commit("base", []),
  ]);
  expect(rows[0].after).toEqual(["independent"]);
  expect(rows[1].before).toEqual(rows[0].after);
  expect(rows[1].introduced).toBe(true);
  expect(rows[1].edges).toEqual([{ from: 0, to: 0 }]);
});

it("recomputes a changed parent list even when the caller reuses the commit array", () => {
  const commits = [commit("tip", ["base"]), commit("base", [])];
  const initial = graph(commits);
  commits[0].parents[0] = "different-parent";
  const changed = graph(commits);
  expect(initial[0].after).toEqual(["base"]);
  expect(changed[0].after).toEqual(["different-parent", "base"]);
});
