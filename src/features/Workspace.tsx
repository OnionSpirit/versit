import { useTabState } from "../tabs";
import { useEffect, useRef, useState, lazy, Suspense } from "react";
import {
  RefreshCw,
  Files,
  CheckCircle2,
  X,
  FilePlus2,
  History,
  FileClock,
  Archive,
  FilePenLine,
  FolderOpen,
  GitMerge,
} from "lucide-react";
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
import { PatchViewer } from "./PatchViewer";

import { editor, type EditorFile } from "../ipc/editor";
import { Merge } from "./merge/Merge";
import { Stash } from "./stash/Stash";

const Editor = lazy(() =>
  import("./editor/Editor").then((m) => ({ default: m.Editor })),
);
const conflict = (f: Entry) =>
  f.xy.includes("U") || ["AA", "DD"].includes(f.xy);
function layers(file: Entry): Layer[] {
  if (file.xy === "??") return ["untracked"];
  if (conflict(file)) return ["unstaged"];
  const options: Layer[] = [];
  if (file.xy[1] !== ".") options.push("unstaged");
  if (file.xy[0] !== ".") options.push("staged");
  return options;
}
function Preview({
  reading,
  repo,
  file,
  layer,
  selection,
  onHunk,
  disabled,
}: {
  reading: { current: boolean };
  repo: Snapshot;
  file: Entry;
  layer: Layer;
  selection?: Selection;
  onHunk: (value: Selection | undefined) => void;
  disabled: boolean;
}) {
  const identity = JSON.stringify([
    repo.repoId,
    file.id,
    layer,
    repo.head,
    repo.branch,
    file.xy,
  ]);
  const [result, setResult] = useState<{
    identity: string;
    generation: string;
    data: Patch;
  } | null>(null);
  useEffect(() => {
    let current = true;
    reading.current = true;
    const timer = setTimeout(() => {
      void repositories
        .diff(repo, file.id, layer)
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
  }, [repo, file.id, identity, layer]);
  const left =
    layer === "staged"
      ? repo.head
        ? "HEAD"
        : "Пустое дерево"
      : layer === "untracked"
        ? "Новый файл"
        : "Индекс";
  const right = layer === "staged" ? "Индекс" : "Рабочая копия";
  const data =
    result?.identity === identity
      ? result.data
      : { patch: "", message: "Загрузка изменений…" };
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
      refreshing={
        result?.identity === identity && result.generation !== repo.generation
      }
      {...data}
      selectionNotice={
        otherLayer
          ? "Выбраны фрагменты другого слоя. Снимите выбор файла перед сменой слоя выбора."
          : staleSelection
            ? "Diff изменился. Выберите фрагменты заново перед коммитом."
            : selection === "all" && file.xy === "MM"
              ? "Выбран весь файл. Выбор фрагмента заменит его фрагментами показанного слоя."
              : undefined
      }
      hunkSelection={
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
  project: Project;
  tabId: string;
  openHistory: (repoId?: string, path?: string) => void;
  openCommit?: (repoId: string, oid: string) => void;
  update: (repo: Project) => void;
  paused: boolean;
  warning: string;
  clearWarning: () => void;
};
export function Workspace({
  project,
  tabId,
  openHistory,
  openCommit,
  update,
  paused,
  warning,
  clearWarning,
}: Props) {
  const [expanded, setExpanded] = useTabState<Record<string, boolean>>(
    tabId,
    "groups",
    {},
  );
  const [choice, setChoice] = useTabState<{
    root: string;
    id: string;
    layer?: Layer;
  } | null>(tabId, "file", null);
  const [selections, setSelections] = useTabState<
    Record<string, Record<string, Selection>>
  >(tabId, "selections", {});
  const [target, setTarget] = useTabState<string>(
    tabId,
    "commitRoot",
    project.roots[0].repoId,
  );
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<{
    root: Snapshot;
    file: EditorFile;
  } | null>(null);
  const [mergeRoot, setMergeRoot] = useState<string | null>(null);
  const [stashRoot, setStashRoot] = useState<string | null>(null);
  const [toolError, setToolError] = useState("");
  const [opening, setOpening] = useState(false);
  const alive = useRef(true);
  const session = useRef<{ root: Snapshot; file: EditorFile } | null>(null);
  useEffect(() => {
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
  const busyRef = useRef(false);
  const commitRoot =
    project.roots.find((r) => r.repoId === target) ?? project.roots[0];
  const reading = useRef(false);
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(false);
  const inFlight = useRef(false);
  const { roots } = project;
  useEffect(() => {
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
  const options = file ? layers(file) : [];
  const layer =
    choice?.root === repo.repoId &&
    choice?.id === file?.id &&
    choice?.layer &&
    options.includes(choice.layer)
      ? choice.layer
      : options[0];
  useEffect(() => {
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
  const mergeTarget = roots.find((r) => r.repoId === mergeRoot);
  const pending = commitRoot.operation && commitRoot.operation.kind !== "idle";
  async function refreshMerge() {
    setToolError("");
    update(await repositories.refresh(project.repoId));
  }
  const stashTarget = roots.find((r) => r.repoId === stashRoot);
  async function showStash() {
    setToolError("");
    setOpening(true);
    try {
      const next = await repositories.refresh(project.repoId);
      update(next);
      if (!next.roots.some((r) => r.repoId === commitRoot.repoId))
        throw Error("Рабочая копия больше недоступна.");
      setStashRoot(commitRoot.repoId);
    } catch (e) {
      setToolError(errorText(e));
    } finally {
      setOpening(false);
    }
  }
  useEffect(() => {
    if (paused || working || opening || mergeRoot || stashRoot) return;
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
  }, [project.repoId, paused, working, opening, mergeRoot, stashRoot]);
  return (
    <>
      {mergeTarget && (
        <Merge
          root={mergeTarget}
          key={mergeTarget.repoId}
          errorMessage={toolError}
          close={() => {
            setMergeRoot(null);
            setToolError("");
          }}
          refresh={refreshMerge}
          resolve={(file) => {
            if (!opening && !working) void edit(mergeTarget, file.id);
          }}
        />
      )}
      {working && (
        <Suspense fallback={<p role="status">Открытие редактора…</p>}>
          <Editor
            root={working.root}
            file={working.file}
            close={() => void finishEdit()}
            saved={() => void refresh()}
          />
        </Suspense>
      )}
      {stashTarget && (
        <Stash
          key={stashTarget.repoId}
          root={stashTarget}
          close={() => setStashRoot(null)}
          refresh={async () => {
            update(await repositories.refresh(project.repoId));
          }}
        />
      )}
      <nav className="repo-nav">
        <span>
          <Files size={16} />
          Изменения <small>{count}</small>
        </span>
        <button
          title="Обновить (F5)"
          disabled={loading || paused || busy}
          onClick={refresh}
        >
          <RefreshCw size={15} />
          Обновить
        </button>
        <button className="open-log" onClick={() => openHistory()}>
          <History size={15} />
          Git Log
        </button>
        {file && file.xy !== "??" && (
          <button
            className="file-log"
            aria-label="История файла"
            title="История файла"
            onClick={() => openHistory(repo.repoId, file.oldPath ?? file.path)}
          >
            <FileClock size={16} /> <span>История файла</span>
          </button>
        )}
        {file && (
          <button
            className="edit-working"
            disabled={
              busy ||
              paused ||
              opening ||
              (conflict(file) && repo.operation?.kind === "unsupported")
            }
            title={"Редактировать рабочий файл · " + file.path}
            aria-label="Редактировать рабочий файл"
            onClick={() => void edit(repo, file.id)}
          >
            <FilePenLine size={16} />
            <span className="tool-label">Правка</span>
          </button>
        )}
        <button
          className="choose-working"
          disabled={busy || paused || opening}
          title={"Открыть файл · " + commitRoot.path}
          aria-label="Открыть файл рабочей копии"
          onClick={() => void edit(commitRoot, null)}
        >
          <FolderOpen size={16} />
        </button>
        <button
          className="open-stash"
          disabled={busy || paused || opening}
          title={"Stash · " + commitRoot.path}
          onClick={() => void showStash()}
        >
          <Archive size={16} />
          Stash
        </button>
        <button
          className="open-merge"
          data-operation={commitRoot.operation?.kind}
          disabled={busy || paused || opening || loading}
          title={"Слияние и конфликты · " + commitRoot.path}
          onClick={() => {
            setToolError("");
            setMergeRoot(commitRoot.repoId);
          }}
        >
          <GitMerge size={15} />
          {pending
            ? commitRoot.operation?.conflicts.length
              ? "Конфликты"
              : "Операция Git"
            : "Слияние"}
        </button>
        {toolError || warning || failure ? (
          <div role="alert">
            {toolError || warning || failure}
            {(warning || toolError) && (
              <button
                aria-label="Скрыть ошибку"
                onClick={() => {
                  setToolError("");
                  clearWarning();
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>
        ) : (
          file &&
          !conflict(file) &&
          layer !== "untracked" && (
            <div className="layers">
              {options.map((option) => (
                <button
                  key={option}
                  aria-pressed={option === layer}
                  onClick={() =>
                    setChoice({ root: repo.repoId, id: file.id, layer: option })
                  }
                >
                  {option === "staged" ? "В индексе" : "В рабочей копии"}
                </button>
              ))}
            </div>
          )
        )}
      </nav>
      <main className="live">
        <aside>
          <div className="tree">
            {project.warnings.map((w, i) => (
              <p key={i} role="alert">
                {w}
              </p>
            ))}
            {roots.map((root, index) => (
              <section className="root-group" key={root.repoId}>
                {roots.length > 1 && (
                  <button
                    className="repo-name"
                    title={root.path}
                    aria-pressed={root.repoId === commitRoot.repoId}
                    disabled={busy}
                    onClick={() => setTarget(root.repoId)}
                  >
                    <strong>
                      {index
                        ? root.path.slice(roots[0].path.length + 1)
                        : root.path.split("/").pop()}
                    </strong>
                    <small>
                      {root.branch}
                      {root.operation && root.operation.kind !== "idle"
                        ? " · " + root.operation.kind
                        : ""}
                    </small>
                  </button>
                )}
                <Changelists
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
              void refresh();
            }}
            openHistory={(id, oid) =>
              openCommit ? openCommit(id, oid) : openHistory(id)
            }
          />
        </aside>
        {failure ? (
          <div role="status" className="empty">
            Список может быть устаревшим. Повторите обновление.
          </div>
        ) : file ? (
          <Preview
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
                  Раскрыть Untracked Files ({count})
                </button>
              </>
            ) : (
              <>
                <CheckCircle2 />
                Рабочая копия чистая
              </>
            )}
          </div>
        )}
      </main>
    </>
  );
}
