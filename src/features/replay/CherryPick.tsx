import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cherry, X } from "lucide-react";
import { history, type Branch } from "../../ipc/history";
import { replay, type ReplayPreview } from "../../ipc/replay";
import { errorText, type Snapshot } from "../../ipc/repository";
import { repositoryName } from "../../repositoryView";
import { RepositoryLabel, ScrollingLabel } from "../../shared/ScrollingLabel";
import { ErrorNotice } from "../../shared/ErrorNotice";
import {
  dismissOperation,
  runOperation,
  useOperation,
} from "../sync/operations";
import type { Revision } from "../log/CommitChanges";
import { BranchPicker, canSwitch } from "./BranchPicker";
import "./replay.css";

type Props = {
  root: Snapshot;
  revisions: Revision[];
  refresh: () => Promise<void>;
};
export function CherryPick({ root, revisions, refresh }: Props) {
  const [open, setOpen] = useState(false);
  const op = useOperation(root.repoId);
  const unavailable = revisions.some((r) => r.repoId !== root.repoId)
    ? "Choose commits from one repository."
    : revisions.length > 1 && revisions.some((r) => r.commit.parents.length > 1)
      ? "Pick a merge commit separately."
      : root.operation && root.operation.kind !== "idle"
        ? "Finish the current Git operation first."
        : undefined;
  return (
    <>
      <button
        className="cherry-pick"
        aria-label="Cherry Pick"
        disabled={!!unavailable || op?.running}
        aria-description={unavailable}
        data-hint={unavailable ?? "Cherry Pick"}
        onClick={() => setOpen(true)}
      >
        <Cherry size={18} />
        <span>Cherry Pick</span>
      </button>
      {open &&
        !unavailable &&
        createPortal(
          <CherryDialog
            root={root}
            refresh={refresh}
            revisions={revisions}
            close={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

function CherryDialog({
  root,
  revisions,
  refresh,
  close,
}: Props & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branch, setBranch] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ReplayPreview>();
  const [reading, setReading] = useState(false);
  const flight = useRef(false);
  const [saving, setSaving] = useState(false);
  const op = useOperation(root.repoId);
  const selected = branches.find((b) => b.refName === branch);
  const [first] = revisions;
  const parents = first.commit.parents;
  const [mainline, setMainline] = useState(
    Math.max(1, parents.indexOf(first.parent ?? "") + 1),
  );
  // The log is topological, newest first. Apply ancestors before their children.
  const commits = revisions.map((r) => r.commit.oid).reverse();
  const key = JSON.stringify(commits);
  useEffect(() => {
    ref.current?.showModal();
    let live = true;
    void history
      .branches(root.repoId)
      .then((list) => {
        if (!live) return;
        setBranches(list);
        setBranch(list.find((b) => b.current && canSwitch(b))?.refName ?? "");
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [root.repoId]);
  useEffect(() => {
    setPreview(undefined);
    if (!branch) return;
    let live = true;
    setReading(true);
    setError("");
    void replay
      .preview(root, {
        kind: "cherryPick",
        branch,
        commits,
        mainline: parents.length > 1 ? mainline : undefined,
      })
      .then((p) => {
        if (live) setPreview(p);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      })
      .finally(() => {
        if (live) setReading(false);
      });
    return () => {
      live = false;
    };
  }, [root.generation, branch, key, mainline]);
  async function apply() {
    if (
      !preview ||
      flight.current ||
      !selected ||
      saving ||
      op?.running ||
      reading ||
      preview.request.branch !== branch
    )
      return;
    setSaving(true);
    flight.current = true;
    try {
      const ok = await runOperation(
        root,
        "cherryPick",
        () =>
          replay.change(root, {
            kind: "start",
            request: preview.request,
            token: preview.token,
          }),
        refresh,
      );
      if (ok) close();
      else setPreview(undefined);
    } finally {
      setSaving(false);
      flight.current = false;
    }
  }
  return (
    <dialog
      ref={ref}
      className="cherry-dialog confirmation-tile"
      aria-label="Cherry Pick"
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <div className="integration-toolbar">
        <strong>
          <Cherry size={18} />
          Cherry Pick
        </strong>
        <span className="replay-repository">
          <RepositoryLabel
            name={repositoryName(root.path)}
            branch={root.branch}
          />
        </span>
        <button aria-label="Close" disabled={saving} onClick={close}>
          <X size={17} />
        </button>
      </div>
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      {op?.kind === "cherryPick" && op.error && (
        <ErrorNotice
          message={op.error}
          onDismiss={() => dismissOperation(root.repoId)}
        />
      )}
      <div className="cherry-body">
        <BranchPicker
          root={root}
          localOnly
          label="Target branch"
          branches={branches}
          value={branch}
          disabled={saving}
          onSelect={(v) => {
            if (v !== branch) {
              setPreview(undefined);
              setBranch(v);
            }
          }}
        />
        <div className="replay-changes" data-scroll-list>
          <strong>Commits · {commits.length}</strong>
          {[...revisions].reverse().map(({ commit }) => (
            <div key={commit.oid}>
              <code>{commit.oid.slice(0, 9)}</code>
              <ScrollingLabel>{commit.subject}</ScrollingLabel>
            </div>
          ))}
          {parents.length > 1 && (
            <label>
              Mainline parent{" "}
              <select
                aria-label="Mainline parent"
                disabled={saving}
                value={mainline}
                onChange={(event) => {
                  setPreview(undefined);
                  setMainline(Number(event.target.value));
                }}
              >
                {parents.map((oid, index) => (
                  <option value={index + 1} key={oid}>
                    {index + 1} · {oid.slice(0, 12)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {preview?.paths.length ? (
            <>
              <strong>Changed paths · {preview.paths.length}</strong>
              {preview.paths.map((path, i) => (
                <div key={i}>{path}</div>
              ))}
            </>
          ) : null}
        </div>
      </div>
      <div className="cherry-controls">
        <span role="status">
          {!selected ? (
            "Choose a local branch."
          ) : reading ? (
            "Checking commits…"
          ) : (
            <>
              {" "}
              {selected.current
                ? "Apply"
                : "Switch to " + selected.name + " and apply"}{" "}
              {commits.length} {commits.length === 1 ? "commit" : "commits"} to{" "}
              <strong>{selected.name}</strong>?
            </>
          )}
        </span>
        <button disabled={saving} onClick={close}>
          Cancel
        </button>
        <button
          className="primary cherry-apply"
          disabled={
            saving ||
            op?.running ||
            reading ||
            !preview ||
            preview.request.branch !== branch
          }
          onClick={() => void apply()}
        >
          Apply
        </button>
      </div>
    </dialog>
  );
}
