import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { BranchTools } from "./BranchTools";
import { history, type Branch } from "../../ipc/history";
const root = {
  repoId: "repo",
  generation: "1",
  head: "abc",
  branch: "main",
  path: "/tmp/project",
  files: [],
};
const branches: Branch[] = [
  {
    name: "main",
    refName: "refs/heads/main",
    oid: "abc",
    kind: "local",
    current: true,
    worktree: "/tmp/project",
  },
  {
    name: "feature",
    refName: "refs/heads/feature",
    oid: "def",
    kind: "local",
    current: false,
    worktree: null,
  },
  {
    name: "origin/main",
    refName: "refs/remotes/origin/main",
    oid: "abc",
    kind: "remote",
    current: false,
  },
];
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function view(changed = vi.fn().mockResolvedValue(undefined)) {
  render(
    <BranchTools
      root={root}
      branches={branches}
      oid="selected"
      changed={changed}
    />,
  );
  fireEvent.click(screen.getByText("Branches…"));
  return changed;
}
it("creates from selected OID and preserves explicit switch choice", async () => {
  const change = vi.spyOn(history, "changeBranch").mockResolvedValue();
  const changed = view();
  fireEvent.change(screen.getByLabelText("Branch name"), {
    target: { value: "topic" },
  });
  fireEvent.click(screen.getByLabelText("Switch after creation"));
  fireEvent.click(screen.getByText("Apply"));
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(change).toHaveBeenCalledWith("repo", "1", "abc", "main", {
    kind: "create",
    name: "topic",
    oid: "selected",
    switch: false,
  });
});
it("refreshes and retains refusal diagnostic without issuing another operation", async () => {
  const change = vi
    .spyOn(history, "changeBranch")
    .mockRejectedValue({ message: "Local changes prevent switch" });
  const changed = view();
  fireEvent.change(screen.getByLabelText("Branch action"), {
    target: { value: "switch" },
  });
  const localSelect = await screen.findByLabelText("Local branch");
  expect(
    localSelect.querySelector('option[aria-current="true"]')?.textContent,
  ).toContain("✓ main");
  fireEvent.change(localSelect, {
    target: { value: "refs/heads/feature" },
  });
  fireEvent.click(screen.getByText("Apply"));
  await screen.findByText("Local changes prevent switch");
  expect(changed).toHaveBeenCalledOnce();
  expect(change).toHaveBeenCalledOnce();
  expect(change).toHaveBeenCalledWith("repo", "1", "abc", "main", {
    kind: "switch",
    name: "feature",
    oid: "def",
  });
});
it("compares resolved trees and labels base and common ancestor", async () => {
  vi.spyOn(history, "compareBranches").mockResolvedValue({
    base: "abc",
    tip: "def",
    mergeBase: "ancestor",
  });
  const details = vi
    .spyOn(history, "details")
    .mockResolvedValue({ message: "", files: [] });
  view();
  fireEvent.change(screen.getByLabelText("Comparison base"), {
    target: { value: "refs/heads/main" },
  });
  fireEvent.change(screen.getByLabelText("Comparison tip"), {
    target: { value: "refs/heads/feature" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Compare branches" }));
  await screen.findByText("Merge base ancestor");
  expect(details).toHaveBeenCalledWith("repo", "def", "abc");
  expect(screen.getByText(/Base refs\/heads\/main/)).toBeTruthy();
});
