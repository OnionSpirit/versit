import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { history, type Branch } from "../../ipc/history";
import { errorText, type Project, type Snapshot } from "../../ipc/repository";
import { ErrorNotice, OperationNotice } from "../../shared/ErrorNotice";
import { BranchLabel } from "../../shared/BranchLabel";
import { BranchSourceList } from "../../shared/BranchSourceList";
import {
  type BranchPreferences,
  readPreferences,
  savedBranches,
  savedFor,
  useBranchPreferences,
  writePreferences,
} from "../../shared/branchPreferences";
import { IntegrationDialog, type IntegrationKind } from "../replay/Integration";
import { BranchOperations } from "./BranchOperations";

type Target = { root: Snapshot; branch: Branch };
type Form = Target & {
  kind: "create" | "checkoutRemote";
};

type Options = {
  roots: Snapshot[];
  refs: Record<string, Branch[]>;
  refresh: () => Promise<void>;
  project?: Project;
  disabled?: boolean;
  loading?: boolean;
  closeMenu?: () => void;
  focusMenu?: () => void;
};

export function useBranchActions({
  roots,
  refs,
  refresh,
  project,
  disabled = false,
  loading = false,
  closeMenu,
  focusMenu,
}: Options) {
  const preferences = useBranchPreferences();
  const preferenceRoots = project?.repositories ?? roots;
  const [integration, setIntegration] = useState<{
    repoId: string;
    kind: IntegrationKind;
    target: string;
  }>();
  const rootForIntegration = roots.find(
    (r) => r.repoId === integration?.repoId,
  );
  const [form, setForm] = useState<Form>();
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const flight = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (form) dialog.current?.showModal();
  }, [form]);

  function save(
    root: Snapshot,
    change: (old: BranchPreferences[string]) => BranchPreferences[string],
  ) {
    const previous = { ...preferences, ...readPreferences() };
    writePreferences({
      ...previous,
      ["repo:" + root.repoId]: change(
        savedFor(previous, root, preferenceRoots),
      ),
    });
  }

  async function run(task: () => Promise<void>) {
    if (flight.current || disabled) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  function change({ root, branch }: Target, kind: "switch" | Form["kind"]) {
    if (kind === "switch") {
      // Refreshing Recent may remove the focused row.
      document.activeElement
        ?.closest<HTMLElement>(".side-submenu")
        ?.focus({ preventScroll: true });
    }
    void run(async () => {
      const local = kind === "switch" ? branch.name : name.trim();
      const action =
        kind === "switch"
          ? { kind, name: local, oid: branch.oid }
          : kind === "create"
            ? { kind, name: local, oid: branch.oid, switch: false }
            : { kind, name: local, oid: branch.oid, remoteRef: branch.refName };
      try {
        await history.changeBranch(
          root.repoId,
          root.generation,
          root.head,
          root.branch,
          action,
        );
      } catch (failure) {
        try {
          await refresh();
        } catch (refreshError) {
          throw new Error(errorText(failure) + " " + errorText(refreshError));
        }
        throw failure;
      }
      if (kind !== "create") {
        const ref = kind === "switch" ? branch.refName : "refs/heads/" + local;
        save(root, (old) => ({
          ...old,
          recent: [ref, ...old.recent.filter((item) => item !== ref)].slice(
            0,
            5,
          ),
        }));
      }
      setForm(undefined);
      await refresh();
    });
  }

  function actionsFor(root: Snapshot, branch: Branch) {
    const target = { root, branch };
    function prompt(kind: Form["kind"]) {
      setName(
        kind === "create"
          ? ""
          : branch.name.slice(branch.name.indexOf("/") + 1),
      );
      setError("");
      setForm({
        ...target,
        kind,
      });
    }
    return {
      disabled: disabled || busy,
      locked: !!root.operation && root.operation.kind !== "idle",
      toggleFavorite: () =>
        save(root, (old) => ({
          ...old,
          favorites: old.favorites.includes(branch.refName)
            ? old.favorites.filter((item) => item !== branch.refName)
            : [...old.favorites, branch.refName],
        })),
      switchBranch: () =>
        branch.kind === "remote"
          ? prompt("checkoutRemote")
          : change(target, "switch"),
      create: () => prompt("create"),
      integrate: (kind: IntegrationKind) => {
        closeMenu?.();
        setIntegration({ repoId: root.repoId, kind, target: branch.refName });
      },
      copy: async () => {
        try {
          await navigator.clipboard.writeText(branch.name);
          setNotice("Branch name copied");
        } catch {
          setError("Could not copy the branch name.");
        }
      },
    };
  }

  const remote = form?.kind === "checkoutRemote";
  const available = form && refs[form.root.repoId];
  const stale =
    form &&
    (!roots.some(
      (root) =>
        root.repoId === form.root.repoId &&
        root.generation === form.root.generation,
    ) ||
      !available?.some(
        (branch) =>
          branch.refName === form.branch.refName &&
          branch.oid === form.branch.oid,
      ));
  const exists = available?.some(
    (branch) => branch.kind === "local" && branch.name === name.trim(),
  );
  const blocked =
    busy || disabled || loading || stale || !name.trim() || exists;
  const label = remote ? "Local branch name" : "Branch name";
  const failure = error && (
    <ErrorNotice message={error} onDismiss={() => setError("")} />
  );
  function reset() {
    setForm(undefined);
    setError("");
    setNotice("");
  }
  return {
    actionsFor,
    run,
    busy,
    flight,
    reset,
    saved: (root: Snapshot) => savedFor(preferences, root, preferenceRoots),
    feedback: (
      <>
        {!form && failure}
        {notice && (
          <OperationNotice message={notice} onDismiss={() => setNotice("")} />
        )}
        {form && (
          <dialog
            ref={dialog}
            className="create-branch-tile"
            aria-label={remote ? "Check out remote branch" : "Create branch"}
            onCancel={(event) => {
              event.preventDefault();
              if (!busy) reset();
            }}
          >
            <form
              className={remote ? "remote-checkout" : undefined}
              onSubmit={(event) => {
                event.preventDefault();
                if (!blocked) change(form, form.kind);
              }}
            >
              {remote && (
                <p>
                  Create a local branch tracking {form.branch.name} in{" "}
                  {form.root.path} and switch to it.
                </p>
              )}
              <label>
                {label}
                <input
                  autoFocus
                  aria-label={label}
                  maxLength={1024}
                  value={name}
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              {failure}
              {exists && (
                <p role="alert">
                  A local branch with this name already exists. Choose another
                  name.
                </p>
              )}
              {stale && !loading && (
                <p role="alert">
                  The repository changed. Select the {remote ? "remote " : ""}
                  branch again.
                </p>
              )}
              <div>
                <button type="button" disabled={busy} onClick={reset}>
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={!!blocked}>
                  {remote ? "Create and switch" : "Create"}
                </button>
              </div>
            </form>
          </dialog>
        )}
      </>
    ),
    integration:
      integration &&
      rootForIntegration &&
      createPortal(
        <IntegrationDialog
          kind={integration.kind}
          root={rootForIntegration}
          initialTarget={integration.target}
          refresh={refresh}
          close={() => {
            setIntegration(undefined);
            focusMenu?.();
          }}
        />,
        document.body,
      ),
  };
}

