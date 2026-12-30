import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { repositories, type Snapshot } from "../ipc/repository";
import { RepositoryPanel } from "./RepositoryPanel";

vi.mock("./log/Log", () => ({
  Log: ({ roots }: { roots: Snapshot[] }) => (
    <div data-testid="log-root">
      {roots.map((root) => root.repoId).join(",")}
    </div>
  ),
}));
vi.mock("./sync/Sync", () => ({
  Sync: ({
    root,
    mode,
    close,
    manageRemotes,
  }: {
    root: Snapshot;
    mode: string;
    close: () => void;
    manageRemotes: () => void;
  }) =>
    mode === "remotes" ? (
      <section aria-label="Remotes">{root.repoId}</section>
    ) : (
      <div role="dialog" onClick={mode === "pull" ? manageRemotes : close}>
        {root.repoId}
      </div>
    ),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("scopes history and synchronization to the repository of the tab", async () => {
  const root: Snapshot = {
    repoId: "nested",
    generation: "1",
    path: "/project/nested",
    branch: "main",
    head: "abc",
    files: [],
  };
  const project = {
    repoId: "project",
    roots: [{ ...root, repoId: "parent" }, root],
    warnings: [],
  };
  vi.spyOn(repositories, "refresh").mockResolvedValue(project);
  render(
    <RepositoryPanel
      root={root}
      project={project}
      tabId="repository-nested"
      update={vi.fn()}
      openHistory={vi.fn()}
      paused={false}
    />,
  );
  expect(screen.getByTestId("log-root").textContent).toBe("nested");
  expect(
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        ".side-operations button[data-operation-kind]",
      ),
    ).map((button) => button.dataset.operationKind),
  ).toEqual(["push", "update", "commit", "rebase", "merge", "fetch", "pull"]);
  expect(screen.queryByRole("button", { name: "Remotes" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Pull" }));
  fireEvent.click(await screen.findByRole("dialog"));
  const workspace = await screen.findByRole("region", { name: "Remotes" });
  expect(workspace.textContent).toBe("nested");
  expect(screen.queryByTestId("log-root")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  expect((await screen.findByRole("dialog")).textContent).toBe("nested");
  fireEvent.click(screen.getByRole("dialog"));
  expect(screen.getByRole("region", { name: "Remotes" })).toBe(workspace);
  fireEvent.click(screen.getByRole("button", { name: "Git Log" }));
  expect((await screen.findByTestId("log-root")).textContent).toBe("nested");
});
