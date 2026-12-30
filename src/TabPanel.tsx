import { ErrorNotice } from "./shared/ErrorNotice";
import { AppBrand } from "./shared/AppBrand";
import { deferred, Pending, observe, viewState } from "@ui/bindings";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { Eye } from "@ui/icons";
import { BranchMenu } from "./features/log/BranchMenu";
import { RepositoryPanel } from "./features/RepositoryPanel";
import { PatchWorkspace } from "./features/patches/PatchWorkspace";
import { GlobalStash } from "./features/stash/Stash";
import { GlobalLog, type BranchTarget } from "./features/log/GlobalLog";
import { Workspace } from "./features/Workspace";
import { Log } from "./features/log/Log";
import { WindowControls } from "./WindowControls";
import { Tooltip } from "./shared/Tooltip";
import { DiffWindow, type WorkingDiff } from "./features/changes/DiffWindow";
import type { EditorSession } from "./ipc/editor";
import type { Commit } from "./ipc/history";
import type { ChangeFile } from "./features/changes/model";
import { repositories, errorText, type Project } from "./ipc/repository";
import { restoreState, type Floating, type Tab } from "./tabs";

// Conflict resolution and CodeMirror are needed only when those windows open.
const ConflictWindow = deferred(() =>
  import("./features/conflicts/ConflictWindow").then((m) => ({
    default: m.ConflictWindow,
  })),
);

import { repositoryTab, isRepositoryTab } from "./repositoryView";

export function TabPanel({
  inactive,
  retain,
  area = "changes",
  branchTarget,
  branchesRequest,
  tab,
  project,
  update,
  paused,
  open,
}: {
  branchesRequest?: number;
  branchTarget?: BranchTarget & { id: string };
  inactive?: boolean;
  retain?: (tabId: string, keep: boolean) => void;
  area?: "changes" | "stash" | "log" | "sync" | "patch";
  tab: Tab;
  project: Project;
  update: (project: Project) => void;
  paused: boolean;
  open: (tab: Tab) => void;
}) {
  function openHistory(repoId?: string, path?: string, oid?: string) {
    const target = repoId ?? project.roots[0].repoId;
    if (!path && !oid) {
      const snapshot = project.roots.find((root) => root.repoId === target);
      if (snapshot) open(repositoryTab(project, snapshot));
      return;
    }
    const name = project.roots
      .find((root) => root.repoId === target)
      ?.path.split("/")
      .pop();
    open({
      id: crypto.randomUUID(),
      kind: path ? "file" : "log",
      title: path ? path.split("/").pop()! : "Git Log · " + name,
      projectId: project.repoId,
      repoId: target,
      path,
      oid,
    });
  }
  const root = project.roots.find((item) => item.repoId === tab.repoId);
  if (tab.repoId && !root)
    return <ErrorNotice message="This working copy is no longer available." />;
  if (tab.kind === "project" && area === "sync") return null;
  if (tab.kind === "project" && area === "patch")
    return (
      <PatchWorkspace
        project={project}
        refresh={async () => update(await repositories.refresh(project.repoId))}
      />
    );
  if (tab.kind === "project" && area === "stash")
    return (
      <GlobalStash
        projectId={project.repoId}
        roots={project.roots}
        refresh={async () => update(await repositories.refresh(project.repoId))}
      />
    );
  if (tab.kind === "project" && area === "log")
    return (
      <GlobalLog
        key={branchTarget?.id}
        target={branchTarget}
        refresh={async () => update(await repositories.refresh(project.repoId))}
        project={project}
        openHistory={openHistory}
      />
    );
  return tab.kind === "project" ? (
    <div className="changes-panel">
      <Workspace
        project={project}
        tabId={tab.id}
        update={update}
        openHistory={openHistory}
        openCommit={(repoId, oid) => openHistory(repoId, undefined, oid)}
        paused={paused}
      />
    </div>
  ) : tab.kind === "log" && !tab.path && !tab.oid && root ? (
    <RepositoryPanel
      branchesRequest={branchesRequest}
      inactive={inactive}
      retain={retain}
      root={root}
      project={project}
      tabId={tab.id}
      update={update}
      paused={paused}
      openHistory={openHistory}
    />
  ) : (
    <Log
      roots={root ? [root] : project.roots}
      projectId={project.repoId}
      branchRevision={project.branchRevision}
      onBranchesChanged={async () =>
        update(await repositories.refresh(tab.projectId))
      }
      initialPath={tab.path ?? undefined}
      initialOid={tab.oid}
      initialRepo={tab.repoId ?? undefined}
      openHistory={openHistory}
      tabId={tab.id}
    />
  );
}

