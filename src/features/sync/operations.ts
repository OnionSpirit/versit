import { useSyncExternalStore } from "react";
import { history, type Branch } from "../../ipc/history";
import { repositories, errorText, type Snapshot } from "../../ipc/repository";
import { sync, type Remote } from "../../ipc/sync";
import { runTransfer } from "../../ipc/transfer";

export const operationLabels = {
  push: "Push",
  pull: "Pull",
  fetch: "Fetch",
  update: "Update",
  commit: "Commit",
  remotes: "Remotes",
  stash: "Stash",
  merge: "Merge",
  rebase: "Rebase",
  cherryPick: "Cherry Pick",
  drop: "Drop",
  revert: "Revert Branch Here",
  reword: "Edit Message",
};
export type OperationKind = keyof typeof operationLabels;
type Operation = {
  id: string;
  kind: OperationKind;
  progress: number;
  running: boolean;
  batch?: boolean;
  error?: string;
  message?: string;
  conflicts?: string[];
};
const operations = new Map<string, Operation>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function publish(repoId: string, value?: Operation) {
  if (value) operations.set(repoId, value);
  else operations.delete(repoId);
  for (const listener of listeners) listener();
}
export const operationFor = (repoId: string) => operations.get(repoId);
export function useOperation(repoId: string) {
  return useSyncExternalStore(subscribe, () => operationFor(repoId));
}
export function dismissOperation(repoId: string) {
  const op = operationFor(repoId);
  if (!op || op.running) return;
  // Dismissing a notice must not discard the paths of unresolved conflicts.
  publish(
    repoId,
    op.conflicts?.length
      ? { ...op, message: undefined, error: undefined }
      : undefined,
  );
}
// The invocation and its target outlive the workspace or tile that started it.
export async function runOperation(
  root: Snapshot,
  kind: OperationKind,
  task: (
    id: string,
  ) => Promise<void | { message: string; conflicts?: string[] }>,
  refresh: () => Promise<void>,
  owner: "repository" | "batch" = "repository",
) {
  const { repoId } = root;
  if (operationFor(repoId)?.running) return;
  const op = {
    id: crypto.randomUUID(),
    kind,
    batch: owner === "batch",
    running: true,
    progress: 0,
  };
  publish(repoId, op);
  let error = "";
  let message = operationLabels[kind] + " completed.";
  let conflicts: string[] | undefined;
  try {
    const result = [
      "stash",
      "merge",
      "rebase",
      "cherryPick",
      "drop",
      "revert",
      "reword",
    ].includes(kind)
      ? await task(op.id)
      : await runTransfer(
          op.id,
          (progress) => {
            if (operationFor(repoId)?.id === op.id)
              publish(repoId, { ...op, progress });
          },
          () => task(op.id),
        );
    if (result) {
      message = result.message;
      conflicts = result.conflicts;
    }
  } catch (e) {
    error = errorText(e);
  }
  try {
    await refresh();
  } catch (e) {
    error = (error || message) + " Could not refresh. " + errorText(e);
  }
  publish(repoId, {
    ...op,
    running: false,
    conflicts,
    message: error ? undefined : message,
    error,
  });
  return !error;
}
export function localTip(root: Snapshot, refs: Branch[], source?: string) {
  if (!source || source === root.branch) return root.head;
  return refs.find(
    (ref) => ref.kind === "local" && !ref.readOnly && ref.name === source,
  )?.oid;
}
export function defaultTarget(
  remotes: Remote[],
  branches: Branch[],
  source?: string,
) {
  const upstream = branches.find((b) =>
    source ? b.kind === "local" && b.name === source : b.current,
  )?.upstream;
  if (!upstream) return;
  const matches = remotes.filter((r) =>
    upstream.startsWith("refs/remotes/" + r.name + "/"),
  );
  if (matches.length !== 1) return;
  const remote = matches[0];
  if (remote) {
    const branch = upstream.slice(("refs/remotes/" + remote.name + "/").length);
    if (branch) return { remote, branch };
  }
}
export function quickOperation(
  root: Snapshot,
  kind: "fetch" | "update",
  refresh: () => Promise<void>,
) {
  return runOperation(
    root,
    kind,
    async (id) => {
      const [list, refs] = await Promise.all([
        sync.list(root),
        history.branches(root.repoId),
      ]);
      const target = defaultTarget(list, refs);
      if (
        kind === "update" &&
        (!target ||
          !root.head ||
          (root.operation && root.operation.kind !== "idle"))
      )
        throw Error(
          "Update requires an active branch with an upstream and no unfinished Git operation.",
        );
      const remote =
        target?.remote ?? (list.length === 1 ? list[0] : undefined);
      if (!remote?.usable)
        throw Error("Configure a usable remote and upstream in Remotes.");
      await sync.change(
        root,
        kind === "fetch"
          ? { kind, remote: remote.name, token: remote.token }
          : {
              kind,
              remote: remote.name,
              branch: target!.branch,
              head: root.head!,
              localBranch: root.branch,
              token: remote.token,
            },
        id,
      );
    },
    refresh,
  );
}

export async function commitTarget(root: Snapshot) {
  const [list, refs] = await Promise.all([
    sync.list(root),
    history.branches(root.repoId),
  ]);
  const current = refs.find((b) => b.current);
  const target = defaultTarget(list, refs);
  if (
    !target?.remote.usable ||
    current?.refName !== "refs/heads/" + root.branch ||
    current.oid !== root.head
  )
    throw Error(
      "Commit and Push requires a current branch with a known upstream. Check Remotes.",
    );
  return target;
}
export async function pushCreated(
  projectId: string,
  root: Snapshot,
  oid: string,
  target: Awaited<ReturnType<typeof commitTarget>>,
  id: string,
) {
  const next = (await repositories.refresh(projectId)).roots.find(
    (r) => r.repoId === root.repoId,
  );
  if (!next || next.head !== oid || next.branch !== root.branch)
    throw Error("HEAD changed after commit.");
  const { remote, branch } = await commitTarget(next);
  if (
    remote.name !== target.remote.name ||
    remote.token !== target.remote.token ||
    branch !== target.branch
  )
    throw Error("The upstream changed after commit.");
  const p = await sync.preview(next, remote, branch, id, false);
  if (
    p.force ||
    p.remote !== remote.name ||
    p.branch !== branch ||
    p.head !== oid
  )
    throw Error("Push preview changed.");
  if (!p.upToDate)
    await sync.change(
      next,
      {
        kind: "push",
        remote: remote.name,
        branch,
        token: p.token,
        confirmed: true,
        force: false,
        lease: null,
      },
      id,
    );
}
