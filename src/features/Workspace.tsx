import { openConflictWindow } from "../ipc/windows";
import { RepositoryLabel } from "../shared/ScrollingLabel";
import { ActionRail } from "../shared/ActionRail";
import { ErrorNotice } from "../shared/ErrorNotice";
import { repositoryName } from "../repositoryView";
import { IslandResizers } from "../shared/IslandResizers";
import { useDiffDisplay } from "./diffPreferences";
import { FullDiffButton } from "./FullDiffButton";
import { useTabState } from "../tabs";
import { Tooltip } from "../shared/Tooltip";
import { observe, viewRef, viewState, deferred, Pending } from "@ui/bindings";
import {
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  FilePlus2,
  GitBranch,
  FileClock,
  FilePenLine,
  FileSearch,
} from "@ui/icons";
import {
  repositories,
  errorText,
  type Entry,
  type Snapshot,
  type Project,
  type Patch,
  type Layer,
} from "../ipc/repository";
import { Changelists, type Selection } from "./changelists/Changelists";
import { CommitPanel } from "./commit/CommitPanel";
import { openWorkingDiff } from "./changes/DiffWindow";
import { PatchViewer } from "./PatchViewer";

import { editor, type EditorFile } from "../ipc/editor";

const Editor = deferred(() =>
  import("./editor/Editor").then((m) => ({ default: m.Editor })),
);
const conflict = (f: Entry) =>
  f.xy.includes("U") || ["AA", "DD"].includes(f.xy);
export function fileLayers(file: Entry): Layer[] {
  if (file.xy === "??") return ["untracked"];
  if (conflict(file)) return ["unstaged"];
  const options: Layer[] = [];
  if (file.xy[1] !== ".") options.push("unstaged");
  if (file.xy[0] !== ".") options.push("staged");
  return options;
}
export function ChangesPreview({
  projectId,
  onError,
  reading,
  repo,
  file,
  layer,
  selection,
  onHunk,
  disabled,
}: {
  projectId: string;
  onError: (error: string) => void;
  reading: { current: boolean };
  repo: Snapshot;
  file: Entry;
  layer: Layer;
  selection?: Selection;
  onHunk: (value: Selection | undefined) => void;
  disabled: boolean;
}) {
  const { full, setFull } = useDiffDisplay();
  const identity = JSON.stringify([
    full,
    repo.repoId,
    file.id,
    layer,
    repo.head,
    repo.branch,
    file.xy,
  ]);
  const [result, setResult] = viewState<{
    identity: string;
    generation: string;
    data: Patch;
  } | null>(null);
  observe(() => {
    let current = true;
    reading.current = true;
    const timer = setTimeout(() => {
      const request = full
        ? repositories.diff(repo, file.id, layer, true)
        : repositories.diff(repo, file.id, layer);
      void request
        .then((data) => {
          if (current)
            setResult({ identity, generation: repo.generation, data });
        })
        .catch((error) => {
          if (current)
            setResult({
              identity,
              generation: repo.generation,
              data: { patch: "", message: errorText(error) },
            });
        })
        .finally(() => {
          if (current) reading.current = false;
        });
    }, 45);
    return () => {
      current = false;
      reading.current = false;
      clearTimeout(timer);
    };
  }, [repo, file.id, identity, layer, full]);
  const left =
    layer === "staged"
      ? repo.head
        ? "HEAD"
        : "Empty tree"
      : layer === "untracked"
        ? "New file"
        : "Index";
  const right = layer === "staged" ? "Index" : "Working copy";
  const data =
    result?.identity === identity
      ? result.data
      : { patch: "", message: "Loading changes…" };
  const otherLayer =
    selection && selection !== "all" && selection.layer !== layer;
  const staleSelection =
    selection &&
    selection !== "all" &&
    selection.layer === layer &&
    data.fingerprint &&
    selection.patch !== data.fingerprint;
  return (
    <PatchViewer
      fullContext={full}
      extraControls={
        <>
          <FullDiffButton full={full} onChange={setFull} />
          <Tooltip label="Open File Diff">
            <button
              className="open-working-diff"
              aria-label="Open File Diff"
              disabled={
                disabled ||
                !data.fingerprint ||
                !!data.message ||
                result?.generation !== repo.generation
              }
              onClick={() => {
                if (data.fingerprint)
                  void openWorkingDiff(
                    projectId,
                    repo,
                    file,
                    layer,
                    data.fingerprint,
                  ).catch((e) => onError(errorText(e)));
              }}
            >
              <ExternalLink size={16} />
            </button>
          </Tooltip>
        </>
      }
      refreshing={
        result?.identity === identity && result.generation !== repo.generation
      }
      {...data}
      selectionNotice={
        full
          ? "Full file view preserves your selection. Show changed sections to select individual hunks."
          : otherLayer
            ? "Hunks are selected in the other layer. Deselect the file before switching layers."
            : staleSelection
              ? "The diff changed. Select the hunks again before committing."
              : selection === "all" && file.xy === "MM"
                ? "The entire file is selected. Selecting a hunk will limit the commit to selected hunks in this layer."
                : undefined
      }
      hunkSelection={
        !full &&
        data.fingerprint &&
        !data.message &&
        !conflict(file) &&
        [".M", "M.", "MM"].includes(file.xy) &&
        layer !== "untracked"
          ? {
              disabled: disabled || !!otherLayer,
              checked: (i) =>
                selection === "all" ||
                (selection?.layer === layer &&
                  selection.patch === data.fingerprint &&
                  selection.indices.includes(i)),
              toggle: (i, count, checked) => {
                const indices =
                  selection === "all"
                    ? Array.from({ length: count }, (_, j) => j)
                    : selection?.layer === layer &&
                        selection.patch === data.fingerprint
                      ? selection.indices
                      : [];
                const next = checked
                  ? [...new Set([...indices, i])]
                  : indices.filter((j) => j !== i);
                onHunk(
                  next.length
                    ? { layer, indices: next, patch: data.fingerprint! }
                    : undefined,
                );
              },
            }
          : undefined
      }
      path={file.path}
      left={left}
      right={right}
    />
  );
}

