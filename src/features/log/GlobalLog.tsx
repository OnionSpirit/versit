import { commitRowHeight } from "../../theme/metrics";
import { LogView } from "./LogView";
import { CommitLabels, LogColumns } from "./LogColumns";
import { useLogColumns, type ColumnPreference } from "./logColumnLayout";
import { BranchLabel } from "../../shared/BranchLabel";
import {
  VirtualCommitGaps,
  useVirtualCommitWindow,
} from "../../shared/VirtualCommitGaps";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { repositoryName } from "../../repositoryView";
import { IslandResizers } from "../../shared/IslandResizers";
import { useEffect, useMemo, useRef, useState } from "react";
import { history, type Branch, type LogPage } from "../../ipc/history";
import { errorText, type Project, type Snapshot } from "../../ipc/repository";
import { RepositoryBranches } from "./RepositoryBranches";
import { LogRepositorySelector } from "./LogRepositorySelector";
import { CommitChanges } from "./CommitChanges";
import { LogFilters } from "./LogFilters";
import {
  savedBranches,
  savedFor,
  useBranchPreferences,
} from "../../shared/branchPreferences";
import { selectCommit, type CommitSelection } from "../changes/model";
import { GraphCell } from "./GraphCell";
import { globalGraph, repositoryColors } from "./globalGraph";
import "./global-log.css";
type Props = {
  refresh?: () => Promise<void>;
  project: Project;
  openHistory: (repoId: string, path: string) => void;
};
type Source = { root: Snapshot; branch: string };

