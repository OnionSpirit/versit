import { useTabState } from "../tabs";
import { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  FileCode2,
  RefreshCw,
  Files,
  CheckCircle2,
  X,
  FilePlus2,
  AlertTriangle,
  History,
  FileClock,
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
import { PatchViewer } from "./PatchViewer";

const conflict = (f: Entry) =>
  f.xy.includes("U") || ["AA", "DD"].includes(f.xy);
const names: Record<string, string> = {
  A: "Добавлен",
  D: "Удалён",
  M: "Изменён",
  R: "Переименован",
  C: "Скопирован",
  T: "Смена типа",
  "?": "Новый файл",
};
function layers(file: Entry): Layer[] {
  if (file.xy === "??") return ["untracked"];
  if (conflict(file)) return ["unstaged"];
  const options: Layer[] = [];
  if (file.xy[1] !== ".") options.push("unstaged");
  if (file.xy[0] !== ".") options.push("staged");
  return options;
}
function ChangeRow({
  file,
  selected,
  select,
}: {
  file: Entry;
  selected: boolean;
  select: () => void;
}) {
  const symbol = file.xy.replaceAll(".", "");
  const code = conflict(file) ? "!" : symbol[0];
  const description = conflict(file) ? "Конфликт" : (names[code] ?? symbol);
  const Icon = conflict(file)
    ? AlertTriangle
    : code === "?"
      ? FilePlus2
      : FileCode2;
  const name = file.oldPath ? file.oldPath + " → " + file.path : file.path;
  return (
    <button
      className="file-row"
      aria-current={selected}
      title={description + " · " + name}
      onClick={select}
    >
      <Icon size={15} />
      <span dir="auto">{name}</span>
      <small
        className={
          code === "D" || code === "!"
            ? "minus"
            : code === "A" || code === "?"
              ? "plus"
              : "modified"
        }
        aria-label={description}
      >
        {code === "!" || code === "?" ? code : symbol}
      </small>
    </button>
  );
}
function Preview({
  reading,
  repo,
  file,
  layer,
}: {
  reading: { current: boolean };
  repo: Snapshot;
  file: Entry;
  layer: Layer;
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
  return (
    <PatchViewer
      refreshing={
        result?.identity === identity && result.generation !== repo.generation
      }
      {...data}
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
  update: (repo: Project) => void;
  paused: boolean;
  warning: string;
  clearWarning: () => void;
};
export function Workspace({
  project,
  tabId,
  openHistory,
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
  const reading = useRef(false);
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(false);
  const inFlight = useRef(false);
  const { roots } = project;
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
    if (paused || inFlight.current) return;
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
  useEffect(() => {
    if (paused) return;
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
  }, [project.repoId, paused]);
  return (
    <>
      <nav className="repo-nav">
        <span>
          <Files size={16} />
          Изменения <small>{count}</small>
        </span>
        <button
          title="Обновить (F5)"
          disabled={loading || paused}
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
        {warning || failure ? (
          <div role="alert">
            {warning || failure}
            {warning && (
              <button aria-label="Скрыть ошибку" onClick={clearWarning}>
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
                  <div className="repo-name" title={root.path}>
                    <strong>
                      {index
                        ? root.path.slice(roots[0].path.length + 1)
                        : root.path.split("/").pop()}
                    </strong>
                    <small>{root.branch}</small>
                  </div>
                )}
                {[false, true].map((untracked) => {
                  const group = root.files.filter(
                    (f) => (f.xy === "??") === untracked,
                  );
                  const key = root.repoId + "-" + untracked;
                  const isOpen = expanded[key] ?? !untracked;
                  return (
                    <section key={key}>
                      <div className="group">
                        <button
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpanded({ ...expanded, [key]: !isOpen })
                          }
                        >
                          <ChevronRight size={15} />
                          {untracked ? "Untracked Files" : "Changes"}
                          <small>{group.length}</small>
                        </button>
                      </div>
                      {isOpen &&
                        group.map((f) => (
                          <ChangeRow
                            key={f.id}
                            file={f}
                            selected={
                              root.repoId === repo.repoId && file?.id === f.id
                            }
                            select={() =>
                              setChoice({ root: root.repoId, id: f.id })
                            }
                          />
                        ))}
                    </section>
                  );
                })}
              </section>
            ))}
          </div>
          <div className="head-info">
            {repo.head
              ? "HEAD · " + repo.head.slice(0, 10)
              : "Пока нет коммитов"}
          </div>
        </aside>
        {failure ? (
          <div role="status" className="empty">
            Список может быть устаревшим. Повторите обновление.
          </div>
        ) : file ? (
          <Preview reading={reading} repo={repo} file={file} layer={layer} />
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
