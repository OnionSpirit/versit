import type { Project, RepositoryMetadata, Snapshot } from "./ipc/repository";
import type { Tab } from "./tabs";

// A window is a presentation of a tracked checkout, never a tracking source.
// Known or temporarily unavailable repositories may have no live Git snapshot.
export type RepositoryView = RepositoryMetadata & {
  snapshot?: Snapshot;
  display: "attached" | "detached" | null;
};

export function repositoryViews(project: Project, detached: readonly string[]) {
  const snapshots = new Map(project.roots.map((root) => [root.repoId, root]));
  const windows = new Set(detached);
  const metadata =
    project.repositories ??
    project.roots.map(({ repoId, path }) => ({
      repoId,
      path,
      isRoot: repoId === project.repoId,
      tracked: true,
      available: true,
    }));
  return new Map(
    metadata.map((entry) => {
      const snapshot = entry.tracked ? snapshots.get(entry.repoId) : undefined;
      const view: RepositoryView = {
        ...entry,
        snapshot,
        display: !snapshot
          ? null
          : windows.has("repo-" + entry.repoId)
            ? "detached"
            : "attached",
      };
      return [entry.repoId, view];
    }),
  );
}

export function repositoryName(path: string) {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

export function repositoryTab(project: Project, root: Snapshot): Tab {
  const title = repositoryName(root.path);
  return {
    id: "repo-" + root.repoId,
    kind: "log",
    title,
    projectId: project.repoId,
    repoId: root.repoId,
  };
}

export function isRepositoryTab(tab: Tab): tab is Tab & { repoId: string } {
  return (
    tab.kind === "log" &&
    !!tab.repoId &&
    !tab.path &&
    !tab.oid &&
    tab.id === "repo-" + tab.repoId
  );
}
