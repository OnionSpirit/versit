import { BranchLabel } from "../../shared/BranchLabel";
import {
  VirtualCommitGaps,
  useVirtualCommitWindow,
} from "../../shared/VirtualCommitGaps";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { IslandResizers } from "../../shared/IslandResizers";
import { Tooltip } from "../../shared/Tooltip";
import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, GitCompare } from "lucide-react";
import {
  history,
  type Branch,
  type Commit,
  type Query,
} from "../../ipc/history";
import { errorText, type Snapshot } from "../../ipc/repository";
import { useTabState } from "../../tabs";
import { graph } from "./graph";
import { GraphCell } from "./GraphCell";
import "./log.css";
import { RepositoryBranches } from "./RepositoryBranches";
import { BranchTools } from "./BranchTools";
import { CommitChanges } from "./CommitChanges";
import { LogFilters } from "./LogFilters";
import {
  savedBranches,
  savedFor,
  useBranchPreferences,
} from "../../shared/branchPreferences";
import { selectCommit, type CommitSelection } from "../changes/model";
type Props = {
  roots: Snapshot[];
  onBranchesChanged?: () => Promise<void>;
  branchRevision?: number;
  initialPath?: string;
  initialOid?: string;
  initialRepo?: string;
  openHistory: (repoId: string, path: string) => void;
  tabId: string;
  withRepositoryRail?: boolean;
  projectId?: string;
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

export function Log({
  roots,
  onBranchesChanged,
  branchRevision,
  initialPath,
  initialOid,
  initialRepo,
  openHistory,
  tabId,
  withRepositoryRail = false,
  projectId,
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
  const [selection, setSelection] = useTabState<CommitSelection | null>(
    tabId,
    "logMultiSelection",
    null,
  );
  const [parent, setParent] = useTabState<string>(tabId, "logParent", "");
  const [fileId, setFileId] = useTabState<string>(tabId, "logFile", "");
  const [depth, setDepth] = useTabState(tabId, "pageDepth", 1);
  const restoreDepth = useRef(depth);
  const cursor = useRef<string | undefined>(undefined);
  const [pinned, setPinned] = useTabState(tabId, "pinned", "");
  const preferences = useBranchPreferences();
  const [branchSearch, setBranchSearch] = useState("");
  const [branches, setBranches] = useState<Record<string, Branch[]>>({});
  const [commits, setCommits] = useState<Commit[]>([]);
  const [hasMore, setHasMore] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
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
            setError("Could not load branches for some repositories.");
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
  const selectedSet = new Set(selection?.keys);
  const retained = commits.filter((item) => selectedSet.has(item.oid));
  const chosen =
    selection && (retained.length || !selection.keys.length)
      ? retained
      : commits.length
        ? [commits.find((c) => c.oid === selected) ?? commits[0]]
        : [];
  const commit = chosen[0];
  const chosenIds = retained.length
    ? selectedSet
    : new Set(chosen.map((item) => item.oid));
  const cursorCommit = chosen.find((item) => item.oid === selected) ?? commit;
  const comparing = !!pinned && pinned !== commit?.oid;
  const revisions = chosen.map((item, index) => ({
    repoId: repo,
    repository: active?.path ?? repo,
    commit: item,
    parent:
      index === 0 && comparing
        ? pinned
        : index === 0 && item.parents.includes(parent)
          ? parent
          : (item.parents[0] ?? null),
  }));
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
  const { start, end, viewportHeight } = useVirtualCommitWindow(
    list,
    commits.length,
    top,
    8,
    70,
  );
  const lanes = useMemo(
    () =>
      rows.reduce(
        (n, row) => Math.max(n, row.before.length, row.after.length),
        1,
      ),
    [rows],
  );
  function chooseCommit(oid: string, toggle = false, range = false) {
    const next = selectCommit(
      selection ?? {
        keys: commit ? [commit.oid] : [],
        anchor: commit?.oid ?? "",
      },
      oid,
      commits.map((item) => item.oid),
      toggle,
      range,
    );
    setSelection(next);
    setSelected(next.keys.includes(oid) ? oid : (next.keys.at(-1) ?? ""));
    setFileId("");
    setParent("");
    if (next.keys.length > 1) setPinned("");
  }
  function filter(key: keyof Query, value: string) {
    setSelection(null);
    setFileId("");
    setParent("");
    setQuery({ ...query, [key]: value, skip: 0 });
  }
  function chooseRoot(id: string) {
    setPinned("");
    setRepoId(id);
    setQuery({ ...query, branch: "", skip: 0 });
    setSelected("");
    setSelection(null);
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
  const single = roots.length === 1;
  const actions = (
    <div className="log-branch-actions">
      {!single && <h3>Repositories and Branches</h3>}
      {!withRepositoryRail && (
        <Tooltip inline label="Refresh history">
          <button
            aria-label="Refresh history"
            onClick={() => {
              setRevision(revision + 1);
              void onBranchesChanged?.().catch((e) => setError(errorText(e)));
            }}
          >
            <RefreshCw size={15} />
          </button>
        </Tooltip>
      )}
      {active && (
        <BranchTools
          compact
          key={repo}
          root={active}
          branches={branches[repo] ?? []}
          oid={commit?.oid}
          changed={async () => {
            setQuery(empty);
            setSelection(null);
            setPinned("");
            setRevision((r) => r + 1);
            await onBranchesChanged?.();
          }}
        />
      )}
    </div>
  );
  const search = (
    <input
      className="log-branch-search"
      aria-label="Search branches"
      placeholder="Search branches"
      value={branchSearch}
      onChange={(e) => setBranchSearch(e.target.value)}
    />
  );
  return (
    <section className="git-log">
      <IslandResizers />
      <aside
        className={single ? "log-branches single-repository" : "log-branches"}
        aria-label="Repositories and Branches"
      >
        {!single && actions}
        {!single && search}
        {roots.map((root) => {
          const matches = (branches[root.repoId] ?? []).filter((branch) =>
            branch.name
              .toLocaleLowerCase()
              .includes(branchSearch.toLocaleLowerCase()),
          );
          const tags = matches.filter((branch) => branch.kind === "tag");
          const renderBranch = (branch: Branch) => (
            <button
              key={branch.refName}
              className="menu-row branch-filter"
              aria-current={branch.current || undefined}
              data-hint={branch.refName}
              aria-pressed={
                repo === root.repoId && query.branch === branch.refName
              }
              onClick={() => {
                if (repo !== root.repoId) setPinned("");
                setRepoId(root.repoId);
                setSelection(null);
                setQuery({
                  ...query,
                  branch: branch.refName,
                  skip: 0,
                });
              }}
            >
              <BranchLabel branch={branch}>
                {(branch.readOnly || branch.upstream || branch.worktree) && (
                  <small
                    className="menu-text"
                    data-hint={[
                      branch.readOnly && "Read only",
                      branch.upstream,
                      branch.worktree,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    {[
                      branch.readOnly && "Read only",
                      branch.upstream &&
                        "↑ " + branch.upstream.replace("refs/remotes/", ""),
                      branch.worktree &&
                        (branch.current ? "Here" : "Another worktree"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                )}
              </BranchLabel>
            </button>
          );
          return (
            <RepositoryBranches
              key={root.repoId}
              root={root}
              actions={single ? actions : undefined}
              search={single ? search : undefined}
              active={root.repoId === repo}
              choose={() => chooseRoot(root.repoId)}
              branches={matches}
              saved={savedBranches(savedFor(preferences, root, roots), matches)}
              query={branchSearch}
              renderBranch={renderBranch}
            >
              {tags.length > 0 && (
                <details open={!!branchSearch}>
                  <summary>
                    Tags <small>{tags.length}</small>
                  </summary>
                  {tags.map(renderBranch)}
                </details>
              )}
            </RepositoryBranches>
          );
        })}
      </aside>
      <section className="log-center" aria-label="Commit Graph">
        <LogFilters
          head={active?.head ?? null}
          query={query}
          onChange={filter}
          onReset={() => {
            setSelection(null);
            setParent("");
            setFileId("");
            setQuery(empty);
          }}
        />
        {error && (
          <ErrorNotice message={error} onDismiss={() => setError("")} />
        )}
        <div
          className="log-table"
          ref={list}
          onScroll={(e) => setTop(e.currentTarget.scrollTop)}
          tabIndex={0}
          aria-label="Commit history"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const index = commits.indexOf(cursorCommit);
              const next = Math.max(
                0,
                Math.min(
                  commits.length - 1,
                  index + (e.key === "ArrowDown" ? 1 : -1),
                ),
              );
              if (commits[next])
                chooseCommit(
                  commits[next].oid,
                  e.ctrlKey || e.metaKey,
                  e.shiftKey,
                );
              list.current?.scrollTo({ top: Math.max(0, next * 34 - 100) });
            }
          }}
        >
          <div style={{ height: commits.length * 34, position: "relative" }}>
            <VirtualCommitGaps
              count={commits.length}
              start={start}
              end={end}
              viewportHeight={viewportHeight}
            />
            {commits.slice(start, end).map((value, index) => {
              const i = start + index,
                row = rows[i];
              return (
                <button
                  className="log-row"
                  key={value.oid}
                  aria-pressed={chosenIds.has(value.oid)}
                  data-selected-before={chosenIds.has(commits[i - 1]?.oid)}
                  data-selected-after={chosenIds.has(commits[i + 1]?.oid)}
                  onClick={(event) =>
                    chooseCommit(
                      value.oid,
                      event.ctrlKey || event.metaKey,
                      event.shiftKey,
                    )
                  }
                  style={{ top: i * 34 }}
                  data-hint={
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
                  <GraphCell row={row} lanes={lanes} />
                  <span className="log-subject">
                    {value.refs.map((ref) => (
                      <small className="log-ref ref-badge" key={ref}>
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
            <p className="log-empty">No commits match these filters.</p>
          )}
          <button
            className="load-log"
            onClick={more}
            disabled={loading || !hasMore}
          >
            {loading ? "Loading…" : hasMore ? "Load more" : "End of history"}
          </button>
        </div>
      </section>
      <section className="log-details" aria-label="Commit changes">
        <CommitChanges
          revisions={revisions}
          projectId={projectId}
          openHistory={openHistory}
          fileId={fileId}
          path={query.path}
          onSelect={setFileId}
          onParent={setParent}
          comparedTo={comparing ? pinned : undefined}
          onGoToParent={(oid) => {
            const index = commits.findIndex((item) => item.oid === oid);
            if (index >= 0) {
              chooseCommit(oid);
              list.current?.scrollTo({ top: index * 34 });
            } else {
              setSelection(null);
              setSelected(oid);
              setQuery({ ...empty, search: oid });
            }
          }}
          pin={
            <Tooltip
              inline
              label={
                pinned
                  ? "Clear comparison base"
                  : "Pin this commit and select another to compare"
              }
            >
              <button
                className="pin-compare"
                aria-pressed={!!pinned}
                aria-label="Pin comparison base"
                onClick={() => {
                  setSelection(null);
                  setSelected(commit.oid);
                  setPinned(pinned ? "" : commit.oid);
                }}
              >
                <GitCompare size={16} />
              </button>
            </Tooltip>
          }
        />
      </section>
    </section>
  );
}
