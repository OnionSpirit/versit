import { repositoryViews } from "./repositoryView";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readWorkspaceLayout, saveWorkspaceLayout } from "./workspaceLayout";
import type { Project } from "./ipc/repository";
const root = {
  repoId: "root",
  path: "/repo",
  generation: "1",
  branch: "main",
  head: null,
  files: [],
};
const child = { ...root, repoId: "child", path: "/repo/child" };
const project: Project = { repoId: "root", roots: [root, child], warnings: [] };
beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());
it("restores manual order and detached representation while excluding untracked roots", () => {
  const initial = readWorkspaceLayout(project);
  expect(initial.tabs.map((tab) => tab.repoId)).toEqual(["root", "child"]);
  const reversed = [...initial.tabs].reverse();
  saveWorkspaceLayout(project, reversed, [reversed[0].id]);
  expect(readWorkspaceLayout(project)).toEqual({
    tabs: reversed,
    detached: [reversed[0].id],
  });
  const updated = readWorkspaceLayout({ ...project, roots: [root] });
  expect(updated.tabs.map((tab) => tab.repoId)).toEqual(["root"]);
  expect(updated.detached).toEqual([]);
});
it("normalizes malformed saved layouts", () => {
  localStorage.setItem("versit.workspace.v1.root", "invalid");
  expect(readWorkspaceLayout(project).tabs).toHaveLength(2);
});
it("never restores file history as the detached repository tab", () => {
  const history = {
    id: "repo-child",
    kind: "file" as const,
    title: "history",
    projectId: "root",
    repoId: "root",
    path: "file.txt",
  };
  saveWorkspaceLayout(project, [history], ["repo-child"]);
  const layout = readWorkspaceLayout(project);
  expect(layout.tabs.map((tab) => [tab.repoId, tab.kind])).toEqual([
    ["root", "log"],
    ["child", "log"],
  ]);
  expect(layout.detached).toEqual([]);
});
it("restores each floating window once and rejects other projects' tab IDs", () => {
  const initial = readWorkspaceLayout(project);
  const id = initial.tabs[1].id;
  localStorage.setItem(
    "versit.workspace.v1.root",
    JSON.stringify({
      tabs: [
        ...initial.tabs,
        {
          ...initial.tabs[0],
          projectId: "other",
          id: "history",
          kind: "file",
          path: "other.txt",
        },
      ],
      detached: [id, id, "history"],
    }),
  );
  expect(readWorkspaceLayout(project).detached).toEqual([id]);
});
it("keeps tracking independent of detached file and repository windows", () => {
  const metadata = [root, child].map(({ repoId, path }) => ({
    repoId,
    path,
    tracked: true,
    isRoot: repoId === "root",
    available: true,
  }));
  const current = { ...project, repositories: metadata };
  expect(repositoryViews(current, ["file-child"]).get("child")?.display).toBe(
    "attached",
  );
  const away = repositoryViews(current, ["repo-child"]);
  expect(away.get("child")).toMatchObject({
    tracked: true,
    display: "detached",
    snapshot: child,
  });
  expect(away.get("root")).toMatchObject({ isRoot: true, display: "attached" });
  const stopped = repositoryViews(
    {
      ...current,
      roots: [root],
      repositories: [metadata[0], { ...metadata[1], tracked: false }],
    },
    ["repo-child"],
  );
  expect(stopped.get("child")).toMatchObject({
    tracked: false,
    display: null,
    snapshot: undefined,
    path: child.path,
  });
});
