import { ActionRail } from "../shared/ActionRail";
import { ErrorNotice, OperationNotice } from "../shared/ErrorNotice";
import { operationButtons } from "./sync/buttons";
import { observe, afterLayout, viewRef, viewState } from "@ui/bindings";
import { Archive, GitBranch, GitCommitHorizontal } from "@ui/icons";

import {
  errorText,
  repositories,
  type Project,
  type Snapshot,
} from "../ipc/repository";
import { Log } from "./log/Log";
import { Integration, integrationKinds } from "./replay/Integration";
import { Stash } from "./stash/Stash";
import { Workspace } from "./Workspace";
import { OperationPanel } from "../shared/OperationPanel";
import {
  dismissOperation,
  operationLabels,
  quickOperation,
  useOperation,
} from "./sync/operations";
import { Sync, type SyncMode } from "./sync/Sync";
import "./repository-panel.css";
import { Tooltip } from "../shared/Tooltip";

const afterCommit =
  operationButtons.findIndex(([kind]) => kind === "commit") + 1;
const sideOperations = [
  ...operationButtons.slice(0, afterCommit),
  ...integrationKinds,
  ...operationButtons.slice(afterCommit),
];

type Tool = Exclude<SyncMode, "remotes"> | "commit";
type Area = "log" | "stash" | "merge" | "rebase" | "remotes" | Tool;
type Props = {
  root: Snapshot;
  project: Project;
  tabId: string;
  update: (project: Project) => void;
  openHistory: (repoId: string, path?: string, oid?: string) => void;
  paused: boolean;
  inactive?: boolean;
  branchesRequest?: number;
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
  branchesRequest,
  retain,
}: Props) {
  const operation = useOperation(root.repoId);
  const localProject = { ...project, roots: [root], repositories: undefined };
  const commitId = tabId + "-commit";
  const [mounted, setMounted] = viewState<Tool[]>([]);
  const [area, setArea] = viewState<Area>("log");
  const keep = mounted.length > 0 || area !== "log";
  observe(() => {
    if (!keep || !retain) return;
    retain(tabId, true);
    return () => retain(tabId, false);
  }, [keep, retain, tabId]);
  const current = viewRef(!inactive);
  current.current = !inactive;
  function navigate(id = root.repoId, path?: string, oid?: string) {
    setArea("log");
    requestAnimationFrame(() => openHistory(id, path, oid));
  }
  const [toolBusy, setAreaBusy] = viewState(false);
  const [commitBusy, setCommitBusy] = viewState(false);
  const [pushBusy, setPushBusy] = viewState(false);
  const [pullBusy, setPullBusy] = viewState(false);
  const areaBusy =
    area === "commit"
      ? commitBusy
      : area === "push"
        ? pushBusy
        : area === "pull"
          ? pullBusy
          : toolBusy;
  const [error, setError] = viewState("");
  const [refreshing, setRefreshing] = viewState(false);
  // The explicit Branches action from Changes targets the log. A normal
  // tab activation (including the Repos arrow) preserves the active tool.
  const handledRequest = viewRef<number | undefined>(undefined);
  afterLayout(() => {
    if (
      !branchesRequest ||
      handledRequest.current === branchesRequest ||
      areaBusy ||
      refreshing ||
      inactive
    )
      return;
    handledRequest.current = branchesRequest;
    setArea("log");
  }, [branchesRequest, areaBusy, refreshing, inactive]);

  const [revision, setRevision] = viewState(0);
  const alive = viewRef(true);

  const inFlight = viewRef(false);
  const blocked = inactive || paused || areaBusy;

  observe(() => {
    alive.current = true;
    return () => {
      alive.current = false;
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
  observe(() => {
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

  async function showTool(action: Area) {
    if (blocked || inFlight.current) return;
    try {
      await refresh();
      if (alive.current && current.current) {
        if (action === "commit" || action === "pull" || action === "push")
          setMounted((previous) =>
            previous.includes(action) ? previous : [...previous, action],
          );
        setArea(action);
      }
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    }
  }
  return (
    <section
      hidden={inactive}
      className="repository-panel"
      aria-label={"Repository " + root.path}
    >
      <>
        <nav className="repository-rail" aria-label="Repository tools">
          <ActionRail
            className="repository-rail-group side-operations"
            group
            label="Repository actions"
          >
            <Tooltip label="Branches">
              <button
                className="open-branch"
                data-operation-kind="branches"
                aria-label="Branches"
                aria-pressed={area === "log"}
                disabled={blocked || refreshing || !!operation?.running}
                onClick={() => void showTool("log")}
              >
                <GitBranch size={19} />
              </button>
            </Tooltip>
            {sideOperations.map(([kind, Icon]) => {
              const integration = kind === "merge" || kind === "rebase";
              const label =
                kind === "merge"
                  ? "Merge and conflicts"
                  : operationLabels[kind];
              return (
                <Tooltip key={kind} label={label}>
                  <button
                    className={"open-" + kind}
                    data-operation-kind={kind}
                    data-operation={
                      integration ? root.operation?.kind : undefined
                    }
                    aria-pressed={
                      kind === "fetch" || kind === "update"
                        ? undefined
                        : area === kind
                    }
                    aria-label={label}
                    aria-busy={!!operation?.running && operation.kind === kind}
                    disabled={blocked || refreshing || !!operation?.running}
                    onClick={() =>
                      kind === "fetch" || kind === "update"
                        ? void quickOperation(root, kind, refresh)
                        : void showTool(kind)
                    }
                  >
                    <Icon size={19} />
                  </button>
                </Tooltip>
              );
            })}
            <Tooltip label="Stash">
              <button
                className="open-stash"
                aria-label="Stash"
                aria-pressed={area === "stash"}
                disabled={blocked || refreshing}
                onClick={() => void showTool("stash")}
              >
                <Archive size={19} />
              </button>
            </Tooltip>
          </ActionRail>
        </nav>
        <div className="repository-content">
          {operation?.error &&
            !operation.batch &&
            operation.kind !== area &&
            !(area === "merge" || area === "rebase") && (
              <ErrorNotice
                key={operation.id}
                message={operation.error}
                onDismiss={() => dismissOperation(root.repoId)}
              />
            )}
          {operation &&
            !operation.batch &&
            (operation.running || operation.message) &&
            area !== "rebase" &&
            area !== "merge" &&
            (operation.running || operation.kind !== area) && (
              <OperationNotice
                key={operation.id}
                pending={operation.running}
                message={
                  operation.running
                    ? operationLabels[operation.kind] +
                      (operation.kind === "stash" ||
                      [
                        "merge",
                        "rebase",
                        "cherryPick",
                        "drop",
                        "revert",
                      ].includes(operation.kind)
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
          {!inactive &&
            (area === "remotes" ? (
              <Sync
                mode="remotes"
                root={root}
                projectId={project.repoId}
                visible
                refresh={refresh}
              />
            ) : area === "stash" ? (
              <Stash
                tabId={tabId}
                projectId={project.repoId}
                root={root}
                refresh={refresh}
                onBusy={setAreaBusy}
              />
            ) : area === "merge" || area === "rebase" ? (
              <Integration
                kind={area}
                root={root}
                refresh={refresh}
                onBusy={setAreaBusy}
              />
            ) : area === "log" ? (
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
            ) : null)}
          {(["push", "pull"] as const).map(
            (mode) =>
              mounted.includes(mode) && (
                <Sync
                  key={mode}
                  root={root}
                  projectId={project.repoId}
                  mode={mode}
                  visible={!inactive && area === mode}
                  minimize={() => setArea("log")}
                  close={() => setArea("log")}
                  manageRemotes={() => {
                    setArea("remotes");
                  }}
                  refresh={refresh}
                  inline
                  onBusy={mode === "push" ? setPushBusy : setPullBusy}
                />
              ),
          )}
          {mounted.includes("commit") && (
            <OperationPanel
              className="local-commit-panel"
              title="Commit"
              heading={{
                icon: GitCommitHorizontal,
                label: "Commit Changes",
                path: root.path,
              }}
              visible={!inactive && area === "commit"}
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
                  paused={
                    inactive ||
                    area !== "commit" ||
                    paused ||
                    !!operation?.running
                  }
                  onBusy={setCommitBusy}
                />
              </div>
            </OperationPanel>
          )}
        </div>
      </>
    </section>
  );
}