export type BranchActions = ReturnType<typeof useBranchActions>;

export type BranchSelection = {
  selected?: string;
  choose: (branch: Branch) => void;
  project?: boolean;
  browseOnly?: boolean;
};

// Repos, Branches and the common log share the source switch, rows and
// commands. Selecting history never changes the working copy.
export function BranchList({
  root,
  branches,
  query,
  actions,
  selection,
}: {
  root: Snapshot;
  branches: Branch[];
  query: string;
  actions: BranchActions;
  selection?: BranchSelection;
}) {
  const saved = actions.saved(root);
  return (
    <BranchSourceList
      branches={branches}
      query={query}
      saved={savedBranches(saved, branches)}
      prefer={selection ? "local" : "recent"}
      renderBranch={(branch) =>
        selection?.browseOnly ? (
          <button
            type="button"
            className="menu-row branch-filter"
            key={branch.refName}
            data-hint={root.path + " · " + branch.refName}
            aria-current={branch.current || undefined}
            aria-pressed={selection.selected === branch.refName}
            onClick={() => selection.choose(branch)}
          >
            <BranchLabel branch={branch} />
          </button>
        ) : (
          <BranchOperations
            key={branch.refName}
            branch={branch}
            favorite={saved.favorites.includes(branch.refName)}
            selected={selection?.selected === branch.refName}
            choose={selection && (() => selection.choose(branch))}
            hint={
              selection?.project
                ? root.path + " · " + branch.refName
                : branch.refName
            }
            {...actions.actionsFor(root, branch)}
          />
        )
      }
    />
  );
}
