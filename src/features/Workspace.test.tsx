import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  act,
} from "@testing-library/react";
import { Workspace } from "./Workspace";
import { repositories, type Snapshot, type Patch } from "../ipc/repository";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const first = { id: "1", path: "a.txt", xy: ".M", oldPath: null };
const second = { ...first, id: "2", path: "b.txt" };
const snapshot: Snapshot = {
  repoId: "repo",
  generation: "1",
  branch: "main",
  head: "abc",
  files: [first, second],
  path: "/tmp/repo",
};
const view = (repo: Snapshot) => (
  <Workspace
    project={{ repoId: repo.repoId, roots: [repo], warnings: [] }}
    tabId="test"
    openHistory={() => {}}
    update={() => {}}
    paused={false}
    warning=""
    clearWarning={() => {}}
  />
);
const patch = (content: string) => ({
  patch: "@@ -1 +1 @@\n-old\n+" + content + "\n",
  message: null,
});
it("drops a late reply and keeps the selected file across refreshes", async () => {
  let finish!: (value: Patch) => void;
  const delayed = new Promise<Patch>((resolve) => {
    finish = resolve;
  });
  const diff = vi
    .spyOn(repositories, "diff")
    .mockReturnValueOnce(delayed)
    .mockResolvedValue(patch("latest"));
  const { rerender } = render(view(snapshot));
  await waitFor(() => expect(diff).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByText("b.txt"));
  await screen.findByText("latest");
  await act(async () => finish(patch("too late")));
  expect(screen.queryByText("too late")).toBeNull();
  rerender(view({ ...snapshot, generation: "2", files: [first] }));
  rerender(view({ ...snapshot, generation: "3" }));
  expect(
    screen
      .getByText("a.txt", { selector: ".file-row span" })
      .closest("button")
      ?.getAttribute("aria-current"),
  ).toBe("true");
});
it("hides the old patch when HEAD changes and flags a same-branch refresh", async () => {
  vi.spyOn(repositories, "diff")
    .mockResolvedValueOnce(patch("branch one"))
    .mockResolvedValue(patch("branch two"));
  const { rerender } = render(view(snapshot));
  await screen.findByText("branch one");
  rerender(view({ ...snapshot, generation: "2" }));
  expect(screen.getByText("Обновление…")).toBeTruthy();
  rerender(
    view({ ...snapshot, generation: "3", branch: "other", head: "def" }),
  );
  expect(screen.queryByText("branch one")).toBeNull();
  await screen.findByText("branch two");
});
it("distinguishes a clean tree and a repository with only untracked files", () => {
  const { rerender } = render(view({ ...snapshot, files: [] }));
  expect(screen.getByText("Рабочая копия чистая")).toBeTruthy();
  rerender(view({ ...snapshot, files: [{ ...first, xy: "??" }] }));
  expect(screen.queryByText("a.txt")).toBeNull();
  fireEvent.click(screen.getByText("Untracked Files"));
  expect(screen.getByText("a.txt")).toBeTruthy();
});
it("previews only checked hunks using the displayed fingerprint", async () => {
  const { commits } = await import("../ipc/commit");
  vi.spyOn(commits, "drafts").mockResolvedValue({
    message: "",
    amend: "",
    head: null,
  });
  vi.spyOn(commits, "saveDrafts").mockResolvedValue();
  vi.spyOn(commits, "info").mockResolvedValue({
    canCommit: true,
    reason: null,
    message: "old",
    files: [],
    published: false,
  });
  const preview = vi
    .spyOn(commits, "preview")
    .mockRejectedValue(new Error("test stop"));
  vi.spyOn(repositories, "diff").mockResolvedValue({
    patch:
      "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+one\n@@ -10 +10 @@\n-old\n+two\n",
    message: null,
    fingerprint: "version",
  });
  render(
    <Workspace
      project={{ repoId: "repo", roots: [snapshot], warnings: [] }}
      tabId="hunk-test"
      openHistory={() => {}}
      update={() => {}}
      paused={false}
      warning=""
      clearWarning={() => {}}
    />,
  );
  const hunk = await screen.findByRole("checkbox", {
    name: "Включить фрагмент 2",
  });
  fireEvent.click(hunk);
  fireEvent.change(screen.getByRole("textbox", { name: "Сообщение коммита" }), {
    target: { value: "Selected" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Проверить коммит" }));
  await waitFor(() =>
    expect(preview).toHaveBeenCalledWith(
      snapshot,
      { "1": { layer: "unstaged", indices: [1], patch: "version" } },
      false,
      "Selected",
    ),
  );
  expect(
    (
      screen.getByRole("checkbox", {
        name: "Включить фрагмент 1",
      }) as HTMLInputElement
    ).checked,
  ).toBe(false);
});
