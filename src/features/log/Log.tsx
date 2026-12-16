import { useEffect, useMemo, useRef, useState } from "react";
import {
  GitBranch,
  RefreshCw,
  History,
  Search,
  FileClock,
  GitCommitHorizontal,
} from "lucide-react";
import {
  history,
  type Branch,
  type Commit,
  type Details,
  type Query,
} from "../../ipc/history";
import { errorText, type Snapshot, type Patch } from "../../ipc/repository";
import { useTabState } from "../../tabs";
import { PatchViewer } from "../PatchViewer";
import { graph } from "./graph";
import "./log.css";
import { BranchTools } from "./BranchTools";
type Props = {
  roots: Snapshot[];
  onBranchesChanged?: () => Promise<void>;
  branchRevision?: number;
  initialPath?: string;
  initialOid?: string;
  initialRepo?: string;
  openHistory: (repoId: string, path: string) => void;
  tabId: string;
};
const empty: Query = {
  branch: "",
  search: "",
  author: "",
  since: "",
  until: "",
  path: "",
  skip: 0,
};
const colors = ["--blue", "--mauve", "--green", "--peach", "--teal", "--red"];
export function Log({
  roots,
  onBranchesChanged,
  branchRevision,
  initialPath,
  initialOid,
  initialRepo,
  openHistory,
  tabId,
}: Props) {
  const [repoId, setRepoId] = useTabState(
    tabId,
    "logRepo",
    initialRepo ?? roots[0]?.repoId ?? "",
  );
  const [query, setQuery] = useTabState<Query>(tabId, "logQuery", {
    ...empty,
    path: initialPath ?? "",
    search: initialOid ?? "",
  });
  const [selected, setSelected] = useTabState<string>(
    tabId,
    "logCommit",
    initialOid ?? "",
  );
  const [parent, setParent] = useTabState<string>(tabId, "logParent", "");
  const [fileId, setFileId] = useTabState<string>(tabId, "logFile", "");
  const [depth, setDepth] = useTabState(tabId, "pageDepth", 1);
  const restoreDepth = useRef(depth);
  const cursor = useRef<string | undefined>(undefined);
  const [pinned, setPinned] = useTabState(tabId, "pinned", "");
  const [version, setVersion] = useTabState(tabId, "version", false);
  const [content, setContent] = useState<string | null>(null);
  const [branchSearch, setBranchSearch] = useState("");
  const [branches, setBranches] = useState<Record<string, Branch[]>>({});
  const [commits, setCommits] = useState<Commit[]>([]);
  const [hasMore, setHasMore] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [revision, setRevision] = useState(0),
    [details, setDetails] = useState<Details | null>(null),
    [patch, setPatch] = useState<Patch | null>(null);
  const [top, setTop] = useState(0);
  const requestKey = JSON.stringify([repoId, query, revision]);
  const currentRequest = useRef(requestKey);
  currentRequest.current = requestKey;
  const list = useRef<HTMLDivElement>(null);
  const active = roots.find((root) => root.repoId === repoId) ?? roots[0];
  const repo = active?.repoId ?? "";
  const fingerprint = roots.map((r) => r.repoId + ":" + r.head).join("|");
  useEffect(() => {
    let live = true;
    void Promise.allSettled(
      roots.map(
        async (root) =>
          [root.repoId, await history.branches(root.repoId)] as const,
      ),
    )
      .then((entries) => {
        if (live) {
          setBranches(
            Object.fromEntries(
              entries
                .filter((entry) => entry.status === "fulfilled")
                .map((entry) => entry.value),
            ),
          );
          if (entries.some((entry) => entry.status === "rejected"))
            setError("Не удалось прочитать ветки некоторых репозиториев.");
        }
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [fingerprint, revision, branchRevision]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    setCommits([]);
    setHasMore(false);
    setDetails(null);
    setPatch(null);
    setTop(0);
    if (list.current) list.current.scrollTop = 0;
    if (!repo) {
      setLoading(false);
      return;
    }
    const timer = setTimeout(() => {
      void history
        .log(repo, { ...query, skip: 0 })
        .then(async (page) => {
          if (!live) return;
          let loaded = page.commits;
          let pages = 1;
          while (page.hasMore && pages < restoreDepth.current && live) {
            page = await history.log(repo, {
              ...query,
              skip: loaded.length,
              cursor: page.cursor,
            });
            loaded = loaded.concat(page.commits);
            pages++;
          }
          if (!live) return;
          cursor.current = page.cursor;
          restoreDepth.current = 1;
          setDepth(pages);
          setCommits(loaded);
          setHasMore(page.hasMore);
          const index = loaded.findIndex((c) => c.oid === selected);
          if (index >= 0)
            requestAnimationFrame(() => {
              if (live && list.current)
                list.current.scrollTop = Math.max(0, index * 34 - 80);
            });
        })
        .catch((e) => {
          if (live) setError(errorText(e));
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [repo, query, revision, branchRevision]);
  const commit = commits.find((c) => c.oid === selected) ?? commits[0];
  const comparing = !!pinned && pinned !== commit?.oid;
  const comparison = comparing
    ? pinned
    : commit?.parents.includes(parent)
      ? parent
      : (commit?.parents[0] ?? null);
  useEffect(() => {
    let live = true;
    setDetails(null);
    setPatch(null);
    if (commit)
      void history
        .details(repo, commit.oid, comparison)
        .then((value) => {
          if (live) setDetails(value);
        })
        .catch((e) => {
          if (live) setError(errorText(e));
        });
    return () => {
      live = false;
    };
  }, [repo, commit?.oid, comparison]);
  const file =
    details?.files.find((f) => f.id === fileId) ??
    details?.files.find(
      (f) =>
        f.path === (commit?.matchedPath ?? query.path) ||
        f.oldPath === query.path,
    ) ??
    details?.files[0];
  useEffect(() => {
    let live = true;
    setPatch(null);
    setContent(null);
    if (commit && file && version) {
      void history
        .version(repo, commit.oid, comparison, file.id)
        .then((value) => {
          if (live) setContent(value || "Пустой файл");
        })
        .catch((e) => {
          if (live) setContent(errorText(e));
        });
    } else if (commit && file)
      void history
        .diff(repo, commit.oid, comparison, file.id)
        .then((value) => {
          if (live) setPatch(value);
        })
        .catch((e) => {
          if (live) setPatch({ patch: "", message: errorText(e) });
        });
    return () => {
      live = false;
    };
  }, [repo, commit?.oid, comparison, file?.id, version]);
  const rows = useMemo(
    () =>
      graph(
        commits,
        !!(
          query.path ||
          query.search ||
          query.author ||
          query.since ||
          query.until
        ),
      ),
    [commits, query],
  );
  const start = Math.max(0, Math.floor(top / 34) - 8),
    end = Math.min(commits.length, start + 70);
  const lanes = useMemo(
    () =>
      rows.reduce(
        (n, row) => Math.max(n, row.before.length, row.after.length),
        1,
      ),
    [rows],
  );
  function filter(key: keyof Query, value: string) {
    setFileId("");
    setParent("");
    setQuery({ ...query, [key]: value, skip: 0 });
  }
  function chooseRoot(id: string) {
    setPinned("");
    setRepoId(id);
    setQuery({ ...query, branch: "", skip: 0 });
    setSelected("");
    setParent("");
    setFileId("");
  }
  async function more() {
    if (loading || !hasMore) return;
    const key = requestKey;
    setLoading(true);
    try {
      const page = await history.log(repo, {
        ...query,
        skip: commits.length,
        cursor: cursor.current,
      });
      if (key !== currentRequest.current) return;
      setDepth((n) => n + 1);
      setCommits((current) => [...current, ...page.commits]);
      setHasMore(page.hasMore);
    } catch (e) {
      if (key === currentRequest.current) setError(errorText(e));
    } finally {
      if (key === currentRequest.current) setLoading(false);
    }
  }
  return (
    <section className="git-log">
      <div className="log-toolbar">
        <History size={16} />
        <strong>{query.path ? "История файла" : "Git Log"}</strong>
        <button
          title="Обновить историю"
          aria-label="Обновить историю"
          onClick={() => {
            setRevision(revision + 1);
            void onBranchesChanged?.().catch((e) => setError(errorText(e)));
          }}
        >
          <RefreshCw size={15} />
        </button>
        {active && (
          <BranchTools
            key={repo}
            root={active}
            branches={branches[repo] ?? []}
            oid={commit?.oid}
            changed={async () => {
              setQuery(empty);
              setPinned("");
              setRevision((r) => r + 1);
              await onBranchesChanged?.();
            }}
          />
        )}
        {commit && (
          <button
            className="pin-compare"
            aria-pressed={!!pinned}
            title="Зафиксируйте базу и выберите второй коммит"
            onClick={() => setPinned(pinned ? "" : commit.oid)}
          >
            {pinned ? "База " + pinned.slice(0, 8) + " ×" : "Сравнить с…"}
          </button>
        )}
        {file && (
          <button
            className="show-version"
            aria-pressed={version}
            onClick={() => setVersion(!version)}
          >
            {version ? "Показать diff" : "Версия файла"}
          </button>
        )}
        <span>{active?.path}</span>
      </div>
      <aside className="log-branches">
        <h3>Репозитории и ветки</h3>
        <input
          aria-label="Поиск ветки"
          placeholder="Поиск ветки"
          value={branchSearch}
          onChange={(e) => setBranchSearch(e.target.value)}
        />
        {roots.map((root) => (
          <section key={root.repoId}>
            <button
              title={root.path}
              className="root-heading"
              aria-pressed={root.repoId === repo}
              onClick={() => chooseRoot(root.repoId)}
            >
              <GitBranch size={15} />
              {root === roots[0]
                ? root.path.split("/").pop()
                : root.path.slice(roots[0].path.length + 1)}
              <small>{root.branch}</small>
            </button>
            {(["local", "remote", "tag"] as const).map((kind) => {
              const values =
                branches[root.repoId]?.filter(
                  (b) =>
                    b.kind === kind &&
                    b.name
                      .toLocaleLowerCase()
                      .includes(branchSearch.toLocaleLowerCase()),
                ) ?? [];
              return (
                values.length > 0 && (
                  <details key={kind} open={kind === "local" || !!branchSearch}>
                    <summary>
                      {kind === "local"
                        ? "Локальные"
                        : kind === "remote"
                          ? "Удалённые"
                          : "Теги"}{" "}
                      <small>{values.length}</small>
                    </summary>
                    {values.map((branch) => (
                      <button
                        key={branch.refName}
                        title={branch.refName}
                        aria-pressed={
                          repo === root.repoId &&
                          query.branch === branch.refName
                        }
                        onClick={() => {
                          if (repo !== root.repoId) setPinned("");
                          setRepoId(root.repoId);
                          setQuery({
                            ...query,
                            branch: branch.refName,
                            skip: 0,
                          });
                        }}
                      >
                        {branch.current ? "●" : "⑂"} {branch.name}
                        {branch.readOnly && <small>Только чтение</small>}
                        {branch.upstream && (
                          <small>
                            {" "}
                            ↑ {branch.upstream.replace("refs/remotes/", "")}
                          </small>
                        )}
                        {branch.worktree && (
                          <small title={branch.worktree}>
                            {" "}
                            ·{" "}
                            {branch.current
                              ? "Здесь"
                              : "В другой рабочей копии"}
                          </small>
                        )}
                      </button>
                    ))}
                  </details>
                )
              );
            })}
          </section>
        ))}
      </aside>
      <section className="log-center">
        <div className="log-filters">
          <label>
            <Search size={14} />
            <input
              aria-label="Поиск коммита"
              placeholder="Сообщение или хеш"
              value={query.search}
              onChange={(e) => filter("search", e.target.value)}
            />
          </label>
          <input
            aria-label="Автор"
            placeholder="Автор"
            value={query.author}
            onChange={(e) => filter("author", e.target.value)}
          />
          <input
            aria-label="Путь файла"
            placeholder="Путь файла"
            value={query.path}
            onChange={(e) => filter("path", e.target.value)}
          />
          <label>
            С{" "}
            <input
              aria-label="С даты"
              type="date"
              className={query.since ? "" : "empty-date"}
              value={query.since}
              onChange={(e) => filter("since", e.target.value)}
            />
          </label>
          <label>
            По{" "}
            <input
              aria-label="По дату"
              type="date"
              className={query.until ? "" : "empty-date"}
              value={query.until}
              onChange={(e) => filter("until", e.target.value)}
            />
          </label>
          <button onClick={() => setQuery(empty)}>Все коммиты</button>
        </div>
        {error && (
          <p role="alert" className="log-error">
            {error}
          </p>
        )}
        <div
          className="log-table"
          ref={list}
          onScroll={(e) => setTop(e.currentTarget.scrollTop)}
          tabIndex={0}
          aria-label="История коммитов"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const index = commits.findIndex((c) => c.oid === commit?.oid);
              const next = Math.max(
                0,
                Math.min(
                  commits.length - 1,
                  index + (e.key === "ArrowDown" ? 1 : -1),
                ),
              );
              setSelected(commits[next]?.oid ?? "");
              list.current?.scrollTo({ top: Math.max(0, next * 34 - 100) });
            }
          }}
        >
          <div style={{ height: commits.length * 34, position: "relative" }}>
            {commits.slice(start, end).map((value, index) => {
              const i = start + index,
                row = rows[i];
              return (
                <button
                  className="log-row"
                  key={value.oid}
                  aria-pressed={value.oid === commit?.oid}
                  onClick={() => {
                    setSelected(value.oid);
                    setFileId("");
                  }}
                  style={{ top: i * 34 }}
                  title={
                    value.subject +
                    "\n" +
                    value.oid +
                    "\n" +
                    value.author +
                    " <" +
                    value.email +
                    ">"
                  }
                >
                  <svg
                    width={Math.min(420, lanes * 16 + 14)}
                    height={34}
                    aria-hidden="true"
                  >
                    {row.edges.map((edge, j) => (
                      <path
                        key={j}
                        d={
                          "M " +
                          (edge.from * 16 + 10) +
                          " 17 L " +
                          (edge.to * 16 + 10) +
                          " 34"
                        }
                        stroke={
                          "var(" + colors[edge.from % colors.length] + ")"
                        }
                        strokeDasharray={edge.boundary ? "2 3" : undefined}
                        fill="none"
                      />
                    ))}
                    {row.before.map(
                      (_, j) =>
                        !(row.introduced && j === row.lane) && (
                          <path
                            key={"b" + j}
                            d={
                              "M " +
                              (j * 16 + 10) +
                              " 0 L " +
                              (j * 16 + 10) +
                              " 17"
                            }
                            stroke={"var(" + colors[j % colors.length] + ")"}
                          />
                        ),
                    )}
                    <circle
                      cx={row.lane * 16 + 10}
                      cy={17}
                      r={4}
                      fill={"var(" + colors[row.lane % colors.length] + ")"}
                    />
                  </svg>
                  <span className="log-subject">
                    {value.refs.map((ref) => (
                      <small className="log-ref" key={ref}>
                        {ref}
                      </small>
                    ))}
                    {value.subject}
                  </span>
                  <code>{value.oid.slice(0, 8)}</code>
                  <span className="log-author">{value.author}</span>
                  <time>
                    {new Date(value.timestamp * 1000).toLocaleDateString()}
                  </time>
                </button>
              );
            })}
          </div>
          {!loading && !commits.length && (
            <p className="log-empty">Коммитов по выбранным условиям нет.</p>
          )}
          <button
            className="load-log"
            onClick={more}
            disabled={loading || !hasMore}
          >
            {loading
              ? "Загрузка…"
              : hasMore
                ? "Загрузить ещё"
                : "Конец истории"}
          </button>
        </div>
        <section className="log-details">
          {commit && (
            <>
              <div className="commit-heading">
                <GitCommitHorizontal size={17} />
                <button
                  title="Копировать хеш"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(commit.oid)
                      .catch(() => setError("Не удалось скопировать хеш."))
                  }
                >
                  <code>{commit.oid.slice(0, 12)}</code>
                </button>
                <span>{commit.author}</span>
                {comparison && !comparing && (
                  <button
                    title="Перейти к родителю"
                    onClick={() => {
                      const index = commits.findIndex(
                        (c) => c.oid === comparison,
                      );
                      if (index >= 0) {
                        setSelected(comparison);
                        list.current?.scrollTo({ top: index * 34 });
                      } else setQuery({ ...empty, search: comparison });
                    }}
                  >
                    ↑ Родитель
                  </button>
                )}
                {comparing ? (
                  <small>Сравнение с {pinned.slice(0, 10)}</small>
                ) : (
                  <label>
                    Родитель{" "}
                    <select
                      aria-label="Родитель коммита"
                      value={comparison ?? ""}
                      onChange={(e) => setParent(e.target.value)}
                    >
                      {commit.parents.length ? (
                        commit.parents.map((oid, i) => (
                          <option key={oid} value={oid}>
                            {i + 1} · {oid.slice(0, 10)}
                          </option>
                        ))
                      ) : (
                        <option value="">Пустое дерево</option>
                      )}
                    </select>
                  </label>
                )}
              </div>
              <pre>{details?.message ?? "Загрузка коммита…"}</pre>
              <div className="commit-files">
                {details?.files.map((value) => (
                  <div key={value.id}>
                    <button
                      aria-pressed={file?.id === value.id}
                      onClick={() => setFileId(value.id)}
                    >
                      <small>{value.status}</small>
                      {value.oldPath ? value.oldPath + " → " : ""}
                      {value.path}
                    </button>
                    <button
                      aria-label={"История " + value.path}
                      title="История файла"
                      onClick={() => openHistory(repo, value.path)}
                    >
                      <FileClock size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </section>
      <section className="log-preview">
        {file && version ? (
          <div className="historical-file">
            <strong>
              {file.path} ·{" "}
              {(file.status === "D" ? comparison : commit?.oid)?.slice(0, 10)}
            </strong>
            <pre tabIndex={0}>{content ?? "Загрузка файла…"}</pre>
          </div>
        ) : file ? (
          <PatchViewer
            patch={patch?.patch ?? ""}
            message={patch?.message ?? (!patch ? "Загрузка изменений…" : null)}
            path={file.path}
            left={comparison?.slice(0, 10) ?? "Пустое дерево"}
            right={commit?.oid.slice(0, 10) ?? ""}
          />
        ) : (
          <div className="empty">
            {details?.files.length === 0
              ? "Файлы не изменились"
              : "Выберите коммит и файл"}
          </div>
        )}
      </section>
    </section>
  );
}
