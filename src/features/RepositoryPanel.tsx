import { ActionRail } from "../shared/ActionRail";
import { ErrorNotice, OperationNotice } from "../shared/ErrorNotice";
import { operationButtons } from "./sync/buttons";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Archive, GitCommitHorizontal, GitMerge, History } from "lucide-react";
import { editor, type EditorFile } from "../ipc/editor";
import {
  errorText,
  repositories,
  type Project,
  type Snapshot,
} from "../ipc/repository";
import { Log } from "./log/Log";
import { Merge } from "./merge/Merge";
import { Stash } from "./stash/Stash";
import { BranchMenu } from "./log/BranchMenu";
import { Workspace } from "./Workspace";
import { OverlayTile } from "../shared/OverlayTile";
import { useTiles } from "../shared/useTiles";
import {
  dismissOperation,
  operationLabels,
  quickOperation,
  useOperation,
} from "./sync/operations";
import { Sync, type SyncMode } from "./sync/Sync";
import "./repository-panel.css";
import { Tooltip } from "../shared/Tooltip";

const Editor = lazy(() =>
  import("./editor/Editor").then((module) => ({ default: module.Editor })),
);
type Tool = Exclude<SyncMode, "remotes"> | "commit";
type Area = "log" | "stash" | "merge" | "remotes";
type Props = {
  root: Snapshot;
  project: Project;
  tabId: string;
  update: (project: Project) => void;
  openHistory: (repoId: string, path?: string, oid?: string) => void;
  paused: boolean;
  inactive?: boolean;
  retain?: (tabId: string, keep: boolean) => void;
};

