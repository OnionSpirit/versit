import type { Project } from "./ipc/repository";
import type { Tab } from "./tabs";
import { repositoryTab, isRepositoryTab } from "./repositoryView";

type Layout = { tabs: Tab[]; detached: string[] };
const key = (project: Project) => "versit.workspace.v1." + project.repoId;
function validId(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9-]{1,96}$/.test(id);
}
export function readWorkspaceLayout(project: Project): Layout {
  const defaults = project.roots.map((root) => repositoryTab(project, root));
  try {
    const stored = JSON.parse(
      localStorage.getItem(key(project)) ?? "null",
    ) as Partial<Layout> | null;
    if (!Array.isArray(stored?.tabs) || !Array.isArray(stored.detached))
      return { tabs: defaults, detached: [] };
    const tracked = new Set(project.roots.map((root) => root.repoId));
    const tabs: Tab[] = [];
    for (const tab of stored.tabs.slice(0, 500)) {
      if (
        !tab ||
        !validId(tab.id) ||
        tab.projectId !== project.repoId ||
        tab.id.startsWith("project-") ||
        (tab.id.startsWith("repo-") && !isRepositoryTab(tab)) ||
        !tab.repoId ||
        !tracked.has(tab.repoId) ||
        tabs.some((item) => item.id === tab.id)
      )
        continue;
      if (isRepositoryTab(tab)) {
        const root = defaults.find((item) => item.repoId === tab.repoId);
        if (root && !tabs.some((item) => item.id === root.id)) tabs.push(root);
      } else if (
        (tab.kind === "file" ||
          (tab.kind === "log" && (tab.path || tab.oid))) &&
        typeof tab.title === "string" &&
        tab.title.length <= 1024 &&
        (tab.path === undefined ||
          (typeof tab.path === "string" && tab.path.length <= 4096)) &&
        (tab.oid === undefined ||
          (typeof tab.oid === "string" && /^[a-f0-9]{40,64}$/i.test(tab.oid)))
      ) {
        tabs.push({
          id: tab.id,
          kind: tab.kind,
          projectId: project.repoId,
          repoId: tab.repoId,
          title: tab.title,
          path: tab.path,
          oid: tab.oid,
        });
      }
    }
    return {
      tabs: [
        ...defaults.filter((tab) => !tabs.some((item) => item.id === tab.id)),
        ...tabs,
      ],
      detached: [...new Set(stored.detached)].filter((id) =>
        tabs.some((item) => item.id === id),
      ),
    };
  } catch {
    return { tabs: defaults, detached: [] };
  }
}
export function saveWorkspaceLayout(
  project: Project,
  tabs: Tab[],
  detached: string[],
) {
  const projectTabs = tabs.filter(
    (tab) => tab.projectId === project.repoId && tab.kind !== "project",
  );
  try {
    localStorage.setItem(
      key(project),
      JSON.stringify({
        tabs: projectTabs,
        detached: detached.filter((id) =>
          projectTabs.some((tab) => tab.id === id),
        ),
      }),
    );
  } catch {
    // The current workspace remains usable when persistence is unavailable.
  }
}
