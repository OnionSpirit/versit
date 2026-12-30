import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  act,
} from "@testing-library/react";
import { ChangesPreview, Workspace } from "./Workspace";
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
  />
);
const patch = (content: string) => ({
  patch: "@@ -1 +1 @@\n-old\n+" + content + "\n",
  message: null,
});
it("keeps the action rail in common Changes and omits it from local Commit while preserving F5", async () => {
  const { commits } = await import("../ipc/commit");
  const root = { ...snapshot, files: [] };
  const project = { repoId: root.repoId, roots: [root], warnings: [] };
  vi.spyOn(commits, "info").mockResolvedValue({
    canCommit: true,
    reason: null,
    message: "",
    files: [],
    published: false,
  });
  vi.spyOn(commits, "drafts").mockResolvedValue({
    message: "",
    amend: "",
    head: null,
  });
  const refresh = vi.spyOn(repositories, "refresh").mockResolvedValue(project);
  const { rerender } = render(
    <Workspace
      local
      project={project}
      tabId="test"
      openHistory={() => {}}
      update={() => {}}
      paused={false}
    />,
  );
  expect(screen.queryByRole("navigation", { name: "Change tools" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Branches" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Open working copy file" }),
  ).toBeNull();
  expect(screen.getByLabelText("Commit message")).toBeTruthy();
  fireEvent.keyDown(window, { key: "F5" });
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  rerender(view(root));
  expect(screen.getByRole("navigation", { name: "Change tools" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Branches" })).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Open working copy file" }),
  ).toBeTruthy();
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
  expect(screen.getByText("Refreshing…")).toBeTruthy();
  rerender(
    view({ ...snapshot, generation: "3", branch: "other", head: "def" }),
  );
  expect(screen.queryByText("branch one")).toBeNull();
  await screen.findByText("branch two");
});
it("distinguishes a clean tree and a repository with only untracked files", () => {
  const { rerender } = render(view({ ...snapshot, files: [] }));
  expect(screen.getByText("Working tree clean")).toBeTruthy();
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
    />,
  );
  const hunk = await screen.findByRole("checkbox", {
    name: "Include hunk 2",
  });
  fireEvent.click(hunk);
  fireEvent.change(screen.getByRole("textbox", { name: "Commit message" }), {
    target: { value: "Selected" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Commit" }));
  await waitFor(() =>
    expect(preview).toHaveBeenCalledWith(
      snapshot,
      { "1": { layer: "unstaged", indices: [1], patch: "version" } },
      false,
      "Selected",
      false,
    ),
  );
  expect(
    (
      screen.getByRole("checkbox", {
        name: "Include hunk 1",
      }) as HTMLInputElement
    ).checked,
  ).toBe(false);
});

it("preserves checked hunks while expanding full context and returning to changed sections", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  try {
    vi.spyOn(repositories, "diff").mockResolvedValue({
      patch: "@@ -1 +1 @@\n-old\n+new\n",
      message: null,
      fingerprint: "version",
    });
    const onHunk = vi.fn();
    render(
      <ChangesPreview
        projectId="project"
        onError={vi.fn()}
        reading={{ current: false }}
        repo={snapshot}
        file={first}
        layer="unstaged"
        selection={{ layer: "unstaged", indices: [0], patch: "version" }}
        onHunk={onHunk}
        disabled={false}
      />,
    );
    expect(
      ((await screen.findByLabelText("Include hunk 1")) as HTMLInputElement)
        .checked,
    ).toBe(true);
    fireEvent.click(screen.getByLabelText("Show Full File"));
    await waitFor(() =>
      expect(repositories.diff).toHaveBeenLastCalledWith(
        snapshot,
        first.id,
        "unstaged",
        true,
      ),
    );
    expect(screen.queryByLabelText("Include hunk 1")).toBeNull();
    expect(
      screen.getByText(/Full file view preserves your selection/),
    ).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Show Full File"));
    expect(
      ((await screen.findByLabelText("Include hunk 1")) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(onHunk).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
