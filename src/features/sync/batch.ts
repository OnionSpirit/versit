import { useSyncExternalStore } from "react";
import { commits, type Preview, type Selection } from "../../ipc/commit";
import { history } from "../../ipc/history";
import {
  repositories,
  errorText,
  type Project,
  type Snapshot,
} from "../../ipc/repository";
import {
  sync,
  type SyncAction,
  type PushPreview,
  type Remote,
} from "../../ipc/sync";
import {
  commitTarget,
  defaultTarget,
  localTip,
  operationFor,
  pushCreated,
  runOperation,
} from "./operations";

export type Kind = "push" | "pull" | "commit" | "fetch" | "update";
export type Config = {
  source?: string;
  remote?: string;
  token?: string;
  branch?: string;
  strategy?: "" | "merge" | "ffOnly";
  message?: string;
  selection?: Selection;
  generation?: string;
};
export type Options = {
  byId?: Record<string, Config>;
  message?: string;
  andPush?: boolean;
  force?: boolean;
};
type Item = {
  root: Snapshot;
  description: string;
  error?: string;
  action?: SyncAction;
  push?: PushPreview;
  commit?: Preview;
  target?: Awaited<ReturnType<typeof commitTarget>>;
  message?: string;
};
export type Plan = {
  projectId: string;
  kind: Kind;
  items: Item[];
  force: boolean;
  andPush: boolean;
};
type Row = {
  repoId: string;
  path: string;
  status:
    | "queued"
    | "running"
    | "failed"
    | "success"
    | "partial"
    | "conflict"
    | "skipped";
  detail: string;
};
type Report = { kind: Kind; running: boolean; rows: Row[]; warning?: string };
const reports = new Map<string, Report>();
const listeners = new Set<() => void>();
const consumed = new WeakSet<Plan>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function batchFor(id: string) {
  return reports.get(id);
}
export function useBatch(id: string) {
  return useSyncExternalStore(subscribe, () => batchFor(id));
}
function publish(id: string, report?: Report) {
  if (report) reports.set(id, report);
  else reports.delete(id);
  listeners.forEach((fn) => fn());
}
export function dismissBatch(id: string) {
  if (!batchFor(id)?.running) publish(id);
}
export async function targets(root: Snapshot) {
  const [remotes, refs] = await Promise.all([
    sync.list(root),
    history.branches(root.repoId),
  ]);
  return { remotes, refs, target: defaultTarget(remotes, refs) };
}
export function destination(
  root: Snapshot,
  kind: Kind,
  available: { remotes: Remote[]; target: ReturnType<typeof defaultTarget> },
  config: Config,
) {
  const { remotes, target } = available;
  const name =
    config.remote ??
    target?.remote.name ??
    (kind === "fetch" && remotes.length === 1 ? remotes[0].name : "");
  return {
    remote: remotes.find((r) => r.name === name),
    branch: config.branch ?? target?.branch ?? root.branch,
  };
}
async function prepare(
  root: Snapshot,
  kind: Kind,
  options: Options,
): Promise<Item> {
  const cfg = options.byId?.[root.repoId] ?? {};
  if (cfg.generation && cfg.generation !== root.generation)
    throw Error("Repository changed. Review settings again.");
  if (operationFor(root.repoId)?.running)
    throw Error("Operation already in progress.");
  if (kind !== "fetch" && root.operation && root.operation.kind !== "idle")
    throw Error("Finish the current Git operation first.");
  if (kind === "commit") {
    const message = cfg.message ?? options.message ?? "";
    if (!message.trim() || !Object.keys(cfg.selection ?? {}).length)
      throw Error("Select files and enter a message.");
    const target = options.andPush ? await commitTarget(root) : undefined;
    const commit = await commits.preview(
      root,
      cfg.selection!,
      false,
      message,
      true,
    );
    return {
      root,
      commit,
      target,
      message,
      description:
        root.branch +
        (target
          ? " → " + target.remote.pushUrl + " · refs/heads/" + target.branch
          : ""),
    };
  }
  const available = await targets(root);
  const { remote, branch } = destination(root, kind, available, cfg);
  if (!remote?.usable || (cfg.token && remote.token !== cfg.token))
    throw Error("Missing or changed remote. Check the destination.");
  const base = { remote: remote.name, token: remote.token };
  const address =
    remote.name + " · " + (kind === "push" ? remote.pushUrl : remote.url);
  if (kind === "fetch")
    return { root, description: address, action: { kind, ...base } };
  if (!root.head || root.branch.startsWith("detached ") || !branch)
    throw Error("An active branch and destination are required.");
  const description = address + " · refs/heads/" + branch;
  if (kind === "update") {
    if (!available.target) throw Error("Set an upstream before Update.");
    return {
      root,
      description,
      action: {
        kind,
        ...base,
        branch,
        localBranch: root.branch,
        head: root.head,
      },
    };
  }
  if (kind === "pull") {
    if (root.files.length)
      throw Error("Commit or stash your changes before pulling.");
    if (!cfg.strategy) throw Error("Select a Pull strategy.");
    return {
      root,
      description:
        description +
        " → " +
        root.branch +
        " · " +
        (cfg.strategy === "ffOnly" ? "Fast-forward only" : "Merge"),
      action: {
        kind,
        ...base,
        branch,
        head: root.head,
        strategy: cfg.strategy,
      },
    };
  }
  const force = !!options.force;
  const tip = localTip(root, available.refs, cfg.source);
  if (!tip)
    throw Error(
      "The selected local branch is unavailable. Review settings again.",
    );
  const push = await sync.preview(
    root,
    remote,
    branch,
    crypto.randomUUID(),
    force,
    cfg.source,
  );
  if (
    push.remote !== remote.name ||
    push.branch !== branch ||
    push.head !== tip ||
    push.force !== force ||
    (force && !push.previous)
  )
    throw Error("Destination changed. Review again.");
  return {
    root,
    description: (cfg.source ?? root.branch) + " → " + description,
    push,
    action: push.upToDate
      ? undefined
      : {
          kind,
          source: cfg.source,
          remote: remote.name,
          branch,
          confirmed: true,
          token: push.token,
          force,
          lease: force ? push.previous : null,
        },
  };
}
export async function prepareBatch(
  project: Project,
  ids: string[],
  kind: Kind,
  options: Options,
): Promise<Plan> {
  const selected = new Set(ids);
  const roots = project.roots.filter((r) => selected.has(r.repoId));
  const items: Item[] = [];
  for (const root of roots) {
    try {
      items.push(await prepare(root, kind, options));
    } catch (e) {
      items.push({ root, description: root.branch, error: errorText(e) });
    }
  }
  return {
    projectId: project.repoId,
    items,
    kind,
    force: kind === "push" && !!options.force,
    andPush: kind === "commit" && !!options.andPush,
  };
}
export async function executeBatch(
  plan: Plan,
  update: (project: Project) => void,
) {
  const { projectId, kind, items } = plan;
  if (consumed.has(plan) || batchFor(projectId)?.running) return;
  consumed.add(plan);
  const rows: Row[] = items.map((i) => ({
    repoId: i.root.repoId,
    path: i.root.path,
    status: "queued",
    detail: i.description,
  }));
  let warning = "";
  const report = (running = true) =>
    publish(projectId, { kind, running, rows: [...rows], warning });
  report();
  try {
    for (const [index, item] of items.entries()) {
      const { root, action, commit, target } = item;
      const set = (status: Row["status"], detail: string) => {
        rows[index] = { repoId: root.repoId, path: root.path, status, detail };
        report();
      };
      if (item.error) {
        set("failed", item.error);
        continue;
      }
      if (!action && !commit) {
        set("skipped", "Already up to date.");
        continue;
      }
      set("running", item.description);
      let oid = "",
        conflict = false;
      try {
        const result = await runOperation(
          root,
          kind,
          async (id) => {
            try {
              if (action) await sync.change(root, action, id);
              else if (commit) {
                oid = await commits.create(root, commit.token);
                if (target) await pushCreated(projectId, root, oid, target, id);
              }
            } catch (e) {
              conflict = [
                "updateRebaseStopped",
                "updateStashConflict",
              ].includes((e as { code?: string })?.code ?? "");
              if (oid)
                throw Error(
                  "Created " +
                    oid.slice(0, 10) +
                    ". Push failed. " +
                    errorText(e),
                );
              throw e;
            }
          },
          async () => {
            try {
              const next = await repositories.refresh(projectId);
              const op = next.roots.find(
                (r) => r.repoId === root.repoId,
              )?.operation;
              if (
                (kind === "pull" || kind === "update") &&
                op &&
                op.kind !== "idle"
              )
                conflict = true;
              update(next);
            } catch (e) {
              warning = "Refresh failed. " + errorText(e);
            }
          },
          "batch",
        );
        if (result === undefined)
          set("skipped", "Another operation is running.");
        else if (conflict)
          set(
            "conflict",
            operationFor(root.repoId)?.error ??
              "Resolve conflicts before continuing.",
          );
        else if (result) set("success", oid || item.description);
        else
          set(
            oid ? "partial" : "failed",
            operationFor(root.repoId)?.error ?? "Operation failed.",
          );
      } catch (e) {
        set(oid ? "partial" : "failed", errorText(e));
      }
    }
  } finally {
    report(false);
  }
}
