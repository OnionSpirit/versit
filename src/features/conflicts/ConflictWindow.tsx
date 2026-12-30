import { stable, observe, afterLayout, viewRef, viewState } from "@ui/bindings";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { RefreshCw, GitMerge, ArrowLeft } from "@ui/icons";
import { Editor } from "../editor/Editor";
import { editor, type EditorFile } from "../../ipc/editor";
import { merge } from "../../ipc/merge";
import { replay } from "../../ipc/replay";
import { repositories, errorText, type Snapshot } from "../../ipc/repository";
import { ChangesTree } from "../changes/ChangesTree";
import { RepositoryLabel } from "../../shared/ScrollingLabel";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { AppBrand } from "../../shared/AppBrand";
import { WindowControls } from "../../WindowControls";
import {
  HeaderActionLayout,
  HeaderAction,
} from "../../shared/HeaderActionLayout";
import { history, type Details } from "../../ipc/history";
import "./conflicts.css";

type Command = "continue" | "abort" | "skip";
type Request =
  | { kind: "file"; id: string }
  | { kind: "close" }
  | {
      kind: "operation";
      command: Command;
      expected?: { generation: string; token: string };
    };
const conflicting = (root: Snapshot) =>
  root.files.filter(
    (file) => file.xy.includes("U") || file.xy === "AA" || file.xy === "DD",
  );

