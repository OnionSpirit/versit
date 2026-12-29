import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { history } from "./history";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("only restricts the branch list to a revision when loading the commit footer", async () => {
  const oid = "a".repeat(40);
  await history.containing("nested", oid);
  expect(invoke).toHaveBeenLastCalledWith("list_branches", {
    repoId: "nested",
    contains: oid,
  });
  await history.branches("nested");
  expect(invoke).toHaveBeenLastCalledWith("list_branches", {
    repoId: "nested",
  });
});
