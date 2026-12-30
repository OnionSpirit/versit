import { ActionRail } from "../shared/ActionRail";
import { ErrorNotice, OperationNotice } from "../shared/ErrorNotice";
import { operationButtons } from "./sync/buttons";
import { useEffect, useRef, useState } from "react";
import { Archive, GitCommitHorizontal, History } from "lucide-react";

import {
  errorText,
  repositories,
  type Project,
  type Snapshot,
} from "../ipc/repository";
import { Log } from "./log/Log";
import { Integration, integrationKinds } from "./replay/Integration";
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

const afterCommit =
  operationButtons.findIndex(([kind]) => kind === "commit") + 1;
const sideOperations = [
  ...operationButtons.slice(0, afterCommit),
  ...integrationKinds,
  ...operationButtons.slice(afterCommit),
];

type Tool = Exclude<SyncMode, "remotes"> | "commit";
type Area = "log" | "stash" | "merge" | "rebase" | "remotes";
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

  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const alive = useRef(true);

  const inFlight = useRef(false);
  const blocked = inactive || paused || !!tool || areaBusy;

  useEffect(() => {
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
                      aria-pressed={integration ? area === kind : undefined}
                      aria-label={label}
                      aria-busy={
                        !!operation?.running && operation.kind === kind
                      }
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
                );
              })}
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
              !(area === "merge" || area === "rebase") &&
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
                        ["merge", "rebase", "cherryPick"].includes(
                          operation.kind,
                        )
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
            ) : area === "merge" || area === "rebase" ? (
              <Integration
                kind={area}
                root={root}
                refresh={refresh}
                onBusy={setAreaBusy}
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
    </section>
  );
}