export function ConflictWindow({
  projectId,
  repoId,
  fileId,
}: {
  projectId: string;
  repoId: string;
  fileId?: string;
}) {
  const [root, setRoot] = viewState<Snapshot>();
  const [file, setFile] = viewState<EditorFile>();
  const [active, setActive] = viewState<string>();
  const [error, setError] = viewState("");
  const [busy, setBusy] = viewState(false);
  const [confirmation, setConfirmation] = viewState<{
    root: Snapshot;
    command: Command;
  }>();
  const [commits, setCommits] = viewState<Details[]>([]);
  const promptRef = viewRef<HTMLDialogElement>(null);
  afterLayout(() => {
    if (confirmation) promptRef.current?.showModal();
  }, [confirmation]);
  const live = viewRef(true);
  const flight = viewRef(false);
  const startup = viewRef<Exclude<Request, { kind: "close" }> | undefined>(
    undefined,
  );
  const pending = viewRef<Request | undefined>(undefined);
  const requestAction = viewRef<(action: Request) => void>(() => {});
  const fileRef = viewRef(file);
  fileRef.current = file;
  const refresh = stable(async () => {
    const project = await repositories.refresh(projectId);
    const next = project.roots.find((item) => item.repoId === repoId);
    if (!next) throw new Error("This repository is no longer available.");
    if (live.current) setRoot(next);
    return next;
  }, [projectId, repoId]);
  const open = stable(async (next: Snapshot, id?: string) => {
    if (flight.current || !live.current) return;
    const choice =
      conflicting(next).find((entry) => entry.id === id) ??
      conflicting(next)[0];
    if (!choice) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await editor.open(next, choice.id);
      if (live.current && result) {
        setActive(choice.id);
        setFile(result);
      } else if (result) await editor.close(next, result);
    } catch (problem) {
      if (live.current) setError(errorText(problem));
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }, []);
  observe(() => {
    live.current = true;
    void refresh()
      .then((next) => {
        if (!live.current) return;
        const action = startup.current;
        startup.current = undefined;
        if (action?.kind === "operation") confirmOperation(next, action);
        else return open(next, action?.id ?? fileId);
      })
      .catch((problem) => setError(errorText(problem)));
    if (!isTauri())
      return () => {
        live.current = false;
      };
    const selected = listen<string>("conflict-file-requested", ({ payload }) =>
      requestAction.current({ kind: "file", id: payload }),
    );
    const abort = listen<{ generation: string; token: string }>(
      "conflict-abort-requested",
      ({ payload }) =>
        requestAction.current({
          kind: "operation",
          command: "abort",
          expected: payload,
        }),
    );
    const changed = listen<string>("branches-changed", ({ payload }) => {
      if (payload === projectId)
        void refresh().catch((problem) => setError(errorText(problem)));
    });
    return () => {
      live.current = false;
      void selected.then((stop) => stop());
      void abort.then((stop) => stop());
      void changed.then((stop) => stop());
      const current = fileRef.current;
      if (current) void editor.close({ repoId }, current).catch(() => {});
    };
  }, [refresh, open, fileId, projectId, repoId]);
  observe(() => {
    if (!root?.operation) return;
    let live = true;
    const oids = [
      ...new Set(
        [root.operation.head, root.operation.other].filter(
          (oid): oid is string => !!oid,
        ),
      ),
    ];
    void Promise.all(
      oids.map((oid) => history.details(repoId, oid, null)),
    ).then(
      (details) => {
        if (live) setCommits(details);
      },
      () => {
        if (live) setCommits([]);
      },
    );
    return () => {
      live = false;
    };
  }, [repoId, root?.operation?.head, root?.operation?.other]);
  async function leave(resolved = false) {
    if (!root || !file) return;
    setBusy(true);
    try {
      await editor.close(root, file);
      setFile(undefined);
      fileRef.current = undefined;
      setActive(undefined);
      const request = pending.current;
      pending.current = undefined;
      if (request?.kind === "close" || (!request && !resolved)) {
        if (isTauri()) await getCurrentWindow().close();
        return;
      }
      const next = await refresh();
      if (request?.kind === "operation") {
        confirmOperation(next, request);
      } else
        await open(next, request?.kind === "file" ? request.id : undefined);
    } catch (problem) {
      if (live.current) setError(errorText(problem));
      throw problem;
    } finally {
      if (live.current) setBusy(false);
    }
  }
  function confirmOperation(
    next: Snapshot,
    action: Extract<Request, { kind: "operation" }>,
  ) {
    if (
      action.expected &&
      (action.expected.generation !== next.generation ||
        action.expected.token !== next.operation?.token)
    ) {
      setError(
        "The operation changed. Refresh the conflict list and review it again.",
      );
      return;
    }
    if (
      !next.operation ||
      !["merge", "rebase", "cherryPick", "revert", "dropRestore"].includes(
        next.operation.kind,
      ) ||
      (action.command === "abort" && !next.operation.canAbort)
    ) {
      setError(
        "This operation cannot be aborted or continued here. Refresh the repository.",
      );
      return;
    }
    setConfirmation({ root: next, command: action.command });
  }
  function request(action: Request) {
    // The automatic resolver can receive Resolve or Abort from the main
    // window before its initial repository snapshot is available.
    if (!root && action.kind !== "close") {
      startup.current = action;
      return;
    }
    if (busy) {
      if (action.kind === "operation" && action.expected)
        setError(
          "Wait for the current editor action, then review the operation again.",
        );
      return;
    }
    if (file) {
      pending.current = action;
      window.dispatchEvent(new Event("conflict-select-file"));
    } else if (action.kind === "file" && root) void open(root, action.id);
    else if (action.kind === "operation" && root)
      confirmOperation(root, action);
    else if (action.kind === "close" && isTauri())
      void getCurrentWindow().close();
  }
  requestAction.current = request;
  async function apply() {
    if (!confirmation || flight.current) return;
    const { root, command } = confirmation;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      if (root.operation?.kind === "merge") {
        if (command === "skip") return;
        await merge.change(root, {
          kind: command,
          token: root.operation.token,
          confirmed: true,
        });
      } else if (root.operation) {
        await replay.change(root, {
          kind: command,
          token: root.operation.token,
          confirmed: true,
        });
      }
      setConfirmation(undefined);
      const next = await refresh();
      flight.current = false;
      await open(next);
    } catch (problem) {
      setError(errorText(problem));
      await refresh().catch(() => {});
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }
  const operation = root?.operation;
  const resumable =
    operation &&
    ["merge", "rebase", "cherryPick", "revert", "dropRestore"].includes(
      operation.kind,
    );
  const sidebar = root && (
    <aside className="conflict-sidebar" aria-label="Conflicting files">
      <div className="conflict-repository">
        <RepositoryLabel
          name={root.path.split(/[\\/]/).at(-1) ?? root.path}
          branch={root.branch}
        />
      </div>
      <section className="conflict-commits" aria-label="Conflicting commits">
        <strong>
          {operation?.kind === "dropRestore"
            ? "Restore local changes after Drop"
            : operation?.kind === "rebase"
              ? "Rebase"
              : operation?.kind === "cherryPick"
                ? "Cherry-pick"
                : operation?.kind === "revert"
                  ? "Revert"
                  : "Merge"}
        </strong>
        {[operation?.head, operation?.other].map(
          (oid, index) =>
            oid && (
              <div key={index}>
                <small>
                  {index
                    ? operation?.kind === "rebase"
                      ? "Replayed commit"
                      : "Incoming"
                    : operation?.kind === "rebase"
                      ? "Rebase base"
                      : "HEAD"}
                </small>
                <code>{oid.slice(0, 12)}</code>
                {commits[index]?.message && (
                  <span>{commits[index].message.split("\n")[0]}</span>
                )}
              </div>
            ),
        )}
      </section>
      <ChangesTree
        groups={[
          {
            key: "conflicts",
            label: "Conflicts",
            files: conflicting(root).map((entry) => ({
              key: entry.id,
              id: entry.id,
              path: entry.path,
              oldPath: entry.oldPath,
              status: entry.xy,
              repoId,
              repository: root.path,
              oid: root.head ?? "",
              parent: null,
            })),
          },
        ]}
        active={active}
        onSelect={(entry) => request({ kind: "file", id: entry.id })}
      />
      <div className="conflict-operation-actions">
        <button
          disabled={busy}
          onClick={() =>
            void refresh().catch((problem) => setError(errorText(problem)))
          }
        >
          <RefreshCw size={15} /> Refresh
        </button>
        {resumable && (
          <>
            <button
              disabled={busy || !operation.canContinue}
              onClick={() =>
                request({ kind: "operation", command: "continue" })
              }
            >
              Continue…
            </button>
            {(operation.kind === "rebase" ||
              operation.kind === "cherryPick") && (
              <button
                disabled={busy || !operation.canSkip}
                onClick={() => request({ kind: "operation", command: "skip" })}
              >
                Skip commit…
              </button>
            )}
            <button
              disabled={busy || !operation.canAbort}
              onClick={() => request({ kind: "operation", command: "abort" })}
            >
              Abort…
            </button>
          </>
        )}
      </div>
      {operation?.diagnostic && <p role="status">{operation.diagnostic}</p>}
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
    </aside>
  );
  const prompt = confirmation && (
    <dialog
      ref={promptRef}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) setConfirmation(undefined);
      }}
      role="alertdialog"
      aria-modal="true"
      aria-label="Confirm operation"
      className="conflict-confirm"
    >
      <h2>
        {confirmation.command === "continue"
          ? "Continue operation"
          : confirmation.command === "abort"
            ? "Abort operation"
            : "Skip commit"}
      </h2>
      <p>
        {confirmation.command === "continue"
          ? confirmation.root.operation?.kind === "dropRestore"
            ? confirmation.root.operation.diagnostic
            : "Continue using the current index. Review all staged files."
          : confirmation.command === "abort"
            ? "Git will restore the state before this operation. Conflict resolutions and changes to affected files may be lost."
            : "Discard the current commit's changes and continue with the next commit. Conflict resolutions may be lost."}
      </p>
      <code>HEAD {confirmation.root.operation?.head}</code>
      <ul>
        {confirmation.root.files.map((entry) => (
          <li key={entry.id}>{entry.path}</li>
        ))}
      </ul>
      <div>
        <button
          autoFocus
          disabled={busy}
          onClick={() => setConfirmation(undefined)}
        >
          Cancel
        </button>
        <button
          disabled={busy}
          className="primary"
          onClick={() => void apply()}
        >
          {confirmation.command === "continue"
            ? "Continue"
            : confirmation.command === "abort"
              ? "Abort"
              : "Skip"}
        </button>
      </div>
    </dialog>
  );
  if (root && file)
    return (
      <>
        <Editor
          key={file.id}
          root={root}
          file={file}
          close={() => leave()}
          saved={() => {
            void refresh().catch((problem) => setError(errorText(problem)));
          }}
          workspace={{
            detached: true,
            detach: async () => {},
            resolver: {
              sidebar,
              resolved: () => leave(true),
              onBusy: setBusy,
              cancelRequest: () => {
                pending.current = undefined;
              },
            },
          }}
        />
        {prompt}
      </>
    );
  return (
    <HeaderActionLayout>
      <section className="diff-window conflict-window">
        <header className="live-header" data-tauri-drag-region="deep">
          <AppBrand />
          <strong>Resolve conflicts</strong>
          <HeaderAction
            label="Close resolver"
            disabled={busy}
            onClick={() => request({ kind: "close" })}
          >
            <ArrowLeft size={17} />
          </HeaderAction>
          <WindowControls />
        </header>
        <div className="window-workspace conflict-window-body">
          {sidebar}
          <section className="conflict-empty">
            <GitMerge size={28} />
            <h2>
              {busy
                ? "Opening conflict"
                : operation?.kind === "idle"
                  ? "Operation completed"
                  : root && conflicting(root).length
                    ? "Choose a conflict"
                    : "All files resolved"}
            </h2>
            <p>
              {root && conflicting(root).length
                ? "Select an unresolved file. Unsupported files can be resolved using Git or an external tool, then refresh."
                : operation?.kind === "unmerged"
                  ? "The files are resolved. Review and commit the changes."
                  : "Review the operation and continue when ready."}
            </p>
            {!root && error && <ErrorNotice message={error} />}
          </section>
        </div>
        {prompt}
      </section>
    </HeaderActionLayout>
  );
}
