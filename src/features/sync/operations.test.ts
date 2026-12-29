import { expect, it, vi, afterEach } from "vitest";
import { history } from "../../ipc/history";
import { sync } from "../../ipc/sync";
import {
  runOperation,
  operationFor,
  quickOperation,
  defaultTarget,
} from "./operations";
const root = {
  repoId: "a",
  generation: "1",
  branch: "main",
  head: "abc",
  files: [],
  path: "/a",
};
const remote = {
  name: "work",
  url: "local",
  pushUrl: "local",
  usable: true,
  token: "token",
};
const branch = {
  name: "main",
  current: true,
  kind: "local" as const,
  oid: "abc",
  refName: "refs/heads/main",
  upstream: "refs/remotes/work/release",
};
afterEach(() => vi.restoreAllMocks());
it("never guesses one of multiple remotes and resolves the actual upstream", () => {
  expect(
    defaultTarget([remote, { ...remote, name: "other" }], []),
  ).toBeUndefined();
  expect(defaultTarget([remote], [branch])).toEqual({
    remote,
    branch: "release",
  });
});
it("locks the repo before looking up an immediate operation and releases on failure", async () => {
  vi.spyOn(sync, "list").mockResolvedValue([remote]);
  vi.spyOn(history, "branches").mockResolvedValue([]);
  const change = vi.spyOn(sync, "change").mockResolvedValue();
  const pending = quickOperation(root, "update", async () => {});
  expect(operationFor("a")?.running).toBe(true);
  await quickOperation(root, "fetch", async () => {});
  await pending;
  expect(change).not.toHaveBeenCalled();
  expect(operationFor("a")?.error).toMatch(/upstream/);
  expect(operationFor("a")?.running).toBe(false);
});
it("fetch honors the configured remote and never integrates", async () => {
  vi.spyOn(sync, "list").mockResolvedValue([
    remote,
    { ...remote, name: "other" },
  ]);
  vi.spyOn(history, "branches").mockResolvedValue([branch]);
  const change = vi.spyOn(sync, "change").mockResolvedValue();
  await quickOperation(root, "fetch", async () => {});
  expect(change).toHaveBeenCalledWith(
    root,
    { kind: "fetch", remote: "work", token: "token" },
    expect.any(String),
  );
});
it("keeps a completed mutation separate from a refresh failure", async () => {
  await runOperation(
    root,
    "push",
    async () => {},
    async () => {
      throw Error("snapshot");
    },
  );
  expect(operationFor("a")?.error).toMatch(/completed.*snapshot/i);
});
import { commitTarget, pushCreated } from "./operations";
import { repositories } from "../../ipc/repository";
it("publishes only the created revision on the reviewed upstream without force", async () => {
  vi.spyOn(sync, "list").mockResolvedValue([remote]);
  vi.spyOn(history, "branches").mockResolvedValue([branch]);
  const target = await commitTarget(root);
  const next = { ...root, head: "def", generation: "2" };
  vi.spyOn(repositories, "refresh").mockResolvedValue({
    roots: [next],
    repoId: "project",
    warnings: [],
  });
  vi.mocked(history.branches).mockResolvedValue([{ ...branch, oid: "def" }]);
  vi.spyOn(sync, "preview").mockResolvedValue({
    head: "def",
    branch: "release",
    remote: "work",
    force: false,
    previous: "abc",
    token: "proof",
    url: "local",
    commits: [],
    truncated: false,
    upToDate: false,
  });
  const change = vi.spyOn(sync, "change").mockResolvedValue();
  await pushCreated("project", root, "def", target, "push-id");
  expect(change).toHaveBeenCalledWith(
    next,
    {
      kind: "push",
      remote: "work",
      branch: "release",
      token: "proof",
      force: false,
      lease: null,
      confirmed: true,
    },
    "push-id",
  );
  vi.mocked(sync.list).mockResolvedValue([{ ...remote, token: "changed" }]);
  await expect(
    pushCreated("project", root, "def", target, "id"),
  ).rejects.toThrow(/changed/);
  await expect(
    pushCreated("project", root, "other", target, "id"),
  ).rejects.toThrow(/changed/);
  expect(change).toHaveBeenCalledTimes(1);
});
