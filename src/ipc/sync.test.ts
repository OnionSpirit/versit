import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { sync } from "./sync";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const root = {
  repoId: "repo",
  generation: "5",
  path: "/repo",
  head: "head",
  branch: "main",
  files: [],
};
it("sends a bounded local comparison separately from a remote push preview", async () => {
  await sync.range(root, "local-oid", "tracking-oid", true);
  expect(invoke).toHaveBeenLastCalledWith("sync_range", {
    repoId: "repo",
    generation: "5",
    local: "local-oid",
    upstream: "tracking-oid",
    incoming: true,
  });
  const remote = {
    name: "work",
    token: "verified",
    url: "local",
    pushUrl: "local",
    usable: true,
  };
  await sync.preview(root, remote, "release", "task", false, "topic");
  expect(invoke).toHaveBeenLastCalledWith("preview_push", {
    repoId: "repo",
    generation: "5",
    remote: "work",
    branch: "release",
    source: "topic",
    operationId: "task",
    token: "verified",
    force: false,
  });
});
