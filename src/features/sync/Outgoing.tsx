import { commitRowHeight } from "../../theme/metrics";
import {
  VirtualCommitGaps,
  useVirtualCommitWindow,
} from "../../shared/VirtualCommitGaps";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { IslandResizers } from "../../shared/IslandResizers";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { history, type Commit } from "../../ipc/history";
import { errorText, type Snapshot } from "../../ipc/repository";
import { ChangesTree } from "../changes/ChangesTree";
import { openCommitDiff } from "../changes/DiffWindow";
import {
  changeGroups,
  selectCommit,
  type CommitContext,
  type CommitSelection,
  type ChangeFile,
} from "../changes/model";
import { GraphCell } from "../log/GraphCell";
import { graph } from "../log/graph";
import "./outgoing.css";

type Props = {
  projectId: string;
  root: Snapshot;
  commits: Commit[];
  truncated: boolean;
  direction?: "outgoing" | "incoming";
  placeholder?: string;
  render?: (graph: ReactNode, tree: ReactNode) => ReactNode;
};
export function Outgoing({
  projectId,
  root,
  commits,
  truncated,
  direction = "outgoing",
  placeholder,
  render,
}: Props) {
  const scope = JSON.stringify([
    projectId,
    root.repoId,
    root.generation,
    direction,
    placeholder,
    commits.map((commit) => [commit.oid, commit.parents]),
  ]);
  const initial = {
    keys: commits[0] ? [commits[0].oid] : [],
    anchor: commits[0]?.oid ?? "",
  };
  const [picked, setPicked] = useState<{
    scope: string;
    value: CommitSelection;
  }>({ scope, value: initial });
  const selection = picked.scope === scope ? picked.value : initial;
  const [parentState, setParents] = useState<{
    scope: string;
    value: Record<string, string>;
  }>({ scope, value: {} });
  const parents = parentState.scope === scope ? parentState.value : {};
  const [loaded, setLoaded] = useState<{
    key: string;
    contexts: CommitContext[];
  }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const [retry, setRetry] = useState(0);
  const [top, setTop] = useState(0);
  const [pendingFocus, setPendingFocus] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const selectedIds = new Set(selection.keys);
  const selected = commits.filter((commit) => selectedIds.has(commit.oid));
  const contextKey = JSON.stringify([
    scope,
    selected.map((commit) => [
      commit.oid,
      parents[commit.oid] ?? commit.parents[0] ?? null,
    ]),
  ]);
  const error = failure?.key === contextKey ? failure.message : "";
  useEffect(() => {
    setTop(0);
    if (list.current) list.current.scrollTop = 0;
  }, [scope]);
  useEffect(() => {
    if (placeholder) return;
    let live = true;
    setFailure(undefined);
    async function read() {
      const contexts: CommitContext[] = [];
      try {
        for (let offset = 0; offset < selected.length && live; offset += 4) {
          contexts.push(
            ...(await Promise.all(
              selected.slice(offset, offset + 4).map(async (commit) => {
                const parent = parents[commit.oid] ?? commit.parents[0] ?? null;
                const details = await history.details(
                  root.repoId,
                  commit.oid,
                  parent,
                );
                return {
                  repoId: root.repoId,
                  repository: root.path,
                  oid: commit.oid,
                  parent,
                  commit,
                  subject: commit.subject,
                  files: details.files,
                };
              }),
            )),
          );
        }
        if (live) setLoaded({ key: contextKey, contexts });
      } catch (problem) {
        if (live) {
          setLoaded(undefined);
          setFailure({ key: contextKey, message: errorText(problem) });
        }
      }
    }
    void read();
    return () => {
      live = false;
    };
  }, [contextKey, retry]);
  useLayoutEffect(() => {
    if (!pendingFocus) return;
    const button = buttons.current.get(pendingFocus);
    if (button) {
      button.focus({ preventScroll: true });
      setPendingFocus("");
    }
  }, [pendingFocus, top]);
  const rows = useMemo(() => graph(commits), [commits]);
  const lanes = rows.reduce(
    (count, row) => Math.max(count, row.before.length, row.after.length),
    1,
  );
  const contexts = loaded?.key === contextKey ? loaded.contexts : undefined;
  function choose(oid: string, toggle = false, range = false) {
    setPicked((previous) => ({
      scope,
      value: selectCommit(
        previous.scope === scope ? previous.value : initial,
        oid,
        commits.map((commit) => commit.oid),
        toggle,
        range,
      ),
    }));
  }
  function show(files: ChangeFile[]) {
    void openCommitDiff(projectId, files).catch((problem) =>
      setFailure({ key: contextKey, message: errorText(problem) }),
    );
  }
  const { start, end, viewportHeight } = useVirtualCommitWindow(
    list,
    commits.length,
    top,
    5,
    0,
  );
  const title = direction === "outgoing" ? "Outgoing" : "Incoming";
  const graphPanel = (
    <section className="outgoing-graph" aria-label={title + " commits"}>
      <div className="outgoing-heading">
        <h3>{title} commits</h3>
        <small>
          {placeholder
            ? ""
            : `${truncated ? "200+" : commits.length} · ${selected.length} selected`}
        </small>
      </div>
      {!!commits.length && !truncated && (
        <p className="outgoing-caption">
          {direction === "outgoing"
            ? "Selection previews files. Push sends the entire branch."
            : "Selection previews files. Pull integrates the upstream branch."}
        </p>
      )}
      {truncated && (
        <p className="outgoing-caption" role="status">
          Only the first 200 {direction} commits are shown.{" "}
          {direction === "outgoing"
            ? "Push includes the full branch."
            : "Pull integrates the full branch."}
        </p>
      )}
      {placeholder ? (
        <p className="outgoing-empty" role="status">
          {placeholder}
        </p>
      ) : !commits.length ? (
        <p className="outgoing-empty">No {direction} commits.</p>
      ) : (
        <div
          className="outgoing-list"
          ref={list}
          data-scroll-list
          onScroll={(event) => setTop(event.currentTarget.scrollTop)}
        >
          <div
            style={{
              height: commits.length * commitRowHeight,
              position: "relative",
            }}
          >
            <VirtualCommitGaps
              count={commits.length}
              start={start}
              end={end}
              viewportHeight={viewportHeight}
            />
            {commits.slice(start, end).map((commit, index) => (
              <button
                key={commit.oid}
                ref={(element) => {
                  if (element) buttons.current.set(commit.oid, element);
                  else buttons.current.delete(commit.oid);
                }}
                className="outgoing-row"
                aria-pressed={selectedIds.has(commit.oid)}
                data-selected-before={selectedIds.has(
                  commits[start + index - 1]?.oid,
                )}
                data-selected-after={selectedIds.has(
                  commits[start + index + 1]?.oid,
                )}
                data-hint={
                  commit.oid + " · " + commit.subject + " · " + commit.author
                }
                style={{ top: (start + index) * commitRowHeight }}
                onClick={(event) =>
                  choose(
                    commit.oid,
                    event.ctrlKey || event.metaKey,
                    event.shiftKey,
                  )
                }
                onKeyDown={(event) => {
                  if (event.key !== "ArrowDown" && event.key !== "ArrowUp")
                    return;
                  event.preventDefault();
                  const target = Math.max(
                    0,
                    Math.min(
                      commits.length - 1,
                      start + index + (event.key === "ArrowDown" ? 1 : -1),
                    ),
                  );
                  const next = commits[target];
                  if (!next) return;
                  choose(
                    next.oid,
                    event.ctrlKey || event.metaKey,
                    event.shiftKey,
                  );
                  const viewport = list.current;
                  if (viewport) {
                    const height = viewport.clientHeight || 180;
                    const position = target * commitRowHeight;
                    const nextTop =
                      position < viewport.scrollTop
                        ? position
                        : position + commitRowHeight >
                            viewport.scrollTop + height
                          ? position + commitRowHeight - height
                          : viewport.scrollTop;
                    viewport.scrollTop = nextTop;
                    setTop(nextTop);
                  }
                  setPendingFocus(next.oid);
                }}
              >
                <GraphCell row={rows[start + index]} lanes={lanes} />
                <span>{commit.subject}</span>
                <small>{commit.author}</small>
                <code>{commit.oid.slice(0, 8)}</code>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
  const fileCount = contexts?.reduce(
    (count, context) => count + context.files.length,
    0,
  );
  const treePanel = (
    <section className="outgoing-tree" aria-label={title + " files"}>
      <div className="outgoing-heading">
        <h3>Changed files</h3>
        <small>
          {contexts && (
            <>
              {fileCount} {fileCount === 1 ? "file" : "files"}
            </>
          )}
        </small>
      </div>
      <div className="outgoing-parents">
        {selected
          .filter((commit) => commit.parents.length > 1)
          .map((commit) => (
            <label key={commit.oid}>
              Parent of {commit.oid.slice(0, 8)}{" "}
              <select
                aria-label={"Parent of " + commit.oid}
                value={parents[commit.oid] ?? commit.parents[0]}
                onChange={(event) => {
                  const value = event.target.value;
                  setParents((previous) => ({
                    scope,
                    value: {
                      ...(previous.scope === scope ? previous.value : {}),
                      [commit.oid]: value,
                    },
                  }));
                }}
              >
                {commit.parents.map((parent, index) => (
                  <option key={parent} value={parent}>
                    {index + 1} · {parent.slice(0, 12)}
                  </option>
                ))}
              </select>
            </label>
          ))}
      </div>
      {error && (
        <ErrorNotice
          message={error}
          onDismiss={contexts ? () => setFailure(undefined) : undefined}
        />
      )}
      {placeholder ? (
        <p className="outgoing-empty">
          Select a commit to see its changed files.
        </p>
      ) : contexts ? (
        <ChangesTree
          key={contextKey}
          groups={changeGroups(contexts)}
          onOpen={(file) => show([file])}
          showDiff={fileCount ? show : undefined}
        />
      ) : error ? (
        <button
          className="outgoing-retry"
          onClick={() => setRetry((value) => value + 1)}
        >
          Retry loading changes
        </button>
      ) : (
        <p className="outgoing-empty" role="status">
          Loading changes…
        </p>
      )}
    </section>
  );
  return render ? (
    render(graphPanel, treePanel)
  ) : (
    <section className="outgoing" aria-label={title + " changes"}>
      <IslandResizers />
      {graphPanel}
      {treePanel}
    </section>
  );
}
