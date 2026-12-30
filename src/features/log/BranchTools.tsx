import { BranchOption } from "../../shared/BranchLabel";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { GitBranchPlus } from "@ui/icons";
import { observe, viewRef, viewState } from "@ui/bindings";
import {
  history,
  type Branch,
  type BranchAction,
  type ChangedFile,
  type Comparison,
} from "../../ipc/history";
import { errorText, type Snapshot, type Patch } from "../../ipc/repository";
import { PatchViewer } from "../PatchViewer";

type Props = {
  compact?: boolean;
  knownProjectId?: string;
  root: Snapshot;
  branches: Branch[];
  oid?: string;
  changed: () => Promise<void>;
};
export function BranchTools({
  compact,
  root,
  branches,
  oid,
  changed,
  knownProjectId,
}: Props) {
  const [open, setOpen] = viewState(false);
  const [busy, setBusy] = viewState(false);
  const flight = viewRef(false);
  const [error, setError] = viewState("");
  const [name, setName] = viewState("");
  const [mode, setMode] = viewState("create");
  const [branch, setBranch] = viewState("");
  const [upstream, setUpstream] = viewState("");
  const [switchNew, setSwitchNew] = viewState(true);
  const [base, setBase] = viewState("");
  const [tip, setTip] = viewState("");
  const [comparison, setComparison] = viewState<
    (Comparison & { baseName: string; tipName: string }) | null
  >(null);
  const [files, setFiles] = viewState<ChangedFile[]>([]);
  const [file, setFile] = viewState<ChangedFile>();
  const [patch, setPatch] = viewState<Patch | null>(null);
  const dialog = viewRef<HTMLDialogElement>(null);
  const local = branches.filter((b) => b.kind === "local");
  const refs = branches.filter((b) => b.kind !== "tag");
  const selected = local.find((b) => b.refName === branch);
  const stateKey = JSON.stringify([
    root.repoId,
    root.head,
    root.branch,
    branches,
  ]);
  const previous = viewRef(stateKey);
  observe(() => {
    if (previous.current !== stateKey && !flight.current) {
      setBranch("");
      setUpstream("");
      setComparison(null);
      setFile(undefined);
      if (open) setError("Branches changed. Select the action again.");
    }
    previous.current = stateKey;
  }, [stateKey, open]);
  function clearComparison() {
    setComparison(null);
    setFile(undefined);
    setFiles([]);
  }
  const blocked =
    mode !== "create" &&
    !!selected &&
    (selected.readOnly ||
      (mode === "delete" && selected.current) ||
      (!!selected.worktree && !selected.current));
  observe(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  observe(() => {
    setOpen(false);
    setComparison(null);
  }, [root.repoId]);
  observe(() => {
    let live = true;
    setPatch(null);
    if (file && comparison)
      void (
        knownProjectId
          ? history.knownBranchDiff(
              knownProjectId,
              root.repoId,
              root.generation,
              comparison.baseName,
              comparison.tipName,
              comparison.base,
              comparison.tip,
              file.id,
            )
          : history.diff(root.repoId, comparison.tip, comparison.base, file.id)
      )
        .then((p) => {
          if (live) setPatch(p);
        })
        .catch((e) => {
          if (live) setError(errorText(e));
        });
    return () => {
      live = false;
    };
  }, [file, comparison, root.repoId, root.generation, knownProjectId]);
  async function perform() {
    if (flight.current) return;
    const chosen = selected;
    let action: BranchAction;
    if (mode === "create") {
      if (!oid) return;
      action = { kind: "create", name: name.trim(), oid, switch: switchNew };
    } else {
      if (!chosen) return;
      const context = { name: chosen.name, oid: chosen.oid };
      if (mode === "switch") action = { kind: "switch", ...context };
      else if (mode === "rename")
        action = { kind: "rename", ...context, newName: name.trim() };
      else if (mode === "delete") action = { kind: "delete", ...context };
      else {
        const target = refs.find(
          (b) => b.kind === "remote" && !b.readOnly && b.refName === upstream,
        );
        if (upstream && !target) {
          setError("The upstream changed. Select the branch again.");
          return;
        }
        action = {
          kind: "track",
          ...context,
          upstream: target?.refName ?? null,
          upstreamOid: target?.oid ?? null,
        };
      }
    }
    flight.current = true;
    setBusy(true);
    setError("");
    let succeeded = false;
    try {
      const change = knownProjectId
        ? history.changeKnownBranch.bind(null, knownProjectId)
        : history.changeBranch;
      await change(
        root.repoId,
        root.generation,
        root.head,
        root.branch,
        action,
      );
      succeeded = true;
    } catch (e) {
      setError(errorText(e));
    } finally {
      try {
        await changed();
        if (succeeded) setOpen(false);
      } catch (e) {
        setError(
          (succeeded
            ? "The operation succeeded. Could not refresh the repository. "
            : "") + errorText(e),
        );
      }
      flight.current = false;
      setBusy(false);
    }
  }
  async function compare() {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError("");
    setComparison(null);
    setFiles([]);
    setFile(undefined);
    try {
      const result = knownProjectId
        ? await history.compareKnownBranches(
            knownProjectId,
            root.repoId,
            root.generation,
            base,
            tip,
          )
        : await history.compareBranches(root.repoId, base, tip);
      const files =
        "files" in result && Array.isArray(result.files)
          ? result.files
          : (await history.details(root.repoId, result.tip, result.base)).files;
      setComparison({
        base: result.base,
        tip: result.tip,
        mergeBase: result.mergeBase,
        baseName: base,
        tipName: tip,
      });
      setFiles(files);
      setFile(files[0]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="branch-tools-open"
        aria-label={compact ? "Manage branches" : undefined}
        data-hint={compact ? "Manage branches" : undefined}
        onClick={() => {
          setOpen(true);
          setError("");
          setComparison(null);
          setFiles([]);
          setFile(undefined);
        }}
      >
        {compact ? <GitBranchPlus size={16} /> : <span>Branches…</span>}
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="branch-tools"
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) setOpen(false);
          }}
        >
          <h2>Branches · {root.path.split("/").pop()}</h2>

          <p>
            {root.branch} · {root.head?.slice(0, 10) ?? "No commits"}
          </p>
          <label>
            Action{" "}
            <select
              aria-label="Branch action"
              value={mode}
              disabled={busy}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="create">Create from selected commit</option>
              <option value="switch">Switch</option>
              <option value="rename">Rename</option>
              <option value="delete">Delete merged branch</option>
              <option value="track">Configure tracking</option>
            </select>
          </label>
          {mode === "create" ? (
            <p>Starting commit {oid ?? "Select a commit in the log"}</p>
          ) : (
            <label>
              Branch{" "}
              <select
                aria-label="Local branch"
                disabled={busy}
                value={branch}
                onChange={(e) => {
                  setBranch(e.target.value);
                  setUpstream(
                    local.find((b) => b.refName === e.target.value)?.upstream ??
                      "",
                  );
                }}
              >
                <option value="">Select a branch</option>
                {local.map((b) => (
                  <BranchOption
                    key={b.refName}
                    branch={b}
                    disabled={b.readOnly}
                    suffix={b.worktree ? " · " + b.worktree : ""}
                  />
                ))}
              </select>
            </label>
          )}
          {["create", "rename"].includes(mode) && (
            <label>
              Name{" "}
              <input
                aria-label="Branch name"
                disabled={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={1024}
              />
            </label>
          )}
          {mode === "create" && (
            <label>
              <input
                type="checkbox"
                aria-label="Switch after creation"
                checked={switchNew}
                disabled={busy}
                onChange={(e) => setSwitchNew(e.target.checked)}
              />
              Switch after creation
            </label>
          )}
          {mode === "track" && (
            <label>
              Upstream{" "}
              <select
                aria-label="Upstream"
                disabled={busy}
                value={upstream}
                onChange={(e) => setUpstream(e.target.value)}
              >
                <option value="">No upstream</option>
                {refs
                  .filter((b) => b.kind === "remote" && !b.readOnly)
                  .map((b) => (
                    <option key={b.refName} value={b.refName}>
                      {b.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {mode !== "create" && selected?.worktree && (
            <p>Worktree — {selected.worktree}</p>
          )}
          {mode !== "create" && selected?.upstream && (
            <p>Tracking {selected.upstream}</p>
          )}
          {mode === "delete" && (
            <p className="branch-warning">
              Delete the local branch reference {selected?.name} ·{" "}
              {selected?.oid}. It must be merged into the current HEAD and
              unused in every worktree.
            </p>
          )}
          {blocked && (
            <p className="branch-warning">
              {selected?.current
                ? "Switch to another branch first."
                : "The branch is checked out in another worktree."}
            </p>
          )}
          {root.operation && root.operation.kind !== "idle" && (
            <p className="branch-warning">
              Finish the current Git operation or resolve conflicts before
              changing branches.
            </p>
          )}
          <button
            className="primary branch-apply"
            disabled={
              busy ||
              (!!root.operation && root.operation.kind !== "idle") ||
              (mode === "create" ? !oid || !name.trim() : !selected) ||
              (mode === "rename" && !name.trim()) ||
              blocked ||
              (mode === "track" &&
                !!upstream &&
                !refs.some(
                  (b) =>
                    b.kind === "remote" &&
                    !b.readOnly &&
                    b.refName === upstream,
                ))
            }
            onClick={perform}
          >
            <span>
              {busy
                ? "Running…"
                : mode === "delete"
                  ? "Confirm deletion"
                  : "Apply"}
            </span>
          </button>
          <hr />
          <h3>Compare branches</h3>
          <label>
            Base{" "}
            <select
              aria-label="Comparison base"
              disabled={busy}
              value={base}
              onChange={(e) => {
                setBase(e.target.value);
                clearComparison();
              }}
            >
              <option value="">Select a base</option>
              {refs.map((b) => (
                <BranchOption
                  key={b.refName}
                  branch={b}
                  prefix={b.kind === "remote" ? "Remote · " : "Local · "}
                />
              ))}
            </select>
          </label>
          <label>
            Tip{" "}
            <select
              aria-label="Comparison tip"
              disabled={busy}
              value={tip}
              onChange={(e) => {
                setTip(e.target.value);
                clearComparison();
              }}
            >
              <option value="">Select a tip</option>
              {refs.map((b) => (
                <BranchOption
                  key={b.refName}
                  branch={b}
                  prefix={b.kind === "remote" ? "Remote · " : "Local · "}
                />
              ))}
            </select>
          </label>
          <button
            className="branch-compare"
            disabled={busy || !base || !tip || base === tip}
            onClick={compare}
          >
            <span>Compare branches</span>
          </button>
          {comparison && (
            <section className="branch-comparison">
              <p>
                Base {comparison.baseName} · {comparison.base.slice(0, 10)} →
                tip {comparison.tipName} · {comparison.tip.slice(0, 10)}
              </p>
              <p>Merge base {comparison.mergeBase}</p>
              <p>Showing the tree difference between base and tip.</p>
              {files.length === 0 && <p>No changed files</p>}
              {files.map((f) => (
                <button
                  key={f.id}
                  aria-pressed={file?.id === f.id}
                  onClick={() => setFile(f)}
                >
                  <span className="menu-text">
                    {f.status} {f.path}
                  </span>
                </button>
              ))}
              {file && (
                <PatchViewer
                  path={file.path}
                  left={comparison.base.slice(0, 10)}
                  right={comparison.tip.slice(0, 10)}
                  patch={patch?.patch ?? ""}
                  message={patch?.message ?? (!patch ? "Loading…" : null)}
                />
              )}
            </section>
          )}
          {error && (
            <ErrorNotice message={error} onDismiss={() => setError("")} />
          )}
          <button disabled={busy} onClick={() => setOpen(false)}>
            <span>Close</span>
          </button>
        </dialog>
      )}
    </>
  );
}
