import { it, expect, vi, afterEach } from "vitest";
import { prepareBatch, executeBatch, batchFor } from "./batch";
import { history } from "../../ipc/history";
import { sync } from "../../ipc/sync";
import { commits } from "../../ipc/commit";
import { repositories } from "../../ipc/repository";
const roots = ["a", "b", "c"].map((repoId) => ({
  repoId,
  branch: "main",
  head: "abc",
  generation: "1",
  path: "/" + repoId,
  files: [],
}));
const project = { repoId: "p", roots, warnings: [] };
function setup() {
  vi.spyOn(history, "branches").mockImplementation(async (id) => [
    {
      current: true,
      oid: "abc",
      refName: "refs/heads/main",
      kind: "local",
      name: "main",
      upstream: "refs/remotes/" + id + "/release",
    },
  ]);
  vi.spyOn(sync, "list").mockImplementation(async (r) => [
    {
      name: r.repoId,
      token: r.repoId,
      url: "local",
      pushUrl: "local",
      usable: true,
    },
  ]);
  vi.spyOn(repositories, "refresh").mockResolvedValue(project);
  return vi.spyOn(sync, "change").mockResolvedValue();
}
afterEach(() => vi.restoreAllMocks());
it("freezes just checked targets and continues after failure", async () => {
  const change = setup().mockRejectedValueOnce(Error("offline"));
  const ids = ["a", "c"];
  const plan = await prepareBatch(project, ids, "fetch", {});
  ids.push("b");
  await Promise.all([executeBatch(plan, vi.fn()), executeBatch(plan, vi.fn())]);
  expect(change.mock.calls.map(([r]) => r.repoId)).toEqual(["a", "c"]);
  expect(batchFor("p")?.rows.map((r) => r.status)).toEqual([
    "failed",
    "success",
  ]);
});
it("never silently renews a lease when executing reviewed targets", async () => {
  const change = setup();
  const inspect = vi
    .spyOn(sync, "preview")
    .mockImplementation(async (r, remote, branch) => ({
      head: "abc",
      previous: "old-" + r.repoId,
      remote: remote.name,
      branch,
      token: "proof",
      url: "local",
      force: true,
      upToDate: false,
      commits: [],
      truncated: false,
    }));
  const plan = await prepareBatch(project, ["a", "b"], "push", { force: true });
  await executeBatch(plan, vi.fn());
  expect(inspect).toHaveBeenCalledTimes(2);
  expect(
    change.mock.calls.map(([, a]) => a.kind === "push" && a.lease),
  ).toEqual(["old-a", "old-b"]);
});
it("uses independent commit messages, preserves partial success and never pushes a rejected commit", async () => {
  setup();
  const preview = vi.spyOn(commits, "preview").mockResolvedValue({
    token: "proof",
    patch: "",
    files: ["one"],
    published: false,
  });
  vi.spyOn(commits, "create")
    .mockRejectedValueOnce(Error("hook"))
    .mockResolvedValue("abc");
  const push = vi.spyOn(sync, "preview").mockRejectedValue(Error("denied"));
  const plan = await prepareBatch(project, ["a", "b"], "commit", {
    andPush: true,
    message: "all",
    byId: {
      a: { selection: { one: "all" } },
      b: { selection: { two: "all" }, message: "individual" },
    },
  });
  await executeBatch(plan, vi.fn());
  expect(preview.mock.calls.map(([, s, , m]) => [s, m])).toEqual([
    [{ one: "all" }, "all"],
    [{ two: "all" }, "individual"],
  ]);
  expect(push).toHaveBeenCalledTimes(1);
  expect(batchFor("p")?.rows.map((r) => r.status)).toEqual([
    "failed",
    "partial",
  ]);
});
