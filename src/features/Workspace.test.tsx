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
