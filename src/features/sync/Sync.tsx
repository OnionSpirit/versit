import { ErrorNotice, OperationNotice } from "../../shared/ErrorNotice";
import { repositoryName } from "../../repositoryView";
import { observe, viewRef, viewState } from "@ui/bindings";
import { history, type Branch } from "../../ipc/history";
import { errorText, type Snapshot } from "../../ipc/repository";
import {
  sync,
  type Remote,
  type PushPreview,
  type SyncAction,
} from "../../ipc/sync";
import { runTransfer, cancelTransfer } from "../../ipc/transfer";
import "./sync.css";
import {
  useOperation,
  runOperation,
  defaultTarget,
  localTip,
  operationLabels,
  dismissOperation,
} from "./operations";
import { TransferView, transferBlock } from "./TransferView";
import { RemoteField, type TargetProps } from "./TargetFields";
import { OverlayTile } from "../../shared/OverlayTile";
import { OperationPanel } from "../../shared/OperationPanel";
import { ArrowDownLeft, ArrowUpRight, RefreshCw, Settings2 } from "@ui/icons";
import { Tooltip } from "../../shared/Tooltip";

export type SyncMode = "remotes" | "pull" | "push";
type Props = {
  inline?: boolean;
  onBusy?: (busy: boolean) => void;
  manageRemotes?: () => void;
  root: Snapshot;
  projectId: string;

  visible: boolean;

  refresh: () => Promise<void>;
} & (
  | { mode: "remotes"; close?: never; minimize?: never }
  | { mode: "pull" | "push"; close: () => void; minimize: () => void }
);
function ForceConfirmation({
  root,
  source,
  push,
  accept,
  cancel,
}: {
  root: Snapshot;
  push: PushPreview;
  source?: string;
  accept: () => void;
  cancel: () => void;
}) {
  const dialog = viewRef<HTMLDialogElement>(null);
  observe(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="force-confirm"
      aria-label="Confirm Force Push"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <h2>Replace remote history?</h2>
      <p>
        {repositoryName(root.path)} · {source ?? root.branch}
      </p>
      <p>
        {push.remote} · refs/heads/{push.branch}
      </p>
      <code>{push.url}</code>
      <p>
        Commits on the remote branch may become unreachable. The push will be
        rejected if its tip no longer matches this revision.
      </p>
      <code>{push.previous}</code>
      <div>
        <button autoFocus onClick={cancel}>
          Cancel
        </button>
        <button className="confirm-force" onClick={accept}>
          Confirm Force Push
        </button>
      </div>
    </dialog>
  );
}
export function Sync({
  inline = false,
  onBusy,
  manageRemotes,
  root,
  projectId,
  mode,
  visible,
  close,
  minimize,
  refresh,
}: Props) {
  const operation = useOperation(root.repoId);
  const [reading, setReading] = viewState("");
  const [progress, setProgress] = viewState(0);
  const [error, setError] = viewState("");
  const [remotes, setRemotes] = viewState<Remote[]>([]);
  const [branches, setBranches] = viewState<Branch[]>([]);
  const [remote, setRemote] = viewState("");
  const [source, setSource] = viewState<string>();
  const [branch, setBranch] = viewState(
    root.branch.startsWith("detached ") ? "" : root.branch,
  );
  const [strategy, setStrategy] = viewState<"" | "ffOnly" | "merge">("");
  const [preview, setPreview] = viewState<{
    value: PushPreview;
    scope: string;
  } | null>(null);
  const [approved, setApproved] = viewState(false);
  const [force, setForce] = viewState(false);
  const [confirm, setConfirm] = viewState(false);
  const [remove, setRemove] = viewState<Remote | null>(null);
  const [name, setName] = viewState("");
  const [url, setUrl] = viewState("");
  const [rename, setRename] = viewState("");
  const [upstream, setUpstream] = viewState("");
  const [revision, setRevision] = viewState(0);
  const [loading, setLoading] = viewState(true);
  const initialized = viewRef("");
  const selected = remotes.find((r) => r.name === remote);
  const tip = localTip(root, branches, source);
  const idle = !root.operation || root.operation.kind === "idle";
  const busy = !!reading || !!operation?.running || loading;
  observe(() => {
    if (!visible) return;
    onBusy?.(busy);
    return () => onBusy?.(false);
  }, [busy, visible, onBusy]);
  const scope = JSON.stringify([
    root.repoId,
    root.generation,
    root.head,
    root.branch,
    remote,
    selected?.token,
    source,
    tip,
    branch,
    force,
  ]);
  const version = JSON.stringify([scope, revision, visible]);
  const latest = viewRef(version);
  latest.current = version;
  const active = viewRef("");
  // Moving HEAD invalidates the risk settings, but the user's explicit
  // destination still applies when the branch and remote are unchanged.
  observe(() => {
    setForce(false);
    setStrategy("");
  }, [root.head]);
  observe(() => {
    let live = true;
    setApproved(false);
    setConfirm(false);
    setRemove(null);
    if (!visible) {
      active.current = "";
      setReading("");
      // Reopening must not expose the old route for one frame before
      // the new branch and remote lookup begins.
      setLoading(true);
      return;
    }
    setLoading(true);
    setError("");

    void Promise.all([sync.list(root), history.branches(root.repoId)])
      .then(([list, refs]) => {
        if (!live) return;
        setRemotes(list);
        setBranches(refs);
        setUpstream(refs.find((b) => b.current)?.upstream ?? "");
        const target = defaultTarget(list, refs);
        const context = JSON.stringify([
          root.repoId,
          root.branch,
          list.map((item) => [item.name, item.token]),
          refs.find((b) => b.current)?.upstream,
        ]);
        if (initialized.current !== context) {
          setSource(undefined);
          setRemote(
            target?.remote.name ??
              (mode === "remotes" && list.length === 1 ? list[0].name : ""),
          );
          setBranch(
            target?.branch ??
              (root.branch.startsWith("detached ") ? "" : root.branch),
          );
          setForce(false);
          setStrategy("");
        } else
          setRemote((old) =>
            list.some((r) => r.name === old)
              ? old
              : mode === "remotes" && list.length === 1
                ? list[0].name
                : "",
          );
        initialized.current = context;
      })
      .catch((e) => {
        if (live) {
          setRemotes([]);
          setBranches([]);
          setStrategy("");
          setForce(false);
          setError(errorText(e));
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [
    root.repoId,
    root.branch,
    root.head,
    root.generation,
    revision,
    visible,
    mode,
  ]);
  observe(() => {
    setApproved(false);
    setConfirm(false);
    setRemove(null);
  }, [version]);
  observe(() => {
    setPreview(null);
  }, [scope]);
  function clear() {
    setError("");
    setApproved(false);
    setPreview(null);
    setConfirm(false);
    setRemove(null);
    dismissOperation(root.repoId);
  }
  async function execute(task: (id: string) => Promise<void>) {
    if (busy) return;
    clear();
    await runOperation(root, mode, task, refresh);
    setRevision((n) => n + 1);
  }
  const mutate = (action: SyncAction) =>
    execute((id) => sync.change(root, action, id));
  async function inspect() {
    if (!selected || busy || active.current) return;
    const id = crypto.randomUUID();
    active.current = id;
    setReading(id);
    setProgress(0);
    setError("");
    setApproved(false);
    setConfirm(false);
    dismissOperation(root.repoId);
    try {
      const value = await runTransfer(id, setProgress, () =>
        source
          ? sync.preview(root, selected, branch, id, force, source)
          : sync.preview(root, selected, branch, id, force),
      );
      if (active.current === id && latest.current === version) {
        if (
          value.head !== tip ||
          value.force !== force ||
          value.branch !== branch ||
          value.remote !== selected.name
        )
          throw Error("The target changed. Refresh and review the push again.");
        setPreview({ value, scope });
        setApproved(true);
      }
    } catch (e) {
      if (active.current === id && latest.current === version)
        setError(errorText(e));
    } finally {
      if (active.current === id) {
        active.current = "";
        setReading("");
      }
    }
  }
  async function reload() {
    if (busy) return;
    clear();
    setLoading(true);
    try {
      await refresh();
      setRevision((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
      setLoading(false);
    }
  }
  const push = preview?.scope === scope ? preview.value : null;
  function send() {
    if (
      !push ||
      !approved ||
      !visible ||
      busy ||
      push.upToDate ||
      (push.force && (!confirm || !push.previous))
    )
      return;
    void mutate({
      kind: "push",
      source,
      remote: push.remote,
      branch: push.branch,
      token: push.token,
      confirmed: true,
      force: push.force,
      lease: push.force ? push.previous : null,
    });
  }
  const running =
    operation?.running && operation.kind === mode ? operation : undefined;
  const tools = (
    <Tooltip label="Refresh">
      <button
        className="sync-refresh"
        aria-label="Refresh"
        disabled={busy}
        onClick={() => void reload()}
      >
        <RefreshCw size={16} />
      </button>
    </Tooltip>
  );
  const notices = (
    <>
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      {operation?.kind === mode &&
        !operation.batch &&
        !running &&
        (operation.error ? (
          <ErrorNotice
            key={operation.id}
            message={operation.error}
            onDismiss={() => dismissOperation(root.repoId)}
          />
        ) : (
          <OperationNotice
            key={operation.id}
            message={operation.message}
            onDismiss={() => dismissOperation(root.repoId)}
          />
        ))}
      {(reading || running) && (
        <section className="sync-progress">
          <progress value={running?.progress ?? progress} max={100} />
          <button
            className="sync-cancel"
            onClick={() =>
              void cancelTransfer(running?.id ?? reading).catch((e) =>
                setError(errorText(e)),
              )
            }
          >
            Cancel operation
          </button>
        </section>
      )}
    </>
  );
  if (mode === "remotes")
    return (
      <section
        className="sync-dialog sync-remotes"
        aria-label={operationLabels[mode]}
        onKeyDown={(event) => {
          if (event.key === "Escape" && remove) {
            event.preventDefault();
            setRemove(null);
          }
        }}
      >
        <header>
          <h2>{operationLabels[mode]}</h2>
          {tools}
        </header>
        <p className="sync-context">
          {repositoryName(root.path)} · {root.branch} ·{" "}
          {root.head?.slice(0, 10) ?? "No commits"}
        </p>
        {notices}
        <fieldset disabled={busy || !!remove} className="sync-options">
          <RemoteField
            remotes={remotes}
            remote={remote}
            disabled={busy || !!remove}
            onRemote={(value) => {
              setRemote(value);
              setUrl("");
              setRename("");
              clear();
            }}
          />
          {selected && (
            <p className="sync-address">
              <code>{selected.url}</code>
              {selected.url !== selected.pushUrl && (
                <code> · Push {selected.pushUrl}</code>
              )}
            </p>
          )}
          {selected && !selected.usable && (
            <p role="alert">
              Unsupported remote configuration. Check the URLs and refspecs in
              Git.
            </p>
          )}
        </fieldset>
        <details open>
          <summary>Manage remotes and upstream</summary>
          <fieldset disabled={busy || !!remove}>
            <label>
              New remote name{" "}
              <input
                className="sync-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              URL without credentials{" "}
              <input
                className="sync-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="git@host:owner/repository.git"
              />
            </label>
            <button
              className="sync-add"
              disabled={!name || !url}
              onClick={() => void mutate({ kind: "add", name, url })}
            >
              Add remote
            </button>
            <button
              className="sync-edit"
              disabled={!selected || !url}
              onClick={() =>
                selected &&
                void mutate({
                  kind: "edit",
                  name: selected.name,
                  url,
                  token: selected.token,
                })
              }
            >
              Change URL
            </button>
            <label>
              New name{" "}
              <input
                value={rename}
                onChange={(e) => setRename(e.target.value)}
              />
            </label>
            <button
              className="sync-rename"
              disabled={!selected || !rename}
              onClick={() =>
                selected &&
                void mutate({
                  kind: "rename",
                  name: selected.name,
                  newName: rename,
                  token: selected.token,
                })
              }
            >
              Rename remote
            </button>
            <button
              className="sync-remove"
              disabled={!selected}
              onClick={() => setRemove(selected ?? null)}
            >
              Remove remote…
            </button>
            <label>
              Upstream{" "}
              <select
                className="sync-upstream"
                value={upstream}
                onChange={(e) => setUpstream(e.target.value)}
              >
                <option value="">No upstream</option>
                {branches
                  .filter((b) => b.kind === "remote" && !b.readOnly)
                  .map((b) => (
                    <option key={b.refName} value={b.refName}>
                      {b.refName}
                    </option>
                  ))}
              </select>
            </label>
            <button
              className="sync-track"
              disabled={!root.head || !idle || !branches.some((b) => b.current)}
              onClick={() =>
                void execute(async () => {
                  const target = branches.find((b) => b.refName === upstream);
                  await history.changeBranch(
                    root.repoId,
                    root.generation,
                    root.head,
                    root.branch,
                    {
                      kind: "track",
                      name: root.branch,
                      oid: root.head!,
                      upstream: target?.refName ?? null,
                      upstreamOid: target?.oid ?? null,
                    },
                  );
                })
              }
            >
              Save upstream
            </button>
          </fieldset>
        </details>
        {remove && (
          <section role="alertdialog" aria-label="Remove remote">
            <p>
              Remove {remove.name}? This deletes its local tracking refs and
              settings. Server branches stay intact.
            </p>
            <code>{remove.url}</code>
            <button onClick={() => setRemove(null)}>Cancel</button>
            <button
              className="sync-remove-confirm"
              onClick={() =>
                void mutate({
                  kind: "remove",
                  name: remove.name,
                  token: remove.token,
                  confirmed: true,
                })
              }
            >
              Confirm removal
            </button>
          </section>
        )}
      </section>
    );
  const target: TargetProps = {
    root,
    mode,
    remotes,
    refs: branches,
    route: { remote, branch, source, strategy },
    disabled: busy,
    onTarget: (next) => {
      clear();
      if (next.source !== source) setForce(false);
      setSource(next.source);
      setRemote(next.remote);
      setBranch(next.branch);
      setStrategy(next.strategy);
    },
  };
  const blocked = busy || !!transferBlock(target);
  const Icon = mode === "push" ? ArrowUpRight : ArrowDownLeft;
  const Frame = inline ? OperationPanel : OverlayTile;
  return (
    <Frame
      title={operationLabels[mode]}
      heading={{
        icon: Icon,
        label: mode === "push" ? "Push Commits" : "Pull Changes",
        path: root.path,
      }}
      className={"sync-dialog transfer-dialog sync-" + mode + "-tile"}
      visible={visible}
      close={close}
      minimize={minimize}
      tools={
        <>
          {manageRemotes && (
            <Tooltip label="Manage remote URLs">
              <button
                className="manage-remotes"
                aria-label="Manage remote URLs"
                disabled={busy}
                onClick={manageRemotes}
              >
                <Settings2 size={16} />
              </button>
            </Tooltip>
          )}
          {tools}
        </>
      }
    >
      {notices}
      <section className="transfer-layout">
        <TransferView
          {...target}
          projectId={projectId}
          visible={visible}
          loading={loading}
          push={push}
          previousPreview={!approved}
        />
      </section>
      <div className="transfer-actions">
        {mode === "push" ? (
          <label>
            <input
              type="checkbox"
              className="sync-force"
              disabled={busy}
              checked={force}
              onChange={(event) => {
                clear();
                setForce(event.target.checked);
              }}
            />
            Force Push
          </label>
        ) : (
          <span>
            {root.files.length
              ? "Working copy has local changes"
              : "Clean working copy"}{" "}
            · Pull fetches before integrating.
          </span>
        )}
        <button
          className="cancel-transfer-dialog"
          onClick={busy ? minimize : close}
        >
          {busy ? "Hide" : "Cancel"}
        </button>
        {mode === "pull" ? (
          <button
            className="sync-pull primary"
            disabled={blocked || !strategy}
            onClick={() =>
              selected &&
              strategy &&
              !blocked &&
              void mutate({
                kind: "pull",
                remote: selected.name,
                branch,
                token: selected.token,
                head: root.head,
                strategy,
              })
            }
          >
            Pull
          </button>
        ) : push && approved && visible && !loading && !push.upToDate ? (
          <button
            className="sync-push primary"
            disabled={blocked}
            onClick={() => (push.force ? setConfirm(true) : send())}
          >
            Push
          </button>
        ) : (
          <button
            className="sync-preview primary"
            disabled={blocked}
            onClick={() => void inspect()}
          >
            Preview Push
          </button>
        )}
      </div>
      {push?.force && confirm && (
        <ForceConfirmation
          root={root}
          source={source}
          push={push}
          cancel={() => setConfirm(false)}
          accept={send}
        />
      )}
    </Frame>
  );
}
