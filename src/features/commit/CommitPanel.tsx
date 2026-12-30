import { RepositoryLabel } from "../../shared/ScrollingLabel";
import { ErrorNotice, OperationNotice } from "../../shared/ErrorNotice";
import { repositoryName } from "../../repositoryView";
import {
  commitTarget,
  dismissOperation,
  pushCreated,
  runOperation,
  operationFor,
  useOperation,
} from "../sync/operations";
import { observe, viewRef, viewState } from "@ui/bindings";
import { GitCommitHorizontal, ExternalLink } from "@ui/icons";
import {
  commits,
  type Selection,
  type Info,
  type Preview,
  type Drafts as Draft,
} from "../../ipc/commit";
import { useTabState } from "../../tabs";
import { errorText, type Snapshot } from "../../ipc/repository";
import "./commit.css";

type Props = {
  projectId?: string;
  local?: boolean;
  refreshLocal?: () => Promise<void>;
  root: Snapshot;
  selection: Selection;
  tabId: string;
  onBusy: (busy: boolean) => void;
  onSuccess: (oid: string) => void;
  disabled: boolean;
  openHistory: (repoId: string, oid: string) => void;
};
export function CommitPanel(props: Props) {
  // A worktree change remounts drafts and invalidates all pending requests.
  return <Panel key={props.root.repoId} {...props} />;
}
function Panel({
  projectId,
  local,
  refreshLocal,
  root,
  selection,
  tabId,
  onBusy,
  onSuccess,
  disabled,
  openHistory,
}: Props) {
  const [draft, setDraft] = useTabState<Draft>(
    local ? null : tabId,
    "draft-" + root.path,
    {
      message: "",
      amend: "",
      head: null,
    },
  );
  const operation = useOperation(root.repoId);
  const [target, setTarget] =
    viewState<Awaited<ReturnType<typeof commitTarget>>>();
  const [amend, setAmend] = viewState(false);
  const [info, setInfo] = viewState<Info | null>(null);
  const infoKey = viewRef("");
  const [ready, setReady] = viewState(!!local);
  const [error, setError] = viewState("");
  const [success, setSuccess] = viewState("");
  const commitId = viewRef<string | undefined>(undefined);
  function dismissCommitResult() {
    if (commitId.current && operationFor(root.repoId)?.id === commitId.current)
      dismissOperation(root.repoId);
  }
  const [busy, setBusy] = viewState(false);
  const [preview, setPreview] = viewState<Preview | null>(null);
  const [previewHead, setPreviewHead] = viewState<string | null>(null);
  const dialog = viewRef<HTMLDialogElement>(null);
  const live = viewRef(true);
  const flight = viewRef(false);
  const edited = viewRef(false);
  const saving = viewRef<Promise<void>>(Promise.resolve());
  const previewEpoch = viewRef(0);
  const latest = viewRef(root);
  latest.current = root;
  observe(() => {
    live.current = true;
    if (!local)
      void commits
        .drafts(root)
        .then((value) => {
          if (live.current && !edited.current) setDraft(value);
        })
        .catch((e) => {
          if (live.current) setError(errorText(e));
        })
        .finally(() => {
          if (live.current) setReady(true);
        });
    return () => {
      live.current = false;
      onBusy(false);
    };
  }, []);
  observe(() => {
    let current = true;
    const key = JSON.stringify([root.repoId, root.branch, root.head]);
    if (infoKey.current !== key) setInfo(null);
    infoKey.current = key;
    void commits
      .info(root)
      .then((value) => {
        if (current) setInfo(value);
      })
      .catch((e) => {
        if (current) setError(errorText(e));
      });
    return () => {
      current = false;
    };
  }, [root.repoId, root.head, root.branch, root.generation]);
  observe(() => {
    if (!busy && amend && draft.head !== root.head) {
      setAmend(false);
      setPreview(null);
      setBusy(false);
      flight.current = false;
      onBusy(false);
      setError("HEAD changed. Review the commit contents again.");
    }
  }, [root.head, amend, draft.head, busy]);
  observe(() => {
    if (local || !ready || !edited.current) return;
    saving.current = saving.current
      .catch(() => {})
      .then(() => commits.saveDrafts(root, draft))
      .catch((e) => {
        if (live.current) setError(errorText(e));
      });
  }, [draft, ready]);
  observe(() => {
    if (preview) dialog.current?.showModal();
  }, [preview]);
  observe(() => {
    if (local && disabled) {
      previewEpoch.current++;
      if (preview) {
        setPreview(null);
        onBusy(false);
      }
    }
  }, [local, disabled]);
  function change(value: Partial<Draft>) {
    edited.current = true;
    setDraft({ ...draft, ...value });
  }
  function toggle(value: boolean) {
    if (value && info) {
      if (draft.head !== root.head)
        change({ amend: info.message, head: root.head });
      setAmend(true);
    } else setAmend(false);
    setError("");
  }
  function finish() {
    flight.current = false;
    setBusy(false);
    onBusy(false);
  }
  function cancel() {
    if (busy) return;
    setPreview(null);
    onBusy(false);
  }
  async function prepare(push: boolean) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    setSuccess("");
    const epoch = previewEpoch.current;
    const expected = root.head;
    try {
      const destination = push ? await commitTarget(root) : undefined;
      const result = await commits.preview(
        root,
        selection,
        amend,
        amend ? draft.amend : draft.message,
        !!local,
      );
      if (!live.current) return;
      if (epoch !== previewEpoch.current) {
        onBusy(false);
        return;
      }
      if (
        latest.current.head !== expected ||
        latest.current.generation !== root.generation
      )
        throw Error("HEAD changed. Preview the commit again.");
      setTarget(destination);
      setPreviewHead(expected);
      setPreview(result);
    } catch (e) {
      if (live.current) {
        setError(errorText(e));
        onBusy(false);
      }
    } finally {
      if (live.current) {
        flight.current = false;
        setBusy(false);
      }
    }
  }
  async function create() {
    if (flight.current || !preview) return;
    if (root.head !== previewHead) {
      setError("HEAD changed. Preview the commit again.");
      setPreview(null);
      onBusy(false);
      return;
    }
    flight.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      if (local) setPreview(null);
      await saving.current;
      let oid = "";
      const completed = await runOperation(
        root,
        "commit",
        async (id) => {
          commitId.current = id;
          oid = await commits.create(root, preview.token);
          if (target) {
            try {
              await pushCreated(
                projectId ?? root.repoId,
                root,
                oid,
                target,
                id,
              );
            } catch (e) {
              throw Error(
                "Commit " +
                  oid.slice(0, 10) +
                  " created. Push failed. " +
                  errorText(e),
              );
            }
          }
        },
        refreshLocal ?? (async () => {}),
      );
      if (!completed) {
        const failure =
          operationFor(root.repoId)?.error ?? "Another operation is running.";
        if (!oid) throw Error(failure);
        if (live.current) setError(failure);
      }
      if (!live.current) return;
      setPreview(null);
      setSuccess(oid);
      setAmend(false);
      const next = amend
        ? { ...draft, amend: "", head: null }
        : { message: "", amend: "", head: null };
      setDraft(next);
      edited.current = false;
      onSuccess(oid);
      await saving.current.catch(() => {});
      if (!local)
        await commits.saveDrafts(root, next).catch((e) => {
          if (live.current)
            setError(
              "Commit created. Could not clear the draft. " + errorText(e),
            );
        });
    } catch (e) {
      if (live.current) {
        setPreview(null);
        setError(errorText(e));
      }
    } finally {
      if (live.current) finish();
    }
  }
  const message = amend ? draft.amend : draft.message;
  const count = Object.keys(selection).length;
  const blocked =
    disabled || operation?.running || busy || !ready || !info?.canCommit;
  return (
    <section className="real-commit" aria-label="Prepare commit">
      <div className="commit-title">
        <strong>
          <GitCommitHorizontal size={16} />
          Commit
        </strong>
        <label>
          <input
            type="checkbox"
            checked={amend}
            disabled={blocked || !root.head}
            onChange={(e) => toggle(e.target.checked)}
          />
          Amend
        </label>
      </div>
      <div
        className="commit-target"
        data-hint={root.path + " · " + root.branch}
      >
        <RepositoryLabel
          name={repositoryName(root.path)}
          branch={root.branch}
        />
      </div>
      {amend && (
        <details className="amend-files">
          <summary>
            Last commit {root.head?.slice(0, 8)} · {info?.files.length ?? 0}{" "}
            files
          </summary>
          <ul>
            {info?.files.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </details>
      )}
      {amend && info?.published && (
        <p className="commit-warning">
          A remote branch contains this commit. Amending it will rewrite
          history.
        </p>
      )}
      {!amend &&
        draft.message &&
        draft.branch &&
        draft.branch !== root.branch && (
          <p className="commit-warning">Draft from branch {draft.branch}</p>
        )}
      <textarea
        data-initial-focus={local || undefined}
        aria-label="Commit message"
        placeholder="Commit message"
        value={message}
        disabled={busy || !!preview || !ready}
        onChange={(e) =>
          change(
            amend
              ? { amend: e.target.value }
              : { message: e.target.value, branch: root.branch },
          )
        }
      />
      <div className="commit-count">Selected files · {count}</div>
      {info?.reason && <p className="commit-warning">{info.reason}</p>}
      {error && (
        <ErrorNotice
          message={error}
          onDismiss={() => {
            setError("");
            if (operation?.error === error) dismissCommitResult();
          }}
        />
      )}
      {success && (
        <OperationNotice
          key={success}
          onDismiss={() => {
            setSuccess("");
            if (!operation?.error) dismissCommitResult();
          }}
          message={
            <button
              className="commit-success"
              data-hint={success}
              onClick={() => openHistory(root.repoId, success)}
            >
              <span>Created {success.slice(0, 10)}</span>{" "}
              <ExternalLink size={13} />
            </button>
          }
        />
      )}
      <div className="commit-buttons">
        <button
          className="primary commit-action"
          disabled={
            blocked || !!preview || !message.trim() || (!count && !amend)
          }
          onClick={() => void prepare(false)}
        >
          {busy ? "Preparing…" : amend ? "Amend commit" : "Commit"}
        </button>
        <button
          className="commit-and-push"
          disabled={
            blocked || !!preview || !message.trim() || (!count && !amend)
          }
          onClick={() => void prepare(true)}
        >
          Commit and Push
        </button>
      </div>
      {preview && (
        <dialog
          ref={dialog}
          className="commit-confirm"
          aria-labelledby="confirm-title"
          onCancel={(e) => {
            e.preventDefault();
            cancel();
          }}
        >
          <h2 id="confirm-title">
            {amend ? "Confirm amend" : "Confirm commit"}
          </h2>
          <p>
            {repositoryName(root.path)} · {root.branch}
          </p>
          {target && (
            <p>
              Push to {target.remote.name} · refs/heads/{target.branch} ·{" "}
              {target.remote.pushUrl}
            </p>
          )}
          <pre className="preview-message">{message}</pre>
          {!!preview.mixed?.length && (
            <p className="commit-warning">
              You selected entire files. The working copies will replace the
              staged versions. Changes that exist only in the index will be
              lost. Review these paths before committing —{" "}
              {preview.mixed.join(", ")}.
            </p>
          )}
          {preview.published && amend && (
            <p className="commit-warning">
              You are amending a commit that a remote branch already contains.
            </p>
          )}
          {amend && (
            <details>
              <summary>Already in HEAD · {root.head?.slice(0, 10)}</summary>
              <ul>
                {info?.files.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            </details>
          )}
          <details open>
            <summary>
              {amend ? "Additional changes" : "Commit contents"} ·{" "}
              {preview.files.length} files
            </summary>
            <ul>
              {preview.files.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </details>
          <pre className="commit-patch" tabIndex={0}>
            {preview.patch || "File contents will not change."}
          </pre>
          <div>
            <button disabled={busy} onClick={cancel}>
              Cancel
            </button>
            <button className="primary" disabled={busy} onClick={create}>
              {busy
                ? "Creating…"
                : target
                  ? "Commit and Push"
                  : amend
                    ? "Amend commit"
                    : "Create commit"}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}