export function DetachedWindow() {
  const [tab, setTab] = viewState<Tab>();
  const [branchesRequest, requestBranches] = viewState(0);
  const [project, setProject] = viewState<Project>();
  function updateProject(next: Project) {
    setProject((previous) =>
      (previous?.branchRevision ?? 0) > (next.branchRevision ?? 0)
        ? previous
        : next,
    );
  }
  const [error, setError] = viewState("");
  const [stopping, setStopping] = viewState(false);
  const [conflictFileId, setConflictFileId] = viewState<string>();
  const [diff, setDiff] = viewState<{
    files: ChangeFile[];
    working?: WorkingDiff;
    editor?: EditorSession;
    active?: string;
    display?: { full: boolean; split: boolean };
  }>();
  const root = project?.roots.find((item) => item.repoId === tab?.repoId);
  const detachedProject =
    root && project
      ? { ...project, roots: [root], repositories: undefined }
      : undefined;
  async function stopTracking() {
    if (!project || !root || project.branchRevision === undefined || stopping)
      return;
    setStopping(true);
    try {
      updateProject(
        await repositories.setTracking(
          project.repoId,
          [root.repoId],
          false,
          project.branchRevision,
        ),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStopping(false);
    }
  }
  observe(() => {
    void invoke<Floating>("window_tab")
      .then(async (entry) => {
        if (entry.tab.kind === "conflict") {
          setConflictFileId(entry.state.conflictFileId as string | undefined);
          setTab(entry.tab);
          return;
        }
        if (entry.tab.kind !== "diff") restoreState(entry);
        setTab(entry.tab);
        if (entry.tab.kind === "diff") {
          const display = entry.state.diffDisplay as
            { full?: unknown; split?: unknown } | undefined;
          const commits = entry.state.diffCommits as
            Record<string, Commit> | undefined;
          setDiff({
            editor: entry.state.detachedEditor as EditorSession | undefined,
            working: entry.state.working as WorkingDiff | undefined,
            display:
              display &&
              typeof display.full === "boolean" &&
              typeof display.split === "boolean"
                ? { full: display.full, split: display.split }
                : undefined,
            files: Array.isArray(entry.state.diffFiles)
              ? (entry.state.diffFiles as ChangeFile[]).map((item) => ({
                  ...item,
                  commit: commits?.[JSON.stringify([item.repoId, item.oid])],
                }))
              : [],
            active:
              typeof entry.state.diffActive === "string"
                ? entry.state.diffActive
                : undefined,
          });
          return;
        }
        const project = await repositories.snapshot(entry.tab.projectId);
        updateProject(project);
      })
      .catch((e) => setError(errorText(e)));
  }, []);
  observe(() => {
    if (!tab || tab.kind === "diff" || tab.kind === "conflict") return;
    const subscription = listen<string>("branches-changed", ({ payload }) => {
      if (payload === tab.projectId)
        void repositories
          .snapshot(payload)
          .then(updateProject)
          .catch((e) => setError(errorText(e)));
    });
    return () => {
      void subscription.then((dispose) => dispose());
    };
  }, [tab]);
  observe(() => {
    if (!tab || !isRepositoryTab(tab)) return;
    const subscription = listen("open-branches", () =>
      requestBranches((n) => n + 1),
    );
    return () => {
      void subscription.then((dispose) => dispose());
    };
  }, [tab]);
  if (tab?.kind === "conflict" && tab.repoId)
    return (
      <Pending fallback={null}>
        <ConflictWindow
          projectId={tab.projectId}
          repoId={tab.repoId}
          fileId={conflictFileId}
        />
      </Pending>
    );
  if (tab?.kind === "diff" && diff)
    return (
      <DiffWindow
        projectId={tab.projectId}
        files={diff.files}
        working={diff.working}
        detachedEditor={diff.editor}
        initial={diff.active}
        display={diff.display}
      />
    );
  return (
    <div className="floating-shell">
      <header data-tauri-drag-region className="live-header">
        <AppBrand />
        <strong data-tauri-drag-region>{tab?.title}</strong>
        {root &&
          project?.repositories?.some(
            (item) =>
              item.repoId === root.repoId && !item.isRoot && item.tracked,
          ) &&
          tab &&
          isRepositoryTab(tab) && (
            <Tooltip label="Stop Tracking">
              <button
                className="stop-tracking-detached"
                aria-label="Stop Tracking"
                onClick={() => void stopTracking()}
                disabled={stopping}
              >
                <Eye size={17} />
              </button>
            </Tooltip>
          )}
        {detachedProject && (
          <BranchMenu
            key={root?.repoId}
            project={detachedProject}
            update={updateProject}
            onGoToRepository={
              tab && isRepositoryTab(tab)
                ? undefined
                : () => {
                    if (!root) return;
                    void invoke("open_main_tab", {
                      tab: repositoryTab(detachedProject, root),
                    }).catch((e) => setError(errorText(e)));
                  }
            }
            disabled={stopping}
          />
        )}
        <WindowControls detached />
      </header>
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      <div className="window-workspace tab-body">
        {tab && project ? (
          <TabPanel
            branchesRequest={branchesRequest}
            tab={tab}
            project={project}
            update={updateProject}
            paused={stopping}
            open={(tab) =>
              void invoke("open_main_tab", { tab }).catch((e) =>
                setError(errorText(e)),
              )
            }
          />
        ) : (
          !error && <p>Opening tab…</p>
        )}
      </div>
    </div>
  );
}
