import { ErrorNotice, OperationNotice } from "../../shared/ErrorNotice";
import { IslandResizers } from "../../shared/IslandResizers";
import { useTabState } from "../../tabs";
import { repositoryName } from "../../repositoryView";
import { Tooltip } from "../../shared/Tooltip";
import {
  dismissOperation,
  runOperation,
  useOperation,
} from "../sync/operations";
import { observe, viewRef, viewState } from "@ui/bindings";
import { Archive, ArchiveRestore, RefreshCw, Trash2 } from "@ui/icons";
import {
  stash,
  type StashEntry,
  type StashDiff,
  type StashAction,
} from "../../ipc/stash";
import { errorText, type Snapshot } from "../../ipc/repository";
import { ChangesTree } from "../changes/ChangesTree";
import { changeGroups } from "../changes/model";
import { openCommitDiff } from "../changes/DiffWindow";
import "./stash.css";

type Props = {
  tabId?: string;
  projectId: string;
  root: Snapshot;
  onBusy?: (busy: boolean) => void;
  refresh: () => Promise<void>;
};
export function GlobalStash({
  roots,
  refresh,
  projectId,
}: {
  projectId: string;
  roots: Snapshot[];
  refresh: () => Promise<void>;
}) {
  const [selected, setSelected] = viewState(roots[0]?.repoId ?? "");
  const [busy, setBusy] = viewState(false);
  const root = roots.find((item) => item.repoId === selected) ?? roots[0];
  return (
    <section className="global-stash" aria-label="Common Stash">
      <header>
        <h2>Common Stash</h2>
        <label>
          Repository{" "}
          <select
            aria-label="Stash repository"
            value={root?.repoId ?? ""}
            disabled={busy}
            onChange={(event) => setSelected(event.target.value)}
          >
            {roots.map((item) => (
              <option key={item.repoId} value={item.repoId}>
                {repositoryName(item.path)}
              </option>
            ))}
          </select>
        </label>
      </header>
      {root ? (
        <Stash
          key={root.repoId}
          projectId={projectId}
          root={root}
          refresh={refresh}
          onBusy={setBusy}
        />
      ) : (
        <p>No tracked repositories.</p>
      )}
    </section>
  );
}

