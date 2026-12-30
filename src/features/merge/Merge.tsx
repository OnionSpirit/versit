import { useEffect, useRef, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { RepositoryLabel } from "../../shared/ScrollingLabel";
import { repositoryName } from "../../repositoryView";
import { errorText, type Snapshot } from "../../ipc/repository";
import { merge, type MergeState } from "../../ipc/merge";
import { replay } from "../../ipc/replay";
import {
  runOperation,
  dismissOperation,
  useOperation,
} from "../sync/operations";
import "./merge.css";

const titles = {
  idle: "Merge",
  merge: "Unfinished merge",
  rebase: "Rebase paused",
  cherryPick: "Cherry-pick paused",
  revert: "Revert paused",
  dropRestore: "Restore local changes after Drop",
  unmerged: "Conflicts without a merge operation",
  unsupported: "Unsupported operation",
};
type Action = "continue" | "abort" | "skip" | "amend";

export function Interrupted({
  root,
  state,
  refresh,
  onBusy,
  resolve,
  selector,
}: {
  root: Snapshot;
  state: MergeState;
  refresh: () => Promise<void>;
  onBusy?: (busy: boolean) => void;
  resolve: (id: string) => void | Promise<void>;
  selector?: ReactNode;
}) {
  const [action, confirm] = useState<Action>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const op = useOperation(root.repoId);
  const [pending, setPending] = useState(false);
  const flight = useRef(false);
  const busy = pending || !!op?.running;
  const kind =
    state.kind === "rebase" ||
    state.kind === "cherryPick" ||
    state.kind === "revert"
      ? state.kind
      : state.kind === "dropRestore"
        ? "drop"
        : "merge";
  const isMerge = state.kind === "merge";
  const label = kind === "cherryPick" ? "cherry-pick" : kind;
  useEffect(() => {
    onBusy?.(busy);
    return () => onBusy?.(false);
  }, [onBusy, busy]);
  async function mutate() {
    if (!action || busy || flight.current) return;
    flight.current = true;
    setPending(true);
    try {
      await runOperation(
        root,
        kind,
        async () => {
          if (isMerge && (action === "abort" || action === "continue"))
            await merge.change(root, {
              kind: action,
              token: state.token,
              confirmed: true,
            });
          else if (!isMerge)
            await replay.change(
              root,
              action === "amend"
                ? {
                    kind: "amend",
                    token: state.token,
                    confirmed: true,
                    message: message.trim() || undefined,
                  }
                : { kind: action, token: state.token, confirmed: true },
            );
          return {
            message:
              action === "abort"
                ? "Operation aborted."
                : action === "amend"
                  ? "Commit amended."
                  : "Git operation updated.",
          };
        },
        refresh,
      );
    } finally {
      confirm(undefined);
      setPending(false);
      flight.current = false;
    }
  }
  const allowed: Partial<Record<Action, boolean>> = {
    continue: state.canContinue && !state.conflicts.length,
    abort: state.canAbort,
    skip: state.canSkip,
    amend: state.canAmend,
  };
  const labels = {
    continue: isMerge ? "Complete merge" : "Continue " + label,
    abort: "Abort " + label,
    skip: "Skip commit",
    amend: "Amend commit",
  };
  return (
    <section
      className="merge-dialog interrupted-operation"
      aria-label={isMerge ? "Merge" : titles[state.kind]}
      onKeyDown={(e) => {
        if (e.key === "Escape" && action && !busy) {
          e.preventDefault();
          e.stopPropagation();
          confirm(undefined);
        }
      }}
    >
      <div className="integration-toolbar">
        <strong>{titles[state.kind]}</strong>
        {selector ?? (
          <span className="replay-repository">
            <RepositoryLabel
              name={repositoryName(root.path)}
              branch={root.branch}
            />
          </span>
        )}
        <button
          className="merge-refresh"
          aria-label="Refresh"
          disabled={busy}
          onClick={() => {
            confirm(undefined);
            void refresh().catch((e) => setError(errorText(e)));
          }}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      {op?.error && op.kind === kind && (
        <ErrorNotice
          message={op.error}
          onDismiss={() => dismissOperation(root.repoId)}
        />
      )}
      <div className="interrupted-body">
        <p>
          HEAD <code>{state.head ?? root.head ?? "No commit"}</code>
        </p>
        {state.other && (
          <p>
            {kind === "rebase"
              ? "Replayed commit"
              : kind === "cherryPick"
                ? "Picked commit"
                : kind === "revert"
                  ? "Reverted commit"
                  : kind === "drop"
                    ? "Stashed changes"
                    : "Other side"}{" "}
            <code>{state.other}</code>
          </p>
        )}
        {state.diagnostic && <p role="status">{state.diagnostic}</p>}
        {state.canAmend && (
          <p>
            Git stopped for editing. Amend tracked changes here, or continue
            without changing this commit.
          </p>
        )}
        {state.kind === "unmerged" && (
          <p>Resolve each file separately. Applying a stash keeps its entry.</p>
        )}
        {!!state.conflicts.length && (
          <>
            <h3>Unresolved paths</h3>
            <ul>
              {state.conflicts.map((p) => {
                const matches = root.files.filter((f) => f.path === p);
                return (
                  <li key={p}>
                    {p}{" "}
                    {matches.length === 1 && state.kind !== "unsupported" ? (
                      <button
                        className="merge-resolve"
                        disabled={busy}
                        onClick={() =>
                          void Promise.resolve(resolve(matches[0].id)).catch(
                            (e) => setError(errorText(e)),
                          )
                        }
                      >
                        Resolve
                      </button>
                    ) : (
                      <span>Resolve using Git, then refresh.</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {action && allowed[action] ? (
          <section role="alertdialog" aria-label={labels[action]}>
            <strong>{labels[action]}</strong>
            <p>
              {kind === "drop"
                ? action === "abort"
                  ? "Return to the original branch tip and restore the saved local changes. Conflict resolutions will be lost."
                  : state.canAbort
                    ? "Finish restoring your local changes with the resolved files. The backup remains in Stash."
                    : state.diagnostic
                : action === "abort"
                  ? "Git will abort the " +
                    label +
                    ". Changes to affected files and conflict resolutions may be lost. Copy any edits you need before confirming."
                  : action === "skip"
                    ? "Git will discard the current commit and any conflict resolutions for this step."
                    : action === "amend"
                      ? "Replace this commit with all tracked changes listed below. Untracked files are not included."
                      : isMerge
                        ? "The merge commit will include the entire current index. Review all staged paths. Changelist selections do not apply."
                        : "Git will continue with the current index and apply any remaining commits."}
            </p>
            <ul>
              {root.files.map((file) => (
                <li key={file.id}>{file.path}</li>
              ))}
            </ul>
            {action === "amend" && (
              <textarea
                value={message}
                placeholder="Keep the current commit message"
                aria-label="New commit message"
                onChange={(event) => setMessage(event.target.value)}
              />
            )}
            <div className="merge-actions">
              <button
                autoFocus
                disabled={busy}
                onClick={() => confirm(undefined)}
              >
                Go back
              </button>
              <button
                className="merge-confirm primary"
                disabled={busy}
                onClick={() => void mutate()}
              >
                {action === "abort"
                  ? "Confirm abort"
                  : action === "skip"
                    ? "Confirm skip"
                    : action === "amend"
                      ? "Confirm amend"
                      : isMerge
                        ? "Create merge commit"
                        : "Confirm continue"}
              </button>
            </div>
          </section>
        ) : (
          <div className="merge-actions">
            {(["amend", "continue", "skip", "abort"] as const).map(
              (item) =>
                allowed[item] && (
                  <button
                    className={
                      "merge-" + item + (item === "continue" ? " primary" : "")
                    }
                    key={item}
                    disabled={busy}
                    onClick={() => confirm(item)}
                  >
                    {labels[item]}…
                  </button>
                ),
            )}
          </div>
        )}
      </div>
    </section>
  );
}
