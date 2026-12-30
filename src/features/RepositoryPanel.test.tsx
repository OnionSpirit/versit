import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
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
  Sync: function MockSync({
    root,
    mode,
    close,
    manageRemotes,
    visible,
    inline,
  }: {
    root: Snapshot;
    mode: string;
    close: () => void;
    manageRemotes: () => void;
    visible: boolean;
    inline: boolean;
  }) {
    const [branch, setBranch] = useState("main");
    return mode === "remotes" ? (
      <section aria-label="Remotes">{root.repoId}</section>
    ) : (
      <section
        role={inline ? "region" : "dialog"}
        hidden={!visible}
        aria-label={mode === "push" ? "Push" : "Pull"}
      >
        <span>{root.repoId}</span>
        <input
          aria-label="Target branch"
          value={branch}
          onChange={(event) => setBranch(event.target.value)}
        />
        <button onClick={manageRemotes}>Manage remote URLs</button>
        <button onClick={close}>Cancel</button>
      </section>
    );
  },
}));
vi.mock("./Workspace", () => ({
  Workspace: function MockWorkspace({
    paused,
    onBusy,
  }: {
    paused: boolean;
    onBusy: (busy: boolean) => void;
  }) {
    const [message, setMessage] = useState("");
    return (
      <>
        <input
          aria-label="Commit message"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          disabled={paused}
        />
        <button onClick={() => onBusy(true)}>Start preview</button>
        <button onClick={() => onBusy(false)}>Cancel preview</button>
      </>
    );
  },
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
  const rail = screen.getByRole("group", { name: "Repository actions" });
  const branches = screen.getByRole("button", { name: "Branches" });
  expect(
    document.querySelectorAll(".repository-rail .action-rail"),
  ).toHaveLength(1);
  expect(rail.querySelector("button")).toBe(branches);
  expect(branches.getAttribute("aria-pressed")).toBe("true");
  expect(branches.getAttribute("aria-haspopup")).toBeNull();
  expect(screen.queryByRole("button", { name: "Branch" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Git Log" })).toBeNull();
  expect(rail.contains(screen.getByRole("button", { name: "Stash" }))).toBe(
    true,
  );
  expect(
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        ".side-operations button[data-operation-kind]",
      ),
    ).map((button) => button.dataset.operationKind),
  ).toEqual([
    "branches",
    "push",
    "update",
    "commit",
    "rebase",
    "merge",
    "fetch",
    "pull",
  ]);
  expect(screen.queryByRole("button", { name: "Remotes" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Pull" }));
  const pull = await screen.findByRole("region", { name: "Pull" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(
    within(pull).getByRole("button", { name: "Manage remote URLs" }),
  );
  const workspace = await screen.findByRole("region", { name: "Remotes" });
  expect(workspace.textContent).toBe("nested");
  expect(screen.queryByTestId("log-root")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  const push = await screen.findByRole("region", { name: "Push" });
  expect(push.textContent).toContain("nested");
  expect(screen.queryByRole("region", { name: "Remotes" })).toBeNull();
  fireEvent.click(within(push).getByRole("button", { name: "Cancel" }));
  expect(await screen.findByTestId("log-root")).toBeTruthy();
  fireEvent.click(branches);
  expect((await screen.findByTestId("log-root")).textContent).toBe("nested");
  expect(branches.getAttribute("aria-pressed")).toBe("true");
});

it("preserves full-workspace forms while changing tools and repository tabs", async () => {
  const root: Snapshot = {
    repoId: "repo",
    generation: "1",
    path: "/project",
    branch: "main",
    head: "abc",
    files: [],
  };
  const project = { repoId: "project", roots: [root], warnings: [] };
  vi.spyOn(repositories, "refresh").mockResolvedValue(project);
  const retain = vi.fn();
  const props = {
    root,
    project,
    tabId: "repository-repo",
    update: vi.fn(),
    openHistory: vi.fn(),
    paused: false,
    retain,
  };
  const { rerender } = render(<RepositoryPanel {...props} />);
  const commit = screen.getByRole("button", { name: "Commit" });
  const push = screen.getByRole("button", { name: "Push" });
  const branches = screen.getByRole("button", { name: "Branches" });
  fireEvent.click(commit);
  const draft = await screen.findByRole("textbox", { name: "Commit message" });
  fireEvent.change(draft, { target: { value: "Keep the draft" } });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(commit.getAttribute("aria-pressed")).toBe("true");
  expect(retain).toHaveBeenCalledWith("repository-repo", true);
  fireEvent.click(screen.getByRole("button", { name: "Start preview" }));
  expect(branches.hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel preview" }));
  fireEvent.click(push);
  const target = await screen.findByRole("textbox", { name: "Target branch" });
  fireEvent.change(target, { target: { value: "feature/retained" } });
  expect(push.getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("textbox", { name: "Commit message" })).toBeNull();
  rerender(<RepositoryPanel {...props} inactive />);
  expect(screen.queryByRole("region", { name: "Push" })).toBeNull();
  rerender(<RepositoryPanel {...props} />);
  expect(
    (screen.getByRole("textbox", { name: "Target branch" }) as HTMLInputElement)
      .value,
  ).toBe("feature/retained");
  fireEvent.click(commit);
  expect(
    (
      (await screen.findByRole("textbox", {
        name: "Commit message",
      })) as HTMLInputElement
    ).value,
  ).toBe("Keep the draft");
  rerender(<RepositoryPanel {...props} branchesRequest={1} />);
  expect(await screen.findByTestId("log-root")).toBeTruthy();
  expect(branches.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(push);
  await waitFor(() =>
    expect(
      (
        screen.getByRole("textbox", {
          name: "Target branch",
        }) as HTMLInputElement
      ).value,
    ).toBe("feature/retained"),
  );
});
