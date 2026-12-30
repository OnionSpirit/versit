import { observe, viewRef, viewState, portal } from "@ui/bindings";
import { Cherry, CircleMinus, PencilLine, Undo2, X } from "@ui/icons";
import { history, type Branch } from "../../ipc/history";
import {
  replay,
  type ReplayPreview,
  type ReplayRequest,
} from "../../ipc/replay";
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
const actions = [
  {
    kind: "cherryPick",
    label: "Cherry Pick",
    className: "cherry-pick",
    icon: Cherry,
  },
  {
    kind: "drop",
    label: "Drop",
    className: "drop-commits",
    icon: CircleMinus,
  },
  {
    kind: "revert",
    label: "Revert Branch Here",
    className: "revert-commit",
    icon: Undo2,
  },
  {
    kind: "reword",
    label: "Edit Message",
    className: "edit-commit-message",
    icon: PencilLine,
  },
] as const;
type Action = (typeof actions)[number];

export function CommitActions(props: Props) {
  const { root, revisions } = props;
  const [active, setActive] = viewState<Action>();
  const op = useOperation(root.repoId);
  function unavailable(kind: Action["kind"]) {
    if (revisions.some((r) => r.repoId !== root.repoId))
      return "Choose commits from one repository.";
    if (root.operation && root.operation.kind !== "idle")
      return "Finish the current Git operation first.";
    if ((kind === "revert" || kind === "reword") && revisions.length !== 1)
      return "Select one commit to revert.";
    if (
      kind === "cherryPick" &&
      revisions.length > 1 &&
      revisions.some((r) => r.commit.parents.length > 1)
    )
      return "Pick a merge commit separately.";
    if (kind !== "cherryPick" && (!root.head || !root.branch))
      return "Check out a local branch first.";
  }
  return (
    <>
      {actions
        .filter(
          (action) =>
            revisions.length === 1 ||
            (action.kind !== "revert" && action.kind !== "reword"),
        )
        .map((action) => {
          const { kind, className, icon: Icon } = action;
          // Keep the Git operation explicit in the confirmation dialog.
          const label = kind === "revert" ? "Reset" : action.label;
          const reason = unavailable(kind);
          return (
            <button
              key={kind}
              className={"history-action " + className}
              aria-label={label}
              disabled={!!reason || op?.running}
              aria-description={reason}
              data-hint={reason ?? label}
              onClick={() => setActive(action)}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          );
        })}
      {active &&
        !unavailable(active.kind) &&
        portal(
          <CommitDialog
            {...props}
            action={active}
            close={() => setActive(undefined)}
          />,
          document.body,
        )}
    </>
  );
}