export function Stash({ root, projectId, refresh, onBusy, tabId }: Props) {
  const flight = viewRef(false);
  const [entries, setEntries] = viewState<StashEntry[]>([]);
  const [entry, setEntry] = viewState<StashEntry | null>(null);
  const [patch, setPatch] = viewState<StashDiff | null>(null);
  const [message, setMessage] = useTabState(tabId ?? null, "stashMessage", "");
  const [include, setInclude] = useTabState(
    tabId ?? null,
    "stashInclude",
    false,
  );
  const [pending, setBusy] = viewState(true);
  const [listScope, setListScope] = viewState("");
  const scope = JSON.stringify([
    root.repoId,
    root.generation,
    root.head,
    root.branch,
  ]);
  const operation = useOperation(root.repoId);
  const outcome = operation?.kind === "stash" ? operation : undefined;
  const busy = pending || listScope !== scope || !!operation?.running;
  const writing = !!outcome?.running;
  // The component that started this write may already have unmounted.
  const completedWrite = writing ? undefined : outcome?.id;
  const [error, setError] = viewState("");
  const notice = outcome?.message;
  const conflicts = outcome?.conflicts ?? [];
  const [confirm, setConfirm] = viewState<
    (StashEntry & { kind: "drop" | "pop" }) | null
  >(null);
  const [revision, setRevision] = viewState(0);
  observe(() => {
    onBusy?.(busy || !!confirm);
  }, [busy, confirm, onBusy]);

  const tracked = root.files.filter((f) => f.xy !== "??").length;
  const untracked = root.files.length - tracked;
  const blocked =
    (!!root.operation && root.operation.kind !== "idle") ||
    !root.head ||
    root.files.some((f) => f.xy.includes("U") || ["AA", "DD"].includes(f.xy));

  observe(() => {
    let active = true;
    setBusy(true);
    setConfirm(null);
    setEntry(null);
    setEntries([]);
    if (writing) return;
    void stash
      .list(root)
      .then((list) => {
        if (active) {
          setEntries(list);
          setEntry(list[0] ?? null);
        }
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      })
      .finally(() => {
        if (active) {
          setListScope(scope);
          setBusy(false);
        }
      });
    return () => {
      active = false;
    };
  }, [scope, revision, writing, completedWrite]);
  observe(() => {
    let active = true;
    setPatch(null);
    if (entry)
      void stash
        .diff(root, entry)
        .then((p) => {
          if (active) setPatch(p);
        })
        .catch((e) => {
          if (active) setError(errorText(e));
        });
    return () => {
      active = false;
    };
  }, [root.repoId, entry]);
  async function mutate(action: StashAction) {
    if (flight.current || busy) return;
    flight.current = true;
    setError("");
    setConfirm(null);
    try {
      await runOperation(
        root,
        "stash",
        async () => {
          const result = await stash.change(root, action);
          const hash = result.oid?.slice(0, 10) ?? "";
          if (action.kind === "push") {
            setMessage("");
            setInclude(false);
            return { message: "Created stash " + hash };
          }
          if (action.kind === "drop")
            return { message: "Deleted entry " + hash };
          if (result.conflicts.length)
            return {
              conflicts: result.conflicts,
              message:
                "Conflicts while applying. Entry " +
                hash +
                " was kept. Open Merge and Conflicts in the repository panel and check the Git index.",
            };
          if (action.kind === "pop")
            return {
              message: "Changes applied. Entry " + hash + " was removed.",
            };
          return { message: "Changes applied. Entry " + hash + " was kept." };
        },
        refresh,
      );
    } finally {
      flight.current = false;
    }
  }
  return (
    <section
      className="stash-dialog"
      aria-label="Stash"
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirm) {
          event.preventDefault();
          setConfirm(null);
        }
      }}
    >
      <header>
        <Archive size={19} />
        <h2>Stash</h2>
        <span data-hint={root.path}>
          {repositoryName(root.path)} · {root.branch}
        </span>
        <Tooltip inline label="Refresh stash">
          <button
            aria-label="Refresh stash"
            disabled={busy || !!confirm}
            onClick={() => {
              setError("");
              setRevision((n) => n + 1);
            }}
          >
            <RefreshCw size={15} />
          </button>
        </Tooltip>
      </header>
      <fieldset disabled={busy || !!confirm || blocked}>
        <input
          className="stash-message"
          placeholder="Stash message"
          aria-label="Stash message"
          maxLength={8192}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <label>
          <input
            className="stash-untracked"
            type="checkbox"
            checked={include}
            onChange={(e) => setInclude(e.target.checked)}
          />{" "}
          Include untracked files ({untracked})
        </label>
        <button
          className="stash-push primary"
          disabled={!tracked && !(include && untracked)}
          onClick={() =>
            void mutate({ kind: "push", message, includeUntracked: include })
          }
        >
          Save to stash
        </button>
      </fieldset>
      <p hidden={!!confirm}>
        All tracked changes in this working copy will be removed ({tracked}),
        including staged changes. Commit selection does not apply.
      </p>
      {blocked && (
        <p className="stash-warning">
          {root.head
            ? "Finish the current Git operation or resolve conflicts first."
            : "Stash requires an initial commit."}
        </p>
      )}
      {outcome?.error && (
        <ErrorNotice
          key={outcome.id}
          message={outcome.error}
          onDismiss={() => dismissOperation(root.repoId)}
        />
      )}
      {error && (
        <ErrorNotice
          message={error}
          onDismiss={patch ? () => setError("") : undefined}
        />
      )}
      {notice && !confirm && (
        <OperationNotice
          key={outcome?.id}
          message={notice}
          onDismiss={() => dismissOperation(root.repoId)}
        />
      )}
      {conflicts.length > 0 && (
        <ul className="stash-warning">
          {conflicts.map((path) => (
            <li key={path}>{path}</li>
          ))}
        </ul>
      )}
      <section className="stash-content">
        <IslandResizers />
        <aside>
          {!entries.length && <p>{busy ? "Loading…" : "No stash entries"}</p>}
          {entries.map((item) => (
            <button
              key={item.index + item.oid}
              className="stash-entry"
              data-hint={`stash@{${item.index}} · ${item.oid.slice(0, 10)} · ${item.message}`}
              aria-pressed={item === entry}
              disabled={busy || !!confirm}
              onClick={() => {
                if (item !== entry) setPatch(null);
                setEntry(item);
                setError("");
              }}
            >
              <small>
                stash@{"{"}
                {item.index}
                {"}"} · {item.oid.slice(0, 10)}
              </small>
              <span>{item.message}</span>
            </button>
          ))}
        </aside>
        {entry &&
          (patch ? (
            <ChangesTree
              key={entry.index + entry.oid}
              groups={changeGroups(
                patch.map((context) => ({
                  ...context,
                  repoId: root.repoId,
                  repository: root.path,
                  sourceLabel: {
                    staged: "Staged",
                    unstaged: "Unstaged",
                    untracked: "Untracked",
                  }[context.layer],
                  subject: entry.message,
                })),
              )}
              onOpen={(file) => {
                void openCommitDiff(projectId, [file], file.key).catch((e) =>
                  setError(errorText(e)),
                );
              }}
              showDiff={(files) => {
                void openCommitDiff(projectId, files).catch((e) =>
                  setError(errorText(e)),
                );
              }}
            />
          ) : (
            <p>{error ? "Changes unavailable" : "Loading changes…"}</p>
          ))}
      </section>
      {confirm ? (
        <section
          role="alertdialog"
          aria-label={confirm.kind === "pop" ? "Pop stash" : "Delete stash"}
          className="stash-confirmation"
        >
          <p>
            {confirm.kind === "pop"
              ? "Apply and remove stash entry stash@"
              : "Delete stash entry stash@"}
            {"{"}
            {confirm.index}
            {"}"} «{confirm.message}»?{" "}
            {confirm.kind === "pop"
              ? "The entry will be removed only after successful application. If applying fails or conflicts, it will be kept."
              : "Recovery is not guaranteed."}
          </p>
          {confirm.kind === "pop" &&
            patch?.some((group) => group.layer === "staged") && (
              <p>
                The saved index will not be restored. Pop applies the final
                working tree. Changes saved only in the index may be lost. Use
                Apply to keep the stash.
              </p>
            )}
          <code>{confirm.oid}</code>
          <button
            className="stash-cancel"
            autoFocus
            onClick={() => setConfirm(null)}
          >
            Cancel
          </button>
          <button
            className={
              confirm.kind === "pop"
                ? "stash-pop-confirm primary"
                : "stash-confirm"
            }
            disabled={
              busy || blocked || (confirm.kind === "pop" && !confirm.popToken)
            }
            onClick={() => {
              if (confirm.kind === "pop") {
                if (!confirm.popToken) return;
                void mutate({
                  kind: "pop",
                  index: confirm.index,
                  oid: confirm.oid,
                  confirmed: true,
                  token: confirm.popToken,
                });
              } else
                void mutate({
                  kind: "drop",
                  index: confirm.index,
                  oid: confirm.oid,
                  confirmed: true,
                });
            }}
          >
            {confirm.kind === "pop" ? "Confirm Pop" : "Confirm deletion"}
          </button>
        </section>
      ) : (
        entry && (
          <section className="stash-actions">
            {patch?.some((group) => group.layer === "staged") && (
              <p>
                Apply restores the working changes without requesting the saved
                index. The stash keeps both layers.
              </p>
            )}
            <button
              className="stash-drop"
              data-hint={
                !entry.canDrop
                  ? "Delete is available only for a single stash entry in supported Git storage."
                  : undefined
              }
              disabled={busy || blocked || !entry.canDrop}
              onClick={() => setConfirm({ ...entry, kind: "drop" })}
            >
              <Trash2 size={15} />
              <span>Delete…</span>
            </button>
            <button
              className="stash-pop"
              disabled={busy || blocked || !patch || !entry.popToken}
              data-hint={
                !entry.popToken
                  ? "Refresh the stash list to check whether Pop is available."
                  : undefined
              }
              onClick={() => setConfirm({ ...entry, kind: "pop" })}
            >
              <ArchiveRestore size={15} />
              <span>Pop…</span>
            </button>
            <button
              className="stash-apply primary"
              disabled={busy || blocked || !patch}
              onClick={() =>
                void mutate({
                  kind: "apply",
                  index: entry.index,
                  oid: entry.oid,
                })
              }
            >
              Apply and keep in stash
            </button>
          </section>
        )
      )}
    </section>
  );
}
