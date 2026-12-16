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
  fireEvent.click(screen.getByText("Ветки…"));
  return changed;
}
it("creates from selected OID and preserves explicit switch choice", async () => {
  const change = vi.spyOn(history, "changeBranch").mockResolvedValue();
  const changed = view();
  fireEvent.change(screen.getByLabelText("Имя ветки"), {
    target: { value: "topic" },
  });
  fireEvent.click(screen.getByLabelText("Переключиться после создания"));
  fireEvent.click(screen.getByText("Применить"));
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
  fireEvent.change(screen.getByLabelText("Действие с веткой"), {
    target: { value: "switch" },
  });
  fireEvent.change(screen.getByLabelText("Локальная ветка"), {
    target: { value: "refs/heads/feature" },
  });
  fireEvent.click(screen.getByText("Применить"));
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
  fireEvent.change(screen.getByLabelText("База сравнения"), {
    target: { value: "refs/heads/main" },
  });
  fireEvent.change(screen.getByLabelText("Вершина сравнения"), {
    target: { value: "refs/heads/feature" },
  });
  fireEvent.click(screen.getByText("Сравнить ветки"));
  await screen.findByText("Общий предок ancestor");
  expect(details).toHaveBeenCalledWith("repo", "def", "abc");
  expect(screen.getByText(/База refs\/heads\/main/)).toBeTruthy();
});