type Props = {
  local?: boolean;
  onBusy?: (busy: boolean) => void;
  refreshLocal?: () => Promise<void>;
  project: Project;
  tabId: string;
  openHistory: (repoId?: string, path?: string) => void;
  openCommit?: (repoId: string, oid: string) => void;
  update: (repo: Project) => void;
  paused: boolean;
};
export function Workspace({
  local,
  onBusy,
  refreshLocal,
  project,
  tabId,
  openHistory,
  openCommit,
  update,
  paused,
}: Props) {
  // Local tile fields must never enter the tab cache or detached window IPC.
  const cacheId = local ? null : tabId;
  const [expanded, setExpanded] = useTabState<Record<string, boolean>>(
    cacheId,
    "groups",
    {},
  );
  const [choice, setChoice] = useTabState<{
    root: string;
    id: string;
    layer?: Layer;
  } | null>(cacheId, "file", null);
  const [selections, setSelections] = useTabState<
    Record<string, Record<string, Selection>>
  >(cacheId, "selections", {});
  const [target, setTarget] = useTabState<string>(
    cacheId,
    "commitRoot",
    project.roots[0].repoId,
  );
  const [busy, setBusy] = viewState(false);
  observe(() => {
    onBusy?.(busy);
    return () => onBusy?.(false);
  }, [busy, onBusy]);
  const [working, setWorking] = viewState<{
    root: Snapshot;
    file: EditorFile;
  } | null>(null);
  const [toolError, setToolError] = viewState("");
  const [opening, setOpening] = viewState(false);
  const alive = viewRef(true);
  const session = viewRef<{ root: Snapshot; file: EditorFile } | null>(null);
  observe(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const active = session.current;
      if (active) void editor.close(active.root, active.file).catch(() => {});
    };
  }, []);
  async function edit(root: Snapshot, id: string | null) {
    setOpening(true);
    setToolError("");
    try {
      if (id && root.files.some((f) => f.id === id && conflict(f))) {
        await openConflictWindow(root.repoId, id);
        return;
      }
      const file = await editor.open(root, id);
      if (!file) return;
      if (!alive.current) {
        await editor.close(root, file);
        return;
      }
      session.current = { root, file };
      setWorking(session.current);
    } catch (e) {
      setToolError(errorText(e));
    } finally {
      setOpening(false);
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
    } catch (e) {
      setToolError(errorText(e));
    }
    setOpening(false);
    void refresh();
  }
  const busyRef = viewRef(false);
  const commitRoot =
    project.roots.find((r) => r.repoId === target) ?? project.roots[0];
  const reading = viewRef(false);
  const [failure, setFailure] = viewState("");
  const [loading, setLoading] = viewState(false);
  const inFlight = viewRef(false);
  const { roots } = project;
  observe(() => {
    // Drop vanished paths, especially untracked files that may later be
    // recreated under the same name.
    setSelections((previous) => {
      const next = { ...previous };
      let changed = false;
      for (const root of roots) {
        const selected = previous[root.repoId];
        if (!selected) continue;
        const visible = new Set(root.files.map((f) => f.id));
        const retained = Object.entries(selected).filter(([id]) =>
          visible.has(id),
        );
        if (retained.length !== Object.keys(selected).length) {
          next[root.repoId] = Object.fromEntries(retained);
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [roots, setSelections]);
  const count = roots.reduce((n, r) => n + r.files.length, 0);
  const fallback =
    roots.find((r) => r.files.some((f) => f.xy !== "??")) ?? roots[0];
  const repo =
    roots.find(
      (r) =>
        r.repoId === choice?.root && r.files.some((f) => f.id === choice.id),
    ) ?? fallback;
  const file =
    repo.files.find(
      (f) => choice?.root === repo.repoId && f.id === choice.id,
    ) ?? repo.files.find((f) => f.xy !== "??");
  const options = file ? fileLayers(file) : [];
  const layer =
    choice?.root === repo.repoId &&
    choice?.id === file?.id &&
    choice?.layer &&
    options.includes(choice.layer)
      ? choice.layer
      : options[0];
  observe(() => {
    if (
      choice?.id !== file?.id ||
      choice?.layer !== layer ||
      (file && choice?.root !== repo.repoId)
    )
      setChoice(file ? { root: repo.repoId, id: file.id, layer } : null);
  }, [choice, file, layer, repo.repoId, setChoice]);
  const refresh = async () => {
    if (paused || busyRef.current || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const next = await repositories.refresh(project.repoId);
      update(next);
      setFailure("");
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };
  const pending = commitRoot.operation && commitRoot.operation.kind !== "idle";
  observe(() => {
    if (paused || working || opening) return;
    const timer = setInterval(() => {
      if (!document.hidden && !inFlight.current && !reading.current)
        void refresh();
    }, 5000);
    function keyboard(e: KeyboardEvent) {
      if (e.key === "F5") {
        e.preventDefault();
        void refresh();
      }
    }
    window.addEventListener("focus", refresh);
    window.addEventListener("keydown", keyboard);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("keydown", keyboard);
    };
  }, [project.repoId, paused, working, opening]);
  return (
    <>
      {working && (
        <Pending fallback={<p role="status">Opening editor…</p>}>
          <Editor
            root={working.root}
            file={working.file}
            close={() => void finishEdit()}
            saved={() => void refresh()}
          />
        </Pending>
      )}
      {!local && (
        <ActionRail className="changes-rail" label="Change tools">
          <Tooltip label="Refresh (F5)">
            <button
              aria-label="Refresh"
              disabled={loading || paused || busy}
              onClick={refresh}
            >
              <RefreshCw size={15} />
            </button>
          </Tooltip>
          <Tooltip label="Branches for the selected repository">
            <button
              className="open-log"
              aria-label="Branches"
              data-operation-kind="branches"
              onClick={() => openHistory(commitRoot.repoId)}
            >
              <GitBranch size={17} />
            </button>
          </Tooltip>
          {file && file.xy !== "??" && (
            <Tooltip label="File history">
              <button
                className="file-log"
                aria-label="File history"
                onClick={() =>
                  openHistory(repo.repoId, file.oldPath ?? file.path)
                }
              >
                <FileClock size={16} />
              </button>
            </Tooltip>
          )}
          {file && (
            <Tooltip
              label={
                (conflict(file)
                  ? "Resolve conflicts · "
                  : "Edit working file · ") + file.path
              }
            >
              <button
                className="edit-working"
                disabled={
                  busy ||
                  paused ||
                  opening ||
                  (conflict(file) && repo.operation?.kind === "unsupported")
                }
                aria-label={
                  conflict(file) ? "Resolve conflicts" : "Edit working file"
                }
                onClick={() => void edit(repo, file.id)}
              >
                <FilePenLine size={16} />
              </button>
            </Tooltip>
          )}
          <Tooltip label={"Open file · " + commitRoot.path}>
            <button
              className="choose-working"
              disabled={busy || paused || opening}
              aria-label="Open working copy file"
              onClick={() => void edit(commitRoot, null)}
            >
              <FileSearch size={16} />
            </button>
          </Tooltip>
        </ActionRail>
      )}
      {toolError && (
        <ErrorNotice message={toolError} onDismiss={() => setToolError("")} />
      )}
      {failure && <ErrorNotice message={failure} />}
      <div className="changes-context">
        {file && !conflict(file) && layer !== "untracked" && (
          <div className="layers">
            {options.map((option) => (
              <button
                key={option}
                aria-pressed={option === layer}
                onClick={() =>
                  setChoice({ root: repo.repoId, id: file.id, layer: option })
                }
              >
                {option === "staged" ? "Staged" : "Working copy"}
              </button>
            ))}
          </div>
        )}
      </div>
      <main className="live">
        <IslandResizers />
        <aside>
          <div className="tree">
            {project.warnings.map((w, i) => (
              <p key={i} role="alert">
                {w}
              </p>
            ))}
            {roots.map((root) => (
              <section className="root-group" key={root.repoId}>
                {roots.length > 1 && (
                  <button
                    className="repo-name"
                    data-hint={root.path}
                    aria-pressed={root.repoId === commitRoot.repoId}
                    disabled={busy}
                    onClick={() => setTarget(root.repoId)}
                  >
                    <RepositoryLabel
                      name={repositoryName(root.path)}
                      branch={root.branch}
                      strong
                    />
                    {root.operation && root.operation.kind !== "idle" && (
                      <small>{root.operation.kind}</small>
                    )}
                  </button>
                )}
                <Changelists
                  allowCreate={!!local}
                  root={root}
                  tabId={tabId}
                  selectedId={
                    root.repoId === repo.repoId ? file?.id : undefined
                  }
                  onSelect={(f) => {
                    setChoice({ root: root.repoId, id: f.id });
                    setTarget(root.repoId);
                  }}
                  selections={selections[root.repoId] ?? {}}
                  disabled={paused || busy}
                  onToggle={(ids, checked) => {
                    setTarget(root.repoId);
                    setSelections((previous) => {
                      const next = { ...previous[root.repoId] };
                      for (const id of ids) {
                        if (checked) next[id] = "all";
                        else delete next[id];
                      }
                      return { ...previous, [root.repoId]: next };
                    });
                  }}
                  untrackedOpen={expanded[root.repoId + "-true"] ?? false}
                  onUntrackedOpen={(open) =>
                    setExpanded({ ...expanded, [root.repoId + "-true"]: open })
                  }
                />
              </section>
            ))}
          </div>
          <CommitPanel
            projectId={project.repoId}
            local={local}
            refreshLocal={refreshLocal}
            root={commitRoot}
            tabId={tabId}
            selection={Object.fromEntries(
              Object.entries(selections[commitRoot.repoId] ?? {}).filter(
                ([id]) => commitRoot.files.some((f) => f.id === id),
              ),
            )}
            disabled={paused || loading || !!failure || !!pending}
            onBusy={(value) => {
              busyRef.current = value;
              setBusy(value);
            }}
            onSuccess={() => {
              busyRef.current = false;
              setSelections((previous) => ({
                ...previous,
                [commitRoot.repoId]: {},
              }));
              if (!refreshLocal) void refresh();
            }}
            openHistory={(id, oid) =>
              openCommit ? openCommit(id, oid) : openHistory(id)
            }
          />
        </aside>
        {failure ? (
          <div role="status" className="empty">
            This list may be out of date. Refresh it before continuing.
          </div>
        ) : file ? (
          <ChangesPreview
            projectId={project.repoId}
            onError={setToolError}
            reading={reading}
            repo={repo}
            file={file}
            layer={layer}
            disabled={paused || busy}
            selection={selections[repo.repoId]?.[file.id]}
            onHunk={(value) => {
              setTarget(repo.repoId);
              setSelections((previous) => {
                const next = { ...previous[repo.repoId] };
                if (value) next[file.id] = value;
                else delete next[file.id];
                return { ...previous, [repo.repoId]: next };
              });
            }}
          />
        ) : (
          <div className="empty">
            {count ? (
              <>
                <FilePlus2 />
                <button
                  onClick={() =>
                    setExpanded({
                      ...expanded,
                      ...Object.fromEntries(
                        roots.map((r) => [r.repoId + "-true", true]),
                      ),
                    })
                  }
                >
                  Show untracked files ({count})
                </button>
              </>
            ) : (
              <>
                <CheckCircle2 />
                Working tree clean
              </>
            )}
          </div>
        )}
      </main>
    </>
  );
}
