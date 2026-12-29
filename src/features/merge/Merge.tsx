import { ErrorNotice } from "../../shared/ErrorNotice";
import { repositoryName } from "../../repositoryView";
import {
  dismissOperation,
  runOperation,
  useOperation,
} from "../sync/operations";
import { useEffect, useRef, useState } from "react";
import { history, type Branch } from "../../ipc/history";
import { merge, type MergeAction, type MergePreview } from "../../ipc/merge";
import { errorText, type Entry, type Snapshot } from "../../ipc/repository";
import "./merge.css";
export function Merge({
  root,
  onBusy,
  refresh,
  resolve,
}: {
  root: Snapshot;
  onBusy?: (busy: boolean) => void;
  refresh: () => Promise<void>;
  resolve: (file: Entry) => void;
}) {
  const flight = useRef(false);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [confirmation, setConfirmation] = useState<{
    kind: "continue" | "abort";
    token: string;
    generation: string;
    files: Entry[];
  } | null>(null);
  const [pending, setBusy] = useState(false);
  const operation = useOperation(root.repoId);
  const outcome = operation?.kind === "merge" ? operation : undefined;
  const busy = pending || !!operation?.running;
  const [error, setError] = useState("");
  const state = root.operation;
  const idle = state?.kind === "idle";
  const version = root.repoId + "/" + root.generation + "/" + state?.token;
  const currentVersion = useRef(version);
  currentVersion.current = version;
  useEffect(() => {
    onBusy?.(busy);
  }, [busy, onBusy]);
  useEffect(() => {
    let live = true;
    setPreview(null);
    setConfirmation(null);
    void history
      .branches(root.repoId)
      .then((list) => {
        if (live)
          setBranches(
            list.filter((b) => b.kind !== "tag" && !b.current && !b.readOnly),
          );
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [root.repoId, root.generation, state?.token]);
  async function mutate(action: MergeAction) {
    if (flight.current || busy) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await runOperation(
        root,
        "merge",
        () => merge.change(root, action),
        refresh,
      );
    } finally {
      setPreview(null);
      setConfirmation(null);
      flight.current = false;
      setBusy(false);
    }
  }
  async function inspect() {
    if (flight.current || !source) return;
    flight.current = true;
    setBusy(true);
    setError("");
    const started = currentVersion.current;
    try {
      const next = await merge.preview(root, source);
      if (started === currentVersion.current) setPreview(next);
    } catch (e) {
      setError(errorText(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const names = {
    idle: "Merge",
    merge: "Unfinished merge",
    rebase: "Rebase",
    cherryPick: "Cherry-pick",
    revert: "Revert",
    unmerged: "Conflicts without a merge operation",
    unsupported: "Unsupported operation",
  };
  return (
    <section
      className="merge-dialog"
      aria-label="Merge"
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirmation && !busy) {
          event.preventDefault();
          setConfirmation(null);
        }
      }}
    >
      <header>
        <h2>{state ? names[state.kind] : "Checking Git state"}</h2>
        <button
          className="merge-refresh"
          disabled={busy}
          onClick={() => {
            setError("");
            setPreview(null);
            setConfirmation(null);
            void refresh().catch((e) => setError(errorText(e)));
          }}
        >
          Refresh
        </button>
      </header>
      <p>
        {repositoryName(root.path)} · {root.branch}
      </p>
      <p>
        HEAD <code>{state?.head ?? root.head ?? "No commit"}</code>
      </p>
      {state?.other && (
        <p>
          {state.kind === "rebase" ? "Replayed commit" : "Other side"}{" "}
          <code>{state.other}</code>
        </p>
      )}
      {state?.kind === "rebase" && (
        <p>
          Ours is the current rebase base (HEAD). Theirs is the replayed commit.
        </p>
      )}
      {state?.diagnostic && <p role="status">{state.diagnostic}</p>}
      {outcome?.error && (
        <ErrorNotice
          key={outcome.id}
          message={outcome.error}
          onDismiss={() => dismissOperation(root.repoId)}
        />
      )}
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      {idle && (
        <fieldset disabled={busy}>
          <label>
            Source{" "}
            <select
              className="merge-source"
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPreview(null);
              }}
            >
              <option value="">Select branch</option>
              {branches.map((b) => (
                <option key={b.refName} value={b.refName}>
                  {b.refName}
                </option>
              ))}
            </select>
          </label>
          <button
            className="merge-preview"
            disabled={!source}
            onClick={() => void inspect()}
          >
            Preview merge
          </button>
          <p>
            Start a merge from a clean working copy. Review and save your local
            changes.
          </p>
        </fieldset>
      )}
      {idle && preview && (
        <section className="merge-preview-details">
          <p>
            Source <code>{preview.source}</code>
          </p>
          <p>
            Commit <code>{preview.oid}</code>
          </p>
          <p>
            Current commit <code>{preview.head}</code>
          </p>
          <p>
            {preview.mode === "fastForward"
              ? "Fast-forward moves HEAD without creating a merge commit."
              : preview.mode === "upToDate"
                ? "Already merged."
                : "Git will prepare a merge. Creating the merge commit requires separate confirmation."}
          </p>
          <p>
            Paths changed in the source since the common ancestor. Merging may
            produce conflicts.
          </p>
          <ul>
            {preview.paths.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <button
            className="merge-start primary"
            disabled={busy || preview.mode === "upToDate"}
            onClick={() =>
              void mutate({
                kind: "start",
                source: preview.source,
                token: preview.token,
              })
            }
          >
            Start merge
          </button>
        </section>
      )}
      {!!state?.conflicts.length && (
        <section>
          <h3>Unresolved paths</h3>
          <ul>
            {state.conflicts.map((p) => {
              const matches = root.files.filter((f) => f.path === p);
              const file =
                state.kind !== "unsupported" && matches.length === 1
                  ? matches[0]
                  : undefined;
              return (
                <li key={p}>
                  {p}{" "}
                  {file ? (
                    <button
                      className="merge-resolve"
                      disabled={busy}
                      onClick={() => resolve(file)}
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
        </section>
      )}
      {state?.kind === "unmerged" && (
        <p>
          Resolve conflicts and mark each path as resolved separately. Merge
          continuation is unavailable. Applying a stash keeps its entry.
        </p>
      )}
      {confirmation &&
      state &&
      confirmation.token === state.token &&
      confirmation.generation === root.generation ? (
        <section
          role="alertdialog"
          aria-label={
            confirmation.kind === "abort" ? "Abort merge" : "Complete merge"
          }
        >
          <p>
            {confirmation.kind === "abort"
              ? "Git will attempt to abort the merge. Changes to affected files and conflict resolutions may be lost. Copy any edits you need before confirming."
              : "The merge commit will include the entire current index. Review all staged paths. Changelist selections do not apply."}
          </p>
          <p>
            HEAD <code>{state.head}</code>
          </p>
          <ul>
            {confirmation.files
              .filter(
                (f) =>
                  confirmation.kind === "abort" ||
                  (f.xy !== "??" && f.xy[0] !== "."),
              )
              .map((f) => (
                <li key={f.id}>{f.path}</li>
              ))}
          </ul>
          <button
            autoFocus
            disabled={busy}
            onClick={() => setConfirmation(null)}
          >
            Go back
          </button>
          <button
            className="merge-confirm"
            disabled={busy}
            onClick={() =>
              void mutate({
                kind: confirmation.kind,
                token: confirmation.token,
                confirmed: true,
              })
            }
          >
            {confirmation.kind === "abort"
              ? "Confirm abort"
              : "Create merge commit"}
          </button>
        </section>
      ) : (
        <section className="merge-actions">
          {state?.canContinue && state.kind === "merge" && (
            <button
              className="merge-continue primary"
              disabled={busy}
              onClick={() =>
                setConfirmation({
                  kind: "continue",
                  token: state.token,
                  generation: root.generation,
                  files: root.files,
                })
              }
            >
              Complete merge…
            </button>
          )}
          {state?.canAbort && state.kind === "merge" && (
            <button
              className="merge-abort"
              disabled={busy}
              onClick={() =>
                setConfirmation({
                  kind: "abort",
                  token: state.token,
                  generation: root.generation,
                  files: root.files,
                })
              }
            >
              Abort merge…
            </button>
          )}
        </section>
      )}
    </section>
  );
}
