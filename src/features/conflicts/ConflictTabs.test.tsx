import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ConflictTabs } from "./ConflictTabs";
import * as windows from "../../ipc/windows";
import type { Project, Snapshot } from "../../ipc/repository";
import type { Tab } from "../../tabs";
const events = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: () => void) => {
    events.set(name, handler);
    return () => events.delete(name);
  }),
}));
const root: Snapshot = {
  repoId: "repo",
  path: "/tmp/repo",
  head: "head",
  branch: "topic",
  generation: "1",
  files: [],
  operation: {
    kind: "rebase",
    head: "head",
    other: "other",
    token: "token",
    conflicts: ["a.ts"],
    canContinue: false,
    canAbort: true,
    diagnostic: null,
  },
};
const tab: Tab = {
  id: "conflict-repo",
  projectId: "project",
  repoId: "repo",
  kind: "conflict",
  title: "Resolve conflicts",
};
const project: Project = { repoId: "project", roots: [root], warnings: [] };
beforeEach(() => {
  events.clear();
  vi.spyOn(windows, "conflictWindows").mockResolvedValue([tab]);
  vi.spyOn(windows, "openConflictWindow").mockResolvedValue();
  vi.spyOn(windows, "requestConflictAbort").mockResolvedValue();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("opens an attached conflict list upward with independent focus and abort actions", async () => {
  render(<ConflictTabs projects={{ project }} />);
  const trigger = await screen.findByRole("button", { name: "Open conflicts" });
  expect(trigger.textContent).toBe("");
  expect(screen.queryByRole("button", { name: /close/i })).toBeNull();
  fireEvent.keyDown(trigger, { key: "ArrowUp" });
  const menu = screen.getByRole("menu", { name: "Open conflicts" });
  expect(menu.hasAttribute("data-drop-up")).toBe(true);
  expect(within(menu).getByText("repo")).toBeTruthy();
  expect(within(menu).getByText("Rebase")).toBeTruthy();
  fireEvent.click(
    within(menu).getByRole("menuitem", { name: "Focus conflicts in repo" }),
  );
  await waitFor(() =>
    expect(windows.openConflictWindow).toHaveBeenCalledWith("repo"),
  );
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(trigger);
  fireEvent.click(
    screen.getByRole("menuitem", { name: "Abort rebase in repo" }),
  );
  await waitFor(() =>
    expect(windows.requestConflictAbort).toHaveBeenCalledWith(
      "repo",
      "1",
      "token",
    ),
  );
});
it("updates open windows without moving repositories or offering abort for unmerged files", async () => {
  const other: Snapshot = {
    ...root,
    repoId: "other",
    path: "/tmp/other",
    operation: { ...root.operation!, kind: "unmerged", canAbort: false },
  };
  vi.mocked(windows.conflictWindows).mockResolvedValue([
    tab,
    { ...tab, id: "conflict-other", repoId: "other", projectId: "second" },
  ]);
  render(
    <ConflictTabs
      projects={{
        project,
        second: { ...project, repoId: "second", roots: [other] },
      }}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Open conflicts" }),
  );
  expect(
    screen
      .getAllByRole("menuitem")
      .map((item) => item.getAttribute("aria-label")),
  ).toEqual([
    "Abort rebase in repo",
    "Focus conflicts in repo",
    "Abort conflict in other",
    "Focus conflicts in other",
  ]);
  expect(
    screen.getByRole<HTMLButtonElement>("menuitem", {
      name: "Abort conflict in other",
    }).disabled,
  ).toBe(true);
  vi.mocked(windows.conflictWindows).mockResolvedValue([]);
  events.get("conflict-windows-changed")!();
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Open conflicts" })).toBeNull(),
  );
});
it("hides completed operations while their resolver window remains open and restores keyboard focus on escape", async () => {
  const { rerender } = render(<ConflictTabs projects={{ project }} />);
  const trigger = await screen.findByRole("button", { name: "Open conflicts" });
  fireEvent.click(trigger);
  const abort = screen.getByRole("menuitem", { name: "Abort rebase in repo" });
  expect(document.activeElement).toBe(abort);
  fireEvent.keyDown(abort, { key: "ArrowDown" });
  expect(document.activeElement).toBe(
    screen.getByRole("menuitem", { name: "Focus conflicts in repo" }),
  );
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  rerender(
    <ConflictTabs
      projects={{
        project: {
          ...project,
          roots: [
            {
              ...root,
              operation: {
                ...root.operation!,
                kind: "idle",
                conflicts: [],
                canAbort: false,
              },
            },
          ],
        },
      }}
    />,
  );
  expect(screen.queryByRole("button", { name: "Open conflicts" })).toBeNull();
});
