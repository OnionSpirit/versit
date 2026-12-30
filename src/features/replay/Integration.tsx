import { viewState, observe, viewRef, type View } from "@ui/bindings";
import {
  ArrowRight,
  GitMerge,
  GitPullRequestArrow,
  ListOrdered,
  RefreshCw,
  X,
} from "@ui/icons";
import { history, type Branch } from "../../ipc/history";
import { type Snapshot, errorText } from "../../ipc/repository";
import {
  replay,
  type ReplayRequest,
  type ReplayPreview,
  type ReplayStep,
} from "../../ipc/replay";
import { merge } from "../../ipc/merge";
import { openConflictWindow } from "../../ipc/windows";
import { repositoryName } from "../../repositoryView";
import { RepositoryLabel, ScrollingLabel } from "../../shared/ScrollingLabel";
import { IslandResizers } from "../../shared/IslandResizers";
import { ErrorNotice } from "../../shared/ErrorNotice";
import {
  dismissOperation,
  runOperation,
  useOperation,
} from "../sync/operations";
import { BranchPicker, canSwitch } from "./BranchPicker";
import { Plan, planProblem } from "./Plan";
import { Interrupted } from "../merge/Merge";
import "./replay.css";

export const integrationKinds = [
  ["rebase", GitPullRequestArrow, "Rebase"],
  ["merge", GitMerge, "Merge"],
] as const;
export type IntegrationKind = (typeof integrationKinds)[number][0];
type Props = {
  root: Snapshot;
  kind: IntegrationKind;
  initialTarget?: string;
  quickClose?: () => void;
  refresh: () => Promise<void>;
  onBusy?: (busy: boolean) => void;
  resolve?: (fileId: string) => void;
  selector?: View;
};
export function Integration(props: Props) {
  const { root, kind } = props;
  const key = [root.repoId, root.generation, root.operation?.token, kind].join(
    "/",
  );
  if (root.operation && root.operation.kind !== "idle")
    return (
      <Interrupted
        key={key}
        {...props}
        state={root.operation}
        resolve={
          props.resolve ?? ((fileId) => openConflictWindow(root.repoId, fileId))
        }
      />
    );
  return <ChooseBranches key={key} {...props} />;
}

