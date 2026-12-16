import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { GitFork, GitBranch } from "lucide-react";
import { Workspace } from "./features/Workspace";
import { Log } from "./features/log/Log";
import { WindowControls } from "./WindowControls";
import { repositories, errorText, type Project } from "./ipc/repository";
import { restoreState, type Floating, type Tab } from "./tabs";

export function TabPanel({
  tab,
  project,
  update,
  paused,
  open,
  warning,
  clearWarning,
}: {
  tab: Tab;
  project: Project;
  update: (project: Project) => void;
  paused: boolean;
  open: (tab: Tab) => void;
  warning: string;
  clearWarning: () => void;
}) {
  function openHistory(repoId?: string, path?: string, oid?: string) {
    const name = project.roots[0].path.split("/").pop();
    open({
      id: crypto.randomUUID(),
      kind: path ? "file" : "log",
      title: path ? path.split("/").pop()! : "Git Log · " + name,
      projectId: project.repoId,
      repoId,
      path,
      oid,
    });
  }
  return tab.kind === "project" ? (
    <div className="changes-panel">
      <Workspace
        project={project}
        tabId={tab.id}
        update={update}
        openHistory={openHistory}
        openCommit={(repoId, oid) => openHistory(repoId, undefined, oid)}
        paused={paused}
        warning={warning}
        clearWarning={clearWarning}
      />
    </div>
  ) : (
    <Log
      roots={project.roots}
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
  const [tab, setTab] = useState<Tab>();
  const [project, setProject] = useState<Project>();
  const [error, setError] = useState("");
  useEffect(() => {
    void invoke<Floating>("window_tab")
      .then(async (entry) => {
        restoreState(entry);
        setTab(entry.tab);
        const project = await repositories.snapshot(entry.tab.projectId);
        setProject(project);
      })
      .catch((e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    if (!tab) return;
    const subscription = listen<string>("branches-changed", ({ payload }) => {
      if (payload === tab.projectId)
        void repositories
          .snapshot(payload)
          .then(setProject)
          .catch((e) => setError(errorText(e)));
    });
    return () => {
      void subscription.then((dispose) => dispose());
    };
  }, [tab]);
  return (
    <div className="floating-shell">
      <header data-tauri-drag-region className="live-header">
        <div className="brand">
          <GitFork size={21} />
          Versit
        </div>
        <strong data-tauri-drag-region>{tab?.title}</strong>
        {project && (
          <div className="branch">
            <GitBranch size={16} />
            <span>{project.roots[0].branch}</span>
          </div>
        )}
        <WindowControls detached />
      </header>
      {tab && project ? (
        <TabPanel
          tab={tab}
          project={project}
          update={setProject}
          paused={false}
          warning={error}
          clearWarning={() => setError("")}
          open={(tab) =>
            void invoke("open_main_tab", { tab }).catch((e) =>
              setError(errorText(e)),
            )
          }
        />
      ) : (
        <p>{error || "Открытие вкладки…"}</p>
      )}
      <footer>
        <span className="root-path">{project?.roots[0].path}</span>
        <span>Локальный Git</span>
      </footer>
    </div>
  );
}
