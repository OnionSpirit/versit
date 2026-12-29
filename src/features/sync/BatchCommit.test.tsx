import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { BatchCommit } from "./BatchCommit";
import { repositories, type Snapshot } from "../../ipc/repository";
import { commits } from "../../ipc/commit";
const root: Snapshot = {
  repoId: "repo",
  generation: "1",
  head: "abc",
  branch: "main",
  path: "/project",
  files: [{ id: "one", path: "one.txt", xy: ".M", oldPath: null }],
};
const project = {
  repoId: "project",
  roots: [root, { ...root, repoId: "other", path: "/other" }],
  warnings: [],
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("returns controlled whole-file and hunk choices without opening commit or draft services", async () => {
  vi.spyOn(repositories, "diff").mockResolvedValue({
    patch:
      "diff --git a/one.txt b/one.txt\n--- a/one.txt\n+++ b/one.txt\n@@ -1 +1 @@\n-old\n+new\n",
    message: null,
    fingerprint: "version",
  });
  const drafts = vi.spyOn(commits, "drafts");
  const preview = vi.spyOn(commits, "preview");
  const onSelection = vi.fn();
  const props = { project, root, selection: {}, onSelection, disabled: false };
  const view = render(<BatchCommit {...props} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Include one.txt" }));
  expect(onSelection).toHaveBeenLastCalledWith({ one: "all" });
  fireEvent.click(
    await screen.findByRole("checkbox", { name: "Include hunk 1" }),
  );
  expect(onSelection).toHaveBeenLastCalledWith({
    one: { layer: "unstaged", indices: [0], patch: "version" },
  });
  view.rerender(<BatchCommit {...props} selection={{ one: "all" }} disabled />);
  await waitFor(() =>
    expect(
      (
        screen.getByRole("checkbox", {
          name: "Include hunk 1",
        }) as HTMLInputElement
      ).disabled,
    ).toBe(true),
  );
  expect(screen.queryByRole("textbox", { name: "Commit message" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Commit" })).toBeNull();
  expect(drafts).not.toHaveBeenCalled();
  expect(preview).not.toHaveBeenCalled();
  expect(repositories.diff).toHaveBeenCalledWith(root, "one", "unstaged");
});
it("drops vanished paths from the controlled selection", () => {
  const onSelection = vi.fn();
  render(
    <BatchCommit
      project={project}
      root={{ ...root, files: [] }}
      selection={{ missing: "all" }}
      onSelection={onSelection}
      disabled={false}
    />,
  );
  expect(onSelection).toHaveBeenCalledWith({});
  expect(screen.getByText("No changes.")).toBeTruthy();
});
