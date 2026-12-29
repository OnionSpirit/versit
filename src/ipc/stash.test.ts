import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { stash } from "./stash";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("sends a confirmed Pop for the selected immutable stash entry", async () => {
  const root = {
    repoId: "nested",
    generation: "4",
    head: "head",
    branch: "topic",
    path: "/repo/nested",
    files: [],
  };
  const action = {
    kind: "pop" as const,
    index: 2,
    oid: "a".repeat(40),
    confirmed: true as const,
    token: "verified-stash-stack",
  };
  await stash.change(root, action);
  expect(invoke).toHaveBeenCalledWith("change_stash", {
    repoId: root.repoId,
    generation: root.generation,
    request: { head: root.head, branch: root.branch, action },
  });
});