export function RepositoryPanel({
  root,
  project,
  tabId,
  update,
  openHistory,
  paused,
  inactive = false,
  retain,
}: Props) {
  const operation = useOperation(root.repoId);
  const localProject = { ...project, roots: [root], repositories: undefined };
  const commitId = tabId + "-commit";
  const tiles = useTiles<Tool>();
  const tool = inactive ? null : tiles.active;
  const keep = tiles.mounted.length > 0;
  useEffect(() => {
    if (!keep || !retain) return;
    retain(tabId, true);
    return () => retain(tabId, false);
  }, [keep, retain, tabId]);
  const current = useRef(!inactive);
  current.current = !inactive;
  function navigate(id = root.repoId, path?: string, oid?: string) {
    tiles.minimize();
    requestAnimationFrame(() => openHistory(id, path, oid));
  }
  const [area, setArea] = useState<Area>("log");
  const [areaBusy, setAreaBusy] = useState(false);

  const [working, setWorking] = useState<EditorFile | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const alive = useRef(true);
  const session = useRef<{ root: Snapshot; file: EditorFile } | null>(null);
  const inFlight = useRef(false);
  const blocked =
    inactive || paused || opening || !!working || !!tool || areaBusy;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const active = session.current;
      if (active) void editor.close(active.root, active.file).catch(() => {});
    };
  }, []);

  async function refresh() {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const next = await repositories.refresh(project.repoId);
      update(next);
      if (alive.current) {
        setRevision((value) => value + 1);
        setError("");
      }
    } finally {
      inFlight.current = false;
      if (alive.current) setRefreshing(false);
    }
  }
  function refreshSafely() {
    void refresh().catch((failure) => {
      if (alive.current) setError(errorText(failure));
    });
  }
  useEffect(() => {
    if (blocked) return;
    function keyboard(event: KeyboardEvent) {
      if (event.key === "F5") {
        event.preventDefault();
        refreshSafely();
      }
    }
    function focus() {
      refreshSafely();
    }
    window.addEventListener("keydown", keyboard);
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("keydown", keyboard);
      window.removeEventListener("focus", focus);
    };
  }, [blocked, project.repoId]);

  async function edit(fileId: string | null) {
    if (opening || session.current) return;
    setOpening(true);
    setError("");
    try {
      const file = await editor.open(root, fileId);
      if (!file) return;
      if (!alive.current) {
        await editor.close(root, file);
        return;
      }
      session.current = { root, file };
      setWorking(file);
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    } finally {
      if (alive.current) setOpening(false);
    }
  }
  async function finishEdit() {
    const active = session.current;
    if (!active) return;
    session.current = null;
    setWorking(null);
    setOpening(true);
    try {
      await editor.close(active.root, active.file);
      await refresh();
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    } finally {
      if (alive.current) setOpening(false);
    }
  }
  async function showTool(action: Tool | Area, source?: HTMLElement) {
    if (blocked || inFlight.current) return;
    try {
      await refresh();
      if (alive.current && current.current) {
        if (action !== "commit" && action !== "pull" && action !== "push") {
          setArea(action);
          return;
        }
        tiles.open(action, source);
      }
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    }
  }
  const actions = [
    { tool: "stash" as const, label: "Stash", Icon: Archive },
    { tool: "merge" as const, label: "Merge and conflicts", Icon: GitMerge },
  ];
  return (
    <section
      hidden={inactive}
      className="repository-panel"
      aria-label={"Repository " + root.path}
    >
      {!inactive && (
        <>
          <nav className="repository-rail" aria-label="Repository tools">
            <ActionRail
              className="repository-rail-group side-operations"
              group
              label="Side Operations"
            >
              <BranchMenu
                compact
                project={localProject}
                update={update}
                disabled={blocked || refreshing || !!operation?.running}
              />
              {operationButtons.map(([kind, Icon]) => (
                <Tooltip key={kind} label={operationLabels[kind]}>
                  <button
                    className={"open-" + kind}
                    data-operation-kind={kind}
                    aria-label={operationLabels[kind]}
                    aria-busy={!!operation?.running && operation.kind === kind}
                    disabled={blocked || refreshing || !!operation?.running}
                    onClick={(event) =>
                      kind === "fetch" || kind === "update"
                        ? void quickOperation(root, kind, refresh)
                        : void showTool(kind, event.currentTarget)
                    }
                  >
                    <Icon size={19} />
                  </button>
                </Tooltip>
              ))}
            </ActionRail>
            <ActionRail
              className="repository-rail-group side-navigation"
              group
              label="Side Navigation"
            >
              <Tooltip label="Git Log">
                <button
                  aria-label="Git Log"
                  aria-pressed={area === "log"}
                  disabled={blocked || refreshing}
                  onClick={() => void showTool("log")}
                >
                  <History size={19} />
                </button>
              </Tooltip>
              {actions.map(({ tool: action, label, Icon }) => (
                <Tooltip key={action} label={label}>
                  <button
                    className={"open-" + action}
                    data-operation={
                      action === "merge" ? root.operation?.kind : undefined
                    }
                    aria-label={label}
                    aria-pressed={area === action}
                    disabled={blocked || refreshing}
                    onClick={() => void showTool(action)}
                  >
                    <Icon size={19} />
                  </button>
                </Tooltip>
              ))}
            </ActionRail>
          </nav>
          <div className="repository-content">
            {operation?.error &&
              !operation.batch &&
              operation.kind !== area &&
              operation.kind !== tool && (
                <ErrorNotice
                  key={operation.id}
                  message={operation.error}
                  onDismiss={() => dismissOperation(root.repoId)}
                />
              )}
            {operation &&
              !operation.batch &&
              (operation.running || operation.message) &&
              operation.kind !== tool &&
              (operation.running ||
                operation.kind !== area ||
                area === "merge") && (
                <OperationNotice
                  key={operation.id}
                  pending={operation.running}
                  message={
                    operation.running
                      ? operationLabels[operation.kind] +
                        (operation.kind === "stash" ||
                        operation.kind === "merge"
                          ? "…"
                          : "… " + operation.progress + "%")
                      : operation.message
                  }
                  onDismiss={() => dismissOperation(root.repoId)}
                />
              )}
            {error && (
              <ErrorNotice message={error} onDismiss={() => setError("")} />
            )}
            {area === "remotes" ? (
              <Sync
                mode="remotes"
                root={root}
                projectId={project.repoId}
                visible
                refresh={refresh}
              />
            ) : area === "stash" ? (
              <Stash
                projectId={project.repoId}
                root={root}
                refresh={refresh}
                onBusy={setAreaBusy}
              />
            ) : area === "merge" ? (
              <Merge
                root={root}
                refresh={refresh}
                onBusy={setAreaBusy}
                resolve={(file) => void edit(file.id)}
              />
            ) : (
              <Log
                roots={[root]}
                projectId={project.repoId}
                tabId={tabId}
                withRepositoryRail
                initialRepo={root.repoId}
                branchRevision={(project.branchRevision ?? 0) + revision}
                onBranchesChanged={refresh}
                openHistory={openHistory}
              />
            )}
          </div>
        </>
      )}
      {(["push", "pull"] as const).map(
        (mode) =>
          tiles.mounted.includes(mode) && (
            <Sync
              key={mode}
              root={root}
              projectId={project.repoId}
              mode={mode}
              visible={tool === mode}
              minimize={tiles.minimize}
              close={() => tiles.close(mode)}
              manageRemotes={() => {
                tiles.close(mode);
                setArea("remotes");
              }}
              refresh={refresh}
            />
          ),
      )}
      {tiles.mounted.includes("commit") && (
        <OverlayTile
          className="local-commit-tile"
          title="Commit"
          heading={{
            icon: GitCommitHorizontal,
            label: "Commit Changes",
            path: root.path,
          }}
          visible={tool === "commit"}
          minimize={tiles.minimize}
          close={() => tiles.close("commit")}
        >
          <div className="changes-panel">
            <Workspace
              local
              refreshLocal={refresh}
              project={localProject}
              tabId={commitId}
              update={update}
              openHistory={navigate}
              openCommit={(id, oid) => navigate(id, undefined, oid)}
              paused={tool !== "commit" || !!operation?.running}
            />
          </div>
        </OverlayTile>
      )}
      {working && (
        <Suspense fallback={<p role="status">Opening editor…</p>}>
          <Editor
            root={root}
            file={working}
            close={() => void finishEdit()}
            saved={refreshSafely}
          />
        </Suspense>
      )}
    </section>
  );
}