async function batches<T, R>(
  items: T[],
  load: (item: T) => Promise<R>,
  live: () => boolean,
) {
  const values: R[] = [];
  for (let i = 0; i < items.length && live(); i += 4)
    values.push(...(await Promise.all(items.slice(i, i + 4).map(load))));
  return values;
}
const emptyFilters = { author: "", search: "", path: "", since: "", until: "" };
export type BranchTarget = { repoId: string; branch: string };
export function GlobalLog({
  refresh,
  project,
  openHistory,
  target,
}: Props & { target?: BranchTarget }) {
  const columns = useLogColumns();
  const [focusRevision, setFocusRevision] = useState(0);
  const [focusRepo, setFocusRepo] = useState(target?.repoId);
  const { roots } = project;
  const colors = useMemo(
    () => repositoryColors(roots.map((root) => root.repoId)),
    [roots],
  );
  const [hidden, setHidden] = useState<string[]>(() =>
    target && roots.some((r) => r.repoId === target.repoId)
      ? roots.filter((r) => r.repoId !== target.repoId).map((r) => r.repoId)
      : [],
  );
  const [filters, setFilters] = useState<Record<string, string>>(
    target ? { [target.repoId]: target.branch } : {},
  );
  const [query, setQuery] = useState(emptyFilters);
  const [applied, setApplied] = useState(emptyFilters);
  useEffect(() => {
    const timer = setTimeout(() => setApplied(query), 180);
    return () => clearTimeout(timer);
  }, [query]);
  const [reload, setReload] = useState(0);
  const revision = JSON.stringify([
    roots.map((root) => [root.repoId, root.head]),
    project.branchRevision,
    reload,
  ]);
  const sources = roots
    .filter((root) => !hidden.includes(root.repoId))
    .map((root) => ({ root, branch: filters[root.repoId] ?? "" }));
  return (
    <section className="global-log" aria-label="Common Git Log">
      <IslandResizers />
      <ProjectBranches
        collapsible
        roots={roots}
        revision={revision}
        hidden={hidden}
        filters={filters}
        onChoose={(id, branch) => {
          setHidden((prev) => prev.filter((item) => item !== id));
          setFilters((prev) => ({ ...prev, [id]: branch }));
          setFocusRepo(id);
          setFocusRevision((n) => n + 1);
        }}
      />
      <section className="global-graph" aria-label="Commit Graph">
        <IslandResizers />
        <header>
          <LogRepositorySelector
            roots={roots}
            colors={colors}
            hidden={hidden}
            onChange={setHidden}
            onRefresh={() => setReload((n) => n + 1)}
          />
          <LogFilters
            query={query}
            onChange={(key, value) =>
              setQuery((prev) => ({ ...prev, [key]: value }))
            }
            onReset={() => {
              setQuery(emptyFilters);
              setFilters({});
            }}
          >
            <LogView {...columns} />
          </LogFilters>
        </header>
        <Timeline
          key={JSON.stringify([
            revision,
            focusRevision,
            applied,
            sources.map((s) => [s.root.repoId, s.branch]),
          ])}
          project={project}
          refresh={refresh}
          colors={colors}
          query={applied}
          columns={columns}
          focusRepo={focusRepo}
          sources={sources}
          openHistory={openHistory}
        />
      </section>
    </section>
  );
}
function Timeline({
  refresh,
  columns,
  colors,
  project,
  query,
  sources,
  focusRepo,
  openHistory,
}: Props & {
  columns: ColumnPreference;
  colors: ReadonlyMap<string, string>;
  query: typeof emptyFilters;
  sources: Source[];
  focusRepo?: string;
}) {
  const [pages, setPages] = useState<Record<string, LogPage>>({});
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<CommitSelection | null>(null);
  const [top, setTop] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const [parents, setParents] = useState<Record<string, string>>({});
  async function load(batch: Source[], live: () => boolean) {
    setBusy(true);
    setError("");
    try {
      const entries = await batches(
        batch,
        async ({ root, branch }) => {
          const id = root.repoId;
          const previous = pages[id];
          try {
            const page = await history.log(id, {
              branch,
              ...query,
              skip: previous?.commits.length ?? 0,
              cursor: previous?.cursor,
            });
            return [
              id,
              {
                ...page,
                commits: [...(previous?.commits ?? []), ...page.commits],
              },
            ] as [string, LogPage];
          } catch (e) {
            if (live())
              setError(
                (previous) =>
                  previous +
                  " " +
                  repositoryName(root.path) +
                  " · " +
                  errorText(e),
              );
            return null;
          }
        },
        live,
      );
      if (live())
        setPages((prev) => ({
          ...prev,
          ...Object.fromEntries(entries.filter((entry) => entry !== null)),
        }));
    } catch (e) {
      if (live()) setError(errorText(e));
    } finally {
      if (live()) setBusy(false);
    }
  }
  const mounted = useRef(true);
  useEffect(() => {
    let live = true;
    mounted.current = true;
    void load(sources, () => live);
    return () => {
      live = false;
      mounted.current = false;
    };
  }, []);
  const { rows, lanes, more } = useMemo(
    () =>
      globalGraph(
        sources.flatMap(({ root }) =>
          pages[root.repoId]
            ? [{ repoId: root.repoId, ...pages[root.repoId] }]
            : [],
        ),
      ),
    [pages, sources],
  );
  const first = rows.find((row) => row.repoId === focusRepo) ?? rows[0];
  const selection = selected ?? {
    keys: first ? [first.key] : [],
    anchor: first?.key ?? "",
  };
  useEffect(() => {
    if (!selected && first && focusRepo && list.current)
      list.current.scrollTop = Math.max(
        0,
        (rows.indexOf(first) - 2) * commitRowHeight,
      );
  }, [first?.key, focusRepo]);
  const ids = new Set(selection.keys);
  const chosen = rows.filter((row) => ids.has(row.key));
  const roots = new Map(project.roots.map((root) => [root.repoId, root]));
  const revisions = chosen.map(({ repoId, commit, key }) => ({
    repoId,
    repository: roots.get(repoId)!.path,
    commit,
    parent: parents[key] ?? commit.parents[0] ?? null,
  }));
  const { start, end, viewportHeight } = useVirtualCommitWindow(
    list,
    rows.length,
    top,
    6,
    0,
  );
  return (
    <>
      <LogColumns
        count={rows.length}
        lanes={lanes}
        columns={columns}
        className="global-timeline"
        list={list}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        footer={
          <>
            {error && <ErrorNotice message={error} />}
            {!busy && !error && !rows.length && (
              <p>{sources.length ? "No commits" : "Select a repository"}</p>
            )}

            {busy ? (
              <p>Loading history…</p>
            ) : (
              more.length > 0 && (
                <button
                  className="load-log"
                  onClick={() =>
                    void load(
                      sources.filter((s) => more.includes(s.root.repoId)),
                      () => mounted.current,
                    )
                  }
                >
                  Load more
                </button>
              )
            )}
          </>
        }
      >
        <VirtualCommitGaps
          count={rows.length}
          start={start}
          end={end}
          viewportHeight={viewportHeight}
        />
        {rows
          .slice(start, end)
          .map(({ repoId, commit, key, graph, laneRepos }, index) => {
            const root = roots.get(repoId)!;
            return (
              <button
                className="log-row"
                key={key}
                aria-pressed={ids.has(key)}
                data-selected-before={ids.has(rows[start + index - 1]?.key)}
                data-selected-after={ids.has(rows[start + index + 1]?.key)}
                aria-description={root.path + " · " + commit.oid}
                style={{ top: (start + index) * commitRowHeight }}
                onClick={(e) =>
                  setSelected(
                    selectCommit(
                      selection,
                      key,
                      rows.map((row) => row.key),
                      e.ctrlKey || e.metaKey,
                      e.shiftKey,
                    ),
                  )
                }
              >
                <GraphCell
                  fixedSpacing
                  row={graph}
                  lanes={lanes}
                  color={(lane) => colors.get(laneRepos[lane])!}
                  repository={repositoryName(root.path)}
                />
                <CommitLabels
                  visible={columns.visible}
                  commit={commit}
                  showRefs={false}
                />
              </button>
            );
          })}
      </LogColumns>
      <aside className="global-details" aria-label="Commit changes">
        <CommitChanges
          revisions={revisions}
          root={first ? roots.get(first.repoId) : undefined}
          refresh={refresh}
          projectId={project.repoId}
          openHistory={openHistory}
          onParent={(parent) =>
            setParents((prev) => ({ ...prev, [chosen[0].key]: parent }))
          }
        />
      </aside>
    </>
  );
}
export function ProjectBranches({
  roots,
  revision,
  hidden = [],
  collapsible = false,
  filters = {},
  onChoose,
}: {
  roots: Snapshot[];
  revision: string;
  hidden?: string[];
  collapsible?: boolean;
  filters?: Record<string, string>;
  onChoose: (repoId: string, branch: string) => void;
}) {
  const preferences = useBranchPreferences();
  const [refs, setRefs] = useState<Record<string, Branch[]>>({});
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  // Searching temporarily reveals matches without replacing the user's layout.
  const [searchExpanded, setSearchExpanded] = useState<Record<string, boolean>>(
    {},
  );
  const search = query.trim().toLowerCase();
  useEffect(() => {
    let live = true;
    setError("");
    setRefs({});
    void batches(
      roots,
      async (root) => {
        try {
          return [root.repoId, await history.branches(root.repoId)] as const;
        } catch (e) {
          if (live)
            setError(
              (previous) =>
                previous +
                " " +
                repositoryName(root.path) +
                " · " +
                errorText(e),
            );
          return [root.repoId, [] as Branch[]] as const;
        }
      },
      () => live,
    )
      .then((entries) => {
        if (live) setRefs(Object.fromEntries(entries));
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [revision]);
  return (
    <aside className="project-branches" aria-label="Branches">
      <input
        aria-label="Search all branches"
        placeholder="Search branches"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setSearchExpanded({});
        }}
      />
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      {roots.map((root) => {
        const id = root.repoId;
        const included = !hidden.includes(id);
        if (!search && !included) return null;
        const open =
          !collapsible ||
          (search ? (searchExpanded[id] ?? true) : !!expanded[id]);
        const branches =
          open || search
            ? (refs[id] ?? []).filter(
                (branch) =>
                  branch.kind !== "tag" &&
                  (!search || branch.name.toLowerCase().includes(search)),
              )
            : [];
        if (search && !branches.length) return null;
        const update = search ? setSearchExpanded : setExpanded;
        const selectedRef = filters[id];
        return (
          <RepositoryBranches
            key={id}
            disclosure={
              collapsible
                ? {
                    expanded: open,
                    toggle: () =>
                      update((previous) => ({ ...previous, [id]: !open })),
                  }
                : undefined
            }
            root={root}
            active={included && !selectedRef}
            included={collapsible ? included : undefined}
            viewedBranch={
              selectedRef?.replace(/^refs\/(heads|remotes)\//, "") ||
              root.branch
            }
            choose={() => onChoose(id, "")}
            branches={branches}
            saved={savedBranches(savedFor(preferences, root, roots), branches)}
            query={query}
            renderBranch={(branch) => (
              <button
                key={branch.refName}
                className="menu-row branch-filter"
                aria-current={branch.current || undefined}
                data-hint={root.path + " · " + branch.refName}
                aria-pressed={selectedRef === branch.refName}
                onClick={() => onChoose(id, branch.refName)}
              >
                <BranchLabel branch={branch} />
              </button>
            )}
          />
        );
      })}
    </aside>
  );
}