function ChooseBranches({
  root,
  kind,
  refresh,
  onBusy,
  initialTarget,
  quickClose,
  selector,
}: Props) {
  const rebase = kind === "rebase";
  const title = rebase ? "Rebase" : "Merge";
  const [branches, setBranches] = viewState<Branch[]>([]);
  const [local, setLocal] = viewState("");
  const [target, setTarget] = viewState(initialTarget ?? "");
  const [interactive, setInteractive] = viewState(false);
  const [preview, setPreview] = viewState<ReplayPreview>();
  const [steps, setSteps] = viewState<ReplayStep[]>([]);
  const [error, setError] = viewState("");
  const [pending, setPending] = viewState(false);
  const [loading, setLoading] = viewState(true);
  const [revision, setRevision] = viewState(0);
  const op = useOperation(root.repoId);
  const busy = pending || !!op?.running;
  const flight = viewRef(false);
  observe(() => {
    onBusy?.(busy);
    return () => onBusy?.(false);
  }, [busy, onBusy]);
  observe(() => {
    let live = true;
    setLoading(true);
    void history
      .branches(root.repoId)
      .then((list) => {
        if (!live) return;
        setBranches(list);
        const current = list.find((b) => b.current && canSwitch(b));
        setLocal((previous) =>
          list.some((b) => b.refName === previous && canSwitch(b))
            ? previous
            : (current?.refName ?? ""),
        );
        setTarget((previous) =>
          list.some((b) => b.refName === previous) ? previous : "",
        );
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [root.repoId, revision]);
  const branch = branches.find((b) => b.refName === local);
  const other = branches.find((b) => b.refName === target);
  const different = branch && other && branch.refName !== other.refName;
  const valid = different && canSwitch(branch) && !other.readOnly;
  const regularMerge = !rebase && branch?.current;
  const names = [branch?.name, other?.name];
  const clean = !root.files.length;
  async function inspect() {
    if (!valid || flight.current || busy) return;
    setError("");
    setPending(true);
    flight.current = true;
    const request: ReplayRequest = rebase
      ? { kind: "rebase", branch: local, onto: target, interactive }
      : { kind: "merge", branch: local, source: target };
    try {
      if (regularMerge) {
        const value = await merge.preview(root, target);
        setPreview({
          ...value,
          request,
          branchOid: value.head,
          targetOid: value.oid,
          currentBranch: root.branch,
          commits: [],
        });
      } else {
        const value = await replay.preview(root, request);
        setPreview(value);
        setSteps(value.commits.map((c) => ({ oid: c.oid, action: "pick" })));
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      flight.current = false;
      setPending(false);
    }
  }
  // Menu actions already provide both refs. Only the read-only preview runs
  // automatically, once per snapshot. Apply uses the same token as the workspace.
  const inspected = viewRef(false);
  observe(() => {
    if (!quickClose || inspected.current || busy || loading || !clean || !valid)
      return;
    inspected.current = true;
    void inspect();
  }, [quickClose, busy, loading, clean, valid]);
  async function start() {
    if (!preview || busy || flight.current || !valid) return;
    setPending(true);
    flight.current = true;
    try {
      const ok = await runOperation(
        root,
        kind,
        async () => {
          if (regularMerge)
            await merge.change(root, {
              kind: "start",
              source: target,
              token: preview.token,
            });
          else
            await replay.change(root, {
              kind: "start",
              token: preview.token,
              request: preview.request,
              steps: interactive ? steps : undefined,
            });
          return { message: title + " started on " + branch.name + "." };
        },
        refresh,
      );
      setPreview(undefined);
      if (ok && quickClose) quickClose();
      else if (ok) setRevision((v) => v + 1);
    } finally {
      setPending(false);
      flight.current = false;
    }
  }
  function reset() {
    setPreview(undefined);
    setError("");
  }
  const Icon = rebase ? GitPullRequestArrow : GitMerge;
  if (quickClose) {
    const current = branch?.name ?? root.branch;
    const destination =
      other?.name ?? initialTarget?.replace(/^refs\/(heads|remotes)\//, "");
    const reason =
      error ||
      (!clean
        ? "Commit or stash your changes before continuing."
        : loading
          ? "Checking branches…"
          : !valid
            ? "Refresh and choose two different available branches."
            : op?.kind === kind && op.error && !preview
              ? op.error
              : !preview
                ? "Checking revisions…"
                : rebase
                  ? "The current branch will be rewritten. Commit IDs may change."
                  : preview.mode === "upToDate"
                    ? "Already merged."
                    : preview.mode === "fastForward"
                      ? "Git will fast-forward the current branch."
                      : "Git will prepare a merge. Confirm the merge commit separately.");
    return (
      <>
        <div className="integration-toolbar">
          <strong>
            <Icon size={18} />
            {title}
          </strong>
          <span className="replay-repository">
            <RepositoryLabel
              name={repositoryName(root.path)}
              branch={root.branch}
            />
          </span>
          <button aria-label="Close" disabled={busy} onClick={quickClose}>
            <X size={17} />
          </button>
        </div>
        <section className="quick-summary">
          <p className="quick-direction">
            {title} <strong>{rebase ? current : destination}</strong>{" "}
            {rebase ? "onto" : "into"}{" "}
            <strong>{rebase ? destination : current}</strong>?
          </p>
          <p role="status">{reason}</p>
        </section>
        <div className="quick-controls">
          <button onClick={quickClose} disabled={busy}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!preview || busy || !valid || preview.mode === "upToDate"}
            onClick={() => void start()}
          >
            Apply
          </button>
        </div>
      </>
    );
  }
  return (
    <section
      className="integration-workspace"
      aria-label={title}
      aria-busy={busy}
      onKeyDown={(e) => {
        if (e.key === "Escape" && preview && !busy) {
          e.preventDefault();
          e.stopPropagation();
          reset();
        }
      }}
    >
      <div className="integration-toolbar">
        <strong>
          <Icon size={18} />
          {title}
        </strong>
        {selector ?? (
          <span className="replay-repository">
            <RepositoryLabel
              name={repositoryName(root.path)}
              branch={root.branch}
            />
          </span>
        )}
        {rebase && (
          <button
            className="interactive-toggle"
            aria-pressed={interactive}
            disabled={busy || !!preview}
            onClick={() => setInteractive(!interactive)}
          >
            <ListOrdered size={16} />
            Interactive
          </button>
        )}
        <button
          disabled={busy}
          aria-label="Refresh branches"
          data-hint="Refresh branches"
          onClick={() => {
            reset();
            void refresh()
              .then(() => setRevision((v) => v + 1))
              .catch((e) => setError(errorText(e)));
          }}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      {op?.kind === kind && op.error && (
        <ErrorNotice
          message={op.error}
          onDismiss={() => dismissOperation(root.repoId)}
        />
      )}
      {op?.kind === kind && op.message && !preview && (
        <p role="status">{op.message}</p>
      )}
      {preview ? (
        <div className="replay-review merge-preview-details">
          <div className="replay-summary">
            <strong>{rebase ? "Rebase" : "Merge"}</strong>
            <span>{rebase ? names[0] : names[1]}</span>
            <code>{rebase ? preview.branchOid : preview.targetOid}</code>
            <strong>{rebase ? "onto" : "into"}</strong>
            <span>{rebase ? names[1] : names[0]}</span>
            <code>{rebase ? preview.targetOid : preview.branchOid}</code>
            {!branch?.current && (
              <p>
                Git will switch from {root.branch} to {branch?.name} first. The
                working copy will stay on {branch?.name}.
              </p>
            )}
            <p>
              {rebase
                ? "This rewrites the selected branch. Existing commit IDs may change."
                : preview.mode === "fastForward"
                  ? "Fast-forward moves HEAD without creating a merge commit."
                  : preview.mode === "upToDate"
                    ? "Already merged."
                    : "Git will prepare a merge. Creating the merge commit requires separate confirmation."}
            </p>
          </div>
          {interactive ? (
            <Plan
              steps={steps}
              preview={preview}
              change={setSteps}
              disabled={busy}
            />
          ) : (
            <div className="replay-changes" data-scroll-list>
              {!!preview.commits.length && (
                <>
                  <strong>Commits · {preview.commits.length}</strong>
                  {preview.commits.map((c) => (
                    <div key={c.oid}>
                      <code>{c.oid.slice(0, 10)}</code>
                      <ScrollingLabel>{c.subject}</ScrollingLabel>
                      <small>{c.author}</small>
                    </div>
                  ))}
                </>
              )}
              {!!preview.paths.length && (
                <>
                  <strong>Changed paths · {preview.paths.length}</strong>
                  {preview.paths.map((path, i) => (
                    <div key={i}>{path}</div>
                  ))}
                </>
              )}
              {!preview.paths.length && !preview.commits.length && (
                <p>No changes to display.</p>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="integration-pickers">
          <IslandResizers />
          <BranchPicker
            root={root}
            label={rebase ? "Branch to rebase" : "Merge into"}
            value={local}
            localOnly
            branches={branches}
            disabled={busy}
            onSelect={setLocal}
          />
          <BranchPicker
            root={root}
            label={rebase ? "Rebase onto" : "Merge from"}
            value={target}
            branches={branches}
            disabled={busy}
            onSelect={setTarget}
          />
        </div>
      )}
      <div className="integration-footer">
        <span role="status">
          {loading ? (
            "Loading branches…"
          ) : !clean ? (
            "Commit or stash your changes before continuing."
          ) : !branch ? (
            "Choose a local branch."
          ) : !other ? (
            rebase ? (
              "Choose the new base."
            ) : (
              "Choose a branch to merge."
            )
          ) : !different ? (
            "Select two different branches."
          ) : preview ? null : (
            <>
              {rebase ? names[0] : names[1]} <ArrowRight size={14} />{" "}
              {rebase ? names[1] : names[0]}
            </>
          )}
        </span>
        {preview ? (
          <>
            <button disabled={busy} onClick={reset}>
              Back
            </button>
            <button
              className={kind + "-start primary"}
              disabled={
                busy ||
                preview.mode === "upToDate" ||
                !!(interactive && planProblem(steps))
              }
              onClick={() => void start()}
            >
              Start {kind}
            </button>
          </>
        ) : (
          <button
            className={kind + "-preview primary"}
            disabled={busy || loading || !valid || !clean}
            onClick={() => void inspect()}
          >
            {interactive ? "Edit sequence" : "Preview " + kind}
          </button>
        )}
      </div>
    </section>
  );
}

export function IntegrationDialog({
  close,
  ...props
}: Props & { close: () => void }) {
  const ref = viewRef<HTMLDialogElement>(null);
  const [busy, setBusy] = viewState(false);
  observe(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="integration-dialog confirmation-tile"
      aria-label={props.kind === "merge" ? "Confirm merge" : "Confirm rebase"}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <ChooseBranches
        key={[
          props.root.repoId,
          props.root.generation,
          props.kind,
          props.initialTarget,
        ].join("/")}
        {...props}
        quickClose={close}
        onBusy={setBusy}
      />
    </dialog>
  );
}