function CommitDialog({
  root,
  revisions,
  refresh,
  action: { kind, label, icon: Icon },
  close,
}: Props & { action: Action; close: () => void }) {
  const pick = kind === "cherryPick";
  const drop = kind === "drop";
  const reword = kind === "reword";
  const [message, setMessage] = viewState("");
  const messageEdited = viewRef(false);
  const ref = viewRef<HTMLDialogElement>(null);
  const [branches, setBranches] = viewState<Branch[]>([]);
  const [branch, setBranch] = viewState(
    pick ? "" : "refs/heads/" + root.branch,
  );
  const [error, setError] = viewState("");
  const [preview, setPreview] = viewState<ReplayPreview>();
  const [reading, setReading] = viewState(false);
  const flight = viewRef(false);
  const [saving, setSaving] = viewState(false);
  const op = useOperation(root.repoId);
  const selected = branches.find((b) => b.refName === branch);
  const [first] = revisions;
  const parents = first.commit.parents;
  const [mainline, setMainline] = viewState(
    Math.max(1, parents.indexOf(first.parent ?? "") + 1),
  );
  // The log is topological, newest first. Apply ancestors before their children.
  const commits = revisions.map((r) => r.commit.oid).reverse();
  const key = JSON.stringify(commits);
  observe(() => {
    ref.current?.showModal();
    if (!pick) return;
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
  observe(() => {
    setPreview(undefined);
    if (!branch) return;
    let live = true;
    setReading(true);
    setError("");
    const parent = parents.length > 1 ? mainline : undefined;
    const request: ReplayRequest = drop
      ? { kind, branch, commits }
      : pick
        ? { kind, branch, commits, mainline: parent }
        : reword
          ? { kind, branch, commit: first.commit.oid }
          : { kind, branch, commit: first.commit.oid, mainline: parent };
    void replay
      .preview(root, request)
      .then((p) => {
        if (live) {
          setPreview(p);
          if (reword && !messageEdited.current)
            setMessage(
              p.commits.find((c) => c.oid === first.commit.oid)?.message ?? "",
            );
        }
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
      (reword && !message.trim()) ||
      flight.current ||
      (pick && !selected) ||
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
        kind,
        () =>
          replay.change(root, {
            kind: "start",
            request: preview.request,
            token: preview.token,
            ...(reword
              ? {
                  steps: preview.commits.map((c) =>
                    c.oid === first.commit.oid
                      ? { oid: c.oid, action: "reword" as const, message }
                      : { oid: c.oid, action: "pick" as const },
                  ),
                }
              : {}),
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
      data-action={kind}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <div className="integration-toolbar">
        <strong>
          <Icon size={18} />
          {label}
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
      {op?.kind === kind && op.error && (
        <ErrorNotice
          message={op.error}
          onDismiss={() => dismissOperation(root.repoId)}
        />
      )}
      <div className="cherry-body">
        {pick && (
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
        )}
        {reword && (
          <label className="commit-message-editor">
            Commit message
            <textarea
              aria-label="Commit message"
              value={message}
              disabled={reading || saving || !preview}
              onChange={(event) => {
                messageEdited.current = true;
                setMessage(event.target.value);
              }}
              spellCheck={false}
            />
          </label>
        )}
        <div className="replay-changes" data-scroll-list>
          <strong>Commits · {commits.length}</strong>
          {[...revisions].reverse().map(({ commit }) => (
            <div key={commit.oid}>
              <code>{commit.oid.slice(0, 9)}</code>
              <ScrollingLabel>{commit.subject}</ScrollingLabel>
            </div>
          ))}
          {!drop && !reword && parents.length > 1 && (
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
          {preview?.autostash && (
            <p className="drop-stash">
              Git will stash your local edits and restore them after the rebase.
              If restoration conflicts, the backup stays in Stash.
            </p>
          )}
          {preview?.paths.length ? (
            <>
              <strong>
                {drop ? "Paths in selected commits" : "Changed paths"} ·{" "}
                {preview.paths.length}
              </strong>
              {preview.paths.map((path, i) => (
                <div key={i}>{path}</div>
              ))}
            </>
          ) : null}
        </div>
      </div>
      <div className="cherry-controls">
        <span role="status">
          {!pick ? (
            reading ? (
              "Checking commits…"
            ) : reword ? (
              <>
                Change this commit’s message on <strong>{root.branch}</strong>?
                This commit and its descendants will get new IDs. Rewriting
                published history affects collaborators.
              </>
            ) : drop ? (
              <>
                Rewrite <strong>{root.branch}</strong> without{" "}
                {commits.length === 1
                  ? "this commit"
                  : "these " + commits.length + " commits"}
                ? Later commits may get new IDs. Rewriting published history
                affects collaborators.
              </>
            ) : (
              <>
                Create a new commit on <strong>{root.branch}</strong> that
                reverses the selected changes?
              </>
            )
          ) : !selected ? (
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
            (reword && !message.trim()) ||
            preview.request.branch !== branch
          }
          onClick={() => void apply()}
        >
          {pick ? "Apply" : label}
        </button>
      </div>
    </dialog>
  );
}
